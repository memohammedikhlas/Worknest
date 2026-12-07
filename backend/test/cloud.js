// Cloudinary photo storage and Razorpay online payments, checked against pretend servers (see mockServers.js).
// TEST_API = server started WITH Cloudinary + Razorpay settings, TEST_API_OFF = a server started WITHOUT them.
const mongoose = require('mongoose');
const crypto = require('crypto');
const sharp = require('sharp');
const API = process.env.TEST_API || 'http://localhost:5056';
const API_OFF = process.env.TEST_API_OFF || 'http://localhost:5057';
const MONGO = process.env.TEST_MONGO || 'mongodb://127.0.0.1:27017/kaam_cloud';
const SECRET = 'cloud_secret', RZP_SECRET = 'rzp_test_secret', WH_SECRET = 'whsec_test';
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  -> ' + JSON.stringify(x))); };
async function call(method, path, token, body, base = API) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = {}; try { json = await res.json(); } catch (e) { /* not json */ }
  return { s: res.status, j: json };
}
const mock = async (port) => (await fetch(`${port === 5101 ? 'https' : 'http'}://127.0.0.1:${port}/__state`)).json();
const reg = (name, phone, role, base) => call('POST', '/api/auth/register', null, { name, phone, password: 'secret1', role }, base);
const day = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const jpeg = async (w = 800, h = 600, c = '#1a7f54') => 'data:image/jpeg;base64,' + (await sharp({ create: { width: w, height: h, channels: 3, background: c } }).jpeg().toBuffer()).toString('base64');
const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const nogo = (path, token) => fetch(API + path, { redirect: 'manual', headers: token ? { Authorization: 'Bearer ' + token } : {} });

(async () => {
  await mongoose.connect(MONGO);
  for (const c of await mongoose.connection.db.listCollections().toArray()) await mongoose.connection.collection(c.name).deleteMany({});
  const db = mongoose.connection;
  const w = await reg('Ravi Kumar', '9000000601', 'worker'), e = await reg('Meena Hardware', '9000000602', 'employer'), e2 = await reg('Other Boss', '9000000603', 'employer');
  await db.collection('users').insertOne({ name: 'Admin', phone: '9888888803', role: 'admin', isActive: true, language: 'en', passwordHash: require('bcryptjs').hashSync('AdminPass1', 10), createdAt: new Date(), updatedAt: new Date() });
  const ad = await call('POST', '/api/auth/login', null, { phone: '9888888803', password: 'AdminPass1' });
  const T = { w: w.j.token, e: e.j.token, e2: e2.j.token, ad: ad.j.token }; const wid = w.j.user.id;
  await call('PUT', '/api/worker/me', T.w, { skills: ['Electrician'], experienceYears: 3, dailyWage: 700, area: 'Navbag' });
  await call('PATCH', '/api/worker/location', T.w, { lat: 16.84, lng: 75.71 }); await call('PATCH', '/api/worker/availability', T.w, { available: true });
  const up = (token, kind, data) => call('POST', '/api/images', token, { kind, data });

  // ---------------- Cloudinary ----------------
  const a1 = await up(T.w, 'avatar', await jpeg(2000, 1500));
  ok('avatar uploaded', a1.s === 201, a1.j);
  const img1 = await db.collection('images').findOne({ _id: new mongoose.Types.ObjectId(a1.j.image.id) });
  ok('database keeps only a reference (no picture bytes)', img1.provider === 'cloudinary' && !img1.data && /^worknest\/avatar\//.test(img1.publicId) && /^https:\/\/127\.0\.0\.1:5101\/demo\/image\/upload\//.test(img1.url), img1);
  let st = await mock(5101); const up1 = st.uploads[0];
  ok('Cloudinary received a signed public upload in folder worknest/avatar', st.uploads.length === 1 && up1.type === 'upload' && up1.folder === 'worknest/avatar', st.uploads);
  const stored = await (await fetch(img1.url)).arrayBuffer();
  const meta = await sharp(Buffer.from(stored)).metadata();
  ok('the stored picture is shrunk to 600 px and is a JPEG', meta.width === 600 && meta.format === 'jpeg', meta);
  const r1 = await nogo('/api/images/' + a1.j.image.id);
  ok('public avatar link redirects to Cloudinary and can be cached', r1.status === 302 && r1.headers.get('location') === img1.url && /public/.test(r1.headers.get('cache-control')), [r1.status, r1.headers.get('location')]);
  ok('public avatar loads through the redirect', (await fetch(API + '/api/images/' + a1.j.image.id)).headers.get('content-type') === 'image/jpeg');
  const a2 = await up(T.w, 'avatar', await jpeg(300, 300, '#c00'));
  st = await mock(5101);
  ok('replacing the avatar deletes the old picture from Cloudinary (public type, invalidate)', st.destroyed.length === 1 && st.destroyed[0].public_id === img1.publicId && st.destroyed[0].type === 'upload' && st.destroyed[0].invalidate === 'true', st.destroyed);
  ok('old avatar record is gone', (await nogo('/api/images/' + a1.j.image.id)).status === 404);

  const doc = (await up(T.w, 'id_doc', await jpeg(1200, 800, '#ddd'))).j.image.id;
  const self = (await up(T.w, 'selfie', await jpeg(800, 800, '#bbb'))).j.image.id;
  st = await mock(5101);
  ok('ID photo and selfie are uploaded as PRIVATE (authenticated) assets', st.uploads.filter((u) => u.type === 'authenticated').length === 2 && st.uploads.filter((u) => u.folder === 'worknest/id_doc' || u.folder === 'worknest/selfie').length === 2, st.uploads);
  const idRow = await db.collection('images').findOne({ _id: new mongoose.Types.ObjectId(doc) });
  ok('no public link is stored for private photos', idRow.url === '' && !!idRow.publicId, idRow);
  ok('private photo: no login -> 401', (await nogo('/api/images/' + doc)).status === 401);
  ok("private photo: another worker -> 403", (await (async () => { const o = await reg('Other Worker', '9000000604', 'worker'); return (await nogo('/api/images/' + doc, o.j.token)).status; })()) === 403);
  const pr = await nogo('/api/images/' + doc, T.w);
  const loc = pr.headers.get('location');
  ok('owner is sent to a SIGNED Cloudinary link', pr.status === 302 && loc.startsWith('https://res.cloudinary.com/demo/image/authenticated/s--') && /private/.test(pr.headers.get('cache-control')), loc);
  const path = new URL(loc).pathname;
  ok('the signed link works on the (pretend) CDN', (await fetch('https://127.0.0.1:5101' + path)).status === 200);
  ok('a tampered signature is refused by the CDN', (await fetch('https://127.0.0.1:5101' + path.replace(/s--(.)/, (m2, c) => 's--' + (c === 'a' ? 'b' : 'a')))).status === 403);
  ok('without a signature the private picture cannot be opened as a public one', (await fetch('https://127.0.0.1:5101/demo/image/upload/v1/' + idRow.publicId + '.jpg')).status === 404);
  ok('admin gets the signed link too', (await nogo('/api/images/' + doc, T.ad)).status === 302);
  const acc = await call('GET', `/api/images/${doc}/access`, T.ad);
  ok('access endpoint gives the signed link for <img>', acc.j.mode === 'url' && acc.j.url.includes('/image/authenticated/s--'), acc.j);
  ok('access endpoint refuses other users (403) and needs login (401)', (await call('GET', `/api/images/${doc}/access`, T.e)).s === 403 && (await call('GET', `/api/images/${doc}/access`)).s === 401);
  const pubAcc = await call('GET', `/api/images/${a2.j.image.id}/access`, T.e);
  ok('access endpoint gives the public link for an avatar', pubAcc.j.mode === 'url' && pubAcc.j.url.includes('/image/upload/'), pubAcc.j);

  const sub = await call('POST', '/api/verification', T.w, { docType: 'voter_id', idNumber: 'ABC1234567', docImage: doc, selfieImage: self, consent: true });
  const vid = (await call('GET', '/api/admin/verifications', T.ad)).j.verifications[0].id;
  await call('PATCH', `/api/admin/verifications/${vid}`, T.ad, { action: 'approve' });
  st = await mock(5101);
  const gone = st.destroyed.filter((d) => d.type === 'authenticated').map((d) => d.public_id).sort();
  ok('after the admin decision both private photos are deleted from Cloudinary', sub.s === 201 && gone.length === 2 && gone.includes(idRow.publicId) && (await db.collection('images').countDocuments({ kind: { $in: ['id_doc', 'selfie'] } })) === 0, st.destroyed);
  await call('DELETE', '/api/images/' + a2.j.image.id, T.w);
  st = await mock(5101);
  ok('deleting my avatar deletes it from Cloudinary', st.destroyed.some((d) => d.type === 'upload' && d.public_id === (img1.publicId.replace(/[^/]+$/, '') + st.destroyed.at(-1).public_id.split('/').pop())), st.destroyed.at(-1));
  await fetch('https://127.0.0.1:5101/__fail?on=1');
  const bad = await up(T.e, 'avatar', await jpeg());
  ok('if Cloudinary is down the user gets a clear error (502) and no half-saved record', bad.s === 502 && (await db.collection('images').countDocuments({ owner: new mongoose.Types.ObjectId(e.j.user.id) })) === 0, bad);
  await fetch('https://127.0.0.1:5101/__fail?on=0');
  ok('uploads work again after Cloudinary recovers', (await up(T.e, 'avatar', await jpeg())).s === 201);

  // ---------------- Razorpay ----------------
  async function completed(title) {
    const j = (await call('POST', '/api/jobs', T.e, { title, skill: 'Electrician', dailyWage: 700, workDate: day(), address: 'Gandhi Chowk', lat: 16.83, lng: 75.71 })).j.job._id;
    await call('POST', `/api/jobs/${j}/hire`, T.e, { workerId: wid });
    const B = (await call('GET', '/api/bookings/mine', T.w)).j.bookings.find((b) => b.job.title === title).id;
    await call('PATCH', `/api/bookings/${B}/respond`, T.w, { action: 'accept' });
    return { B, finish: async () => { for (const a of ['start', 'arrived', 'complete']) await call('PATCH', `/api/bookings/${B}/${a}`, T.w); } };
  }
  const cfg = await call('GET', '/api/payments/config', T.e);
  ok('config says online payment is on and shows only the PUBLIC key', cfg.j.razorpay.enabled === true && cfg.j.razorpay.keyId === 'rzp_test_key' && !JSON.stringify(cfg.j).includes('secret'), cfg.j);
  const offPhone = '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'); // the second server's database is not wiped, so use a new number every run
  const off = await reg('Off Boss', offPhone, 'employer', API_OFF);
  ok('server without Razorpay keys: config off, order refused (503)', (await call('GET', '/api/payments/config', off.j.token, null, API_OFF)).j.razorpay.enabled === false && (await call('POST', '/api/payments/abc/razorpay/order', off.j.token, null, API_OFF)).s === 503);

  const c1 = await completed('Online job 1');
  ok('order before completion -> 409', (await call('POST', `/api/payments/${c1.B}/razorpay/order`, T.e)).s === 409);
  await c1.finish();
  ok('worker cannot start an online payment (403)', (await call('POST', `/api/payments/${c1.B}/razorpay/order`, T.w)).s === 403);
  ok('other employer 404', (await call('POST', `/api/payments/${c1.B}/razorpay/order`, T.e2)).s === 404);
  const o1 = await call('POST', `/api/payments/${c1.B}/razorpay/order`, T.e);
  const rs = await mock(5102);
  ok('order created at Razorpay in paise with our receipt and the right login', o1.s === 200 && rs.orders[0].amount === 70000 && rs.orders[0].currency === 'INR' && rs.orders[0].receipt === 'wn_' + c1.B && rs.badAuth === 0, [o1.j, rs.orders[0]]);
  ok('browser gets order id, amount and public key only', o1.j.orderId === 'order_MOCK1' && o1.j.amount === 70000 && o1.j.keyId === 'rzp_test_key' && !JSON.stringify(o1.j).includes('secret'), o1.j);
  const verify = (B, body, t = T.e) => call('POST', `/api/payments/${B}/razorpay/verify`, t, body);
  const good = (order, pay) => ({ razorpay_order_id: order, razorpay_payment_id: pay, razorpay_signature: hmac(RZP_SECRET, order + '|' + pay) });
  ok('verify: malformed fields 400', (await verify(c1.B, { razorpay_order_id: 'x', razorpay_payment_id: 'y', razorpay_signature: 'z' })).s === 400);
  ok('verify: wrong signature 400', (await verify(c1.B, { ...good('order_MOCK1', 'pay_ABC12345'), razorpay_signature: 'a'.repeat(64) })).s === 400);
  ok('verify: signature made with another secret 400', (await verify(c1.B, { ...good('order_MOCK1', 'pay_ABC12345'), razorpay_signature: hmac('wrong', 'order_MOCK1|pay_ABC12345') })).s === 400);
  ok('verify: a valid signature for a DIFFERENT order is refused', (await verify(c1.B, good('order_OTHER99', 'pay_ABC12345'))).s === 400);
  ok('verify: worker cannot call it (403)', (await verify(c1.B, good('order_MOCK1', 'pay_ABC12345'), T.w)).s === 403);
  ok('payment still unpaid after all those attempts', (await db.collection('payments').findOne({ booking: new mongoose.Types.ObjectId(c1.B) })).status === 'unpaid');
  const v1 = await verify(c1.B, good('order_MOCK1', 'pay_ABC12345'));
  ok('verified online payment is complete: confirmed, method razorpay, payout pending', v1.s === 200 && v1.j.payment.status === 'confirmed' && v1.j.payment.method === 'razorpay' && v1.j.payment.razorpayPaymentId === 'pay_ABC12345' && v1.j.payment.payoutStatus === 'pending', v1.j);
  ok('verifying the same payment again is harmless (200)', (await verify(c1.B, good('order_MOCK1', 'pay_ABC12345'))).s === 200);
  ok('a different payment id on a paid booking is refused (409)', (await verify(c1.B, good('order_MOCK1', 'pay_ZZZ99999'))).s === 409);
  ok('cannot start another order or pay cash after paying online (409)', (await call('POST', `/api/payments/${c1.B}/razorpay/order`, T.e)).s === 409 && (await call('POST', `/api/payments/${c1.B}/pay`, T.e, { method: 'cash' })).s === 409);
  ok('worker is told about the online payment', (await call('GET', '/api/notifications', T.w)).j.notifications.some((n) => n.type === 'payment_online' && n.data.amount === 700 && n.data.name === 'Meena Hardware'));
  let stats = (await call('GET', '/api/worker/stats', T.w)).j;
  ok('online money is NOT "received" until the admin pays it out', stats.receivedEarnings === 0 && stats.waitingEarnings === 700, stats);
  const lst = (await call('GET', '/api/admin/payments?status=payout', T.ad)).j.payments;
  ok('admin payout list shows it with the worker UPI field', lst.length === 1 && lst[0].method === 'razorpay' && lst[0].payoutStatus === 'pending' && lst[0].razorpayPaymentId === 'pay_ABC12345', lst);
  const as1 = (await call('GET', '/api/admin/stats', T.ad)).j.payments;
  ok('admin stats count online money and pending payout', as1.onlineCollected === 700 && as1.payoutPending === 700 && as1.payoutPendingCount === 1, as1);
  ok('payout needs a note 400', (await call('PATCH', `/api/admin/payments/${lst[0].id}/payout`, T.ad, {})).s === 400);
  ok('payout closed to employers (403)', (await call('PATCH', `/api/admin/payments/${lst[0].id}/payout`, T.e, { note: 'UTR1' })).s === 403);
  ok('admin marks payout done', (await call('PATCH', `/api/admin/payments/${lst[0].id}/payout`, T.ad, { note: 'Sent by UPI UTR123456' })).j.payment?.payoutStatus === 'paid_out');
  ok('payout twice 409', (await call('PATCH', `/api/admin/payments/${lst[0].id}/payout`, T.ad, { note: 'again' })).s === 409);
  ok('worker is told the payout was sent', (await call('GET', '/api/notifications', T.w)).j.notifications.some((n) => n.type === 'payout_done' && n.data.amount === 700));
  stats = (await call('GET', '/api/worker/stats', T.w)).j;
  ok('after payout the money counts as received', stats.receivedEarnings === 700 && stats.waitingEarnings === 0, stats);
  ok('cash/UPI payments cannot be "paid out" (409)', (await (async () => { const c = await completed('Cash job'); await c.finish(); await call('POST', `/api/payments/${c.B}/pay`, T.e, { method: 'cash' }); await call('POST', `/api/payments/${c.B}/confirm`, T.w); const p = (await call('GET', '/api/admin/payments?status=confirmed', T.ad)).j.payments.find((x) => x.method === 'cash'); return (await call('PATCH', `/api/admin/payments/${p.id}/payout`, T.ad, { note: 'no no' })).s; })()) === 409);

  // webhook
  const c2 = await completed('Online job 2'); await c2.finish();
  const o2 = await call('POST', `/api/payments/${c2.B}/razorpay/order`, T.e);
  const hook = (body, sig) => fetch(API + '/api/payments/razorpay/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(sig ? { 'X-Razorpay-Signature': sig } : {}) }, body });
  const evt = (order, amount, ev = 'payment.captured') => JSON.stringify({ event: ev, payload: { payment: { entity: { id: 'pay_HOOK0001', order_id: order, amount, status: 'captured' } } } });
  let body = evt(o2.j.orderId, 70000);
  ok('webhook: no signature 400', (await hook(body)).status === 400);
  ok('webhook: wrong signature 400', (await hook(body, hmac('wrong', body))).status === 400);
  ok('webhook: signed with the payment secret instead of the webhook secret 400', (await hook(body, hmac(RZP_SECRET, body))).status === 400);
  const wrongAmt = evt(o2.j.orderId, 100);
  ok('webhook: wrong amount is ignored', (await hook(wrongAmt, hmac(WH_SECRET, wrongAmt))).status === 200 && (await db.collection('payments').findOne({ booking: new mongoose.Types.ObjectId(c2.B) })).status === 'unpaid');
  const other = evt(o2.j.orderId, 70000, 'refund.created');
  ok('webhook: other events are ignored but answered 200', (await hook(other, hmac(WH_SECRET, other))).status === 200 && (await db.collection('payments').findOne({ booking: new mongoose.Types.ObjectId(c2.B) })).status === 'unpaid');
  const unknown = evt('order_NOPE1234', 70000);
  ok('webhook: unknown order answered 200 (no retry storm)', (await hook(unknown, hmac(WH_SECRET, unknown))).status === 200);
  ok('webhook: bad JSON with a valid signature 400', (await hook('not json', hmac(WH_SECRET, 'not json'))).status === 400);
  const okHook = await hook(body, hmac(WH_SECRET, body));
  const p2 = await db.collection('payments').findOne({ booking: new mongoose.Types.ObjectId(c2.B) });
  ok('webhook: valid payment.captured completes the payment even if the browser closed', okHook.status === 200 && p2.status === 'confirmed' && p2.method === 'razorpay' && p2.razorpayPaymentId === 'pay_HOOK0001' && p2.payoutStatus === 'pending', p2);
  ok('webhook: sent twice is harmless and does not duplicate the alert', (await hook(body, hmac(WH_SECRET, body))).status === 200 && (await call('GET', '/api/notifications', T.w)).j.notifications.filter((n) => n.type === 'payment_online').length === 2);
  ok('browser verify after the webhook already paid is accepted (same payment)', (await verify(c2.B, good(o2.j.orderId, 'pay_HOOK0001'))).s === 200);

  console.log(`\n${pass} passed, ${fail} failed`);
  await mongoose.disconnect(); process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('TEST CRASH', err); process.exit(2); });
