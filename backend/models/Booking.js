const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    employer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    worker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    wage: { type: Number, required: true },
    status: { type: String, enum: ['pending', 'accepted', 'rejected', 'cancelled', 'on_the_way', 'arrived', 'completed'], default: 'pending' },
    // Live tracking (Phase 5): last known position of the worker for this booking
    lastLat: { type: Number, default: null },
    lastLng: { type: Number, default: null },
    lastAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    arrivedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null }
  },
  { timestamps: true }
);
// One offer per worker per job
bookingSchema.index({ job: 1, worker: 1 }, { unique: true });

module.exports = mongoose.model('Booking', bookingSchema);
