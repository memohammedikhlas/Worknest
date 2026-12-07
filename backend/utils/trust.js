// Three levels shown as badges: basic (phone registered) -> verified (ID checked by admin) -> trusted
function trustLevel({ verified, jobsDone, ratingAvg, ratingCount }) {
  if (verified && jobsDone >= 5 && ratingCount >= 3 && ratingAvg >= 4) return 'trusted';
  return verified ? 'verified' : 'basic';
}
module.exports = { trustLevel };
