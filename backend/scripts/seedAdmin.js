// Creates the first admin account. Run once: npm run seed:admin
require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const User = require('../models/User');

(async () => {
  try {
    await connectDB();
    const phone = process.env.ADMIN_PHONE;
    const password = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME || 'Admin';
    if (!phone || !password) throw new Error('Set ADMIN_PHONE and ADMIN_PASSWORD in .env');

    const exists = await User.findOne({ phone });
    if (exists) {
      console.log('A user with this phone already exists. Nothing changed.');
    } else {
      const passwordHash = await bcrypt.hash(password, 10);
      await User.create({ name, phone, passwordHash, role: 'admin' });
      console.log(`Admin created. Login with phone ${phone}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
