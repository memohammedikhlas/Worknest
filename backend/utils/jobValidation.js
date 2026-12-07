const SKILLS = require('../config/skills');
const { str, num, validLatLng } = require('./validate');

// Returns { error } or { data } so the route and the tests share one set of rules
function validateJob(body, now = new Date()) {
  const title = str(body.title);
  const skill = body.skill;
  const description = str(body.description);
  const dailyWage = num(body.dailyWage);
  const address = str(body.address);
  const lat = num(body.lat);
  const lng = num(body.lng);
  const dateText = str(body.workDate);
  const workDate = /^\d{4}-\d{2}-\d{2}$/.test(dateText) ? new Date(dateText) : new Date(NaN);

  if (title.length < 3 || title.length > 80) return { error: 'Job title must be 3 to 80 characters.' };
  if (!SKILLS.includes(skill)) return { error: 'Choose the skill needed.' };
  if (description.length > 300) return { error: 'Description can be 300 characters at most.' };
  if (!Number.isFinite(dailyWage) || dailyWage < 100 || dailyWage > 20000) {
    return { error: 'Daily wage must be between ₹100 and ₹20,000.' };
  }
  if (Number.isNaN(workDate.getTime())) return { error: 'Choose the date of work.' };
  const today = new Date(now); today.setUTCHours(0, 0, 0, 0);
  if (workDate < today) return { error: 'Work date cannot be in the past.' };
  if (address.length < 2 || address.length > 120) return { error: 'Enter the address or area of the job (up to 120 characters).' };
  if (!validLatLng(lat, lng)) return { error: 'Set the job location on the map.' };
  return { data: { title, skill, description, dailyWage, workDate, address, location: { type: 'Point', coordinates: [lng, lat] } } };
}

module.exports = { validateJob };
