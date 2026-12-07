const crypto = require('crypto');

const enabled = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const base = () => process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com'; // changed only by the automatic tests

// Ask Razorpay for a new order. amount is in paise (rupees x 100).
async function createOrder({ amountPaise, receipt, notes }) {
  const auth = Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64');
  const res = await fetch(base() + '/v1/orders', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + auth },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes })
  });
  if (!res.ok) throw new Error('Razorpay order failed with status ' + res.status);
  return res.json();
}

const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// After the customer pays, Razorpay signs "order_id|payment_id" with our secret. Only a real payment has a matching signature.
const paymentSignatureOk = (orderId, paymentId, signature) => same(hmac(process.env.RAZORPAY_KEY_SECRET, orderId + '|' + paymentId), signature);
// Webhook calls are signed over the raw request body with the webhook secret.
const webhookSignatureOk = (rawBody, signature) => !!process.env.RAZORPAY_WEBHOOK_SECRET && same(hmac(process.env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);

module.exports = { enabled, createOrder, paymentSignatureOk, webhookSignatureOk };
