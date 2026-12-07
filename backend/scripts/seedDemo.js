// Fills the database with realistic sample data for a demo or viva: npm run seed:demo
// Safe to run twice (it stops if the demo accounts already exist). Every demo password is demo1234.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');
const WorkerProfile = require('../models/WorkerProfile');
const Job = require('../models/Job');
const Booking = require('../models/Booking');
const Review = require('../models/Review');
const Payment = require('../models/Payment');
const IdVerification = require('../models/IdVerification');
const Image = require('../models/Image');
const sharp = require('sharp');
const { refreshRating } = require('../utils/ratings');

const CENTER = { lat: 16.8302, lng: 75.7100 }; // Vijayapura
const WORKERS = [
  ['9100000001', 'Ravi Kumar', ['Electrician', 'Welder'], 700, 6, 'Station Road', 0.012, -0.004, true, true],
  ['9100000002', 'Santosh Patil', ['Electrician'], 650, 4, 'Gandhi Chowk', -0.008, 0.015, true, true],
  ['9100000003', 'Imran Shaikh', ['Electrician', 'Helper'], 800, 9, 'Ibrahimpur', 0.03, 0.025, false, true],
  ['9100000004', 'Basavaraj Hiremath', ['Plumber'], 600, 5, 'Solapur Road', -0.02, -0.018, true, true],
  ['9100000005', 'Anil Jadhav', ['Plumber', 'Mason'], 550, 2, 'Athani Road', 0.006, 0.03, true, false],
  ['9100000006', 'Mahesh Naik', ['Mason', 'Helper'], 900, 12, 'Station Road', -0.012, 0.004, true, true],
  ['9100000007', 'Sunil Kamble', ['Painter'], 650, 7, 'Gandhi Chowk', 0.018, -0.02, true, true],
  ['9100000008', 'Prakash Gouda', ['Carpenter', 'Painter'], 750, 8, 'Navbag', -0.025, 0.01, true, false]
];
const EMPLOYERS = [['9200000001', 'Meena Hardware'], ['9200000002', 'Kulkarni Family'], ['9200000003', 'Patil Constructions']];
const COMMENTS = ['Came on time, neat work.', 'Good work, fair price.', 'Very skilled and polite.', 'Finished faster than expected.', 'Will hire again.'];
const SKILL_TITLES = { Electrician: 'Fix wiring and switches', Plumber: 'Repair bathroom pipe leak', Mason: 'Build a small boundary wall', Painter: 'Paint two rooms', Carpenter: 'Make a wooden shelf', Welder: 'Weld a gate frame', Helper: 'Shift furniture' };
const daysAgo = (n) => new Date(Date.now() - n * 864e5);

(async () => {
  try {
    await connectDB();
    if (await User.exists({ phone: WORKERS[0][0] })) { console.log('Demo data already exists. Nothing changed.'); return; }
    const passwordHash = await bcrypt.hash('demo1234', 10);

    const employers = [];
    for (const [phone, name] of EMPLOYERS) employers.push(await User.create({ name, phone, passwordHash, role: 'employer', language: 'en' }));

    const workers = [];
    for (const [phone, name, skills, wage, exp, area, dLat, dLng, available, verified] of WORKERS) {
      const user = await User.create({ name, phone, passwordHash, role: 'worker', language: 'en' });
      await WorkerProfile.create({ user: user._id, skills, experienceYears: exp, dailyWage: wage, area, bio: exp + ' years of experience.',
        lat: +(CENTER.lat + dLat).toFixed(5), lng: +(CENTER.lng + dLng).toFixed(5), available, verified });
      workers.push({ user, skills, wage, area });
    }

    // Past completed jobs with reviews, so ratings and review pages have real content
    let n = 0;
    for (const w of workers) {
      const jobsDone = w === workers[0] ? 5 : 1 + (n % 3);
      for (let i = 0; i < jobsDone; i++, n++) {
        const employer = employers[n % employers.length];
        const skill = w.skills[0];
        const job = await Job.create({ employer: employer._id, title: SKILL_TITLES[skill], skill, dailyWage: w.wage, workDate: daysAgo(3 + n),
          address: w.area, location: { type: 'Point', coordinates: [CENTER.lng + 0.004 * i, CENTER.lat + 0.003 * i] }, status: 'completed' });
        const booking = await Booking.create({ job: job._id, employer: employer._id, worker: w.user._id, wage: w.wage, status: 'completed',
          startedAt: daysAgo(3 + n), arrivedAt: daysAgo(3 + n), completedAt: daysAgo(3 + n) });
        await Review.create({ booking: booking._id, job: job._id, employer: employer._id, worker: w.user._id, stars: n % 4 === 3 ? 4 : 5, comment: COMMENTS[n % COMMENTS.length] });
        // most jobs are paid and confirmed, one is waiting for confirmation, one is disputed (so the admin has something to see)
        const state = n === 3 ? 'paid' : n === 5 ? 'disputed' : 'confirmed';
        await Payment.create({ booking: booking._id, employer: employer._id, worker: w.user._id, amount: w.wage, method: n % 2 ? 'upi' : 'cash', upiRef: n % 2 ? 'UTR20260' + (100000 + n) : '',
          status: state, paidAt: daysAgo(3 + n), confirmedAt: state === 'confirmed' ? daysAgo(2 + n) : null,
          disputeReason: state === 'disputed' ? 'I did not receive the cash' : '', disputedAt: state === 'disputed' ? daysAgo(1) : null });
      }
      await refreshRating(w.user._id);
    }

    // UPI ids for a few workers, and ID checks: approved for the verified ones, one waiting for the admin
    const upi = { 0: 'ravi.kumar@okaxis', 1: 'santosh.patil@ybl', 3: 'basavaraj@paytm' };
    for (const [i, id] of Object.entries(upi)) await WorkerProfile.updateOne({ user: workers[+i].user._id }, { upiId: id });
    for (const [i, w] of workers.entries()) {
      if (WORKERS[i][9]) await IdVerification.create({ worker: w.user._id, docType: 'voter_id', idLast4: String(1000 + i * 111).slice(0, 4), status: 'approved', reviewedAt: daysAgo(20) });
    }
    const pendingWorker = workers[4]; // Anil Jadhav: not verified yet, so he has submitted an ID for the admin to check
    const photo = async (kind, color) => (await Image.create({ owner: pendingWorker.user._id, kind, contentType: 'image/jpeg', size: 1,
      data: await sharp({ create: { width: 640, height: 400, channels: 3, background: color } }).jpeg().toBuffer() }))._id;
    await IdVerification.create({ worker: pendingWorker.user._id, docType: 'driving_licence', idLast4: '4321', idHash: null, docImage: await photo('id_doc', '#c9d6e8'), selfieImage: await photo('selfie', '#e8d6c9') });

    // Two open jobs for the first employer, ready to match against live
    const open = [['Fix fan and switch wiring', 'Electrician', 700, 'Gandhi Chowk', 0.002, 0.003], ['Repair kitchen tap', 'Plumber', 600, 'Station Road', -0.004, 0.001]];
    for (const [title, skill, wage, address, dLat, dLng] of open) {
      await Job.create({ employer: employers[0]._id, title, skill, dailyWage: wage, workDate: new Date(Date.now() + 864e5), address,
        location: { type: 'Point', coordinates: [CENTER.lng + dLng, CENTER.lat + dLat] } });
    }

    console.log('Demo data created. Password for every account: demo1234\n');
    console.log('Workers   : ' + WORKERS.map((w) => `${w[0]} ${w[1]}`).join('\n            '));
    console.log('Employers : ' + EMPLOYERS.map((e) => `${e[0]} ${e[1]}`).join('\n            '));
    console.log('\nOne worker (Anil Jadhav) has an ID check waiting, and one payment is disputed, so the admin panel has things to review.');
    console.log('Admin: create one with npm run seed:admin');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
