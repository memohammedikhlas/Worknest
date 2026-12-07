// Phase 6 and 7 tests: completion, reviews and ratings, notifications (stored and live), admin panel, language.
const mongoose = require('mongoose');
const { io } = require('socket.io-client');
const API = process.env.TEST_API || 'http://localhost:5055';
const MONGO = process.env.TEST_MONGO || 'mongodb://127.0.0.1:27017/kaam_test';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, token, body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch (e) { /* empty */ }
  return { s: res.status, j: json };
}
const reg = (name, phone, role) => call('POST', '/api/auth/register', null, { name, phone, password: 'secret1', role });
const day = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);

(async () => {
  await mongoose.connect(MONGO);
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});
  const users = mongoose.connection.collection('users');

  const w = await reg('Ravi Kumar', '9000000401', 'worker'), e = await reg('Meena Hardware', '9000000402', 'employer'), e2 = await reg('Other Boss', '9000000403', 'employer');
  await call('PUT', '/api/worker/me', w.j.token, { skills: ['Electrician'], experienceYears: 5, dailyWage: 700, area: 'Navbag' });
  await call('PATCH', '/api/worker/location', w.j.token, { lat: 16.84, lng: 75.71 });
  await call('PATCH', '/api/worker/availability', w.j.token, { available: true });
  const wid = (await call('GET', '/api/auth/me', w.j.token)).j.user.id;
  const mkJob = async (title) => (await call('POST', '/api/jobs', e.j.token, { title, skill: 'Electrician', dailyWage: 700, workDate: day(), address: 'Gandhi Chowk', lat: 16.83, lng: 75.71 })).j.job._id;

  // live notification socket for the worker
  const sock = await new Promise((res) => { const s = io(API, { auth: { token: w.j.token }, transports: ['websocket'], reconnection: false }); s.on('connect', () => res(s)); });
  const live = []; sock.on('notification', (n) => live.push(n));

  const J1 = await mkJob('Wire a shop');
  await call('POST', `/api/jobs/${J1}/hire`, e.j.token, { workerId: wid });
  await sleep(300);
  ok('worker got live notification for the new offer', live.some((n) => n.type === 'offer_new' && n.data.name === 'Meena Hardware' && n.data.title === 'Wire a shop'), live);
  const B1 = (await call('GET', '/api/bookings/mine', w.j.token)).j.bookings[0].id;

  // lifecycle guards
  ok('complete before accept -> 409', (await call('PATCH', `/api/bookings/${B1}/complete`, w.j.token)).s === 409);
  await call('PATCH', `/api/bookings/${B1}/respond`, w.j.token, { action: 'accept' });
  ok('complete before arriving -> 409', (await call('PATCH', `/api/bookings/${B1}/complete`, w.j.token)).s === 409);
  await call('PATCH', `/api/bookings/${B1}/start`, w.j.token); await call('PATCH', `/api/bookings/${B1}/arrived`, w.j.token);
  ok('review before completion -> 409', (await call('POST', `/api/bookings/${B1}/review`, e.j.token, { stars: 5 })).s === 409);
  ok('employer cannot complete (403)', (await call('PATCH', `/api/bookings/${B1}/complete`, e.j.token)).s === 403);
  const done = await call('PATCH', `/api/bookings/${B1}/complete`, w.j.token);
  ok('worker completes the job', done.j.booking?.status === 'completed', done.j);
  ok('complete twice -> 409', (await call('PATCH', `/api/bookings/${B1}/complete`, w.j.token)).s === 409);
  ok('job itself is now completed', (await call('GET', '/api/jobs/mine', e.j.token)).j.jobs.find((j) => j._id === J1).status === 'completed');
  ok('phone still visible after completion', (await call('GET', '/api/bookings/mine', e.j.token)).j.bookings[0].otherPhone === '9000000401');

  // reviews
  for (const bad of [0, 6, 2.5, 'x', null]) ok(`review: stars=${JSON.stringify(bad)} rejected`, (await call('POST', `/api/bookings/${B1}/review`, e.j.token, { stars: bad })).s === 400);
  ok('review: comment too long rejected', (await call('POST', `/api/bookings/${B1}/review`, e.j.token, { stars: 5, comment: 'x'.repeat(301) })).s === 400);
  ok('review: other employer 404', (await call('POST', `/api/bookings/${B1}/review`, e2.j.token, { stars: 5 })).s === 404);
  ok('review: worker cannot review (403)', (await call('POST', `/api/bookings/${B1}/review`, w.j.token, { stars: 5 })).s === 403);
  const r1 = await call('POST', `/api/bookings/${B1}/review`, e.j.token, { stars: 5, comment: 'Neat work' });
  ok('review: saved, rating 5 (1)', r1.s === 201 && r1.j.rating.ratingAvg === 5 && r1.j.rating.ratingCount === 1, r1.j);
  ok('review: twice -> 409', (await call('POST', `/api/bookings/${B1}/review`, e.j.token, { stars: 1 })).s === 409);
  ok('bookings list shows my stars', (await call('GET', '/api/bookings/mine', e.j.token)).j.bookings[0].reviewStars === 5);

  // two more completed jobs with 4 and 3 stars -> average 4
  for (const [t, st] of [['Second job', 4], ['Third job', 3]]) {
    const J = await mkJob(t); await call('POST', `/api/jobs/${J}/hire`, e.j.token, { workerId: wid });
    const B = (await call('GET', '/api/bookings/mine', w.j.token)).j.bookings.find((b) => b.job.title === t).id;
    for (const a of ['respond', 'start', 'arrived', 'complete']) await call('PATCH', `/api/bookings/${B}/${a}`, w.j.token, a === 'respond' ? { action: 'accept' } : undefined);
    await call('POST', `/api/bookings/${B}/review`, e.j.token, { stars: st });
  }
  const stats = (await call('GET', '/api/worker/stats', w.j.token)).j;
  ok('worker stats: 3 jobs, earnings 2100, average 4', stats.jobsDone === 3 && stats.earnings === 2100 && stats.ratingAvg === 4 && stats.ratingCount === 3, stats);
  const wr = (await call('GET', '/api/worker/reviews', w.j.token)).j.reviews;
  ok('worker sees 3 reviews with employer and job names', wr.length === 3 && wr[2].employerName === 'Meena Hardware' && wr[2].comment === 'Neat work' && wr[2].jobTitle === 'Wire a shop', wr);
  ok('employer cannot read worker reviews (403)', (await call('GET', '/api/worker/reviews', e.j.token)).s === 403);
  const m = (await call('GET', `/api/jobs/${await mkJob('Match check')}/matches`, e.j.token)).j.matches[0];
  ok('matching uses the new rating', m.ratingAvg === 4 && m.ratingCount === 3 && m.breakdown.rating === 8, m);

  // notifications
  const nl = (await call('GET', '/api/notifications', w.j.token)).j;
  ok('stored notifications with unread count', nl.notifications.length >= 4 && nl.unread === nl.notifications.length, nl.unread);
  ok('notification has type and data (not a sentence)', nl.notifications.some((n) => n.type === 'review_new' && n.data.stars === 3));
  const en = (await call('GET', '/api/notifications', e.j.token)).j.notifications.map((n) => n.type);
  ok('employer got accepted, journey, arrived, completed', ['offer_accepted', 'journey_started', 'arrived', 'completed'].every((t) => en.includes(t)), en);
  const one = nl.notifications[0]._id;
  ok('mark one read', (await call('PATCH', `/api/notifications/${one}/read`, w.j.token)).j.notification.read === true);
  ok("cannot read someone else's notification (404)", (await call('PATCH', `/api/notifications/${one}/read`, e.j.token)).s === 404);
  ok('mark all read', (await call('POST', '/api/notifications/read-all', w.j.token)).j.unread === 0 && (await call('GET', '/api/notifications', w.j.token)).j.unread === 0);
  ok('notifications need login (401)', (await call('GET', '/api/notifications')).s === 401);
  // lost-offer and cancelled-offer notifications
  const w2 = await reg('Second Worker', '9000000404', 'worker');
  await call('PUT', '/api/worker/me', w2.j.token, { skills: ['Electrician'], experienceYears: 1, dailyWage: 650, area: 'Navbag' });
  await call('PATCH', '/api/worker/location', w2.j.token, { lat: 16.84, lng: 75.72 }); await call('PATCH', '/api/worker/availability', w2.j.token, { available: true });
  const w2id = (await call('GET', '/api/auth/me', w2.j.token)).j.user.id;
  const J4 = await mkJob('Contested job');
  await call('POST', `/api/jobs/${J4}/hire`, e.j.token, { workerId: wid }); await call('POST', `/api/jobs/${J4}/hire`, e.j.token, { workerId: w2id });
  const B4 = (await call('GET', '/api/bookings/mine', w.j.token)).j.bookings.find((b) => b.job.title === 'Contested job').id;
  await call('PATCH', `/api/bookings/${B4}/respond`, w.j.token, { action: 'accept' });
  ok('losing worker is told the job went elsewhere', (await call('GET', '/api/notifications', w2.j.token)).j.notifications.some((n) => n.type === 'offer_lost' && n.data.title === 'Contested job'));
  const J5 = await mkJob('Closed job'); await call('POST', `/api/jobs/${J5}/hire`, e.j.token, { workerId: w2id }); await call('PATCH', `/api/jobs/${J5}/close`, e.j.token);
  ok('closing a job tells pending workers', (await call('GET', '/api/notifications', w2.j.token)).j.notifications.some((n) => n.type === 'offer_cancelled' && n.data.title === 'Closed job'));

  // language
  ok('language: invalid rejected', (await call('PATCH', '/api/auth/language', w.j.token, { language: 'fr' })).s === 400);
  ok('language: saved to account', (await call('PATCH', '/api/auth/language', w.j.token, { language: 'kn' })).j.user.language === 'kn' && (await call('GET', '/api/auth/me', w.j.token)).j.user.language === 'kn');

  // admin
  await users.insertOne({ name: 'Admin', phone: '9888888801', role: 'admin', isActive: true, language: 'en', passwordHash: require('bcryptjs').hashSync('AdminPass1', 10), createdAt: new Date(), updatedAt: new Date() });
  const ad = await call('POST', '/api/auth/login', null, { phone: '9888888801', password: 'AdminPass1' });
  for (const [p, t] of [['/api/admin/stats', w.j.token], ['/api/admin/workers', e.j.token], ['/api/admin/jobs', w.j.token], ['/api/admin/users', e.j.token]]) ok(`admin route ${p} blocked for non-admin`, (await call('GET', p, t)).s === 403);
  ok('admin route needs login', (await call('GET', '/api/admin/stats')).s === 401);
  const st = (await call('GET', '/api/admin/stats', ad.j.token)).j;
  ok('stats: users, jobs, bookings, demand, reviews', st.users.worker === 2 && st.users.employer === 2 && st.users.admin === 1 && st.jobs.completed === 3 && st.bookings.completed === 3 && st.demand.Electrician === 6 && st.reviews.count === 3 && st.reviews.average === 4 && st.workersAvailable === 2, st);
  const aw = (await call('GET', '/api/admin/workers', ad.j.token)).j.workers;
  ok('admin lists workers with rating and status', aw.length === 2 && aw.find((x) => x.name === 'Ravi Kumar').ratingAvg === 4 && aw.every((x) => x.verified === false), aw);
  ok('admin search by name', (await call('GET', '/api/admin/workers?q=second', ad.j.token)).j.workers.length === 1);
  ok('verify: bad body 400', (await call('PATCH', `/api/admin/workers/${wid}/verify`, ad.j.token, { verified: 'yes' })).s === 400);
  ok('verify: unknown worker 404', (await call('PATCH', '/api/admin/workers/000000000000000000000000/verify', ad.j.token, { verified: false })).s === 404);
  ok('admin cannot give the badge without reviewing an ID (400)', (await call('PATCH', `/api/admin/workers/${wid}/verify`, ad.j.token, { verified: true })).s === 400);
  await mongoose.connection.collection('workerprofiles').updateOne({ user: new mongoose.Types.ObjectId(wid) }, { $set: { verified: true } }); // the real ID flow is tested in phase9.js
  ok('matches now show verified', (await call('GET', `/api/jobs/${J5}/matches`, e.j.token)).j.matches.find((x) => x.name === 'Ravi Kumar')?.verified === true);
  ok('admin lists employers only', (await call('GET', '/api/admin/users?role=employer', ad.j.token)).j.users.every((u) => u.role === 'employer'));
  const aj = (await call('GET', '/api/admin/jobs', ad.j.token)).j.jobs;
  ok('admin jobs list with employer and offer counts', aj.length >= 5 && aj.find((x) => x.title === 'Contested job').offers === 2 && aj[0].employerName, aj.length);
  const adminId = ad.j.user.id;
  ok('admin cannot be blocked', (await call('PATCH', `/api/admin/users/${adminId}/active`, ad.j.token, { active: false })).s === 400);
  // blocking a worker with a pending offer
  const J6 = await mkJob('Pending for blocked'); await call('POST', `/api/jobs/${J6}/hire`, e.j.token, { workerId: w2id });
  ok('admin blocks worker', (await call('PATCH', `/api/admin/users/${w2id}/active`, ad.j.token, { active: false })).j.user.active === false);
  ok('blocked worker cannot use the API (401)', (await call('GET', '/api/auth/me', w2.j.token)).s === 401);
  ok('blocked worker cannot log in (403)', (await call('POST', '/api/auth/login', null, { phone: '9000000404', password: 'secret1' })).s === 403);
  ok("blocked worker's pending offer was cancelled and hidden from matching", (await call('GET', `/api/jobs/${J6}/matches`, e.j.token)).j.matches.every((x) => x.name !== 'Second Worker'));
  ok('admin unblocks worker', (await call('PATCH', `/api/admin/users/${w2id}/active`, ad.j.token, { active: true })).j.user.active === true && (await call('GET', '/api/auth/me', w2.j.token)).s === 200);
  // blocking an employer closes their open jobs
  const e3 = await reg('Bad Employer', '9000000405', 'employer'); const e3id = (await call('GET', '/api/auth/me', e3.j.token)).j.user.id;
  await call('POST', '/api/jobs', e3.j.token, { title: 'Spam job', skill: 'Painter', dailyWage: 500, workDate: day(), address: 'Somewhere', lat: 16.8, lng: 75.7 });
  await call('PATCH', `/api/admin/users/${e3id}/active`, ad.j.token, { active: false });
  ok("blocking an employer closes their open jobs", (await call('GET', '/api/admin/jobs', ad.j.token)).j.jobs.find((x) => x.title === 'Spam job').status === 'closed');

  sock.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('TEST CRASH', err); process.exit(2); });
