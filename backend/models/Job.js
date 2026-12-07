const mongoose = require('mongoose');
const SKILLS = require('../config/skills');

const jobSchema = new mongoose.Schema(
  {
    employer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 80 },
    skill: { type: String, required: true, enum: SKILLS },
    description: { type: String, trim: true, maxlength: 300, default: '' },
    dailyWage: { type: Number, required: true, min: 100, max: 20000 },
    workDate: { type: Date, required: true },
    address: { type: String, required: true, trim: true, maxlength: 120 },
    // GeoJSON point: [longitude, latitude]. The 2dsphere index lets Phase 4 find nearby workers.
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], required: true }
    },
    photo: { type: mongoose.Schema.Types.ObjectId, ref: 'Image', default: null },
    status: { type: String, enum: ['open', 'booked', 'completed', 'closed'], default: 'open' }
  },
  { timestamps: true }
);
jobSchema.index({ location: '2dsphere' });

module.exports = mongoose.model('Job', jobSchema);
