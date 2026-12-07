const express = require('express');
const Job = require('../models/Job');
const WorkerProfile = require('../models/WorkerProfile');
const Booking = require('../models/Booking');
const { haversineKm, scoreWorker } = require('../utils/matching');
const User = require('../models/User');
const { validateJob } = require('../utils/jobValidation');
const { isId } = require('../utils/validate');
const { notify } = require('../utils/notify');
const Image = require('../models/Image');
const { trustLevel } = require('../utils/trust');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('employer'));

// POST /api/jobs - post a new job
router.post('/', async (req, res, next) => {
  try {
    const { error, data } = validateJob(req.body);
    if (error) return res.status(400).json({ message: error });
    let photo = null;
    if (req.body.photo) {
      if (!isId(req.body.photo) || !(await Image.exists({ _id: req.body.photo, owner: req.user._id, kind: 'job' }))) return res.status(400).json({ message: 'That photo cannot be used.' });
      photo = req.body.photo;
    }
    const job = await Job.create({ ...data, employer: req.user._id, photo });
    res.status(201).json({ job });
  } catch (err) { next(err); }
});

// GET /api/jobs/mine - jobs posted by me, newest first
router.get('/mine', async (req, res, next) => {
  try {
    const jobs = await Job.find({ employer: req.user._id }).sort({ createdAt: -1 }).limit(100);
    res.json({ jobs });
  } catch (err) { next(err); }
});

// PATCH /api/jobs/:id/close - I no longer need a worker
router.patch('/:id/close', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: 'Job not found.' });
    const job = await Job.findOneAndUpdate(
      { _id: req.params.id, employer: req.user._id, status: 'open' },
      { status: 'closed' },
      { new: true }
    );
    if (!job) return res.status(404).json({ message: 'Open job not found.' });
    const pending = await Booking.find({ job: job._id, status: 'pending' }).select('worker');
    await Booking.updateMany({ job: job._id, status: 'pending' }, { status: 'cancelled' }); // no stale offers
    await Promise.all(pending.map((b) => notify(b.worker, 'offer_cancelled', { name: req.user.name, title: job.title }, b._id)));
    res.json({ job });
  } catch (err) { next(err); }
});

async function ownJob(req, res) {
  if (!isId(req.params.id)) { res.status(404).json({ message: 'Job not found.' }); return null; }
  const job = await Job.findOne({ _id: req.params.id, employer: req.user._id });
  if (!job) res.status(404).json({ message: 'Job not found.' });
  return job;
}

// GET /api/jobs/:id/matches - available workers near the job, best match first
router.get('/:id/matches', async (req, res, next) => {
  try {
    const job = await ownJob(req, res);
    if (!job) return;
    const [jobLng, jobLat] = job.location.coordinates;
    const profiles = await WorkerProfile.find({ available: true, skills: job.skill, lat: { $ne: null }, lng: { $ne: null } })
      .populate('user', 'name isActive photo');
    const done = await Booking.find({ worker: { $in: profiles.map((p) => p.user && p.user._id).filter(Boolean) }, status: 'completed' }).select('worker').lean();
    const jobsDone = new Map();
    done.forEach((b) => jobsDone.set(String(b.worker), (jobsDone.get(String(b.worker)) || 0) + 1));
    const offered = new Set((await Booking.find({ job: job._id }).select('worker')).map((b) => String(b.worker)));

    const matches = profiles
      .filter((p) => p.user && p.user.isActive && p.complete)
      .map((p) => {
        const distanceKm = haversineKm(jobLat, jobLng, p.lat, p.lng);
        const { score, breakdown } = scoreWorker(p, job, distanceKm);
        return {
          workerId: p.user._id, name: p.user.name, area: p.area, skills: p.skills,
          dailyWage: p.dailyWage, experienceYears: p.experienceYears, verified: p.verified,
          ratingAvg: p.ratingAvg, ratingCount: p.ratingCount, photo: p.user.photo || null,
          jobsDone: jobsDone.get(String(p.user._id)) || 0,
          trust: trustLevel({ verified: p.verified, jobsDone: jobsDone.get(String(p.user._id)) || 0, ratingAvg: p.ratingAvg, ratingCount: p.ratingCount }),
          distanceKm: Math.round(distanceKm * 10) / 10, score, breakdown,
          offered: offered.has(String(p.user._id))
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);

    res.json({ job: { id: job._id, title: job.title, skill: job.skill, dailyWage: job.dailyWage, workDate: job.workDate, address: job.address, status: job.status }, matches });
  } catch (err) { next(err); }
});

// POST /api/jobs/:id/hire - send a job offer to one worker
router.post('/:id/hire', async (req, res, next) => {
  try {
    const job = await ownJob(req, res);
    if (!job) return;
    if (job.status !== 'open') return res.status(409).json({ message: 'This job is no longer open.' });
    if (!isId(req.body.workerId)) return res.status(400).json({ message: 'Choose a worker.' });

    const workerUser = await User.findById(req.body.workerId).select('role isActive');
    const profile = workerUser && workerUser.role === 'worker' && workerUser.isActive
      ? await WorkerProfile.findOne({ user: req.body.workerId }) : null;
    if (!profile || !profile.available || !profile.complete || !profile.skills.includes(job.skill)) {
      return res.status(400).json({ message: 'This worker is not available for this job.' });
    }
    if (await Booking.exists({ job: job._id, worker: req.body.workerId })) {
      return res.status(409).json({ message: 'You already sent an offer to this worker.' });
    }
    const booking = await Booking.create({ job: job._id, employer: req.user._id, worker: req.body.workerId, wage: job.dailyWage });
    await notify(req.body.workerId, 'offer_new', { name: req.user.name, title: job.title }, booking._id);
    res.status(201).json({ booking });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: 'You already sent an offer to this worker.' });
    next(err);
  }
});

module.exports = router;
