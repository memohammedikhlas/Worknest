const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    phone: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: [/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number']
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['worker', 'employer', 'admin'], required: true },
    language: { type: String, enum: ['en', 'hi', 'kn'], default: 'en' },
    isActive: { type: Boolean, default: true },
    photo: { type: mongoose.Schema.Types.ObjectId, ref: 'Image', default: null }
  },
  { timestamps: true }
);

userSchema.methods.toSafeJSON = function () {
  return {
    id: this._id,
    name: this.name,
    phone: this.phone,
    role: this.role,
    language: this.language,
    photo: this.photo,
    createdAt: this.createdAt
  };
};

module.exports = mongoose.model('User', userSchema);
