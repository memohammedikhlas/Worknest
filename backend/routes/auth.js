const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { str } = require('../utils/validate');

const router = express.Router();

const PHONE_RE = /^[6-9]\d{9}$/;
const LANGS = ['en', 'hi', 'kn'];
// Used when the phone is unknown, so a wrong phone and a wrong password take the same time
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function makeToken(user) {
  return jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
}

// POST /api/auth/register
router.post('/register', async (req, res, next) => {
  try {
    const name = str(req.body.name);
    const phone = str(req.body.phone);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const role = req.body.role;
    const language = LANGS.includes(req.body.language) ? req.body.language : 'en';

    if (name.length < 2 || name.length > 60) return res.status(400).json({ message: 'Please enter your full name.' });
    if (!PHONE_RE.test(phone)) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
    if (password.length < 6 || password.length > 72) {
      return res.status(400).json({ message: 'Password must be 6 to 72 characters.' });
    }
    // Admin accounts cannot be created from the public form
    if (!['worker', 'employer'].includes(role)) {
      return res.status(400).json({ message: 'Please choose whether you need work or need workers.' });
    }

    if (await User.exists({ phone })) {
      return res.status(409).json({ message: 'This mobile number is already registered. Please log in.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let user;
    try {
      user = await User.create({ name, phone, passwordHash, role, language });
    } catch (err) {
      // Two sign-ups with the same phone at the same moment: the second one lands here
      if (err.code === 11000 && (await User.exists({ phone }))) {
        return res.status(409).json({ message: 'This mobile number is already registered. Please log in.' });
      }
      throw err;
    }
    res.status(201).json({ token: makeToken(user), user: user.toSafeJSON() });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const phone = str(req.body.phone);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!PHONE_RE.test(phone) || !password) {
      return res.status(400).json({ message: 'Enter your mobile number and password.' });
    }

    const user = await User.findOne({ phone }).select('+passwordHash');
    const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ message: 'Mobile number or password is wrong.' });
    if (!user.isActive) return res.status(403).json({ message: 'This account is disabled.' });

    res.json({ token: makeToken(user), user: user.toSafeJSON() });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user.toSafeJSON() });
});

// PATCH /api/auth/language - remember my language on every device
router.patch('/language', requireAuth, async (req, res, next) => {
  try {
    if (!LANGS.includes(req.body.language)) return res.status(400).json({ message: 'Choose English, Hindi or Kannada.' });
    req.user.language = req.body.language;
    await req.user.save();
    res.json({ user: req.user.toSafeJSON() });
  } catch (err) { next(err); }
});

module.exports = router;
