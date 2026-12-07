// Photos, ID verification, trust badges and payments.
const mongoose = require('mongoose');
const sharp = require('sharp');
const API = process.env.TEST_API || 'http://localhost:5055';
const MONGO = process.env.TEST_MONGO || 'mongodb://127.0.0.1:27017/kaam_test';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
async function call(method, path, token, body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch (e) { /* not json */ }
  return { s: res.status, j: json };
}
const raw = (path, token) => fetch(API + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
const reg = (name, phone, role) => call('POST', '/api/auth/register', null, { name, phone, password: 'secret1', role });
const day = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const jpeg = async (w = 800, h = 600, color = '#1a7f54') => 'data:image/jpeg;base64,' + (await sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer()).toString('base64');
const up = (token, kind, data) => call('POST', '/api/images', token, { kind, data });

(async () => {
  await mongoose.connect(MONGO);
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});
  const db = mongoose.connection; const oid = (x) => new mongoose.Types.ObjectId(x);

  const w1 = await reg('Ravi Kumar', '9000000501', 'worker'), w2 = await reg('Second Worker', '9000000502', 'worker');
  const e1 = await reg('Meena Hardware', '9000000503', 'employer'), e2 = await reg('Other Boss', '9000000504', 'employer');
  await db.collection('users').insertOne({ name: 'Admin', phone: '9888888802', role: 'admin', isActive: true, language: 'en', passwordHash: require('bcryptjs').hashSync('AdminPass1', 10), createdAt: new Date(), updatedAt: new Date() });
  const ad = await call('POST', '/api/auth/login', null, { phone: '9888888802', password: 'AdminPass1' });
  const T = { w1: w1.j.token, w2: w2.j.token, e1: e1.j.token, e2: e2.j.token, ad: ad.j.token };
  const ids = { w1: w1.j.user.id, w2: w2.j.user.id, e1: e1.j.user.id };
  for (const [t, area] of [[T.w1, 'Navbag'], [T.w2, 'Station Road']]) {
    await call('PUT', '/api/worker/me', t, { skills: ['Electrician'], experienceYears: 3, dailyWage: 700, area });
    await call('PATCH', '/api/worker/location', t, { lat: 16.84, lng: 75.71 }); await call('PATCH', '/api/worker/availability', t, { available: true });
  }

  // ---------------- photos ----------------
  const big = await up(T.w1, 'avatar', await jpeg(2000, 1500));
  ok('avatar upload ok', big.s === 201 && big.j.image.kind === 'avatar', big.j);
  ok('avatar saved on the user', (await call('GET', '/api/auth/me', T.w1)).j.user.photo === big.j.image.id);
  const pub = await raw('/api/images/' + big.j.image.id);
  const buf = Buffer.from(await pub.arrayBuffer()); const meta = await sharp(buf).metadata();
  ok('avatar is public, a JPEG, and shrunk to 600 px', pub.status === 200 && pub.headers.get('content-type') === 'image/jpeg' && meta.width === 600 && /immutable/.test(pub.headers.get('cache-control')), [pub.status, meta.width]);
  ok('image CORP header allows other websites', pub.headers.get('cross-origin-resource-policy') === 'cross-origin', pub.headers.get('cross-origin-resource-policy'));
  const second = await up(T.w1, 'avatar', await jpeg(300, 300, '#c00'));
  ok('new avatar replaces the old one', second.s === 201 && (await raw('/api/images/' + big.j.image.id)).status === 404 && (await call('GET', '/api/auth/me', T.w1)).j.user.photo === second.j.image.id);
  const withExif = 'data:image/jpeg;base64,' + (await sharp({ create: { width: 200, height: 200, channels: 3, background: '#00f' } }).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'secret-owner' } } }).toBuffer()).toString('base64');
  const ex = await up(T.e1, 'avatar', withExif); const exOut = Buffer.from(await (await raw('/api/images/' + ex.j.image.id)).arrayBuffer());
  ok('hidden EXIF data is removed', !exOut.includes(Buffer.from('secret-owner')) && !(await sharp(exOut).metadata()).exif);
  ok('upload: needs login (401)', (await call('POST', '/api/images', null, { kind: 'avatar', data: await jpeg() })).s === 401);
  ok('upload: unknown kind 400', (await up(T.w1, 'banner', await jpeg())).s === 400);
  ok('upload: not an image data URL 400', (await up(T.w1, 'avatar', 'hello')).s === 400);
  ok('upload: gif/svg type refused 400', (await up(T.w1, 'avatar', 'data:image/gif;base64,R0lGODlhAQABAAAAACw=')).s === 400);
  ok('upload: text disguised as JPEG refused 400', (await up(T.w1, 'avatar', 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>'.repeat(20)).toString('base64'))).s === 400);
  ok('upload: over 6 MB refused 413', (await up(T.w1, 'avatar', 'data:image/jpeg;base64,' + Buffer.alloc(6.4 * 1024 * 1024, 7).toString('base64'))).s === 413);
  ok('employer cannot upload an ID photo (403)', (await up(T.e1, 'id_doc', await jpeg())).s === 403);
  ok('worker cannot upload a job photo (403)', (await up(T.w1, 'job', await jpeg())).s === 403);
  ok('delete: someone else cannot (404)', (await call('DELETE', '/api/images/' + second.j.image.id, T.w2)).s === 404);
  const tmp = await up(T.w2, 'avatar', await jpeg(100, 100));
  ok('delete own avatar clears the profile photo', (await call('DELETE', '/api/images/' + tmp.j.image.id, T.w2)).s === 200 && (await call('GET', '/api/auth/me', T.w2)).j.user.photo === null);
  ok('bad photo id 404', (await raw('/api/images/zzz')).status === 404);

  // job photo
  const jp = await up(T.e1, 'job', await jpeg(900, 700, '#888'));
  const mkJob = async (extra = {}) => call('POST', '/api/jobs', T.e1, { title: 'Wire a shop', skill: 'Electrician', dailyWage: 700, workDate: day(), address: 'Gandhi Chowk', lat: 16.83, lng: 75.71, ...extra });
  ok("job with someone else's photo refused 400", (await call('POST', '/api/jobs', T.e2, { title: 'Wire a shop', skill: 'Electrician', dailyWage: 700, workDate: day(), address: 'Gandhi Chowk', lat: 16.83, lng: 75.71, photo: jp.j.image.id })).s === 400);
  const jobA = await mkJob({ photo: jp.j.image.id });
  ok('job saved with its photo', jobA.s === 201 && jobA.j.job.photo === jp.j.image.id, jobA.j);
  const m0 = (await call('GET', `/api/jobs/${jobA.j.job._id}/matches`, T.e1)).j.matches;
  ok('matches carry the worker photo and trust level', m0.find((x) => x.name === 'Ravi Kumar').photo === second.j.image.id && m0.every((x) => x.trust === 'basic'), m0.map((x) => [x.name, x.trust]));

  // ---------------- ID verification ----------------
  const docImg = async (t) => (await up(t, 'id_doc', await jpeg(1200, 800, '#ddd'))).j.image.id;
  const selfie = async (t) => (await up(t, 'selfie', await jpeg(800, 800, '#bbb'))).j.image.id;
  const priv = await docImg(T.w1);
  ok('ID photo: not visible without login (401)', (await raw('/api/images/' + priv)).status === 401);
  ok('ID photo: other worker cannot see it (403)', (await raw('/api/images/' + priv, T.w2)).status === 403);
  ok('ID photo: owner and admin can see it', (await raw('/api/images/' + priv, T.w1)).status === 200 && (await raw('/api/images/' + priv, T.ad)).status === 200);
  ok('ID photo cannot be deleted through the public delete route (403)', (await call('DELETE', '/api/images/' + priv, T.w1)).s === 403);
  const sf = await selfie(T.w1);
  const sub = (t, o = {}) => call('POST', '/api/verification', t, { docType: 'voter_id', idNumber: 'ABC1234567', docImage: priv, selfieImage: sf, consent: true, ...o });
  ok('verify: no consent 400', (await sub(T.w1, { consent: false })).s === 400);
  ok('verify: bad voter id 400', (await sub(T.w1, { idNumber: '12345' })).s === 400);
  ok('verify: full Aadhaar refused, only last 4 allowed', (await sub(T.w1, { docType: 'aadhaar_masked', idNumber: '123412341234' })).s === 400);
  ok('verify: unknown document type 400', (await sub(T.w1, { docType: 'pan' })).s === 400);
  ok('verify: missing photos 400', (await sub(T.w1, { docImage: null })).s === 400);
  ok("verify: someone else's photos refused 400", (await sub(T.w2)).s === 400);
  ok('verify: employer cannot (403)', (await sub(T.e1)).s === 403);
  const s1 = await sub(T.w1);
  ok('verify: submitted, now pending', s1.s === 201 && s1.j.verification.status === 'pending' && s1.j.verification.idLast4 === '4567', s1.j);
  ok('verify: second submit while pending 409', (await sub(T.w1)).s === 409);
  ok('verify: cannot upload a new ID photo while pending (409)', (await up(T.w1, 'id_doc', await jpeg())).s === 409);
  const stored = await db.collection('idverifications').findOne({});
  ok('the full ID number is NOT stored anywhere', !JSON.stringify(stored).includes('ABC1234567') && stored.idLast4 === '4567' && /^[0-9a-f]{64}$/.test(stored.idHash), stored);
  ok('admin routes closed to workers (403)', (await call('GET', '/api/admin/verifications', T.w1)).s === 403);
  const q = (await call('GET', '/api/admin/verifications', T.ad)).j.verifications;
  ok('admin queue shows the check with last 4 and photo ids', q.length === 1 && q[0].name === 'Ravi Kumar' && q[0].docType === 'voter_id' && q[0].docImage === priv && q[0].selfieImage === sf && q[0].duplicate === false, q);
  ok('admin can open both private photos', (await raw('/api/images/' + q[0].docImage, T.ad)).status === 200 && (await raw('/api/images/' + q[0].selfieImage, T.ad)).status === 200);
  const VID = q[0].id;
  ok('reject without a reason 400', (await call('PATCH', `/api/admin/verifications/${VID}`, T.ad, { action: 'reject' })).s === 400);
  ok('bad action 400', (await call('PATCH', `/api/admin/verifications/${VID}`, T.ad, { action: 'maybe' })).s === 400);
  const rej = await call('PATCH', `/api/admin/verifications/${VID}`, T.ad, { action: 'reject', reason: 'Photo is blurry' });
  ok('reject works', rej.j.verification?.status === 'rejected', rej.j);
  ok('photos are deleted after the decision', (await raw('/api/images/' + priv, T.ad)).status === 404 && (await raw('/api/images/' + sf, T.ad)).status === 404);
  ok('decided twice 409', (await call('PATCH', `/api/admin/verifications/${VID}`, T.ad, { action: 'approve' })).s === 409);
  const my = (await call('GET', '/api/verification/me', T.w1)).j.verification;
  ok('worker sees the rejection reason', my.status === 'rejected' && my.rejectReason === 'Photo is blurry', my);
  ok('worker got an id_rejected alert with the reason', (await call('GET', '/api/notifications', T.w1)).j.notifications.some((n) => n.type === 'id_rejected' && n.data.reason === 'Photo is blurry'));
  const doc2 = await docImg(T.w1), sf2 = await selfie(T.w1);
  const re = await sub(T.w1, { docImage: doc2, selfieImage: sf2 });
  ok('resubmit after rejection (attempt 2)', re.s === 201 && re.j.verification.attempts === 2, re.j);
  // same ID on another account
  const docB = await docImg(T.w2), sfB = await selfie(T.w2);
  await sub(T.w2, { docImage: docB, selfieImage: sfB });
  const q2 = (await call('GET', '/api/admin/verifications', T.ad)).j.verifications;
  ok('admin is warned that the same ID is used on two accounts', q2.length === 2 && q2.every((x) => x.duplicate === true), q2.map((x) => x.duplicate));
  const approve = await call('PATCH', `/api/admin/verifications/${VID}`, T.ad, { action: 'approve' });
  ok('approve works for the first account', approve.j.verification?.status === 'approved', approve.j);
  const VID2 = q2.find((x) => x.name === 'Second Worker').id;
  const blockedDup = await call('PATCH', `/api/admin/verifications/${VID2}`, T.ad, { action: 'approve' });
  ok('approving the same ID on a second account is blocked (409)', blockedDup.s === 409, blockedDup.j);
  await call('PATCH', `/api/admin/verifications/${VID2}`, T.ad, { action: 'reject', reason: 'This ID belongs to another account' });
  ok('approved worker is verified and got an alert', (await call('GET', '/api/worker/me', T.w1)).j.profile.verified === true && (await call('GET', '/api/notifications', T.w1)).j.notifications.some((n) => n.type === 'id_approved'));
  ok('approved: cannot submit again (409)', (await sub(T.w1)).s === 409);
  const m1 = (await call('GET', `/api/jobs/${jobA.j.job._id}/matches`, T.e1)).j.matches;
  ok('matches show verified badge level', m1.find((x) => x.name === 'Ravi Kumar').verified === true && m1.find((x) => x.name === 'Ravi Kumar').trust === 'verified');
  ok('history list works (approved filter)', (await call('GET', '/api/admin/verifications?status=approved', T.ad)).j.verifications.length === 1);
  // trusted level = verified + 5 jobs + 3 ratings avg >= 4
  for (let i = 0; i < 5; i++) await db.collection('bookings').insertOne({ job: new mongoose.Types.ObjectId(), employer: oid(ids.e1), worker: oid(ids.w1), wage: 700, status: 'completed', createdAt: new Date(), updatedAt: new Date() });
  await db.collection('workerprofiles').updateOne({ user: oid(ids.w1) }, { $set: { ratingAvg: 4.6, ratingCount: 5 } });
  const m2 = (await call('GET', `/api/jobs/${jobA.j.job._id}/matches`, T.e1)).j.matches;
  ok('verified + 5 jobs + good rating = trusted', m2.find((x) => x.name === 'Ravi Kumar').trust === 'trusted' && m2.find((x) => x.name === 'Ravi Kumar').jobsDone === 5, m2.find((x) => x.name === 'Ravi Kumar'));
  const rev = await call('PATCH', `/api/admin/workers/${ids.w1}/verify`, T.ad, { verified: false });
  ok('admin can remove the badge; the ID check is reopened as rejected', rev.j.profile?.verified === false && (await call('GET', '/api/verification/me', T.w1)).j.verification.status === 'rejected');
  ok('admin cannot hand out the badge directly (400)', (await call('PATCH', `/api/admin/workers/${ids.w1}/verify`, T.ad, { verified: true })).s === 400);

  // ---------------- payments ----------------
  async function completed(title, worker = 'w1') {
    const j = await mkJob({ title }); const J = j.j.job._id;
    await call('POST', `/api/jobs/${J}/hire`, T.e1, { workerId: ids[worker] });
    const B = (await call('GET', '/api/bookings/mine', T[worker])).j.bookings.find((b) => b.job.title === title).id;
    await call('PATCH', `/api/bookings/${B}/respond`, T[worker], { action: 'accept' });
    return { B, finish: async () => { for (const a of ['start', 'arrived', 'complete']) await call('PATCH', `/api/bookings/${B}/${a}`, T[worker]); } };
  }
  const c1 = await completed('Pay job 1'); 
  ok('pay before completion 409', (await call('POST', `/api/payments/${c1.B}/pay`, T.e1, { method: 'cash' })).s === 409);
  await c1.finish();
  ok('payment row appears when the job completes (unpaid)', (await call('GET', '/api/bookings/mine', T.e1)).j.bookings.find((b) => b.id === c1.B).payment?.status === 'unpaid');
  ok('worker cannot mark as paid (403)', (await call('POST', `/api/payments/${c1.B}/pay`, T.w1, { method: 'cash' })).s === 403);
  ok('other employer 404', (await call('POST', `/api/payments/${c1.B}/pay`, T.e2, { method: 'cash' })).s === 404);
  ok('bad method 400', (await call('POST', `/api/payments/${c1.B}/pay`, T.e1, { method: 'card' })).s === 400);
  ok('bad UPI reference 400', (await call('POST', `/api/payments/${c1.B}/pay`, T.e1, { method: 'upi', upiRef: 'a b' })).s === 400);
  ok('UPI id validation', (await call('PATCH', '/api/worker/upi', T.w1, { upiId: 'not an id' })).s === 400 && (await call('PATCH', '/api/worker/upi', T.w1, { upiId: 'ravi.k@okaxis' })).j.profile.upiId === 'ravi.k@okaxis');
  ok('employer sees the worker UPI id on the booking', (await call('GET', '/api/bookings/mine', T.e1)).j.bookings.find((b) => b.id === c1.B).workerUpi === 'ravi.k@okaxis');
  ok('worker cannot confirm before it is paid (409)', (await call('POST', `/api/payments/${c1.B}/confirm`, T.w1)).s === 409);
  const rq = await call('POST', `/api/payments/${c1.B}/request`, T.w1);
  ok('worker can remind the employer once', rq.s === 200 && (await call('POST', `/api/payments/${c1.B}/request`, T.w1)).s === 429);
  ok('employer got a payment_request alert', (await call('GET', '/api/notifications', T.e1)).j.notifications.some((n) => n.type === 'payment_request' && n.data.amount === 700));
  const paid = await call('POST', `/api/payments/${c1.B}/pay`, T.e1, { method: 'upi', upiRef: 'UTR123456789' });
  ok('employer marks paid by UPI with a reference', paid.j.payment?.status === 'paid' && paid.j.payment.method === 'upi' && paid.j.payment.upiRef === 'UTR123456789', paid.j);
  ok('paid twice 409', (await call('POST', `/api/payments/${c1.B}/pay`, T.e1, { method: 'cash' })).s === 409);
  ok('worker got a payment_paid alert', (await call('GET', '/api/notifications', T.w1)).j.notifications.some((n) => n.type === 'payment_paid' && n.data.method === 'upi'));
  ok('employer cannot confirm for the worker (403)', (await call('POST', `/api/payments/${c1.B}/confirm`, T.e1)).s === 403);
  ok('worker confirms received', (await call('POST', `/api/payments/${c1.B}/confirm`, T.w1)).j.payment?.status === 'confirmed');
  ok('confirm twice 409', (await call('POST', `/api/payments/${c1.B}/confirm`, T.w1)).s === 409);
  ok('employer got a payment_confirmed alert', (await call('GET', '/api/notifications', T.e1)).j.notifications.some((n) => n.type === 'payment_confirmed'));
  // dispute
  const c2 = await completed('Pay job 2'); await c2.finish();
  ok('dispute before payment 409', (await call('POST', `/api/payments/${c2.B}/dispute`, T.w1, { reason: 'not paid' })).s === 409);
  await call('POST', `/api/payments/${c2.B}/pay`, T.e1, { method: 'cash' });
  ok('dispute needs a reason 400', (await call('POST', `/api/payments/${c2.B}/dispute`, T.w1, { reason: 'x' })).s === 400);
  ok('worker disputes', (await call('POST', `/api/payments/${c2.B}/dispute`, T.w1, { reason: 'Employer says cash but I got nothing' })).j.payment?.status === 'disputed');
  ok('confirm after dispute 409', (await call('POST', `/api/payments/${c2.B}/confirm`, T.w1)).s === 409);
  ok('employer got a payment_disputed alert', (await call('GET', '/api/notifications', T.e1)).j.notifications.some((n) => n.type === 'payment_disputed'));
  const dl = (await call('GET', '/api/admin/payments?status=disputed', T.ad)).j.payments;
  ok('admin sees the disputed payment with names and reason', dl.length === 1 && dl[0].workerName === 'Ravi Kumar' && dl[0].employerName === 'Meena Hardware' && dl[0].disputeReason.includes('nothing') && dl[0].jobTitle === 'Pay job 2', dl);
  ok('payments admin route closed to employers (403)', (await call('GET', '/api/admin/payments', T.e1)).s === 403);
  ok('resolve: bad action 400', (await call('PATCH', `/api/admin/payments/${dl[0].id}/resolve`, T.ad, { action: 'x', note: 'abc' })).s === 400);
  ok('resolve: note needed 400', (await call('PATCH', `/api/admin/payments/${dl[0].id}/resolve`, T.ad, { action: 'confirm' })).s === 400);
  const rs = await call('PATCH', `/api/admin/payments/${dl[0].id}/resolve`, T.ad, { action: 'unpaid', note: 'Employer must pay again' });
  ok('admin sends it back to unpaid', rs.j.payment?.status === 'unpaid');
  ok('both sides were told', (await call('GET', '/api/notifications', T.w1)).j.notifications.some((n) => n.type === 'payment_resolved' && n.data.result === 'unpaid') && (await call('GET', '/api/notifications', T.e1)).j.notifications.some((n) => n.type === 'payment_resolved'));
  ok('resolve a payment that is not disputed 409', (await call('PATCH', `/api/admin/payments/${dl[0].id}/resolve`, T.ad, { action: 'confirm', note: 'again' })).s === 409);
  await call('POST', `/api/payments/${c2.B}/pay`, T.e1, { method: 'cash' }); await call('POST', `/api/payments/${c2.B}/confirm`, T.w1);
  // totals
  const st = (await call('GET', '/api/worker/stats', T.w1)).j;
  ok('worker stats: received 1400, waiting 0', st.receivedEarnings === 1400 && st.waitingEarnings === 0, st);
  const c3 = await completed('Pay job 3'); await c3.finish();
  ok('worker stats: unpaid job counts as waiting', (await call('GET', '/api/worker/stats', T.w1)).j.waitingEarnings === 700);
  const as = (await call('GET', '/api/admin/stats', T.ad)).j;
  ok('admin stats include payments and pending ID checks', as.payments.confirmedAmount === 1400 && as.payments.waitingAmount === 700 && as.payments.disputed === 0 && typeof as.pendingIdChecks === 'number', as.payments);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('TEST CRASH', err); process.exit(2); });
