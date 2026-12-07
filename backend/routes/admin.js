const express = require('express');
const User = require('../models/User');
const WorkerProfile = require('../models/WorkerProfile');
const Job = require('../models/Job');
const Booking = require('../models/Booking');
const IdVerification = require('../models/IdVerification');
const { deleteImages } = require('../utils/storage');
const Payment = require('../models/Payment');
const { isId, str } = require('../utils/validate');
const { notify } = require('../utils/notify');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

// Overall review numbers from each worker's stored rating (no heavy scan of every review)
function reviewSummary(rated) {
  const count = rated.reduce((sum, p) => sum + p.ratingCount, 0);
  const total = rated.reduce((sum, p) => sum + p.ratingAvg * p.ratingCount, 0);
  return { count, average: count ? Math.round((total / count) * 10) / 10 : 0 };
}

const countBy = async (Model, field) => {
  const rows = await Model.aggregate([{ $group: { _id: '$' + field, n: { $sum: 1 } } }]);
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
};

// GET /api/admin/stats - numbers for the reports page
router.get('/stats', async (req, res, next) => {
  try {
    const [users, jobs, bookings, demandRows, rated, workersVerified, workersAvailable] = await Promise.all([
      countBy(User, 'role'), countBy(Job, 'status'), countBy(Booking, 'status'),
      Job.aggregate([{ $group: { _id: '$skill', n: { $sum: 1 } } }]),
      WorkerProfile.find({ ratingCount: { $gt: 0 } }).select('ratingAvg ratingCount').lean(),
      WorkerProfile.countDocuments({ verified: true }),
      WorkerProfile.countDocuments({ available: true })
    ]);
    const pay = await Payment.find().select('status amount method payoutStatus').lean();
    const total = (st) => pay.filter((x) => st.includes(x.status)).reduce((t, x) => t + x.amount, 0);
    const online = pay.filter((x) => x.method === 'razorpay' && x.status === 'confirmed');
    const pendingIds = await IdVerification.countDocuments({ status: 'pending' });
    res.json({
      users, jobs, bookings, workersVerified, workersAvailable, pendingIdChecks: pendingIds,
      payments: { confirmedAmount: total(['confirmed']), waitingAmount: total(['unpaid', 'paid']), disputed: pay.filter((x) => x.status === 'disputed').length, count: pay.length,
        onlineCollected: online.reduce((t, x) => t + x.amount, 0), payoutPending: online.filter((x) => x.payoutStatus === 'pending').reduce((t, x) => t + x.amount, 0), payoutPendingCount: online.filter((x) => x.payoutStatus === 'pending').length },
      demand: Object.fromEntries(demandRows.map((r) => [r._id, r.n])),
      reviews: reviewSummary(rated)
    });
  } catch (err) { next(err); }
});

// GET /api/admin/workers?q=name - every worker with profile and status
router.get('/workers', async (req, res, next) => {
  try {
    const q = str(req.query.q).toLowerCase();
    const profiles = await WorkerProfile.find().sort({ createdAt: -1 }).limit(300)
      .populate('user', 'name phone isActive createdAt');
    const workers = profiles.filter((p) => p.user && (!q || p.user.name.toLowerCase().includes(q) || p.user.phone.includes(q)))
      .map((p) => ({
        userId: p.user._id, name: p.user.name, phone: p.user.phone, active: p.user.isActive,
        skills: p.skills, dailyWage: p.dailyWage, area: p.area, available: p.available, complete: p.complete,
        verified: p.verified, ratingAvg: p.ratingAvg, ratingCount: p.ratingCount, joinedAt: p.user.createdAt
      }));
    res.json({ workers });
  } catch (err) { next(err); }
});

// PATCH /api/admin/workers/:userId/verify { verified: false } - take the badge away.
// Giving the badge is done only by approving an ID in the ID checks queue.
router.patch('/workers/:userId/verify', async (req, res, next) => {
  try {
    if (!isId(req.params.userId)) return res.status(404).json({ message: 'Worker not found.' });
    if (req.body.verified !== false) return res.status(400).json({ message: 'A worker is verified only by approving their ID in ID checks.' });
    const profile = await WorkerProfile.findOneAndUpdate({ user: req.params.userId }, { verified: false }, { new: true });
    if (!profile) return res.status(404).json({ message: 'Worker not found.' });
    await IdVerification.updateOne({ worker: req.params.userId, status: 'approved' }, { status: 'rejected', rejectReason: 'Verification removed by admin.', reviewedAt: new Date(), reviewedBy: req.user._id });
    await notify(profile.user, 'id_rejected', { reason: 'Verification removed by admin.' });
    res.json({ profile });
  } catch (err) { next(err); }
});

// GET /api/admin/verifications?status=pending - the ID checks queue
router.get('/verifications', async (req, res, next) => {
  try {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const list = await IdVerification.find({ status }).sort({ submittedAt: 1 }).limit(100).populate('worker', 'name phone');
    const profiles = await WorkerProfile.find({ user: { $in: list.map((v) => v.worker && v.worker._id).filter(Boolean) } }).select('user area skills');
    const prof = new Map(profiles.map((p) => [String(p.user), p]));
    const verifications = [];
    for (const v of list) {
      if (!v.worker) continue;
      const dup = v.idHash ? await IdVerification.exists({ idHash: v.idHash, worker: { $ne: v.worker._id }, status: { $ne: 'rejected' } }) : null;
      const p = prof.get(String(v.worker._id));
      verifications.push({
        id: v._id, workerId: v.worker._id, name: v.worker.name, phone: v.worker.phone, area: p ? p.area : '', skills: p ? p.skills : [],
        docType: v.docType, idLast4: v.idLast4, docImage: v.docImage, selfieImage: v.selfieImage, status: v.status, attempts: v.attempts,
        submittedAt: v.submittedAt, rejectReason: v.rejectReason, duplicate: !!dup
      });
    }
    res.json({ verifications });
  } catch (err) { next(err); }
});

// PATCH /api/admin/verifications/:id { action: approve | reject, reason }
router.patch('/verifications/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Check not found.' });
    const approve = req.body.action === 'approve';
    const reason = str(req.body.reason);
    if (!approve && req.body.action !== 'reject') return res.status(400).json({ message: 'Choose approve or reject.' });
    if (!approve && (reason.length < 3 || reason.length > 200)) return res.status(400).json({ message: 'Write the reason in 3 to 200 characters.' });

    const v = await IdVerification.findOne({ _id: req.params.id, status: 'pending' });
    if (!v) return res.status(409).json({ message: 'This check was already decided or does not exist.' });
    if (approve && v.idHash && (await IdVerification.exists({ idHash: v.idHash, worker: { $ne: v.worker }, status: 'approved' }))) {
      return res.status(409).json({ message: 'This ID is already used by another verified account.' });
    }
    const done = await IdVerification.findOneAndUpdate({ _id: v._id, status: 'pending' },
      { status: approve ? 'approved' : 'rejected', rejectReason: approve ? '' : reason, reviewedAt: new Date(), reviewedBy: req.user._id, docImage: null, selfieImage: null }, { new: true });
    if (!done) return res.status(409).json({ message: 'This check was already decided or does not exist.' });
    await deleteImages({ _id: { $in: [v.docImage, v.selfieImage].filter(Boolean) } }); // photos are deleted once the decision is made
    await WorkerProfile.updateOne({ user: v.worker }, { verified: approve });
    await notify(v.worker, approve ? 'id_approved' : 'id_rejected', approve ? {} : { reason });
    res.json({ verification: { id: done._id, status: done.status } });
  } catch (err) { next(err); }
});

// GET /api/admin/payments?status=disputed
router.get('/payments', async (req, res, next) => {
  try {
    const filter = ['unpaid', 'paid', 'confirmed', 'disputed'].includes(req.query.status) ? { status: req.query.status } : req.query.status === 'payout' ? { method: 'razorpay', payoutStatus: 'pending' } : {};
    const list = await Payment.find(filter).sort({ updatedAt: -1 }).limit(100)
      .populate('employer', 'name phone').populate('worker', 'name phone').populate({ path: 'booking', populate: { path: 'job', select: 'title' } });
    const upi = new Map((await WorkerProfile.find({ user: { $in: list.map((p) => p.worker && p.worker._id).filter(Boolean) } }).select('user upiId')).map((x) => [String(x.user), x.upiId]));
    list.forEach((p) => { if (p.worker) p.worker.upiId = upi.get(String(p.worker._id)) || ''; });
    res.json({ payments: list.filter((p) => p.employer && p.worker && p.booking).map((p) => ({
      id: p._id, status: p.status, method: p.method, upiRef: p.upiRef, amount: p.amount, jobTitle: p.booking.job ? p.booking.job.title : '',
      employerName: p.employer.name, employerPhone: p.employer.phone, workerName: p.worker.name, workerPhone: p.worker.phone,
      paidAt: p.paidAt, disputeReason: p.disputeReason, resolvedNote: p.resolvedNote, payoutStatus: p.payoutStatus, razorpayPaymentId: p.razorpayPaymentId, workerUpi: p.worker.upiId || ''
    })) });
  } catch (err) { next(err); }
});

// PATCH /api/admin/payments/:id/payout { note } - the admin has sent an online payment on to the worker
router.patch('/payments/:id/payout', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Payment not found.' });
    const note = str(req.body.note);
    if (note.length < 3 || note.length > 200) return res.status(400).json({ message: 'Write a note in 3 to 200 characters (for example the UPI reference).' });
    const p = await Payment.findOneAndUpdate({ _id: req.params.id, method: 'razorpay', status: 'confirmed', payoutStatus: 'pending' }, { payoutStatus: 'paid_out', payoutAt: new Date(), payoutNote: note }, { new: true });
    if (!p) return res.status(409).json({ message: 'Only an online payment that is waiting for payout can be marked.' });
    const job = await Job.findById((await Booking.findById(p.booking).select('job') || {}).job).select('title');
    await notify(p.worker, 'payout_done', { title: job ? job.title : '', amount: p.amount }, p.booking);
    res.json({ payment: { id: p._id, payoutStatus: p.payoutStatus } });
  } catch (err) { next(err); }
});

// PATCH /api/admin/payments/:id/resolve { action: confirm | unpaid, note } - settle a dispute
router.patch('/payments/:id/resolve', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Payment not found.' });
    const note = str(req.body.note);
    if (!['confirm', 'unpaid'].includes(req.body.action)) return res.status(400).json({ message: 'Choose confirm or unpaid.' });
    if (note.length < 3 || note.length > 200) return res.status(400).json({ message: 'Write a note in 3 to 200 characters.' });
    const update = req.body.action === 'confirm'
      ? { status: 'confirmed', confirmedAt: new Date(), resolvedNote: note }
      : { status: 'unpaid', method: null, upiRef: '', paidAt: null, resolvedNote: note };
    const p = await Payment.findOneAndUpdate({ _id: req.params.id, status: 'disputed' }, update, { new: true }).populate('booking');
    if (!p) return res.status(409).json({ message: 'Only a disputed payment can be resolved.' });
    const job = p.booking ? await Job.findById(p.booking.job).select('title') : null;
    const data = { title: job ? job.title : '', result: req.body.action === 'confirm' ? 'paid' : 'unpaid', note };
    await notify(p.employer, 'payment_resolved', data, p.booking && p.booking._id);
    await notify(p.worker, 'payment_resolved', data, p.booking && p.booking._id);
    res.json({ payment: { id: p._id, status: p.status } });
  } catch (err) { next(err); }
});

// GET /api/admin/users?role=employer
router.get('/users', async (req, res, next) => {
  try {
    const filter = ['worker', 'employer', 'admin'].includes(req.query.role) ? { role: req.query.role } : {};
    const users = await User.find(filter).sort({ createdAt: -1 }).limit(300);
    res.json({ users: users.map((u) => ({ ...u.toSafeJSON(), active: u.isActive })) });
  } catch (err) { next(err); }
});

// PATCH /api/admin/users/:id/active { active } - block or unblock someone
router.patch('/users/:id/active', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'User not found.' });
    if (typeof req.body.active !== 'boolean') return res.status(400).json({ message: 'Send active as true or false.' });
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (user.role === 'admin') return res.status(400).json({ message: 'Admin accounts cannot be blocked.' });

    user.isActive = req.body.active;
    await user.save();
    if (!user.isActive) {
      // Clean up so nobody waits for a blocked person
      if (user.role === 'worker') {
        await WorkerProfile.updateOne({ user: user._id }, { available: false });
        await Booking.updateMany({ worker: user._id, status: 'pending' }, { status: 'cancelled' });
      } else {
        await Job.updateMany({ employer: user._id, status: 'open' }, { status: 'closed' });
        await Booking.updateMany({ employer: user._id, status: 'pending' }, { status: 'cancelled' });
      }
    }
    res.json({ user: { ...user.toSafeJSON(), active: user.isActive } });
  } catch (err) { next(err); }
});

// GET /api/admin/jobs - latest jobs with employer and number of offers
router.get('/jobs', async (req, res, next) => {
  try {
    const jobs = await Job.find().sort({ createdAt: -1 }).limit(100).populate('employer', 'name');
    const offers = await Booking.aggregate([{ $match: { job: { $in: jobs.map((j) => j._id) } } }, { $group: { _id: '$job', n: { $sum: 1 } } }]);
    const count = new Map(offers.map((o) => [String(o._id), o.n]));
    res.json({ jobs: jobs.map((j) => ({
      id: j._id, title: j.title, skill: j.skill, dailyWage: j.dailyWage, workDate: j.workDate, address: j.address,
      status: j.status, employerName: j.employer ? j.employer.name : '', offers: count.get(String(j._id)) || 0, createdAt: j.createdAt
    })) });
  } catch (err) { next(err); }
});

module.exports = router;
