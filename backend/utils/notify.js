const Notification = require('../models/Notification');
const realtime = require('../realtime');

// Save a notification and push it live. It must never break the action that caused it.
async function notify(userId, type, data = {}, booking = null) {
  try {
    const n = await Notification.create({ user: userId, type, data, booking });
    realtime.emitUser(userId, 'notification', n.toJSON());
  } catch (err) {
    console.error('notify failed:', err.message);
  }
}

module.exports = { notify };
