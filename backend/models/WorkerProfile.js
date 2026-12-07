const mongoose = require('mongoose');
const SKILLS = require('../config/skills');

const workerProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    skills: [{ type: String, enum: SKILLS }],
    experienceYears: { type: Number, min: 0, max: 60, default: 0 },
    dailyWage: { type: Number, min: 0, max: 20000, default: 0 },
    area: { type: String, trim: true, maxlength: 80, default: '' },
    bio: { type: String, trim: true, maxlength: 300, default: '' },
    available: { type: Boolean, default: false },
    lat: { type: Number, min: -90, max: 90, default: null },
    lng: { type: Number, min: -180, max: 180, default: null },
    ratingAvg: { type: Number, min: 0, max: 5, default: 0 },   // filled in Phase 6
    ratingCount: { type: Number, min: 0, default: 0 },
    upiId: { type: String, trim: true, maxlength: 80, default: '' },
    verified: { type: Boolean, default: false } // admin sets this in a later phase
  },
  { timestamps: true }
);

// A profile is complete when employers have enough to decide
workerProfileSchema.virtual('complete').get(function () {
  return this.skills.length > 0 && this.dailyWage > 0 && this.area.length > 0 && this.lat !== null && this.lng !== null;
});
workerProfileSchema.set('toJSON', { virtuals: true, transform: (doc, ret) => { delete ret.id; delete ret.__v; return ret; } });

module.exports = mongoose.model('WorkerProfile', workerProfileSchema);
