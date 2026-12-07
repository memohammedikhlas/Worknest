// Match score out of 100: Skill 40, Distance 25, Availability 15, Rating 10, Wage fit 10
const MAX_KM = 10; // beyond this distance the distance score is 0

function haversineKm(lat1, lng1, lat2, lng2) {
  const rad = (d) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function scoreWorker(profile, job, distanceKm) {
  const skill = profile.skills.includes(job.skill) ? 40 : 0;
  const distance = Math.round(Math.max(0, 1 - distanceKm / MAX_KM) * 25);
  const availability = profile.available ? 15 : 0;
  // Workers with no ratings yet get a neutral 5 so new workers are not buried
  const rating = profile.ratingCount > 0 ? Math.round((profile.ratingAvg / 5) * 10) : 5;
  const overPct = profile.dailyWage > job.dailyWage ? ((profile.dailyWage - job.dailyWage) / job.dailyWage) * 100 : 0;
  const wage = Math.max(0, Math.round(10 - overPct / 5));
  const breakdown = { skill, distance, availability, rating, wage };
  return { score: skill + distance + availability + rating + wage, breakdown };
}

const SPEED_KMH = 20; // typical two-wheeler speed in town
const etaMinutes = (km) => Math.max(1, Math.round((km / SPEED_KMH) * 60));

module.exports = { haversineKm, scoreWorker, etaMinutes, MAX_KM };
