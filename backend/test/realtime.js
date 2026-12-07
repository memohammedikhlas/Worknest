// Live tracking test: Socket.io events + start / location / arrived routes.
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
const connect = (token) => new Promise((resolve) => {
  const s = io(API, { auth: { token }, transports: ['websocket'], reconnection: false });
  s.on('connect', () => resolve({ s }));
  s.on('connect_error', (e) => resolve({ error: e.message }));
});
const join = (s, id) => new Promise((r) => s.emit('join', id, r));

(async () => {
  await mongoose.connect(MONGO);
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});

  const w = await reg('Track Worker', '9000000201', 'worker'), e = await reg('Track Boss', '9000000202', 'employer'), e2 = await reg('Stranger', '9000000203', 'employer');
  await call('PUT', '/api/worker/me', w.j.token, { skills: ['Electrician'], experienceYears: 3, dailyWage: 700, area: 'Navbag' });
  await call('PATCH', '/api/worker/location', w.j.token, { lat: 16.85, lng: 75.71 });
  await call('PATCH', '/api/worker/availability', w.j.token, { available: true });
  const job = (await call('POST', '/api/jobs', e.j.token, { title: 'Wire a shop', skill: 'Electrician', dailyWage: 700, workDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), address: 'Gandhi Chowk', lat: 16.83, lng: 75.71 })).j.job;
  const wid = (await call('GET', '/api/auth/me', w.j.token)).j.user.id;
  await call('POST', `/api/jobs/${job._id}/hire`, e.j.token, { workerId: wid });
  const B = (await call('GET', '/api/bookings/mine', w.j.token)).j.bookings[0].id;

  // before accepting: cannot start / send location
  ok('start before accept -> 409', (await call('PATCH', `/api/bookings/${B}/start`, w.j.token)).s === 409);
  ok('location before start -> 409', (await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.84, lng: 75.71 })).s === 409);
  await call('PATCH', `/api/bookings/${B}/respond`, w.j.token, { action: 'accept' });

  // sockets
  ok('socket: bad token refused', (await connect('nope')).error === 'unauthorized');
  const es = (await connect(e.j.token)).s, ws = (await connect(w.j.token)).s, xs = (await connect(e2.j.token)).s;
  ok('socket: employer joins own booking', (await join(es, B)).ok === true);
  ok('socket: stranger cannot join', (await join(xs, B)).ok === false);
  ok('socket: invalid id rejected', (await join(es, 'zzz')).ok === false);
  await join(ws, B);
  const got = []; es.on('location', (p) => got.push(['location', p])); es.on('status', (p) => got.push(['status', p]));
  const stranger = []; xs.on('location', (p) => stranger.push(p)); xs.on('status', (p) => stranger.push(p));

  // permissions
  ok('employer cannot start', (await call('PATCH', `/api/bookings/${B}/start`, e.j.token)).s === 403);
  const start = await call('PATCH', `/api/bookings/${B}/start`, w.j.token);
  ok('worker starts journey -> on_the_way', start.j.booking?.status === 'on_the_way', start.j);
  ok('start twice -> 409', (await call('PATCH', `/api/bookings/${B}/start`, w.j.token)).s === 409);
  ok('employer got status event', (await sleep(200), got.some(([t, p]) => t === 'status' && p.status === 'on_the_way')), got);

  // location
  ok('location: invalid rejected', (await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: '', lng: '' })).s === 400);
  ok('location: employer cannot send', (await call('POST', `/api/bookings/${B}/location`, e.j.token, { lat: 16.84, lng: 75.71 })).s === 403);
  const l1 = await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.85, lng: 75.71 });
  ok('location accepted with distance and ETA', l1.s === 200 && l1.j.distanceKm > 2 && l1.j.etaMin >= 1 && l1.j.status === 'on_the_way', l1.j);
  ok('location sent too fast is skipped', (await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.849, lng: 75.71 })).j.skipped === true);
  await sleep(1100);
  const l2 = await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.84, lng: 75.71 });
  ok('closer position: smaller distance', l2.j.distanceKm < l1.j.distanceKm, [l1.j, l2.j]);
  await sleep(300);
  ok('employer received 2 live location events', got.filter(([t]) => t === 'location').length === 2, got.length);

  const tr = await call('GET', `/api/bookings/${B}/track`, e.j.token);
  ok('track: employer sees last position, phone and job', tr.j.booking?.position?.lat === 16.84 && tr.j.booking.otherPhone === '9000000201' && tr.j.booking.job.lat === 16.83, tr.j);
  ok('track: stranger 404', (await call('GET', `/api/bookings/${B}/track`, e2.j.token)).s === 404);
  ok('track: bad id 404', (await call('GET', '/api/bookings/abc/track', e.j.token)).s === 404);
  ok('my bookings still shows phone while on the way', (await call('GET', '/api/bookings/mine', e.j.token)).j.bookings[0].otherPhone === '9000000201');

  // arrival by distance
  await sleep(1100);
  const l3 = await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.8305, lng: 75.7101 });
  ok('within 150 m -> arrived automatically', l3.j.status === 'arrived' && l3.j.etaMin === 0, l3.j);
  await sleep(300);
  ok('employer got arrived location event', got.some(([t, p]) => t === 'location' && p.status === 'arrived'), got.map((g) => g[1].status));
  ok('location after arrival -> 409', (await call('POST', `/api/bookings/${B}/location`, w.j.token, { lat: 16.8305, lng: 75.7101 })).s === 409);
  ok('arrived twice -> 409', (await call('PATCH', `/api/bookings/${B}/arrived`, w.j.token)).s === 409);
  ok('stranger socket received nothing', stranger.length === 0, stranger);
  const prof = (await call('GET', '/api/worker/me', w.j.token)).j.profile;
  ok('worker profile location followed the live updates', prof.lat === 16.8305, prof.lat);

  // manual arrival on a second booking
  const job2 = (await call('POST', '/api/jobs', e.j.token, { title: 'Second', skill: 'Electrician', dailyWage: 700, workDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), address: 'Athani Road', lat: 16.9, lng: 75.8 })).j.job;
  await call('POST', `/api/jobs/${job2._id}/hire`, e.j.token, { workerId: wid });
  const B2 = (await call('GET', '/api/bookings/mine', w.j.token)).j.bookings.find((b) => b.job.title === 'Second').id;
  await call('PATCH', `/api/bookings/${B2}/respond`, w.j.token, { action: 'accept' });
  ok('arrived before start -> 409', (await call('PATCH', `/api/bookings/${B2}/arrived`, w.j.token)).s === 409);
  await call('PATCH', `/api/bookings/${B2}/start`, w.j.token);
  ok('manual "I have arrived" works', (await call('PATCH', `/api/bookings/${B2}/arrived`, w.j.token)).j.booking?.status === 'arrived');

  [es, ws, xs].forEach((s) => s.close());
  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('TEST CRASH', err); process.exit(2); });
