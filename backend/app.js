const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const app = express();
// Render (and most hosts) sit behind a proxy. Without this, every visitor looks like the same IP to the rate limiter.
app.set('trust proxy', 1);

const origins = (process.env.CLIENT_ORIGIN || '*').split(',').map((s) => s.trim());
// Photos are loaded by the website from another address, so they must be allowed across origins
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: origins.includes('*') ? true : origins }));
// Razorpay webhook needs the raw body (to check its signature), so it is mounted before the JSON parser
app.post('/api/payments/razorpay/webhook', express.raw({ type: '*/*', limit: '200kb' }), require('./routes/razorpayWebhook'));
// the photo upload route has its own bigger body limit, so it is mounted before the global 100 kb one
app.use('/api/images', require('./routes/images'));
app.use(express.json({ limit: '100kb' }));

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Local Job & Skill Matching Portal API' });
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: { message: 'Too many attempts. Please try again after some time.' }
});
app.use('/api/auth', authLimiter, require('./routes/auth'));
app.use('/api/worker', require('./routes/worker'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/bookings', require('./routes/bookings'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/verification', require('./routes/verification'));
app.use('/api/payments', require('./routes/payments').router);
app.use('/api/admin', require('./routes/admin'));
app.get('/api/meta/skills', (req, res) => res.json({ skills: require('./config/skills') }));

app.use((req, res) => res.status(404).json({ message: 'Not found.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid request data.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request is too large.' });
  console.error(err);
  if (err.name === 'ValidationError') {
    return res.status(400).json({ message: Object.values(err.errors)[0].message });
  }
  if (err.code === 11000) {
    const field = Object.keys(err.keyPattern || {})[0];
    if (field === 'phone') {
      return res.status(409).json({ message: 'This mobile number is already registered.' });
    }
    // A duplicate on any other field means the database already has an old "users" collection
    return res.status(500).json({
      message: 'Database setup problem: duplicate value on "' + field + '". An old users collection with a different unique index exists in this database. Use a fresh database name in MONGODB_URI.'
    });
  }
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
});

module.exports = app;
