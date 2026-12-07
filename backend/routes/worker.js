const express = require('express');
const WorkerProfile = require('../models/WorkerProfile');
const Booking = require('../models/Booking');
const Review = require('../models/Review');
const Payment = require('../models/Payment');
const SKILLS = require('../config/skills');
const { requireAuth, requireRole } = require('../middleware/auth');
const { str, num, validLatLng } = require('../utils/validate');

const router = express.Router();
router.use(requireAuth, requireRole('worker'));

// GET /api/worker/me - profile of the logged-in worker (created empty on first call)
router.get('/me', async (req, res, next) => {
  try {
    let profile = await WorkerProfile.findOne({ user: req.user._id });
    if (!profile) {
      try {
        profile = await WorkerProfile.create({ user: req.user._id });
      } catch (err) {
        if (err.code !== 11000) throw err;
        profile = await WorkerProfile.findOne({ user: req.user._id }); // two requests raced, use the winner
      }
    }
    res.json({ profile });
  } catch (err) { next(err); }
});

// PUT /api/worker/me - save skills, wage, area, bio
router.put('/me', async (req, res, next) => {
  try {
    const skills = Array.isArray(req.body.skills) ? [...new Set(req.body.skills)] : [];
    const experienceYears = num(req.body.experienceYears);
    const dailyWage = num(req.body.dailyWage);
    const area = str(req.body.area);
    const bio = str(req.body.bio);

    if (!skills.length) return res.status(400).json({ message: 'Choose at least one skill.' });
    if (skills.some((s) => !SKILLS.includes(s))) return res.status(400).json({ message: 'Unknown skill selected.' });
    if (!Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 60) {
      return res.status(400).json({ message: 'Experience must be between 0 and 60 years.' });
    }
    if (!Number.isFinite(dailyWage) || dailyWage < 100 || dailyWage > 20000) {
      return res.status(400).json({ message: 'Daily wage must be between ₹100 and ₹20,000.' });
    }
    if (area.length < 2 || area.length > 80) return res.status(400).json({ message: 'Enter the area where you work.' });
    if (bio.length > 300) return res.status(400).json({ message: 'About you can be 300 characters at most.' });

    const profile = await WorkerProfile.findOneAndUpdate(
      { user: req.user._id },
      { skills, experienceYears, dailyWage, area, bio },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ profile });
  } catch (err) { next(err); }
});

// PATCH /api/worker/availability - the Available toggle
router.patch('/availability', async (req, res, next) => {
  try {
    if (typeof req.body.available !== 'boolean') return res.status(400).json({ message: 'Send available as true or false.' });
    const profile = (await WorkerProfile.findOne({ user: req.user._id })) || new WorkerProfile({ user: req.user._id });
    if (req.body.available && !profile.complete) {
      return res.status(400).json({ message: 'Complete your profile (skills, wage, area and location) before going Available.', profile });
    }
    profile.available = req.body.available;
    await profile.save();
    res.json({ profile });
  } catch (err) { next(err); }
});

// PATCH /api/worker/location - save where the worker is (Phase 5 will make this live)
router.patch('/location', async (req, res, next) => {
  try {
    const lat = num(req.body.lat);
    const lng = num(req.body.lng);
    if (!validLatLng(lat, lng)) return res.status(400).json({ message: 'Location is not valid.' });
    const profile = await WorkerProfile.findOneAndUpdate(
      { user: req.user._id }, { lat, lng },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.json({ profile });
  } catch (err) { next(err); }
});

// GET /api/worker/stats - jobs done and money earned through the portal
router.get('/stats', async (req, res, next) => {
  try {
    const done = await Booking.find({ worker: req.user._id, status: 'completed' }).select('wage').lean();
    const profile = await WorkerProfile.findOne({ user: req.user._id });
    const pay = await Payment.find({ worker: req.user._id }).select('status amount method payoutStatus').lean();
    const sum = (list) => list.reduce((t, x) => t + x.amount, 0);
    res.json({ jobsDone: done.length, earnings: done.reduce((sum2, b) => sum2 + b.wage, 0),
      // online payments count as received only after the admin has paid them out to the worker
      receivedEarnings: sum(pay.filter((x) => x.status === 'confirmed' && (x.method !== 'razorpay' || x.payoutStatus === 'paid_out'))),
      waitingEarnings: sum(pay.filter((x) => !(x.status === 'confirmed' && (x.method !== 'razorpay' || x.payoutStatus === 'paid_out')))),
      ratingAvg: profile ? profile.ratingAvg : 0, ratingCount: profile ? profile.ratingCount : 0 });
  } catch (err) { next(err); }
});

// GET /api/worker/reviews - what employers said about me
router.get('/reviews', async (req, res, next) => {
  try {
    const reviews = await Review.find({ worker: req.user._id }).sort({ createdAt: -1 }).limit(50)
      .populate('employer', 'name').populate('job', 'title');
    res.json({ reviews: reviews.map((r) => ({
      id: r._id, stars: r.stars, comment: r.comment, createdAt: r.createdAt,
      employerName: r.employer ? r.employer.name : '', jobTitle: r.job ? r.job.title : ''
    })) });
  } catch (err) { next(err); }
});

// PATCH /api/worker/upi - the UPI ID employers can pay to (empty text removes it)
router.patch('/upi', async (req, res, next) => {
  try {
    const upiId = str(req.body.upiId);
    if (upiId && !/^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9]{1,30}$/.test(upiId)) return res.status(400).json({ message: 'UPI ID looks like name@bank.' });
    const profile = await WorkerProfile.findOneAndUpdate({ user: req.user._id }, { upiId }, { new: true, upsert: true, setDefaultsOnInsert: true });
    res.json({ profile });
  } catch (err) { next(err); }
});

module.exports = router;
