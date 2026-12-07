const mongoose = require('mongoose');

// Cash and UPI: WorkNest only records how the employer paid and whether the worker confirmed it.
// Online (Razorpay): the money is collected by WorkNest, so an admin payout to the worker is tracked too.
const paymentSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true },
    employer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    worker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true },
    method: { type: String, enum: ['cash', 'upi', 'razorpay', null], default: null },
    upiRef: { type: String, default: '' },
    status: { type: String, enum: ['unpaid', 'paid', 'confirmed', 'disputed'], default: 'unpaid', index: true },
    paidAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    disputeReason: { type: String, default: '' },
    disputedAt: { type: Date, default: null },
    resolvedNote: { type: String, default: '' },
    lastRequestAt: { type: Date, default: null },
    // Online payment (Razorpay): the money first reaches WorkNest, then the admin pays it out to the worker
    razorpayOrderId: { type: String, default: '', index: true },
    razorpayPaymentId: { type: String, default: '' },
    payoutStatus: { type: String, enum: ['none', 'pending', 'paid_out'], default: 'none' },
    payoutAt: { type: Date, default: null },
    payoutNote: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
