// Where photos are kept. With Cloudinary keys in .env the photos go to Cloudinary (production).
// Without keys they are kept in the database, so local testing needs no account.
const cloudinary = require('cloudinary').v2;
const Image = require('../models/Image');

const hasUrl = !!process.env.CLOUDINARY_URL;
const hasParts = !!(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
const driver = hasUrl || hasParts ? 'cloudinary' : 'db';

if (driver === 'cloudinary') {
  const cfg = { secure: true };
  if (hasParts) Object.assign(cfg, { cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
  if (process.env.CLOUDINARY_UPLOAD_PREFIX) cfg.upload_prefix = process.env.CLOUDINARY_UPLOAD_PREFIX; // only used by the automatic tests
  cloudinary.config(cfg);
}

const isPrivate = (kind) => Image.PRIVATE_KINDS.includes(kind);

// Keep the picture. Returns the fields to save in the Image document.
async function save(kind, buffer) {
  if (driver === 'db') return { provider: 'db', data: buffer };
  const r = await new Promise((resolve, reject) => {
    cloudinary.uploader.upload_stream({
      folder: 'worknest/' + kind, resource_type: 'image', format: 'jpg', unique_filename: true, overwrite: false,
      type: isPrivate(kind) ? 'authenticated' : 'upload' // ID photos and selfies are never public
    }, (err, res) => (err ? reject(err) : resolve(res))).end(buffer);
  });
  return { provider: 'cloudinary', publicId: r.public_id, version: r.version, url: isPrivate(kind) ? '' : r.secure_url };
}

// Address the browser may use: public photos use their normal link, private ones get a signed link
function urlFor(img) {
  if (img.provider !== 'cloudinary') return null;
  if (!isPrivate(img.kind)) return img.url;
  return cloudinary.url(img.publicId, { type: 'authenticated', sign_url: true, secure: true, resource_type: 'image', version: img.version, format: 'jpg' });
}

async function remove(img) {
  if (img.provider !== 'cloudinary') return;
  try {
    await cloudinary.uploader.destroy(img.publicId, { type: isPrivate(img.kind) ? 'authenticated' : 'upload', resource_type: 'image', invalidate: true });
  } catch (err) { console.error('could not delete photo from Cloudinary:', err.message); }
}

// Delete pictures (and their database rows) that match a filter
async function deleteImages(filter) {
  const docs = await Image.find(filter).select('provider publicId kind');
  await Promise.all(docs.map(remove));
  if (docs.length) await Image.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
}

module.exports = { driver, save, urlFor, remove, deleteImages };
