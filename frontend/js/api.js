// Talking to the backend, and remembering who is logged in
(function () {
  const TOKEN_KEY = 'kp_token';
  const USER_KEY = 'kp_user';

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;

    let res;
    try {
      res = await fetch(window.APP_CONFIG.API_URL + path, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch (e) {
      throw new Error('Cannot reach the server. Check your internet and try again.');
    }

    let data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) {
      const err = new Error(data.message || 'Something went wrong.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  window.api = api;
  window.session = {
    save(token, user) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    },
    user() {
      try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch (e) { return null; }
    },
    isLoggedIn() { return !!localStorage.getItem(TOKEN_KEY); },
    clear() {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  };
})();
