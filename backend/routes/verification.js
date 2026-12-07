const express = require('express');
const IdVerification = require('../models/IdVerification');
const Image = require('../models/Image');
const { prepareId } = require('../utils/idNumber');
const { isId } = require('../utils/validate');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('worker'));

const view = (v) => v && ({
  status: v.status, docType: v.docType, idLast4: v.idLast4, rejectReason: v.rejectReason,
  attempts: v.attempts, submittedAt: v.submittedAt, reviewedAt: v.reviewedAt
});

// GET /api/verification/me
router.get('/me', async (req, res, next) => {
  try {
    res.json({ verification: view(await IdVerification.findOne({ worker: req.user._id })) });
  } catch (err) { next(err); }
});

// POST /api/verification { docType, idNumber, docImage, selfieImage, consent }
router.post('/', async (req, res, next) => {
  try {
    if (req.body.consent !== true) return res.status(400).json({ message: 'Please tick the consent box.' });
    const id = prepareId(req.body.docType, req.body.idNumber);
    if (id.error) return res.status(400).json({ message: id.error });
    if (!isId(req.body.docImage) || !isId(req.body.selfieImage)) return res.status(400).json({ message: 'Upload the photo of your ID and your selfie first.' });

    const existing = await IdVerification.findOne({ worker: req.user._id });
    if (existing && ['pending', 'approved'].includes(existing.status)) {
      return res.status(409).json({ message: existing.status === 'pending' ? 'Your ID is already being checked.' : 'Your ID is already verified.' });
    }
    const [doc, selfie] = await Promise.all([
      Image.exists({ _id: req.body.docImage, owner: req.user._id, kind: 'id_doc' }),
      Image.exists({ _id: req.body.selfieImage, owner: req.user._id, kind: 'selfie' })
    ]);
    if (!doc || !selfie) return res.status(400).json({ message: 'Upload the photo of your ID and your selfie first.' });

    const fields = { docType: req.body.docType, idLast4: id.last4, idHash: id.hash, docImage: req.body.docImage, selfieImage: req.body.selfieImage,
      status: 'pending', rejectReason: '', submittedAt: new Date(), reviewedAt: null, reviewedBy: null };
    let v;
    if (existing) v = await IdVerification.findOneAndUpdate({ _id: existing._id, status: 'rejected' }, { ...fields, attempts: existing.attempts + 1 }, { new: true });
    else v = await IdVerification.create({ worker: req.user._id, ...fields });
    if (!v) return res.status(409).json({ message: 'Your ID is already being checked.' });
    res.status(201).json({ verification: view(v) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'Your ID is already being checked.' });
    next(err);
  }
});

module.exports = router;
