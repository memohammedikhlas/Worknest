const mongoose = require('mongoose');

// The full ID number is never saved. We keep only the last 4 characters and a keyed hash
// (so the same ID cannot be used on two accounts).
const idVerificationSchema = new mongoose.Schema(
  {
    worker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    docType: { type: String, enum: ['voter_id', 'driving_licence', 'aadhaar_masked'], required: true },
    idLast4: { type: String, required: true },
    idHash: { type: String, default: null, index: true },
    docImage: { type: mongoose.Schema.Types.ObjectId, ref: 'Image', default: null },
    selfieImage: { type: mongoose.Schema.Types.ObjectId, ref: 'Image', default: null },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    rejectReason: { type: String, default: '' },
    attempts: { type: Number, default: 1 },
    submittedAt: { type: Date, default: Date.now },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('IdVerification', idVerificationSchema);
