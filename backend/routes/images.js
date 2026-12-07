const express = require('express');
const sharp = require('sharp');
const Image = require('../models/Image');
const Job = require('../models/Job');
const IdVerification = require('../models/IdVerification');
const { isId } = require('../utils/validate');
const storage = require('../utils/storage');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Which kind of photo each role may upload, and how big it may be after we shrink it
const RULES = {
  avatar: { roles: ['worker', 'employer'], max: 600 },
  job: { roles: ['employer'], max: 1280 },
  id_doc: { roles: ['worker'], max: 1600 },
  selfie: { roles: ['worker'], max: 1600 }
};
const MAX_INPUT = 6 * 1024 * 1024;
const MAX_PER_USER = 40;

// POST /api/images  { kind, data: "data:image/jpeg;base64,..." }
// This route reads its own (bigger) JSON body, so it is mounted before the global 100 kb parser.
router.post('/', requireAuth, express.json({ limit: '9mb' }), async (req, res, next) => {
  try {
    const rule = RULES[req.body.kind];
    if (!rule) return res.status(400).json({ message: 'Choose what the photo is for.' });
    if (!rule.roles.includes(req.user.role)) return res.status(403).json({ message: 'You do not have access to this.' });

    const match = typeof req.body.data === 'string' && req.body.data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ message: 'Send a JPG, PNG or WebP photo.' });
    const input = Buffer.from(match[2], 'base64');
    if (input.length > MAX_INPUT) return res.status(413).json({ message: 'Photo is too large (6 MB at most).' });

    // Decode and re-encode: this proves it is a real image, removes hidden data (like GPS) and keeps it small
    let out;
    try {
      const meta = await sharp(input, { limitInputPixels: 40e6 }).metadata();
      if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error('format');
      out = await sharp(input, { limitInputPixels: 40e6 }).rotate()
        .resize({ width: rule.max, height: rule.max, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    } catch (err) {
      return res.status(400).json({ message: 'This file is not a valid photo.' });
    }

    if (req.body.kind === 'id_doc' || req.body.kind === 'selfie') {
      const v = await IdVerification.findOne({ worker: req.user._id });
      if (v && ['pending', 'approved'].includes(v.status)) {
        return res.status(409).json({ message: v.status === 'pending' ? 'Your ID is already being checked.' : 'Your ID is already verified.' });
      }
    }
    if ((await Image.countDocuments({ owner: req.user._id })) >= MAX_PER_USER) {
      return res.status(429).json({ message: 'Too many photos. Delete some first.' });
    }

    // One current photo for avatar / ID photo / selfie: the old one is removed
    let saved;
    try { saved = await storage.save(req.body.kind, out); }
    catch (err) { console.error('photo storage failed:', err.message); return res.status(502).json({ message: 'Photo storage is not available. Please try again.' }); }
    if (req.body.kind === 'avatar') { if (req.user.photo) await storage.deleteImages({ _id: req.user.photo, owner: req.user._id }); }
    else if (req.body.kind !== 'job') await storage.deleteImages({ owner: req.user._id, kind: req.body.kind });

    const image = await Image.create({ owner: req.user._id, kind: req.body.kind, contentType: 'image/jpeg', size: out.length, ...saved });
    if (req.body.kind === 'avatar') { req.user.photo = image._id; await req.user.save(); }
    res.status(201).json({ image: { id: image._id, kind: image.kind, size: image.size } });
  } catch (err) { next(err); }
});

function send(img, res, cache) {
  if (img.provider === 'cloudinary') { res.set('Cache-Control', cache); return res.redirect(302, storage.urlFor(img)); }
  res.set({ 'Content-Type': img.contentType, 'Content-Length': img.data.length, 'Cache-Control': cache });
  res.send(img.data);
}

// GET /api/images/:id
// avatar and job photos are public (the id is unguessable, so an <img> tag works).
// ID photos and selfies need login and only their owner or an admin can open them.
router.get('/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Photo not found.' });
    const img = await Image.findById(req.params.id);
    if (!img) return res.status(404).json({ message: 'Photo not found.' });
    if (Image.PUBLIC_KINDS.includes(img.kind)) return send(img, res, 'public, max-age=31536000, immutable');
    return requireAuth(req, res, () => {
      if (req.user.role !== 'admin' && String(img.owner) !== String(req.user._id)) return res.status(403).json({ message: 'You do not have access to this.' });
      send(img, res, 'private, no-store');
    });
  } catch (err) { next(err); }
});

// GET /api/images/:id/access - for the website: a link to put in <img>, or "blob" when the file must be fetched with the login token
router.get('/:id/access', requireAuth, async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Photo not found.' });
    const img = await Image.findById(req.params.id);
    if (!img) return res.status(404).json({ message: 'Photo not found.' });
    if (!Image.PUBLIC_KINDS.includes(img.kind) && req.user.role !== 'admin' && String(img.owner) !== String(req.user._id)) return res.status(403).json({ message: 'You do not have access to this.' });
    const url = storage.urlFor(img);
    res.set('Cache-Control', 'private, no-store');
    res.json(url ? { mode: 'url', url } : { mode: 'blob' });
  } catch (err) { next(err); }
});

// DELETE /api/images/:id - remove my profile photo or job photo
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Photo not found.' });
    const img = await Image.findOne({ _id: req.params.id, owner: req.user._id });
    if (!img) return res.status(404).json({ message: 'Photo not found.' });
    if (!Image.PUBLIC_KINDS.includes(img.kind)) return res.status(403).json({ message: 'You do not have access to this.' });
    await storage.deleteImages({ _id: img._id });
    if (img.kind === 'avatar') { req.user.photo = null; await req.user.save(); }
    else await Job.updateMany({ photo: img._id }, { photo: null });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
