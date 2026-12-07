const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const razorpay = require('../utils/razorpay');
const { markOnlinePaid } = require('./payments');

// POST /api/payments/razorpay/webhook - Razorpay tells us a payment succeeded, even if the customer closed the browser.
// Mounted before the JSON parser: the signature is checked on the exact raw text.
module.exports = async (req, res, next) => {
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).json({ message: 'Webhook is not set up.' });
    if (!razorpay.webhookSignatureOk(raw, req.get('X-Razorpay-Signature'))) return res.status(400).json({ message: 'Bad signature.' });

    let event;
    try { event = JSON.parse(raw); } catch (e) { return res.status(400).json({ message: 'Bad data.' }); }
    const entity = event.payload && event.payload.payment && event.payload.payment.entity;
    if (['payment.captured', 'order.paid'].includes(event.event) && entity && entity.order_id) {
      const payment = await Payment.findOne({ razorpayOrderId: entity.order_id });
      if (payment && Math.round(payment.amount * 100) === entity.amount) {
        const booking = await Booking.findById(payment.booking);
        if (booking && booking.status === 'completed') await markOnlinePaid(booking, entity.id);
      }
    }
    res.json({ ok: true }); // always answer 200 for events we do not care about, so Razorpay does not retry them
  } catch (err) { next(err); }
};
