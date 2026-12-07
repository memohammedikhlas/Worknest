// Live updates with Socket.io. The server pushes; clients send data over normal HTTP routes.
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
const Booking = require('./models/Booking');
const { isId } = require('./utils/validate');

let io = null;

function init(httpServer, origins) {
  io = new Server(httpServer, { cors: { origin: origins.includes('*') ? true : origins } });

  // Only logged-in users can connect
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(payload.id);
      if (!user || !user.isActive) return next(new Error('unauthorized'));
      socket.data.user = user;
      next();
    } catch (err) {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join('user:' + socket.data.user._id); // personal room for notifications
    // A client may listen to a booking only if it is the worker or the employer of that booking
    socket.on('join', async (bookingId, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!isId(bookingId)) return reply({ ok: false, message: 'Invalid booking.' });
        const me = socket.data.user._id;
        const booking = await Booking.exists({ _id: bookingId, $or: [{ worker: me }, { employer: me }] });
        if (!booking) return reply({ ok: false, message: 'Not allowed.' });
        socket.join('booking:' + bookingId);
        reply({ ok: true });
      } catch (err) {
        reply({ ok: false, message: 'Could not join.' });
      }
    });
  });
  return io;
}

// Safe to call when Socket.io is not running (for example in tests)
function emitBooking(bookingId, event, payload) {
  if (io) io.to('booking:' + bookingId).emit(event, payload);
}

function emitUser(userId, event, payload) {
  if (io) io.to('user:' + userId).emit(event, payload);
}

module.exports = { init, emitBooking, emitUser };
