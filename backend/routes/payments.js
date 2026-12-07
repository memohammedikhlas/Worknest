const express = require('express');
const Booking = require('../models/Booking');
const Job = require('../models/Job');
const Payment = require('../models/Payment');
const { isId, str } = require('../utils/validate');
const { notify } = require('../utils/notify');
const razorpay = require('../utils/razorpay');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const REQUEST_GAP_MS = Number(process.env.PAYMENT_REQUEST_GAP_MS ?? 3600 * 1000); // a worker may ask again after an hour

// The payment row is created when the job is completed; this also repairs older jobs that have none
async function ensurePayment(booking) {
  try {
    await Payment.create({ booking: booking._id, employer: booking.employer, worker: booking.worker, amount: booking.wage });
  } catch (err) { if (err.code !== 11000) throw err; }
}
const title = async (booking) => ((await Job.findById(booking.job).select('title')) || {}).title || '';

async function load(req, res, field, mustBe) {
  if (!isId(req.params.bookingId)) { res.status(404).json({ message: 'Booking not found.' }); return null; }
  const booking = await Booking.findOne({ _id: req.params.bookingId, [field]: req.user._id });
  if (!booking) { res.status(404).json({ message: 'Booking not found.' }); return null; }
  if (booking.status !== 'completed') { res.status(409).json({ message: 'Payment starts after the job is completed.' }); return null; }
  await ensurePayment(booking);
  return booking;
}
const wrong = (res) => res.status(409).json({ message: 'This payment cannot be changed right now.' });

// POST /api/payments/:bookingId/pay  { method: cash | upi, upiRef }  (employer says "I paid")
router.post('/:bookingId/pay', requireRole('employer'), async (req, res, next) => {
  try {
    const method = req.body.method;
    const upiRef = str(req.body.upiRef);
    if (!['cash', 'upi'].includes(method)) return res.status(400).json({ message: 'Choose cash or UPI.' });
    if (method === 'upi' && upiRef && !/^[A-Za-z0-9]{6,30}$/.test(upiRef)) return res.status(400).json({ message: 'The UPI reference should be 6 to 30 letters or digits.' });
    const booking = await load(req, res, 'employer');
    if (!booking) return;
    const p = await Payment.findOneAndUpdate({ booking: booking._id, status: 'unpaid' },
      { status: 'paid', method, upiRef: method === 'upi' ? upiRef : '', paidAt: new Date() }, { new: true });
    if (!p) return wrong(res);
    await notify(booking.worker, 'payment_paid', { name: req.user.name, title: await title(booking), amount: p.amount, method }, booking._id);
    res.json({ payment: p });
  } catch (err) { next(err); }
});

// POST /api/payments/:bookingId/confirm  (worker says "I received it")
router.post('/:bookingId/confirm', requireRole('worker'), async (req, res, next) => {
  try {
    const booking = await load(req, res, 'worker');
    if (!booking) return;
    const p = await Payment.findOneAndUpdate({ booking: booking._id, status: 'paid' }, { status: 'confirmed', confirmedAt: new Date() }, { new: true });
    if (!p) return wrong(res);
    await notify(booking.employer, 'payment_confirmed', { name: req.user.name, title: await title(booking), amount: p.amount }, booking._id);
    res.json({ payment: p });
  } catch (err) { next(err); }
});

// POST /api/payments/:bookingId/dispute  { reason }  (worker says "I did not receive it")
router.post('/:bookingId/dispute', requireRole('worker'), async (req, res, next) => {
  try {
    const reason = str(req.body.reason);
    if (reason.length < 3 || reason.length > 200) return res.status(400).json({ message: 'Write the reason in 3 to 200 characters.' });
    const booking = await load(req, res, 'worker');
    if (!booking) return;
    const p = await Payment.findOneAndUpdate({ booking: booking._id, status: 'paid' }, { status: 'disputed', disputeReason: reason, disputedAt: new Date() }, { new: true });
    if (!p) return wrong(res);
    await notify(booking.employer, 'payment_disputed', { name: req.user.name, title: await title(booking) }, booking._id);
    res.json({ payment: p });
  } catch (err) { next(err); }
});

// POST /api/payments/:bookingId/request  (worker reminds the employer to pay)
router.post('/:bookingId/request', requireRole('worker'), async (req, res, next) => {
  try {
    const booking = await load(req, res, 'worker');
    if (!booking) return;
    const before = new Date(Date.now() - REQUEST_GAP_MS);
    const p = await Payment.findOneAndUpdate(
      { booking: booking._id, status: 'unpaid', $or: [{ lastRequestAt: null }, { lastRequestAt: { $lt: before } }] }, { lastRequestAt: new Date() }, { new: true });
    if (!p) {
      const cur = await Payment.findOne({ booking: booking._id });
      return cur.status === 'unpaid' ? res.status(429).json({ message: 'You can ask again after an hour.' }) : wrong(res);
    }
    await notify(booking.employer, 'payment_request', { name: req.user.name, title: await title(booking), amount: p.amount }, booking._id);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// An online payment is complete as soon as Razorpay says so. Safe to call twice (the webhook and the browser both may arrive).
async function markOnlinePaid(booking, paymentId) {
  const p = await Payment.findOneAndUpdate({ booking: booking._id, status: 'unpaid' },
    { status: 'confirmed', method: 'razorpay', razorpayPaymentId: paymentId, paidAt: new Date(), confirmedAt: new Date(), payoutStatus: 'pending' }, { new: true });
  if (p) {
    const t = await title(booking);
    const employer = await require('../models/User').findById(booking.employer).select('name');
    await notify(booking.worker, 'payment_online', { name: employer ? employer.name : '', title: t, amount: p.amount }, booking._id);
    return { payment: p, changed: true };
  }
  const cur = await Payment.findOne({ booking: booking._id });
  return { payment: cur, changed: false, already: !!cur && cur.razorpayPaymentId === paymentId };
}

// GET /api/payments/config - does this server accept online payments?
router.get('/config', (req, res) => {
  res.json({ razorpay: { enabled: razorpay.enabled(), keyId: razorpay.enabled() ? process.env.RAZORPAY_KEY_ID : null } });
});

// POST /api/payments/:bookingId/razorpay/order - employer starts an online payment
router.post('/:bookingId/razorpay/order', requireRole('employer'), async (req, res, next) => {
  try {
    if (!razorpay.enabled()) return res.status(503).json({ message: 'Online payment is not set up yet.' });
    const booking = await load(req, res, 'employer');
    if (!booking) return;
    const current = await Payment.findOne({ booking: booking._id });
    if (current.status !== 'unpaid') return wrong(res);
    let order;
    try {
      order = await razorpay.createOrder({ amountPaise: Math.round(current.amount * 100), receipt: 'wn_' + booking._id, notes: { booking: String(booking._id) } });
    } catch (err) {
      console.error(err.message);
      return res.status(502).json({ message: 'Online payment is not available right now. Please try again.' });
    }
    await Payment.updateOne({ booking: booking._id, status: 'unpaid' }, { razorpayOrderId: order.id });
    res.json({ orderId: order.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID, name: 'WorkNest', description: await title(booking) });
  } catch (err) { next(err); }
});

// POST /api/payments/:bookingId/razorpay/verify - the browser sends back what Razorpay gave after paying
router.post('/:bookingId/razorpay/verify', requireRole('employer'), async (req, res, next) => {
  try {
    if (!razorpay.enabled()) return res.status(503).json({ message: 'Online payment is not set up yet.' });
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig } = req.body;
    if (!/^[A-Za-z0-9_]{5,40}$/.test(String(orderId)) || !/^[A-Za-z0-9_]{5,40}$/.test(String(paymentId)) || !/^[0-9a-f]{64}$/.test(String(sig))) {
      return res.status(400).json({ message: 'The payment details are not valid.' });
    }
    const booking = await load(req, res, 'employer');
    if (!booking) return;
    const current = await Payment.findOne({ booking: booking._id });
    if (current.razorpayOrderId !== orderId || !razorpay.paymentSignatureOk(orderId, paymentId, sig)) {
      return res.status(400).json({ message: 'The payment could not be verified.' });
    }
    const r = await markOnlinePaid(booking, paymentId);
    if (!r.changed && !r.already) return wrong(res);
    res.json({ payment: r.payment });
  } catch (err) { next(err); }
});

module.exports = { router, ensurePayment, markOnlinePaid };
