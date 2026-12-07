const express = require('express');
const Booking = require('../models/Booking');
const Job = require('../models/Job');
const JobClaim = require('../models/JobClaim');
const Review = require('../models/Review');
const Payment = require('../models/Payment');
const { ensurePayment } = require('./payments');
const WorkerProfile = require('../models/WorkerProfile');
const { haversineKm, etaMinutes } = require('../utils/matching');
const { isId, num, str, validLatLng } = require('../utils/validate');
const { notify } = require('../utils/notify');
const { refreshRating } = require('../utils/ratings');
const realtime = require('../realtime');
const { requireAuth, requireRole } = require('../middleware/auth');

const ARRIVE_KM = 0.15;                                                    // within 150 m of the job = arrived
const MIN_GAP_MS = Number(process.env.LOCATION_MIN_INTERVAL_MS ?? 2000); // ignore location updates faster than this
const SHARE_PHONE = ['accepted', 'on_the_way', 'arrived', 'completed'];

const router = express.Router();
router.use(requireAuth);

const jobTitle = async (id) => ((await Job.findById(id).select('title')) || {}).title || '';

// After a failed atomic update: someone else's / missing (404) or already handled (409)?
async function missOrDone(req, res, field, message = 'This offer was already answered or cancelled.') {
  const mine = isId(req.params.id) && (await Booking.exists({ _id: req.params.id, [field]: req.user._id }));
  return mine ? res.status(409).json({ message }) : res.status(404).json({ message: 'Offer not found.' });
}

// GET /api/bookings/mine - offers I received (worker) or sent (employer)
router.get('/mine', requireRole('worker', 'employer'), async (req, res, next) => {
  try {
    const isWorker = req.user.role === 'worker';
    const bookings = await Booking.find({ [isWorker ? 'worker' : 'employer']: req.user._id })
      .sort({ createdAt: -1 }).limit(100)
      .populate('job', 'title skill address workDate dailyWage location status photo')
      .populate('employer', 'name phone photo').populate('worker', 'name phone photo');
    const me = isWorker ? await WorkerProfile.findOne({ user: req.user._id }) : null;
    const reviews = await Review.find({ booking: { $in: bookings.map((b) => b._id) } }).select('booking stars');
    const stars = new Map(reviews.map((r) => [String(r.booking), r.stars]));
    const ids = bookings.map((b) => b._id);
    const payments = new Map((await Payment.find({ booking: { $in: ids } })).map((p) => [String(p.booking), p]));
    const upi = isWorker ? new Map() : new Map((await WorkerProfile.find({ user: { $in: bookings.map((b) => b.worker && b.worker._id).filter(Boolean) } }).select('user upiId')).map((p) => [String(p.user), p.upiId]));

    res.json({ bookings: bookings.filter((b) => b.job && b.employer && b.worker).map((b) => {
      const other = isWorker ? b.employer : b.worker;
      const out = {
        id: b._id, status: b.status, wage: b.wage, createdAt: b.createdAt,
        job: { title: b.job.title, skill: b.job.skill, address: b.job.address, workDate: b.job.workDate },
        otherName: other.name,
        otherPhone: SHARE_PHONE.includes(b.status) ? other.phone : null, // phone is shown only after accept
        otherPhoto: other.photo || null,
        jobPhoto: b.job.photo || null,
        reviewStars: stars.get(String(b._id)) || null,
        payment: payments.has(String(b._id)) ? (({ status, method, upiRef, amount, disputeReason, payoutStatus }) => ({ status, method, upiRef, amount, disputeReason, payoutStatus }))(payments.get(String(b._id))) : null
      };
      if (!isWorker && SHARE_PHONE.includes(b.status)) out.workerUpi = upi.get(String(b.worker._id)) || '';
      if (isWorker && me && me.lat !== null) {
        const [lng, lat] = b.job.location.coordinates;
        out.distanceKm = Math.round(haversineKm(me.lat, me.lng, lat, lng) * 10) / 10;
      }
      return out;
    }) });
  } catch (err) { next(err); }
});

// PATCH /api/bookings/:id/respond - worker accepts or rejects { action }
// Every status change is one atomic update, so two requests at the same moment cannot both win.
router.patch('/:id/respond', requireRole('worker'), async (req, res, next) => {
  try {
    const action = req.body.action;
    if (!['accept', 'reject'].includes(action)) return res.status(400).json({ message: 'Choose accept or reject.' });
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const mine = { _id: req.params.id, worker: req.user._id, status: 'pending' };

    if (action === 'reject') {
      const booking = await Booking.findOneAndUpdate(mine, { status: 'rejected' }, { new: true });
      if (!booking) return missOrDone(req, res, 'worker');
      await notify(booking.employer, 'offer_rejected', { name: req.user.name, title: await jobTitle(booking.job) }, booking._id);
      return res.json({ booking });
    }

    const booking = await Booking.findOneAndUpdate(mine, { status: 'accepted' }, { new: true });
    if (!booking) return missOrDone(req, res, 'worker');
    const lose = async (message) => {
      await Booking.updateOne({ _id: booking._id }, { status: 'cancelled' });
      return res.status(409).json({ message });
    };

    // Step 1: claim the job. The unique index lets exactly one worker through.
    try {
      await JobClaim.create({ job: booking.job, booking: booking._id });
    } catch (err) {
      if (err.code === 11000) return lose('Sorry, this job was already given to someone else.');
      throw err;
    }
    // Step 2: mark the job booked, but only if the employer has not closed it meanwhile.
    const job = await Job.findOneAndUpdate({ _id: booking.job, status: 'open' }, { status: 'booked' });
    if (!job) {
      await JobClaim.deleteOne({ job: booking.job, booking: booking._id });
      return lose('Sorry, this job was closed by the employer.');
    }
    // Double check: if the employer cancelled this same offer at the very same moment, undo the claim
    const now = await Booking.findById(booking._id).select('status');
    if (!now || now.status !== 'accepted') {
      await JobClaim.deleteOne({ job: booking.job, booking: booking._id });
      await Job.updateOne({ _id: booking.job, status: 'booked' }, { status: 'open' });
      return res.status(409).json({ message: 'This offer was cancelled by the employer.' });
    }
    const lost = await Booking.find({ job: booking.job, status: 'pending' }).select('worker');
    await Booking.updateMany({ job: booking.job, status: 'pending' }, { status: 'cancelled' });
    await Promise.all(lost.map((b) => notify(b.worker, 'offer_lost', { title: job.title }, b._id)));
    await notify(booking.employer, 'offer_accepted', { name: req.user.name, title: job.title }, booking._id);
    res.json({ booking });
  } catch (err) { next(err); }
});

// PATCH /api/bookings/:id/cancel - employer withdraws a pending offer
router.patch('/:id/cancel', requireRole('employer'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const booking = await Booking.findOneAndUpdate(
      { _id: req.params.id, employer: req.user._id, status: 'pending' }, { status: 'cancelled' }, { new: true }
    );
    if (!booking) return missOrDone(req, res, 'employer');
    // Double check: if the worker accepted at the very same moment, the worker's acceptance wins
    if (await JobClaim.exists({ booking: booking._id })) {
      await Booking.updateOne({ _id: booking._id, status: 'cancelled' }, { status: 'accepted' });
      return res.status(409).json({ message: 'This offer was already answered or cancelled.' });
    }
    await notify(booking.worker, 'offer_cancelled', { name: req.user.name, title: await jobTitle(booking.job) }, booking._id);
    res.json({ booking });
  } catch (err) { next(err); }
});

// PATCH /api/bookings/:id/start - worker leaves for the job
router.patch('/:id/start', requireRole('worker'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const booking = await Booking.findOneAndUpdate(
      { _id: req.params.id, worker: req.user._id, status: 'accepted' },
      { status: 'on_the_way', startedAt: new Date() }, { new: true }
    );
    if (!booking) return missOrDone(req, res, 'worker', 'Only an accepted job can be started.');
    realtime.emitBooking(booking._id, 'status', { status: booking.status });
    await notify(booking.employer, 'journey_started', { name: req.user.name, title: await jobTitle(booking.job) }, booking._id);
    res.json({ booking });
  } catch (err) { next(err); }
});

// PATCH /api/bookings/:id/arrived - worker says "I have reached" (it also happens automatically near the job)
router.patch('/:id/arrived', requireRole('worker'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const booking = await Booking.findOneAndUpdate(
      { _id: req.params.id, worker: req.user._id, status: 'on_the_way' },
      { status: 'arrived', arrivedAt: new Date() }, { new: true }
    );
    if (!booking) return missOrDone(req, res, 'worker', 'Start the journey first.');
    realtime.emitBooking(booking._id, 'status', { status: booking.status });
    await notify(booking.employer, 'arrived', { name: req.user.name, title: await jobTitle(booking.job) }, booking._id);
    res.json({ booking });
  } catch (err) { next(err); }
});

// PATCH /api/bookings/:id/complete - worker finished the work
router.patch('/:id/complete', requireRole('worker'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const booking = await Booking.findOneAndUpdate(
      { _id: req.params.id, worker: req.user._id, status: 'arrived' },
      { status: 'completed', completedAt: new Date() }, { new: true }
    );
    if (!booking) return missOrDone(req, res, 'worker', 'You can complete a job only after you have arrived.');
    await Job.updateOne({ _id: booking.job }, { status: 'completed' });
    await ensurePayment(booking);
    realtime.emitBooking(booking._id, 'status', { status: booking.status });
    await notify(booking.employer, 'completed', { name: req.user.name, title: await jobTitle(booking.job) }, booking._id);
    res.json({ booking });
  } catch (err) { next(err); }
});

// POST /api/bookings/:id/review - employer rates the worker after the job is completed { stars, comment }
router.post('/:id/review', requireRole('employer'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Booking not found.' });
    const stars = num(req.body.stars);
    const comment = str(req.body.comment);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return res.status(400).json({ message: 'Give 1 to 5 stars.' });
    if (comment.length > 300) return res.status(400).json({ message: 'Comment can be 300 characters at most.' });

    const booking = await Booking.findOne({ _id: req.params.id, employer: req.user._id });
    if (!booking) return res.status(404).json({ message: 'Booking not found.' });
    if (booking.status !== 'completed') return res.status(409).json({ message: 'You can rate only after the job is completed.' });

    let review;
    try {
      review = await Review.create({ booking: booking._id, job: booking.job, employer: req.user._id, worker: booking.worker, stars, comment });
    } catch (err) {
      if (err.code === 11000 || (await Review.exists({ booking: booking._id }))) {
        return res.status(409).json({ message: 'You already rated this job.' });
      }
      throw err;
    }
    const rating = await refreshRating(booking.worker);
    await notify(booking.worker, 'review_new', { name: req.user.name, stars, title: await jobTitle(booking.job) }, booking._id);
    res.status(201).json({ review, rating });
  } catch (err) { next(err); }
});

// POST /api/bookings/:id/location - worker sends the current position while on the way
router.post('/:id/location', requireRole('worker'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Offer not found.' });
    const lat = num(req.body.lat);
    const lng = num(req.body.lng);
    if (!validLatLng(lat, lng)) return res.status(400).json({ message: 'Location is not valid.' });

    const booking = await Booking.findOne({ _id: req.params.id, worker: req.user._id }).populate('job', 'title location');
    if (!booking || !booking.job) return res.status(404).json({ message: 'Offer not found.' });
    if (booking.status !== 'on_the_way') {
      return res.status(409).json({ message: booking.status === 'arrived' ? 'You have already arrived.' : 'Start the journey first.' });
    }
    if (booking.lastAt && Date.now() - booking.lastAt.getTime() < MIN_GAP_MS) return res.json({ skipped: true });

    const [jobLng, jobLat] = booking.job.location.coordinates;
    const distanceKm = Math.round(haversineKm(lat, lng, jobLat, jobLng) * 100) / 100;
    const reached = distanceKm <= ARRIVE_KM;
    const update = { lastLat: lat, lastLng: lng, lastAt: new Date() };
    if (reached) { update.status = 'arrived'; update.arrivedAt = new Date(); }

    const saved = await Booking.findOneAndUpdate({ _id: booking._id, status: 'on_the_way' }, update, { new: true });
    if (!saved) return res.status(409).json({ message: 'You have already arrived.' });
    await WorkerProfile.updateOne({ user: req.user._id }, { lat, lng }); // keep matching fresh too

    const payload = { lat, lng, distanceKm, etaMin: reached ? 0 : etaMinutes(distanceKm), status: saved.status, at: saved.lastAt };
    realtime.emitBooking(booking._id, 'location', payload);
    if (reached) await notify(booking.employer, 'arrived', { name: req.user.name, title: booking.job.title }, booking._id);
    res.json(payload);
  } catch (err) { next(err); }
});

// GET /api/bookings/:id/track - everything the tracking page needs (employer or worker of this booking)
router.get('/:id/track', requireRole('worker', 'employer'), async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Booking not found.' });
    const isWorker = req.user.role === 'worker';
    const b = await Booking.findOne({ _id: req.params.id, [isWorker ? 'worker' : 'employer']: req.user._id })
      .populate('job', 'title address workDate location')
      .populate('employer', 'name phone').populate('worker', 'name phone');
    if (!b || !b.job || !b.employer || !b.worker) return res.status(404).json({ message: 'Booking not found.' });

    const [jobLng, jobLat] = b.job.location.coordinates;
    const other = isWorker ? b.employer : b.worker;
    const out = {
      id: b._id, status: b.status, role: req.user.role,
      job: { title: b.job.title, address: b.job.address, workDate: b.job.workDate, lat: jobLat, lng: jobLng },
      otherName: other.name,
      otherPhone: SHARE_PHONE.includes(b.status) ? other.phone : null,
      position: b.lastLat !== null ? { lat: b.lastLat, lng: b.lastLng, at: b.lastAt } : null
    };
    if (out.position) {
      out.distanceKm = Math.round(haversineKm(b.lastLat, b.lastLng, jobLat, jobLng) * 100) / 100;
      out.etaMin = ['arrived', 'completed'].includes(b.status) ? 0 : etaMinutes(out.distanceKm);
    }
    res.json({ booking: out });
  } catch (err) { next(err); }
});

module.exports = router;
