const mongoose = require('mongoose');

// `type` + `data` (not a finished sentence) so the app can show it in English, Hindi or Kannada
const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
    read: { type: Boolean, default: false }
  },
  { timestamps: true }
);
notificationSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
