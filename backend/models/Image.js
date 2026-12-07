const mongoose = require('mongoose');

// A picture record. The file itself is in Cloudinary (production) or in `data` (local, no account needed).
// Public kinds can be shown with an <img> tag; private kinds (ID photo, selfie) go only to their owner and admin.
const PUBLIC_KINDS = ['avatar', 'job'];
const PRIVATE_KINDS = ['id_doc', 'selfie'];

const imageSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: [...PUBLIC_KINDS, ...PRIVATE_KINDS], required: true },
    provider: { type: String, enum: ['db', 'cloudinary'], default: 'db' },
    contentType: { type: String, default: 'image/jpeg' },
    size: { type: Number, required: true },
    data: { type: Buffer },                    // only when provider is db
    publicId: { type: String, default: '' },   // only when provider is cloudinary
    version: { type: Number, default: 0 },
    url: { type: String, default: '' }         // public link (avatar and job photos only)
  },
  { timestamps: true }
);

module.exports = mongoose.model('Image', imageSchema);
module.exports.PUBLIC_KINDS = PUBLIC_KINDS;
module.exports.PRIVATE_KINDS = PRIVATE_KINDS;
