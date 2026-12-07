// Edge-case tests: admin seed, disabled users, concurrency, CORS, proxy header, big body.
const mongoose = require('mongoose');
const { execFileSync } = require('child_process');
const API = process.env.TEST_API || 'http://localhost:5055';
const MONGO = process.env.TEST_MONGO || 'mongodb://127.0.0.1:27017/kaam_test';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
async function call(method, path, token, body, headers = {}) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch (e) { /* empty */ }
  return { s: res.status, j: json, h: res.headers };
}
const reg = (name, phone, role) => call('POST', '/api/auth/register', null, { name, phone, password: 'secret1', role });

(async () => {
  await mongoose.connect(MONGO);
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});
  const users = mongoose.connection.collection('users');

  // admin seed (run twice: second run must not duplicate)
  const env = { ...process.env, MONGODB_URI: MONGO, ADMIN_PHONE: '9888888888', ADMIN_PASSWORD: 'AdminPass1', ADMIN_NAME: 'Boss' };
  const out1 = execFileSync('node', ['scripts/seedAdmin.js'], { env }).toString();
  const out2 = execFileSync('node', ['scripts/seedAdmin.js'], { env }).toString();
  ok('seed admin: created then not duplicated', /Admin created/.test(out1) && /Nothing changed/.test(out2) && (await users.countDocuments({ phone: '9888888888' })) === 1, [out1, out2]);
  const adm = await call('POST', '/api/auth/login', null, { phone: '9888888888', password: 'AdminPass1' });
  ok('admin can log in with role admin', adm.s === 200 && adm.j.user.role === 'admin', adm.j);
  ok('admin blocked from worker routes (403)', (await call('GET', '/api/worker/me', adm.j.token)).s === 403);
  ok('admin blocked from employer routes (403)', (await call('GET', '/api/jobs/mine', adm.j.token)).s === 403);
  ok('admin blocked from bookings list (403)', (await call('GET', '/api/bookings/mine', adm.j.token)).s === 403);

  // unicode names
  ok('register with Hindi name', (await reg('रवि कुमार', '9000000101', 'worker')).s === 201);
  ok('register with Kannada name', (await reg('ರವಿ ಕುಮಾರ್', '9000000102', 'employer')).s === 201);

  // simultaneous duplicate registration
  const dup = await Promise.all([reg('Same Phone', '9000000103', 'worker'), reg('Same Phone', '9000000103', 'worker'), reg('Same Phone', '9000000103', 'worker')]);
  ok('3 simultaneous registers: exactly one 201, others 409', dup.filter((r) => r.s === 201).length === 1 && dup.filter((r) => r.s === 409).length === 2, dup.map((r) => r.s));
  ok('only one user row exists for that phone', (await users.countDocuments({ phone: '9000000103' })) === 1);

  // simultaneous first profile load must not crash
  const w = await reg('Race Worker', '9000000104', 'worker');
  const loads = await Promise.all([1, 2, 3, 4].map(() => call('GET', '/api/worker/me', w.j.token)));
  ok('4 simultaneous first /worker/me all 200, one profile', loads.every((r) => r.s === 200) && (await mongoose.connection.collection('workerprofiles').countDocuments({})) === 1, loads.map((r) => r.s));

  // disabled / deleted account
  await users.updateOne({ phone: '9000000104' }, { $set: { isActive: false } });
  ok('disabled user: old token rejected 401', (await call('GET', '/api/auth/me', w.j.token)).s === 401);
  ok('disabled user: login 403', (await call('POST', '/api/auth/login', null, { phone: '9000000104', password: 'secret1' })).s === 403);
  await users.deleteOne({ phone: '9000000104' });
  ok('deleted user: token rejected 401', (await call('GET', '/api/auth/me', w.j.token)).s === 401);

  // matches: inactive / unavailable / no-location workers are excluded
  const mk = async (name, phone, lat) => { const r = await reg(name, phone, 'worker'); await call('PUT', '/api/worker/me', r.j.token, { skills: ['Painter'], experienceYears: 2, dailyWage: 600, area: 'Navbag' }); if (lat !== null) await call('PATCH', '/api/worker/location', r.j.token, { lat, lng: 75.71 }); return r; };
  const good = await mk('Good Painter', '9000000111', 16.83), noLoc = await mk('No Loc', '9000000112', null), off = await mk('Off Painter', '9000000113', 16.83), blocked = await mk('Blocked Painter', '9000000114', 16.83);
  for (const r of [good, off, blocked]) await call('PATCH', '/api/worker/availability', r.j.token, { available: true });
  ok('availability ON without location rejected', (await call('PATCH', '/api/worker/availability', noLoc.j.token, { available: true })).s === 400);
  await call('PATCH', '/api/worker/availability', off.j.token, { available: false });
  await users.updateOne({ phone: '9000000114' }, { $set: { isActive: false } });
  const emp = await reg('Painter Boss', '9000000115', 'employer');
  const job = (await call('POST', '/api/jobs', emp.j.token, { title: 'Paint 2 rooms', skill: 'Painter', dailyWage: 600, workDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), address: 'Navbag', lat: 16.83, lng: 75.71 })).j.job;
  const names = ((await call('GET', `/api/jobs/${job._id}/matches`, emp.j.token)).j.matches || []).map((m) => m.name);
  ok('matches only include the good worker', names.length === 1 && names[0] === 'Good Painter', names);
  const bid = (await call('GET', '/api/auth/me', blocked.j.token)).s;
  ok('blocked worker cannot be hired (400)', (await call('POST', `/api/jobs/${job._id}/hire`, emp.j.token, { workerId: (await mongoose.connection.collection('users').findOne({ phone: '9000000114' }))._id.toString() })).s === 400, bid);

  // transport-level checks
  const big = await call('POST', '/api/auth/login', null, { phone: '9000000111', password: 'x'.repeat(200000) });
  ok('oversized body -> 413', big.s === 413, big.s);
  ok('unknown route -> JSON 404', (await call('GET', '/api/nope')).s === 404);
  const xf = await call('POST', '/api/auth/login', null, { phone: '9000000111', password: 'secret1' }, { 'X-Forwarded-For': '203.0.113.7' });
  ok('request behind a proxy header works', xf.s === 200, xf.s);
  const pre = await fetch(API + '/api/auth/login', { method: 'OPTIONS', headers: { Origin: 'https://myapp.netlify.app', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization' } });
  ok('CORS preflight allowed', pre.status === 204 && !!pre.headers.get('access-control-allow-origin'), [pre.status, pre.headers.get('access-control-allow-origin')]);
  ok('security headers present (helmet)', !!(await fetch(API + '/')).headers.get('x-content-type-options'));

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(2); });
