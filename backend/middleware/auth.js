const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Checks the token and attaches the logged-in user to req.user
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Please log in to continue.' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ message: 'Session expired. Please log in again.' });
  }

  try {
    const user = await User.findById(payload.id);
    if (!user || !user.isActive) return res.status(401).json({ message: 'Account not found or disabled.' });
    req.user = user;
    next();
  } catch (err) {
    next(err); // a database problem is a server error, not a logout
  }
}

// Usage: requireRole('admin') or requireRole('worker', 'employer')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'You do not have access to this.' });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
