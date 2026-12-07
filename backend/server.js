require('dotenv').config();
const connectDB = require('./config/db');

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is missing in .env');
  process.exit(1);
}

const http = require('http');
const app = require('./app');
const realtime = require('./realtime');
const storage = require('./utils/storage');
const PORT = process.env.PORT || 5000;

process.on('unhandledRejection', (err) => console.error('Unhandled error:', err));

connectDB()
  .then(() => {
    const server = http.createServer(app);
    realtime.init(server, (process.env.CLIENT_ORIGIN || '*').split(',').map((x) => x.trim()));
    server.listen(PORT, () => console.log(`API running on port ${PORT} (photos: ${storage.driver === 'cloudinary' ? 'Cloudinary' : 'database'}, online payment: ${process.env.RAZORPAY_KEY_ID ? 'Razorpay' : 'off'})`));
    server.on('error', (err) => {
      console.error(err.code === 'EADDRINUSE'
        ? `Port ${PORT} is already in use. Close the other terminal that is running the server and try again.`
        : err.message);
      process.exit(1);
    });
  })
  .catch((err) => {
    console.error('Could not start server:', err.message);
    process.exit(1);
  });
