// End-to-end API test. Needs a running server and a database.
// Usage:  TEST_API=http://localhost:5055 TEST_MONGO=mongodb://127.0.0.1:27017/kaam_test node test/e2e.js
const mongoose = require('mongoose');
const API = process.env.TEST_API || 'http://localhost:5055';
const MONGO = process.env.TEST_MONGO || 'mongodb://127.0.0.1:27017/kaam_test';
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  -> ' + JSON.stringify(extra))); };

async function call(method, path, token, body, raw) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch (e) { /* empty */ }
  return { s: res.status, j: json };
}
const future = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const reg = (name, phone, role) => call('POST', '/api/auth/register', null, { name, phone, password: 'secret1', role });

(async () => {
  await mongoose.connect(MONGO);
  // Empty the collections but keep their indexes (the server created them when it started)
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});
  const U = mongoose.connection.collection('users');

  // ---------- auth ----------
  ok('register: short name 400', (await reg('A', '9000000001', 'worker')).s === 400);
  ok('register: bad phone 400', (await reg('Ravi Kumar', '12345', 'worker')).s === 400);
  ok('register: admin role blocked 400', (await reg('Ravi Kumar', '9000000001', 'admin')).s === 400);
  ok('register: name as object rejected', (await call('POST', '/api/auth/register', null, { name: { a: 1 }, phone: '9000000001', password: 'secret1', role: 'worker' })).s === 400);
  ok('register: very long password rejected', (await call('POST', '/api/auth/register', null, { name: 'Ravi Kumar', phone: '9000000001', password: 'x'.repeat(200), role: 'worker' })).s === 400);
  const w1 = await reg('Ravi Kumar', '9000000001', 'worker');
  const w2 = await reg('Far Worker', '9000000002', 'worker');
  const w3 = await reg('Plumber Pat', '9000000003', 'worker');
  const e1 = await reg('Meena Hardware', '9000000011', 'employer');
  const e2 = await reg('Other Employer', '9000000012', 'employer');
  ok('register: 5 accounts created', [w1, w2, w3, e1, e2].every((r) => r.s === 201 && r.j.token), [w1.s, w2.s, w3.s, e1.s, e2.s]);
  ok('register: no password hash leaked', !JSON.stringify(w1.j).includes('passwordHash') && !JSON.stringify(w1.j).includes('secret1'));
  ok('register: duplicate phone 409 + phone message', await (async () => { const r = await reg('Dup', '9000000001', 'worker'); return r.s === 409 && /mobile number/.test(r.j.message); })());
  ok('login: ok', (await call('POST', '/api/auth/login', null, { phone: '9000000001', password: 'secret1' })).s === 200);
  ok('login: wrong password 401', (await call('POST', '/api/auth/login', null, { phone: '9000000001', password: 'nope123' })).s === 401);
  ok('login: unknown phone 401', (await call('POST', '/api/auth/login', null, { phone: '9111111111', password: 'secret1' })).s === 401);
  ok('login: NoSQL injection object rejected', (await call('POST', '/api/auth/login', null, { phone: { $ne: '' }, password: { $ne: '' } })).s === 400);
  ok('me: ok', (await call('GET', '/api/auth/me', w1.j.token)).j.user?.phone === '9000000001');
  ok('me: bad token 401', (await call('GET', '/api/auth/me', 'abc.def.ghi')).s === 401);
  ok('malformed JSON -> 400 (not 500)', (await call('POST', '/api/auth/login', null, null, '{bad json')).s === 400);

  // ---------- worker profile ----------
  const t1 = w1.j.token, t2 = w2.j.token, t3 = w3.j.token, te1 = e1.j.token, te2 = e2.j.token;
  const me0 = await call('GET', '/api/worker/me', t1);
  ok('worker me: empty profile, not complete', me0.s === 200 && me0.j.profile.complete === false && me0.j.profile.lat === null, me0.j);
  ok('worker me: employer gets 403', (await call('GET', '/api/worker/me', te1)).s === 403);
  ok('worker put: no skills 400', (await call('PUT', '/api/worker/me', t1, { skills: [], experienceYears: 1, dailyWage: 700, area: 'X Road' })).s === 400);
  ok('worker put: bad wage 400', (await call('PUT', '/api/worker/me', t1, { skills: ['Electrician'], experienceYears: 1, dailyWage: 5, area: 'X Road' })).s === 400);
  ok('worker put: unknown skill 400', (await call('PUT', '/api/worker/me', t1, { skills: ['Pilot'], experienceYears: 1, dailyWage: 700, area: 'X Road' })).s === 400);
  const put = (t, skills, wage, area) => call('PUT', '/api/worker/me', t, { skills, experienceYears: 6, dailyWage: wage, area });
  ok('worker put: valid saves', (await put(t1, ['Electrician', 'Welder'], 700, 'Station Road')).j.profile?.dailyWage === 700);
  await put(t2, ['Electrician'], 700, 'Navbag'); await put(t3, ['Plumber'], 600, 'Solapur Road');
  ok('availability ON before location 400', (await call('PATCH', '/api/worker/availability', t1, { available: true })).s === 400);
  ok('availability: non-boolean 400', (await call('PATCH', '/api/worker/availability', t1, { available: 'yes' })).s === 400);
  ok('location: empty values rejected', (await call('PATCH', '/api/worker/location', t1, { lat: '', lng: '' })).s === 400);
  ok('location: null values rejected', (await call('PATCH', '/api/worker/location', t1, { lat: null, lng: null })).s === 400);
  ok('location: out of range rejected', (await call('PATCH', '/api/worker/location', t1, { lat: 99, lng: 75 })).s === 400);
  ok('location: ok w1 (near)', (await call('PATCH', '/api/worker/location', t1, { lat: 16.8350, lng: 75.7150 })).j.profile?.lat === 16.835);
  await call('PATCH', '/api/worker/location', t2, { lat: 17.2, lng: 76.2 }); // ~65 km away
  await call('PATCH', '/api/worker/location', t3, { lat: 16.83, lng: 75.71 });
  for (const t of [t1, t2, t3]) ok('availability ON works', (await call('PATCH', '/api/worker/availability', t, { available: true })).j.profile?.available === true);

  // ---------- jobs ----------
  const job = (o = {}) => ({ title: 'Fix fan wiring', skill: 'Electrician', dailyWage: 700, workDate: future(2), address: 'Gandhi Chowk', lat: 16.8302, lng: 75.7100, description: '', ...o });
  ok('job: worker gets 403', (await call('POST', '/api/jobs', t1, job())).s === 403);
  ok('job: past date 400', (await call('POST', '/api/jobs', te1, job({ workDate: '2020-01-01' }))).s === 400);
  ok('job: empty lat with real lng rejected', (await call('POST', '/api/jobs', te1, job({ lat: '' }))).s === 400);
  ok('job: title as object rejected', (await call('POST', '/api/jobs', te1, job({ title: { x: 1 } }))).s === 400);
  const j1 = await call('POST', '/api/jobs', te1, job());
  ok('job: created', j1.s === 201 && j1.j.job.status === 'open', j1.j);
  const J1 = j1.j.job._id;
  ok('job: mine lists it', (await call('GET', '/api/jobs/mine', te1)).j.jobs?.length === 1);
  const m = await call('GET', `/api/jobs/${J1}/matches`, te1);
  const names = (m.j.matches || []).map((x) => x.name);
  ok('matches: only electricians, nearest first, plumber excluded', m.s === 200 && names[0] === 'Ravi Kumar' && names.includes('Far Worker') && !names.includes('Plumber Pat'), names);
  ok('matches: score sane (near > far)', m.j.matches?.[0]?.score > m.j.matches?.[1]?.score && m.j.matches[0].breakdown.skill === 40, m.j.matches);
  ok('matches: other employer cannot see job', (await call('GET', `/api/jobs/${J1}/matches`, te2)).s === 404);
  ok('matches: bad id 404', (await call('GET', '/api/jobs/abc/matches', te1)).s === 404);
  const id = async (t) => (await call('GET', '/api/auth/me', t)).j.user.id;
  const [id1, id2, id3] = [await id(t1), await id(t2), await id(t3)];
  ok('hire: wrong skill worker 400', (await call('POST', `/api/jobs/${J1}/hire`, te1, { workerId: id3 })).s === 400);
  ok('hire: invalid id 400', (await call('POST', `/api/jobs/${J1}/hire`, te1, { workerId: 'zzz' })).s === 400);
  ok('hire: other employer 404', (await call('POST', `/api/jobs/${J1}/hire`, te2, { workerId: id1 })).s === 404);
  ok('hire w1 201', (await call('POST', `/api/jobs/${J1}/hire`, te1, { workerId: id1 })).s === 201);
  ok('hire w1 again 409', (await call('POST', `/api/jobs/${J1}/hire`, te1, { workerId: id1 })).s === 409);
  ok('hire w2 201', (await call('POST', `/api/jobs/${J1}/hire`, te1, { workerId: id2 })).s === 201);
  ok('matches: offered flag set', (await call('GET', `/api/jobs/${J1}/matches`, te1)).j.matches.every((x) => x.offered));

  // ---------- bookings ----------
  const b1 = await call('GET', '/api/bookings/mine', t1);
  ok('worker sees offer, distance, no phone yet', b1.j.bookings?.length === 1 && typeof b1.j.bookings[0].distanceKm === 'number' && b1.j.bookings[0].otherPhone === null, b1.j);
  const B1 = b1.j.bookings[0].id, B2 = (await call('GET', '/api/bookings/mine', t2)).j.bookings[0].id;
  ok('other worker cannot answer my offer', (await call('PATCH', `/api/bookings/${B1}/respond`, t3, { action: 'accept' })).s === 404);
  ok('employer cannot respond', (await call('PATCH', `/api/bookings/${B1}/respond`, te1, { action: 'accept' })).s === 403);
  ok('bad action 400', (await call('PATCH', `/api/bookings/${B1}/respond`, t1, { action: 'maybe' })).s === 400);
  const race = await Promise.all([call('PATCH', `/api/bookings/${B1}/respond`, t1, { action: 'accept' }), call('PATCH', `/api/bookings/${B2}/respond`, t2, { action: 'accept' })]);
  ok('RACE: exactly one of two simultaneous accepts wins', race.filter((r) => r.s === 200).length === 1 && race.filter((r) => r.s === 409).length === 1, race.map((r) => r.s));
  const jobs = (await call('GET', '/api/jobs/mine', te1)).j.jobs;
  ok('job is booked', jobs[0].status === 'booked', jobs[0].status);
  const eb = (await call('GET', '/api/bookings/mine', te1)).j.bookings;
  ok('employer: 1 accepted + 1 cancelled, phone shown for accepted', eb.filter((x) => x.status === 'accepted').length === 1 && eb.filter((x) => x.status === 'cancelled').length === 1 && eb.find((x) => x.status === 'accepted').otherPhone, eb);
  ok('close a booked job -> 404', (await call('PATCH', `/api/jobs/${J1}/close`, te1)).s === 404);
  ok('cancel accepted offer -> 409', (await call('PATCH', `/api/bookings/${eb.find((x) => x.status === 'accepted').id}/cancel`, te1)).s === 409);

  // reject + cancel flows, close cancels pending offers, accept vs cancel race
  const j2 = (await call('POST', '/api/jobs', te1, job({ title: 'Second job' }))).j.job._id;
  await call('POST', `/api/jobs/${j2}/hire`, te1, { workerId: id2 });
  const B3 = (await call('GET', '/api/bookings/mine', t2)).j.bookings.find((x) => x.job.title === 'Second job').id;
  ok('reject works', (await call('PATCH', `/api/bookings/${B3}/respond`, t2, { action: 'reject' })).j.booking?.status === 'rejected');
  ok('reject again -> 409', (await call('PATCH', `/api/bookings/${B3}/respond`, t2, { action: 'reject' })).s === 409);
  const j3 = (await call('POST', '/api/jobs', te1, job({ title: 'Third job' }))).j.job._id;
  await call('POST', `/api/jobs/${j3}/hire`, te1, { workerId: id2 });
  ok('close open job works', (await call('PATCH', `/api/jobs/${j3}/close`, te1)).j.job?.status === 'closed');
  const b3s = (await call('GET', '/api/bookings/mine', t2)).j.bookings.find((x) => x.job.title === 'Third job');
  ok('closing a job cancels its pending offers', b3s.status === 'cancelled', b3s.status);
  ok('hire on closed job 409', (await call('POST', `/api/jobs/${j3}/hire`, te1, { workerId: id2 })).s === 409);
  const j4 = (await call('POST', '/api/jobs', te1, job({ title: 'Fourth job' }))).j.job._id;
  await call('POST', `/api/jobs/${j4}/hire`, te1, { workerId: id2 });
  const B4 = (await call('GET', '/api/bookings/mine', t2)).j.bookings.find((x) => x.job.title === 'Fourth job').id;
  const r2 = await Promise.all([call('PATCH', `/api/bookings/${B4}/respond`, t2, { action: 'accept' }), call('PATCH', `/api/bookings/${B4}/cancel`, te1)]);
  const jobs4 = (await call('GET', '/api/jobs/mine', te1)).j.jobs.find((x) => x.title === 'Fourth job');
  const b4 = (await call('GET', '/api/bookings/mine', t2)).j.bookings.find((x) => x.job.title === 'Fourth job');
  ok('RACE: accept vs cancel leaves job and booking consistent', (b4.status === 'accepted') === (jobs4.status === 'booked'), { booking: b4.status, job: jobs4.status, r: r2.map((r) => r.s) });

  // deleted user must not crash lists
  await U.deleteOne({ phone: '9000000011' });
  ok('deleted employer does not crash worker bookings list', (await call('GET', '/api/bookings/mine', t1)).s === 200);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
