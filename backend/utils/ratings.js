const Review = require('../models/Review');
const WorkerProfile = require('../models/WorkerProfile');

// Recalculate a worker's average from all their reviews (always correct, even if two reviews arrive together).
// Done in plain JavaScript on purpose: it behaves the same on every MongoDB-compatible database.
async function refreshRating(workerId) {
  const reviews = await Review.find({ worker: workerId }).select('stars').lean();
  const ratingCount = reviews.length;
  const ratingAvg = ratingCount ? Math.round((reviews.reduce((sum, r) => sum + r.stars, 0) / ratingCount) * 10) / 10 : 0;
  await WorkerProfile.updateOne({ user: workerId }, { ratingAvg, ratingCount });
  return { ratingAvg, ratingCount };
}

module.exports = { refreshRating };
