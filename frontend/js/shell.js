// Shared by every page: login check, header, language buttons, alerts (live), toast and small helpers.
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const NAV = {
    worker: [['Dashboard', 'dashboard.html'], ['My profile', 'worker-profile.html'], ['Offers', 'bookings.html'], ['Reviews', 'worker-reviews.html'], ['Verify ID', 'verify-id.html']],
    employer: [['Dashboard', 'dashboard.html'], ['Post a job', 'employer-jobs.html'], ['Bookings', 'bookings.html']],
    admin: [['Admin panel', 'admin.html']]
  };
  const STATUS = { pending: 'Waiting', accepted: 'Accepted', rejected: 'Rejected', cancelled: 'Cancelled', on_the_way: 'On the way', arrived: 'Arrived', completed: 'Completed', open: 'Open', booked: 'Booked', closed: 'Closed' };
  const NOTE = {
    offer_new: '{a} sent you a job offer: {b}', offer_accepted: '{a} accepted your offer: {b}', offer_rejected: '{a} rejected your offer: {b}',
    offer_cancelled: '{a} cancelled the offer: {b}', offer_lost: 'The job "{b}" was given to someone else', journey_started: '{a} is on the way: {b}',
    arrived: '{a} has arrived: {b}', completed: '{a} completed the job: {b}. Please rate them.', review_new: '{a} rated you {c} stars for {b}',
    verified: 'Your profile has been verified by admin',
    payment_paid: '{a} marked the payment as paid: {b}', payment_confirmed: '{a} confirmed the payment: {b}', payment_disputed: '{a} says the payment was not received: {b}',
    payment_request: '{a} is asking for payment of ₹{c}: {b}', payment_resolved: 'Admin settled the payment for "{b}". Result: {c}',
    id_approved: 'Your ID was approved. You are now verified.', id_rejected: 'Your ID was not approved: {b}',
    payment_online: '{a} paid ₹{c} online: {b}', payout_done: 'WorkNest sent your online payment of ₹{c}: {b}'
  };
  const page = () => location.pathname.split('/').pop() || 'index.html';

  let user = null, socket = null, notes = [], unread = 0;
  const Shell = { esc, T: (k, v) => T(k, v), get user() { return user; }, get socket() { return socket; }, onNotification: null };

  Shell.toast = function (text) {
    const t = $('#toast'); if (!t) return;
    t.textContent = text; t.style.display = 'block';
    clearTimeout(Shell.toast.h); Shell.toast.h = setTimeout(() => { t.style.display = 'none'; }, 3200);
  };
  Shell.status = (s) => T(STATUS[s] || s);
  Shell.initials = (n) => String(n).split(' ').map((x) => x[0]).join('').slice(0, 2).toUpperCase();
  Shell.stars = (n) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));
  Shell.km = (k) => (k < 1 ? Math.round(k * 1000) + ' m' : k.toFixed(1) + ' km');
  Shell.logout = () => { session.clear(); location.href = 'index.html'; };
  window.logout = Shell.logout;

  const noteText = (n) => {
    const d = n.data || {};
    const c = n.type === 'payment_resolved' ? T(d.result === 'paid' ? 'Paid' : 'Not paid') : (d.stars || d.amount || '');
    return T(NOTE[n.type] || '{a}', { a: d.name || '', b: d.title || d.reason || '', c });
  };
  const noteLink = (n) => ({ offer_new: 'bookings.html', offer_accepted: 'bookings.html', offer_rejected: 'bookings.html', offer_cancelled: 'bookings.html', offer_lost: 'bookings.html', verified: 'worker-profile.html', review_new: 'worker-reviews.html', payment_paid: 'bookings.html', payment_confirmed: 'bookings.html', payment_disputed: 'bookings.html', payment_request: 'bookings.html', payment_resolved: 'bookings.html', id_approved: 'verify-id.html', id_rejected: 'verify-id.html', payment_online: 'bookings.html', payout_done: 'bookings.html' }[n.type]
    || (n.booking ? 'track.html?id=' + n.booking : 'bookings.html'));

  function paintBell() {
    const c = $('#cnt'); if (c) { c.hidden = unread < 1; c.textContent = unread; }
    const p = $('#np'); if (!p || p.hidden) return;
    p.innerHTML = '<div class="ph"><strong>' + T('Alerts') + '</strong><button class="btn sm g" id="readAll" type="button">' + T('Mark all read') + '</button></div>' +
      (notes.length ? notes.map((n, i) => '<button class="nitem ' + (n.read ? '' : 'unread') + '" type="button" data-i="' + i + '">' + esc(noteText(n)) + '<small>' + fmtTime(n.createdAt) + '</small></button>').join('')
        : '<p class="muted">' + T('No alerts yet.') + '</p>');
  }
  async function openPanel() {
    const p = $('#np'); p.hidden = !p.hidden; if (p.hidden) return;
    paintBell();
    try { const r = await api('/api/notifications'); notes = r.notifications; unread = r.unread; paintBell(); } catch (e) { /* keep what we have */ }
  }
  document.addEventListener('click', async (e) => {
    if (e.target.closest('#bell')) return openPanel();
    if (e.target.id === 'readAll') { try { await api('/api/notifications/read-all', { method: 'POST' }); notes.forEach((n) => { n.read = true; }); unread = 0; paintBell(); } catch (err) { Shell.toast(err.message); } return; }
    const item = e.target.closest('.nitem');
    if (item) {
      const n = notes[+item.dataset.i];
      if (n && !n.read) { api('/api/notifications/' + n._id + '/read', { method: 'PATCH' }).catch(() => {}); }
      location.href = noteLink(n);
      return;
    }
    const p = $('#np'); if (p && !p.hidden && !e.target.closest('#np')) p.hidden = true;
  });

  function header(role) {
    const links = NAV[role].map(([label, href]) => '<a href="' + href + '" class="' + (page() === href ? 'on' : '') + '">' + label + '</a>').join('');
    return '<header class="site-header"><div class="wrap hdr">' +
      '<a class="brand" href="' + (role === 'admin' ? 'admin.html' : 'dashboard.html') + '"><span class="brand-mark" aria-hidden="true"></span><span class="brandtxt">WorkNest<span class="tagline">Local Job &amp; Skill Matching Portal</span></span></a>' +
      '<div class="hdr-tools">' + langButtons() + '<button id="bell" type="button">Alerts<span class="count" id="cnt" hidden>0</span></button><button type="button" onclick="logout()">Log out</button></div>' +
      '<nav class="navlinks" aria-label="Main">' + links + '</nav></div></header><div id="np" class="panel" hidden></div><div id="toast" role="status"></div>';
  }

  function connectLive() {
    if (!window.io) return;
    socket = io(APP_CONFIG.API_URL, { auth: { token: localStorage.getItem('kp_token') } });
    socket.on('notification', (n) => {
      notes.unshift(n); unread++; Shell.toast(noteText(n)); paintBell();
      if (typeof Shell.onNotification === 'function') Shell.onNotification(n);
    });
  }

  // Pages for logged-in people. roles = who may open the page. ready(user) runs once everything is set.
  Shell.init = async function (roles, ready) {
    if (!session.isLoggedIn()) { location.replace('login.html'); return; }
    try { user = (await api('/api/auth/me')).user; }
    catch (err) { if (err.status === 401 || err.status === 403) { session.clear(); location.replace('login.html'); return; } user = session.user(); }
    session.save(localStorage.getItem('kp_token'), user);
    if (!roles.includes(user.role)) { location.replace(user.role === 'admin' ? 'admin.html' : 'dashboard.html'); return; }
    if (!localStorage.getItem('wn_lang') && user.language && user.language !== 'en') { localStorage.setItem('wn_lang', user.language); location.reload(); return; }

    document.body.insertAdjacentHTML('afterbegin', header(user.role));
    i18n(document.body);
    connectLive();
    api('/api/notifications').then((r) => { notes = r.notifications; unread = r.unread; paintBell(); }).catch(() => {});
    await ready(user);
    i18n($('main') || document.body);
  };

  // Pages for visitors (home, login, register)
  Shell.initPublic = function () {
    if (session.isLoggedIn() && ['login.html', 'register.html'].includes(page())) { location.replace('dashboard.html'); return; }
    document.body.insertAdjacentHTML('afterbegin',
      '<header class="site-header"><div class="wrap hdr"><a class="brand" href="index.html"><span class="brand-mark" aria-hidden="true"></span><span class="brandtxt">WorkNest<span class="tagline">Local Job &amp; Skill Matching Portal</span></span></a>' +
      '<div class="hdr-tools">' + langButtons() + '<span class="pubnav">' + (session.isLoggedIn() ? '<a href="dashboard.html">My dashboard</a>' : '<a href="login.html">Log in</a><a href="register.html">Register</a>') + '</span></div></div></header><div id="toast" role="status"></div>');
    i18n(document.body);
  };

  // ---- photos ----
  Shell.imgUrl = (id) => APP_CONFIG.API_URL + '/api/images/' + id;
  // Round picture: the photo if there is one, otherwise the initials
  Shell.avatar = (id, name, big) => '<div class="avatar' + (big ? ' lg' : '') + '">' + (id ? '<img src="' + Shell.imgUrl(id) + '" alt="" loading="lazy">' : Shell.initials(name || '?')) + '</div>';
  // Shrink a chosen photo in the browser first (saves the user's data) and return a data URL
  Shell.compress = async (file, maxSide) => {
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  };
  Shell.upload = async (kind, data) => (await api('/api/images', { method: 'POST', body: { kind, data } })).image;
  // Private photos (ID, selfie) need the login token, so they are fetched and shown as a blob
  Shell.privateImage = async (id) => {
    const a = await api('/api/images/' + id + '/access'); // Cloudinary: a signed link; database mode: fetch the bytes with the token
    if (a.mode === 'url') return a.url;
    const r = await fetch(Shell.imgUrl(id), { headers: { Authorization: 'Bearer ' + localStorage.getItem('kp_token') } });
    if (!r.ok) throw new Error('Photo not found.');
    return URL.createObjectURL(await r.blob());
  };
  Shell.trust = (level) => level === 'trusted' ? '<span class="vchip">' + T('Trusted') + '</span>' : level === 'verified' ? '<span class="vchip">' + T('Verified') + '</span>' : '';
  Shell.money = (n) => '₹' + Number(n).toLocaleString('en-IN');
  // "Profile photo" card used on the dashboard and the worker profile
  Shell.photoCard = function (el) {
    function paint() {
      el.innerHTML = '<div class="photocard">' + Shell.avatar(user.photo, user.name, true) + '<div><strong>' + T('Profile photo') + '</strong><p class="hint">' + T('A clear face photo helps people trust you.') + '</p>' +
        '<div class="row2"><label class="btn btn-ghost sm">' + T(user.photo ? 'Change photo' : 'Add photo') + '<input type="file" accept="image/*" hidden></label>' +
        (user.photo ? '<button type="button" class="btn btn-ghost sm danger" data-rm>' + T('Remove') + '</button>' : '') + '</div></div></div>';
      i18n(el);
    }
    el.addEventListener('change', async (e) => {
      if (e.target.type !== 'file' || !e.target.files[0]) return;
      try { const img = await Shell.upload('avatar', await Shell.compress(e.target.files[0], 600)); user.photo = img.id; session.save(localStorage.getItem('kp_token'), user); paint(); Shell.toast(T('Photo saved.')); }
      catch (err) { Shell.toast(T(err.message)); }
    });
    el.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-rm]')) return;
      try { await api('/api/images/' + user.photo, { method: 'DELETE' }); user.photo = null; session.save(localStorage.getItem('kp_token'), user); paint(); } catch (err) { Shell.toast(T(err.message)); }
    });
    paint();
  };

  // Rating box used on the bookings and tracking pages
  Shell.ratingBox = function (el, bookingId, done) {
    let stars = 0;
    el.innerHTML = '<div class="rate-box"><strong>' + T('Rate this worker') + '</strong><div class="starrow">' +
      [1, 2, 3, 4, 5].map((n) => '<button type="button" data-s="' + n + '" aria-label="' + n + ' ★">' + n + '★</button>').join('') + '</div>' +
      '<textarea maxlength="300" placeholder="' + T('Write a short comment (optional)') + '"></textarea><button type="button" class="btn sm" data-go>' + T('Submit rating') + '</button></div>';
    el.addEventListener('click', async (e) => {
      const s = e.target.closest('[data-s]');
      if (s) { stars = +s.dataset.s; el.querySelectorAll('[data-s]').forEach((b) => b.classList.toggle('on', +b.dataset.s <= stars)); return; }
      if (!e.target.closest('[data-go]')) return;
      if (!stars) return Shell.toast(T('Choose 1 to 5 stars first.'));
      try { await api('/api/bookings/' + bookingId + '/review', { method: 'POST', body: { stars, comment: el.querySelector('textarea').value } }); Shell.toast(T('Thank you for rating!')); done(stars); }
      catch (err) { Shell.toast(err.message); }
    });
  };

  window.Shell = Shell;
  window.$ = $;
})();
