// English / Hindi / Kannada. English text is the key. Translations live in dict.js.
(function () {
  const DATA = window.DICT_DATA || []; // [english, hindi, kannada]
  const EXACT = new Map(), PATTERNS = [], ALL = new Map(DATA.map(([en, hi, kn]) => [en, { hi, kn }]));
  DATA.forEach(([en, hi, kn]) => {
    if (en.includes('{')) {
      const re = new RegExp('^' + en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.+?)') + '$');
      PATTERNS.push({ re, hi, kn, len: en.length });
    } else EXACT.set(en, { hi, kn });
  });
  PATTERNS.sort((a, b) => b.len - a.len);

  let lang = localStorage.getItem('wn_lang');
  if (!['en', 'hi', 'kn'].includes(lang)) lang = 'en';

  const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, n) => (vars && vars[n] !== undefined ? vars[n] : ''));

  // T('Hire {n}', { n: 'Ravi' }): translate a sentence and fill in the values. Use this in JavaScript.
  function T(key, vars) {
    if (window.__LOG) window.__LOG.add(key);
    if (lang === 'en') return fill(key, vars);
    const hit = ALL.get(key);
    return fill(hit ? hit[lang] : key, vars);
  }

  // tr(text): translate a finished piece of text (used by the page scanner below)
  function tr(s) {
    if (lang === 'en') return s;
    const k = String(s).trim();
    if (!k) return s;
    const hit = EXACT.get(k);
    if (hit) return s.replace(k, hit[lang]);
    for (const p of PATTERNS) {
      const m = k.match(p.re);
      if (m) return s.replace(k, p[lang].replace(/\{(\w+)\}/g, (_, n) => tr(m.groups[n])));
    }
    return s;
  }

  // Translate every text on the page (and placeholders). Call again after you add new HTML.
  function i18n(root) {
    root = root || document.body;
    if (window.__LOG) { // test helper: remember every visible text so nothing is forgotten in dict.js
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const v = w.currentNode.nodeValue.trim(); if (v && !w.currentNode.parentNode.closest('script,style')) window.__LOG.add(v); }
      root.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => ['placeholder', 'aria-label', 'title'].forEach((a) => { if (el.hasAttribute(a)) window.__LOG.add(el.getAttribute(a)); }));
    }
    if (lang === 'en') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => {
      if (n.parentNode.closest('script,style,textarea')) return;
      if (n.nodeValue.trim()) n.nodeValue = tr(n.nodeValue);
    });
    root.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => {
      ['placeholder', 'aria-label', 'title'].forEach((a) => { if (el.hasAttribute(a)) el.setAttribute(a, tr(el.getAttribute(a))); });
    });
    if (root === document.body || root === document.documentElement) { document.documentElement.lang = lang; document.title = tr(document.title); }
  }

  async function setLang(l) {
    localStorage.setItem('wn_lang', l);
    if (window.session && session.isLoggedIn()) {
      try { await Promise.race([api('/api/auth/language', { method: 'PATCH', body: { language: l } }), new Promise((r) => setTimeout(r, 1500))]); } catch (e) { /* the choice is still saved on this device */ }
    }
    location.reload();
  }
  const langButtons = () => [['en', 'EN'], ['hi', 'हि'], ['kn', 'ಕನ್']]
    .map(([c, label]) => '<button type="button" class="lbtn ' + (lang === c ? 'on' : '') + '" onclick="setLang(\'' + c + '\')" aria-label="' + c + '">' + label + '</button>').join('');
  const locale = () => (lang === 'hi' ? 'hi-IN' : lang === 'kn' ? 'kn-IN' : 'en-IN');

  Object.assign(window, { T, tr, i18n, setLang, langButtons });
  Object.defineProperty(window, 'LANG', { get: () => lang });
  window.fmtDate = (d) => new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  window.fmtTime = (d) => new Date(d).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
})();
