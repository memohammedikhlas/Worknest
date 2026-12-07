const mongoose = require('mongoose');

// One row per job that has been taken. The unique index on `job` is what guarantees
// that two workers accepting at the same moment can never both get the same job.
const jobClaimSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, unique: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('JobClaim', jobClaimSchema);
