// Pretend Cloudinary (port 5101) and Razorpay (port 5102), so the automatic tests can check our code
// (request signing, private photo links, payment signatures) without internet or real accounts.
const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const Busboy = require('busboy');

const SECRET = 'cloud_secret', KEY = 'cloud_key', CLOUD = 'demo';
const sha1 = (t) => crypto.createHash('sha1').update(t).digest('hex');
const state = { uploads: [], destroyed: [], failUploads: false, orders: [], badAuth: 0 };
const assets = new Map(); // "type/public_id" -> { buf, version }

function readForm(req) {
  return new Promise((resolve) => {
    const fields = {}; let file = null;
    if ((req.headers['content-type'] || '').startsWith('multipart/')) {
      const bb = Busboy({ headers: req.headers }); const chunks = [];
      bb.on('field', (n, v) => { fields[n] = v; });
      bb.on('file', (n, s) => { s.on('data', (c) => chunks.push(c)); });
      bb.on('close', () => resolve({ fields, file: Buffer.concat(chunks) }));
      req.pipe(bb);
    } else {
      let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { new URLSearchParams(raw).forEach((v, k) => { fields[k] = v; }); resolve({ fields, file }); });
    }
  });
}
function signatureOk(fields) {
  const skip = ['file', 'cloud_name', 'resource_type', 'api_key', 'signature'];
  const text = Object.keys(fields).filter((k) => !skip.includes(k)).sort().map((k) => k + '=' + fields[k]).join('&');
  return fields.api_key === KEY && sha1(text + SECRET) === fields.signature;
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

// the Cloudinary library always talks HTTPS, so this pretend server uses a throw-away certificate (tests run with NODE_TLS_REJECT_UNAUTHORIZED=0)
https.createServer({ key: fs.readFileSync('/tmp/mock.key'), cert: fs.readFileSync('/tmp/mock.crt') }, async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__state') return json(res, 200, { ...state, assets: [...assets.keys()] });
  if (url.pathname === '/__fail') { state.failUploads = url.searchParams.get('on') === '1'; return json(res, 200, { failUploads: state.failUploads }); }

  if (req.method === 'POST' && url.pathname === `/v1_1/${CLOUD}/image/upload`) {
    const { fields, file } = await readForm(req);
    if (state.failUploads) return json(res, 500, { error: { message: 'Server error' } });
    if (!signatureOk(fields)) return json(res, 401, { error: { message: 'Invalid Signature' } });
    const type = fields.type || 'upload', version = Math.floor(Date.now() / 1000), publicId = fields.folder + '/' + crypto.randomBytes(6).toString('hex');
    assets.set(type + '/' + publicId, { buf: file, version });
    state.uploads.push({ public_id: publicId, type, folder: fields.folder, bytes: file.length });
    return json(res, 200, { public_id: publicId, version, format: 'jpg', resource_type: 'image', type, bytes: file.length, secure_url: `https://127.0.0.1:5101/${CLOUD}/image/${type}/v${version}/${publicId}.jpg` });
  }
  if (req.method === 'POST' && url.pathname === `/v1_1/${CLOUD}/image/destroy`) {
    const { fields } = await readForm(req);
    if (!signatureOk(fields)) return json(res, 401, { error: { message: 'Invalid Signature' } });
    const existed = assets.delete((fields.type || 'upload') + '/' + fields.public_id);
    state.destroyed.push({ public_id: fields.public_id, type: fields.type, invalidate: fields.invalidate });
    return json(res, 200, { result: existed ? 'ok' : 'not found' });
  }
  // delivery of pictures: /demo/image/upload/v1/folder/id.jpg  or  /demo/image/authenticated/s--SIG--/v1/folder/id.jpg
  let m = url.pathname.match(new RegExp(`^/${CLOUD}/image/upload/v(\\d+)/(.+)\\.jpg$`));
  if (m && assets.has('upload/' + m[2])) { res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*' }); return res.end(assets.get('upload/' + m[2]).buf); }
  m = url.pathname.match(new RegExp(`^/${CLOUD}/image/authenticated/s--(.{8})--/v(\\d+)/(.+\\.jpg)$`));
  if (m) {
    const expected = crypto.createHash('sha1').update(m[3] + SECRET).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').slice(0, 8);
    const id = m[3].replace(/\.jpg$/, '');
    if (m[1] !== expected) return json(res, 403, { error: 'invalid signature' });
    if (!assets.has('authenticated/' + id)) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(assets.get('authenticated/' + id).buf);
  }
  return json(res, 404, { error: 'not found' });
}).listen(5101, () => console.log('mock cloudinary on 5101'));

// ---- Razorpay ----
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__state') return json(res, 200, state);
  if (req.method === 'POST' && url.pathname === '/v1/orders') {
    let raw = ''; req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const auth = Buffer.from((req.headers.authorization || '').replace('Basic ', ''), 'base64').toString();
      if (auth !== 'rzp_test_key:rzp_test_secret') { state.badAuth++; return json(res, 401, { error: { description: 'Authentication failed' } }); }
      const body = JSON.parse(raw); const order = { id: 'order_MOCK' + (state.orders.length + 1), entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, notes: body.notes, status: 'created' };
      state.orders.push(order); json(res, 200, order);
    });
    return;
  }
  json(res, 404, { error: 'not found' });
}).listen(5102, () => console.log('mock razorpay on 5102'));
