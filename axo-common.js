/* AXO common: profile, avatars, storage, MQTT bus (shared by menu + game) */
(function () {
  'use strict';

  var ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  var CODE_RE = /^[2-9A-HJ-NP-Z]{6}$/;
  var TOPIC_PREFIX = 'axo/divar/v1/';
  var BROKERS = [
    'wss://broker.connectmq.com:8084/mqtt',
    'wss://broker-cn.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt'
  ];
  var LS_PROFILE = 'axo:profile:v1';
  var LS_PREFS = 'axo:prefs:v1';
  var LS_STATS = 'axo:stats:v1';
  var SS_ONLINE = 'axo:online';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&"'<>]/g, function (c) {
      return { '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' }[c];
    });
  }

  function uid(n) {
    var s = '';
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var rnd = null;
    try {
      rnd = new Uint8Array(n || 10);
      crypto.getRandomValues(rnd);
    } catch (e) {
      rnd = null;
    }
    for (var i = 0; i < (n || 10); i++) {
      s += chars[(rnd ? rnd[i] : Math.floor(Math.random() * 256)) % chars.length];
    }
    return s;
  }

  function err(code) {
    var e = new Error(code || 'error');
    e.code = code || 'error';
    return e;
  }

  function readJSON(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- codes & links ---------- */

  function genCode() {
    var out = '';
    try {
      var rnd = new Uint8Array(6);
      crypto.getRandomValues(rnd);
      for (var i = 0; i < 6; i++) out += ALPHABET[rnd[i] % ALPHABET.length];
      return out;
    } catch (e) {
      for (var j = 0; j < 6; j++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      return out;
    }
  }

  function normalizeCode(input) {
    if (input == null) return null;
    var s = String(input).trim();
    if (!s) return null;
    try {
      if (/^https?:\/\//i.test(s)) {
        var u = new URL(s);
        var r = u.searchParams.get('room');
        if (r != null) s = r;
      } else {
        var m = s.match(/[?&]room=([^&#\s]+)/i);
        if (m) s = decodeURIComponent(m[1]);
      }
    } catch (e) {}
    s = s.toUpperCase().replace(/[^0-9A-Z]/g, '');
    return CODE_RE.test(s) ? s : null;
  }

  function roomFromLocation() {
    try {
      var raw = new URL(location.href).searchParams.get('room');
      return raw ? normalizeCode(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function baseUrl() {
    var u = new URL(location.href);
    u.search = '';
    u.hash = '';
    if (/\/index\.html$/i.test(u.pathname)) u.pathname = u.pathname.replace(/index\.html$/i, '');
    var out = u.href;
    if (!/\/$/.test(out.split('?')[0]) && !/\.html$/i.test(out)) out += '/';
    return out;
  }

  function inviteLink(code) {
    return baseUrl() + '?room=' + encodeURIComponent(code);
  }

  function topics(code) {
    var base = TOPIC_PREFIX + code;
    return {
      meta: base + '/meta',
      join: base + '/join',
      lobby: base + '/lobby',
      req: base + '/req',
      res: base + '/res',
      state: base + '/state',
      ctl: base + '/ctl',
      hb: base + '/hb'
    };
  }

  /* ---------- profile ---------- */

  function normalizeName(raw) {
    var s = String(raw == null ? '' : raw)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length > 16) s = s.slice(0, 16).trim();
    if (s.length < 2) return null;
    if (!/[\p{L}\p{N}]/u.test(s)) return null;
    return s;
  }

  function validPic(pic) {
    if (typeof pic !== 'string') return false;
    if (pic.length < 32 || pic.length > 180000) return false;
    return /^data:image\/(webp|png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(pic);
  }

  function newClientId() {
    return 'c' + uid(18);
  }

  function isValidAv(v) {
    v = +v;
    return v >= 101 && v < 101 + AVATARS.length;
  }

  function sanitizeProfile(raw, opts) {
    raw = raw && typeof raw === 'object' ? raw : {};
    var name = normalizeName(raw.name) || 'بازیکن';
    var av = isValidAv(raw.av) ? +raw.av : 101;
    var pic = validPic(raw.pic) ? raw.pic : '';
    var cid = typeof raw.clientId === 'string' && /^c[a-z0-9]{8,30}$/.test(raw.clientId) ? raw.clientId : '';
    if (!cid && opts && opts.keepEmptyId) cid = '';
    var out = { name: name, av: av, pic: pic };
    if (cid) out.clientId = cid;
    return out;
  }

  function getProfile() {
    var raw = readJSON(LS_PROFILE, null);
    if (!raw || typeof raw !== 'object') return null;
    if (!normalizeName(raw.name)) return null;
    var p = sanitizeProfile(raw);
    if (!p.clientId) p.clientId = newClientId();
    return p;
  }

  function saveProfile(p) {
    var clean = sanitizeProfile(p);
    if (!clean.clientId) clean.clientId = (p && p.clientId) || newClientId();
    writeJSON(LS_PROFILE, clean);
    return clean;
  }

  function publicProfile(p) {
    var c = sanitizeProfile(p, { keepEmptyId: true });
    return c;
  }

  /* ---------- prefs & stats ---------- */

  function getPrefs() {
    var raw = readJSON(LS_PREFS, null) || {};
    return {
      sound: raw.sound !== false,
      haptics: raw.haptics !== false
    };
  }

  function setPref(key, value) {
    var p = getPrefs();
    p[key] = value;
    writeJSON(LS_PREFS, p);
    return p;
  }

  function getStats() {
    var raw = readJSON(LS_STATS, null) || {};
    return { games: +raw.games || 0, wins: +raw.wins || 0 };
  }

  function recordOnlineResult(won) {
    var s = getStats();
    s.games += 1;
    if (won) s.wins += 1;
    writeJSON(LS_STATS, s);
    return s;
  }

  /* ---------- session online info ---------- */

  function getOnlineInfo() {
    try {
      var raw = sessionStorage.getItem(SS_ONLINE);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function setOnlineInfo(info) {
    try {
      sessionStorage.setItem(SS_ONLINE, JSON.stringify(info));
    } catch (e) {}
  }

  function clearOnlineInfo() {
    try {
      sessionStorage.removeItem(SS_ONLINE);
    } catch (e) {}
  }

  /* ---------- avatars ---------- */

  function svgWrap(inner) {
    return '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">' + inner + '</svg>';
  }

  var AVATARS = [
    { id: 101, name: 'روباه' },
    { id: 102, name: 'گربه' },
    { id: 103, name: 'پاندا' },
    { id: 104, name: 'جغد' },
    { id: 105, name: 'ربات' },
    { id: 106, name: 'قورباغه' },
    { id: 107, name: 'پنگوئن' },
    { id: 108, name: 'شیر' },
    { id: 109, name: 'خرس' },
    { id: 110, name: 'خرگوش' },
    { id: 111, name: 'نینجا' },
    { id: 112, name: 'فضانورد' }
  ];

  var AVATAR_SVGS = {
    101: svgWrap(
      '<rect width="64" height="64" fill="#FFE3C7"/>' +
        '<path d="M11 27 15 9l14 10zM53 27 49 9 35 19z" fill="#F97316" stroke="#C2410C" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M11 27 15 12l10 7zM53 27 49 12l-10 7z" fill="#7C2D12" opacity=".55"/>' +
        '<path d="M32 17c12 0 21 8 21 19 0 10-7 19-21 19S11 46 11 36c0-11 9-19 21-19z" fill="#FB923C"/>' +
        '<path d="M32 55c-8 0-15-4-18-11 4 2 8 3 12 3 5 0 9-1 13-3-3 6-4 11-7 11z" fill="#FFF7ED"/>' +
        '<ellipse cx="32" cy="43" rx="14" ry="10" fill="#FFF7ED"/>' +
        '<circle cx="23" cy="34" r="2.6" fill="#1F2937"/><circle cx="41" cy="34" r="2.6" fill="#1F2937"/>' +
        '<circle cx="23.8" cy="33.2" r=".8" fill="#fff"/><circle cx="41.8" cy="33.2" r=".8" fill="#fff"/>' +
        '<path d="M29 41q3 2.6 6 0l-3 3.4z" fill="#1F2937"/>' +
        '<path d="M32 45v2.5m0 0q-3 2.5-6 .5m6-.5q3 2.5 6 .5" stroke="#92400E" stroke-width="1.6" fill="none" stroke-linecap="round"/>'
    ),
    102: svgWrap(
      '<rect width="64" height="64" fill="#DCEBFF"/>' +
        '<path d="M12 28 15 8l15 11zM52 28 49 8 34 19z" fill="#94A3B8" stroke="#475569" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M15 22 16.5 12l8 6zM49 22 47.5 12l-8 6z" fill="#F9A8D4"/>' +
        '<circle cx="32" cy="36" r="21" fill="#CBD5E1"/>' +
        '<ellipse cx="32" cy="42" rx="13" ry="9" fill="#F8FAFC" opacity=".85"/>' +
        '<path d="M21 33q3-3 6 0M37 33q3-3 6 0" stroke="#1F2937" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
        '<circle cx="24" cy="36" r="2.4" fill="#1F2937"/><circle cx="40" cy="36" r="2.4" fill="#1F2937"/>' +
        '<path d="M29.5 41.5h5L32 44z" fill="#FB7185"/>' +
        '<path d="M32 44v1.6m0 0q-2.6 2.3-5 .4m5-.4q2.6 2.3 5 .4" stroke="#475569" stroke-width="1.5" fill="none" stroke-linecap="round"/>' +
        '<path d="M12 39h8m-8 4 8-1M52 39h-8m8 4-8-1" stroke="#64748B" stroke-width="1.5" stroke-linecap="round"/>'
    ),
    103: svgWrap(
      '<rect width="64" height="64" fill="#E3F7EA"/>' +
        '<circle cx="16" cy="17" r="9" fill="#1F2937"/><circle cx="48" cy="17" r="9" fill="#1F2937"/>' +
        '<circle cx="32" cy="35" r="22" fill="#FFFFFF"/>' +
        '<ellipse cx="22" cy="33" rx="6.5" ry="8" fill="#1F2937" transform="rotate(-18 22 33)"/>' +
        '<ellipse cx="42" cy="33" rx="6.5" ry="8" fill="#1F2937" transform="rotate(18 42 33)"/>' +
        '<circle cx="23.5" cy="33" r="2.3" fill="#fff"/><circle cx="40.5" cy="33" r="2.3" fill="#fff"/>' +
        '<circle cx="24" cy="33.5" r="1.2" fill="#111"/><circle cx="40" cy="33.5" r="1.2" fill="#111"/>' +
        '<ellipse cx="32" cy="42" rx="4.2" ry="3" fill="#1F2937"/>' +
        '<path d="M32 45v2m0 0q-3 2.4-6 .3m6-.3q3 2.4 6 .3" stroke="#1F2937" stroke-width="1.7" fill="none" stroke-linecap="round"/>' +
        '<circle cx="15" cy="40" r="3.5" fill="#FBCFE8" opacity=".8"/><circle cx="49" cy="40" r="3.5" fill="#FBCFE8" opacity=".8"/>'
    ),
    104: svgWrap(
      '<rect width="64" height="64" fill="#ECE5FF"/>' +
        '<path d="M12 22 17 8l9 9zM52 22 47 8l-9 9z" fill="#7C3AED"/>' +
        '<path d="M32 13c13 0 22 10 22 22 0 12-9 20-22 20s-22-8-22-20c0-12 9-22 22-22z" fill="#8B5CF6"/>' +
        '<ellipse cx="32" cy="41" rx="14" ry="13" fill="#C4B5FD"/>' +
        '<circle cx="22" cy="34" r="9" fill="#FFF7ED"/><circle cx="42" cy="34" r="9" fill="#FFF7ED"/>' +
        '<circle cx="22" cy="34" r="4.7" fill="#3B0764"/><circle cx="42" cy="34" r="4.7" fill="#3B0764"/>' +
        '<circle cx="20.5" cy="32.5" r="1.4" fill="#fff"/><circle cx="40.5" cy="32.5" r="1.4" fill="#fff"/>' +
        '<path d="M32 36 27.5 43h9z" fill="#F59E0B" stroke="#B45309" stroke-width="1.5" stroke-linejoin="round"/>' +
        '<path d="M22 56c2-5 6-8 10-8s8 3 10 8" stroke="#6D28D9" stroke-width="2" fill="none" opacity=".5"/>'
    ),
    105: svgWrap(
      '<rect width="64" height="64" fill="#DDF5FF"/>' +
        '<path d="M32 5v9" stroke="#0E7490" stroke-width="3" stroke-linecap="round"/>' +
        '<circle cx="32" cy="5.5" r="3.5" fill="#F43F5E"/>' +
        '<rect x="11" y="16" width="42" height="36" rx="13" fill="#22D3EE" stroke="#0E7490" stroke-width="2.5"/>' +
        '<rect x="17" y="23" width="30" height="20" rx="7" fill="#0F172A"/>' +
        '<circle cx="25" cy="32" r="4.4" fill="#7DD3FC"/><circle cx="39" cy="32" r="4.4" fill="#7DD3FC"/>' +
        '<circle cx="26" cy="31" r="1.4" fill="#fff"/><circle cx="40" cy="31" r="1.4" fill="#fff"/>' +
        '<path d="M25 39.5h14" stroke="#7DD3FC" stroke-width="2.2" stroke-linecap="round"/>' +
        '<circle cx="8" cy="35" r="4" fill="#06B6D4" stroke="#0E7490" stroke-width="2"/>' +
        '<circle cx="56" cy="35" r="4" fill="#06B6D4" stroke="#0E7490" stroke-width="2"/>'
    ),
    106: svgWrap(
      '<rect width="64" height="64" fill="#DDF8D6"/>' +
        '<circle cx="21" cy="18" r="11" fill="#86EFAC" stroke="#15803D" stroke-width="2"/>' +
        '<circle cx="43" cy="18" r="11" fill="#86EFAC" stroke="#15803D" stroke-width="2"/>' +
        '<circle cx="21" cy="18" r="7" fill="#FFFFFF"/><circle cx="43" cy="18" r="7" fill="#FFFFFF"/>' +
        '<circle cx="22.5" cy="19" r="3.2" fill="#14532D"/><circle cx="41.5" cy="19" r="3.2" fill="#14532D"/>' +
        '<circle cx="21.5" cy="18" r="1" fill="#fff"/><circle cx="40.5" cy="18" r="1" fill="#fff"/>' +
        '<ellipse cx="32" cy="39" rx="24" ry="19" fill="#4ADE80" stroke="#15803D" stroke-width="2"/>' +
        '<circle cx="21" cy="37" r="2.4" fill="#14532D"/><circle cx="43" cy="37" r="2.4" fill="#14532D"/>' +
        '<path d="M21 45q11 8 22 0" stroke="#166534" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
        '<circle cx="15" cy="43" r="3.2" fill="#F9A8D4" opacity=".65"/><circle cx="49" cy="43" r="3.2" fill="#F9A8D4" opacity=".65"/>'
    ),
    107: svgWrap(
      '<rect width="64" height="64" fill="#DCEBFF"/>' +
        '<ellipse cx="32" cy="34" rx="22" ry="24" fill="#1E3A5F"/>' +
        '<ellipse cx="32" cy="37" rx="15" ry="18" fill="#F8FAFC"/>' +
        '<path d="M17 25c2-10 9-15 15-15s13 5 15 15c-5-5-9-7-15-7s-10 2-15 7z" fill="#F8FAFC"/>' +
        '<circle cx="26" cy="31" r="2.6" fill="#0F172A"/><circle cx="38" cy="31" r="2.6" fill="#0F172A"/>' +
        '<circle cx="26.8" cy="30.2" r=".8" fill="#fff"/><circle cx="38.8" cy="30.2" r=".8" fill="#fff"/>' +
        '<path d="M27 37h10l-5 6z" fill="#FB923C" stroke="#C2410C" stroke-width="1.3" stroke-linejoin="round"/>' +
        '<circle cx="19" cy="38" r="3.4" fill="#FBCFE8" opacity=".8"/><circle cx="45" cy="38" r="3.4" fill="#FBCFE8" opacity=".8"/>' +
        '<path d="M14 58c3-5 7-8 10-8M50 58c-3-5-7-8-10-8" stroke="#1E3A5F" stroke-width="4" stroke-linecap="round"/>'
    ),
    108: svgWrap(
      '<rect width="64" height="64" fill="#FFF4CF"/>' +
        '<circle cx="32" cy="33" r="25" fill="#B45309"/>' +
        '<circle cx="32" cy="33" r="20" fill="#F59E0B"/>' +
        '<circle cx="32" cy="36" r="17" fill="#FDE68A"/>' +
        '<circle cx="13" cy="21" r="6" fill="#B45309"/><circle cx="51" cy="21" r="6" fill="#B45309"/>' +
        '<circle cx="13" cy="47" r="6" fill="#B45309"/><circle cx="51" cy="47" r="6" fill="#B45309"/>' +
        '<circle cx="23" cy="33" r="2.8" fill="#1F2937"/><circle cx="41" cy="33" r="2.8" fill="#1F2937"/>' +
        '<circle cx="23.8" cy="32.2" r=".8" fill="#fff"/><circle cx="41.8" cy="32.2" r=".8" fill="#fff"/>' +
        '<path d="M27 40h10l-5 4.5z" fill="#92400E"/>' +
        '<path d="M32 44.5v2.2m0 0q-3 2.3-6 .2m6-.2q3 2.3 6 .2" stroke="#78350F" stroke-width="1.7" fill="none" stroke-linecap="round"/>'
    ),
    109: svgWrap(
      '<rect width="64" height="64" fill="#F8E7D8"/>' +
        '<circle cx="17" cy="19" r="10" fill="#92400E"/><circle cx="47" cy="19" r="10" fill="#92400E"/>' +
        '<circle cx="17" cy="19" r="5.5" fill="#FBBF24"/><circle cx="47" cy="19" r="5.5" fill="#FBBF24"/>' +
        '<circle cx="32" cy="36" r="22" fill="#B45309"/>' +
        '<ellipse cx="32" cy="43" rx="13" ry="10" fill="#FDE68A"/>' +
        '<circle cx="23" cy="31" r="2.7" fill="#1F2937"/><circle cx="41" cy="31" r="2.7" fill="#1F2937"/>' +
        '<circle cx="23.8" cy="30.2" r=".8" fill="#fff"/><circle cx="41.8" cy="30.2" r=".8" fill="#fff"/>' +
        '<ellipse cx="32" cy="40" rx="4.6" ry="3.2" fill="#1F2937"/>' +
        '<path d="M32 43.2v1.8m0 0q-2.6 2.2-5 .2m5-.2q2.6 2.2 5 .2" stroke="#78350F" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
        '<circle cx="21" cy="40" r="3" fill="#FB923C" opacity=".35"/><circle cx="43" cy="40" r="3" fill="#FB923C" opacity=".35"/>'
    ),
    110: svgWrap(
      '<rect width="64" height="64" fill="#FFE8F2"/>' +
        '<ellipse cx="23" cy="17" rx="7" ry="15" fill="#FFFFFF" stroke="#F9A8D4" stroke-width="2"/>' +
        '<ellipse cx="41" cy="17" rx="7" ry="15" fill="#FFFFFF" stroke="#F9A8D4" stroke-width="2"/>' +
        '<ellipse cx="23" cy="17" rx="3.4" ry="10" fill="#FBCFE8"/><ellipse cx="41" cy="17" rx="3.4" ry="10" fill="#FBCFE8"/>' +
        '<circle cx="32" cy="38" r="20" fill="#FFFFFF" stroke="#F9A8D4" stroke-width="2"/>' +
        '<circle cx="24" cy="35" r="2.7" fill="#1F2937"/><circle cx="40" cy="35" r="2.7" fill="#1F2937"/>' +
        '<circle cx="24.8" cy="34.2" r=".8" fill="#fff"/><circle cx="40.8" cy="34.2" r=".8" fill="#fff"/>' +
        '<path d="M29.5 40h5L32 42.8z" fill="#FB7185"/>' +
        '<path d="M32 42.8v1.6m0 0q-2.8 2.4-5.5 .4m5.5-.4q2.8 2.4 5.5 .4" stroke="#9D174D" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
        '<circle cx="17" cy="41" r="3.4" fill="#F9A8D4" opacity=".7"/><circle cx="47" cy="41" r="3.4" fill="#F9A8D4" opacity=".7"/>'
    ),
    111: svgWrap(
      '<rect width="64" height="64" fill="#E7E7FF"/>' +
        '<circle cx="32" cy="34" r="25" fill="#1E1B4B"/>' +
        '<path d="M8 30c6-11 15-16 24-16s18 5 24 16c-8-5-16-7-24-7s-16 2-24 7z" fill="#312E81"/>' +
        '<rect x="14" y="29" width="36" height="13" rx="6.5" fill="#FDE68A"/>' +
        '<circle cx="24" cy="35.5" r="2.8" fill="#1F2937"/><circle cx="40" cy="35.5" r="2.8" fill="#1F2937"/>' +
        '<circle cx="24.8" cy="34.7" r=".8" fill="#fff"/><circle cx="40.8" cy="34.7" r=".8" fill="#fff"/>' +
        '<path d="M8 29c8 3 16 4 24 4s16-1 24-4l-1-4c-8 3-15 4-23 4s-15-1-23-4z" fill="#DC2626"/>' +
        '<path d="M52 27l8-4-1 7 6 1-8 4z" fill="#DC2626"/><circle cx="49" cy="30" r="2.6" fill="#991B1B"/>' +
        '<path d="M26 48h12" stroke="#4338CA" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>'
    ),
    112: svgWrap(
      '<rect width="64" height="64" fill="#E7ECFF"/>' +
        '<circle cx="50" cy="12" r="2" fill="#FDE047"/><circle cx="12" cy="20" r="1.5" fill="#FDE047"/><circle cx="54" cy="48" r="1.4" fill="#A5B4FC"/>' +
        '<circle cx="32" cy="34" r="23" fill="#FFFFFF" stroke="#C7D2FE" stroke-width="3"/>' +
        '<rect x="16" y="22" width="32" height="23" rx="11.5" fill="#1E3A8A"/>' +
        '<rect x="19" y="24" width="26" height="12" rx="6" fill="#38BDF8" opacity=".55"/>' +
        '<circle cx="25" cy="35" r="2.4" fill="#E0F2FE"/><circle cx="39" cy="35" r="2.4" fill="#E0F2FE"/>' +
        '<path d="M27 40.5q5 3 10 0" stroke="#BAE6FD" stroke-width="1.8" fill="none" stroke-linecap="round"/>' +
        '<path d="M10 45c3 8 11 14 22 14s19-6 22-14" fill="none" stroke="#C7D2FE" stroke-width="2.5"/>' +
        '<circle cx="11" cy="40" r="4" fill="#E0E7FF" stroke="#A5B4FC" stroke-width="2"/><circle cx="53" cy="40" r="4" fill="#E0E7FF" stroke="#A5B4FC" stroke-width="2"/>'
    )
  };

  function avatarSVG(av) {
    var s = AVATAR_SVGS[+av];
    return s || null;
  }

  function builtinAv() {
    return 101 + Math.floor(Math.random() * AVATARS.length);
  }

  var INI_COLORS = ['#5B4BC4', '#2563C9', '#C2414E', '#1A7A53', '#A6560F', '#147C8C', '#A8407E'];

  function initialOf(name) {
    var m = String(name || '').trim().match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '؟';
  }

  function avatarContent(p) {
    p = p || {};
    if (validPic(p.pic)) {
      return '<img src="' + esc(p.pic) + '" alt="">';
    }
    var svg = avatarSVG(p.av);
    if (svg) return svg;
    if (p.bot) return avatarSVG(105);
    var idx = Math.abs(+p.av || 1) % INI_COLORS.length;
    return '<span class="ini" style="background:' + INI_COLORS[idx] + '">' + esc(initialOf(p.name)) + '</span>';
  }

  function avatarHTML(p, opts) {
    opts = opts || {};
    var style = '--ring:' + (opts.ring || '#4C8DFF');
    if (opts.size) style += ';--size:' + (+opts.size) + 'px';
    var cls = 'avatar' + (opts.cls ? ' ' + opts.cls : '');
    var aria = opts.aria ? ' role="img" aria-label="' + esc(opts.aria) + '"' : ' aria-hidden="true"';
    return '<span class="' + cls + '" style="' + style + '"' + aria + '><span>' + avatarContent(p) + '</span></span>';
  }

  /* ---------- image upload ---------- */

  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type || '')) return reject(err('bad_image'));
      if (file.size > 12 * 1024 * 1024) return reject(err('big_image'));
      var fr = new FileReader();
      fr.onerror = function () {
        reject(err('bad_image'));
      };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () {
          reject(err('bad_image'));
        };
        img.onload = function () {
          try {
            var side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
            if (!side) return reject(err('bad_image'));
            var sx = ((img.naturalWidth || img.width) - side) / 2;
            var sy = ((img.naturalHeight || img.height) - side) / 2;
            function make(size, type, q) {
              var c = document.createElement('canvas');
              c.width = c.height = size;
              var ctx = c.getContext('2d');
              ctx.fillStyle = '#0d1b3d';
              ctx.fillRect(0, 0, size, size);
              ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
              return c.toDataURL(type, q);
            }
            var attempts = [
              [144, 'image/webp', 0.82],
              [120, 'image/webp', 0.74],
              [112, 'image/jpeg', 0.8],
              [96, 'image/jpeg', 0.72]
            ];
            var out = '';
            for (var i = 0; i < attempts.length; i++) {
              var a = attempts[i];
              out = make(a[0], a[1], a[2]);
              if (validPic(out)) break;
              out = '';
            }
            if (!out || !validPic(out)) return reject(err('bad_image'));
            resolve(out);
          } catch (e) {
            reject(err('bad_image'));
          }
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ---------- small sound test (menu) ---------- */

  var testCtx = null;
  function testBeep(kind) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      testCtx = testCtx || new AC();
      if (testCtx.state === 'suspended') testCtx.resume();
      var t = testCtx.currentTime;
      var notes = kind === 'win' ? [523, 659, 784, 1047] : kind === 'lose' ? [392, 330, 262] : [740, 988];
      notes.forEach(function (f, i) {
        var o = testCtx.createOscillator();
        var g = testCtx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, t + i * 0.11);
        g.gain.setValueAtTime(0.0001, t + i * 0.11);
        g.gain.linearRampToValueAtTime(0.22, t + i * 0.11 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0008, t + i * 0.11 + 0.22);
        o.connect(g);
        g.connect(testCtx.destination);
        o.start(t + i * 0.11);
        o.stop(t + i * 0.11 + 0.26);
      });
    } catch (e) {}
  }

  /* ---------- toast ---------- */

  function toast(text) {
    try {
      document.querySelectorAll('.toast.axo-toast').forEach(function (n) {
        n.remove();
      });
      var el = document.createElement('div');
      el.className = 'toast axo-toast';
      el.setAttribute('role', 'status');
      el.textContent = text;
      document.body.appendChild(el);
      setTimeout(function () {
        el.remove();
      }, 2600);
    } catch (e) {}
  }

  /* ---------- MQTT-over-WSS bus (multi broker, dedupe) ---------- */

  function createBus() {
    var tabId = 't' + uid(12);
    var subs = new Map();
    var clients = [];
    var queue = [];
    var seen = new Map();
    var seq = 0;
    var status = 'connecting';
    var statusCbs = new Set();
    var connectCbs = new Set();
    var closed = false;
    var mqttLib = window.mqtt;

    function onlineClients() {
      return clients.filter(function (c) {
        return c.connected;
      });
    }

    function setStatus(ns) {
      if (status === ns) return;
      status = ns;
      statusCbs.forEach(function (fn) {
        try {
          fn(status);
        } catch (e) {}
      });
    }

    function pruneSeen() {
      if (seen.size < 450) return;
      var cut = Date.now() - 240000;
      seen.forEach(function (ts, id) {
        if (ts < cut) seen.delete(id);
      });
      while (seen.size > 450) {
        var first = seen.keys().next();
        if (first.done) break;
        seen.delete(first.value);
      }
    }

    function parseAndDeliver(topic, payload) {
      var msg;
      try {
        msg = JSON.parse(String(payload));
      } catch (e) {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg._from === tabId) return;
      if (msg._id) {
        if (seen.has(msg._id)) return;
        seen.set(msg._id, Date.now());
        pruneSeen();
      }
      var set = subs.get(topic);
      if (!set) return;
      set.forEach(function (fn) {
        try {
          fn(msg, topic);
        } catch (e) {
          if (window.console) console.error('[axo]', e);
        }
      });
    }

    function onClientConnect(client) {
      if (closed) return;
      var isFirst = !client.connected;
      client.connected = true;
      if (!isFirst) return;
      // (re)subscribe everything on this connection (clean session)
      subs.forEach(function (_set, topic) {
        try {
          client.c.subscribe(topic, { qos: 0 }, function () {});
        } catch (e) {}
      });
      var online = onlineClients();
      if (queue.length) {
        var batch = queue.splice(0, queue.length);
        batch.forEach(function (item) {
          online.forEach(function (oc) {
            try {
              oc.c.publish(item.topic, item.payload, { qos: 1, retain: !!item.retain });
            } catch (e) {}
          });
        });
      }
      if (status !== 'online') setStatus('online');
      connectCbs.forEach(function (fn) {
        try {
          fn();
        } catch (e) {}
      });
    }

    function onClientDown(client) {
      if (!client.connected) return;
      client.connected = false;
      if (!onlineClients().length) setStatus('reconnecting');
    }

    if (mqttLib && mqttLib.connect) {
      BROKERS.forEach(function (url, idx) {
        var client;
        try {
          client = mqttLib.connect(url, {
            clientId: 'axo_' + uid(20),
            clean: true,
            keepalive: 30,
            reconnectPeriod: 4000,
            connectTimeout: 8000,
            protocolVersion: 4,
            resubscribe: false
          });
        } catch (e) {
          return;
        }
        var ent = { url: url, c: client, connected: false, idx: idx };
        clients.push(ent);
        client.on('connect', function () {
          onClientConnect(ent);
        });
        client.on('close', function () {
          onClientDown(ent);
        });
        client.on('offline', function () {
          onClientDown(ent);
        });
        client.on('error', function () {
          // mqtt.js will reconnect automatically
        });
        client.on('message', function (topic, payload) {
          parseAndDeliver(topic, payload);
        });
      });
    }

    function sub(topic, fn) {
      var set = subs.get(topic);
      var isNew = !set;
      if (!set) {
        set = new Set();
        subs.set(topic, set);
      }
      set.add(fn);
      if (isNew) {
        onlineClients().forEach(function (oc) {
          try {
            oc.c.subscribe(topic, { qos: 0 }, function () {});
          } catch (e) {}
        });
      }
      return function () {
        set.delete(fn);
        if (!set.size) subs.delete(topic);
      };
    }

    function pub(topic, obj, opts) {
      opts = opts || {};
      var msg = {};
      try {
        msg = Object.assign({}, obj);
      } catch (e) {}
      msg._id = tabId + '.' + ++seq;
      msg._from = tabId;
      msg._ts = Date.now();
      var payload;
      try {
        payload = JSON.stringify(msg);
      } catch (e) {
        return null;
      }
      var online = onlineClients();
      if (!online.length) {
        queue.push({ topic: topic, payload: payload, retain: !!opts.retain });
        if (queue.length > 80) queue.splice(0, queue.length - 80);
      } else {
        online.forEach(function (oc) {
          try {
            oc.c.publish(topic, payload, { qos: 1, retain: !!opts.retain });
          } catch (e) {}
        });
      }
      return msg._id;
    }

    function clearRetained(topic) {
      var online = onlineClients();
      if (!online.length) {
        queue.push({ topic: topic, payload: '', retain: true });
        if (queue.length > 80) queue.splice(0, queue.length - 80);
        return;
      }
      online.forEach(function (oc) {
        try {
          oc.c.publish(topic, '', { qos: 1, retain: true });
        } catch (e) {}
      });
    }

    function waitOnline(timeout) {
      return new Promise(function (resolve) {
        if (onlineClients().length) return resolve(true);
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          resolve(false);
        }, timeout || 8000);
        var off = onStatus(function (st) {
          if (st === 'online' && !done) {
            done = true;
            clearTimeout(timer);
            off();
            resolve(true);
          }
        });
      });
    }

    function onStatus(fn) {
      statusCbs.add(fn);
      try {
        fn(status);
      } catch (e) {}
      return function () {
        statusCbs.delete(fn);
      };
    }

    function onConnect(fn) {
      connectCbs.add(fn);
      return function () {
        connectCbs.delete(fn);
      };
    }

    function close(graceMs) {
      if (closed) return;
      closed = true;
      var list = clients.slice();
      clients.length = 0;
      subs.clear();
      statusCbs.clear();
      connectCbs.clear();
      var endAll = function () {
        list.forEach(function (ent) {
          try {
            ent.c.end(true);
          } catch (e) {}
        });
      };
      if (graceMs > 0) setTimeout(endAll, graceMs);
      else endAll();
    }

    return {
      tabId: tabId,
      sub: sub,
      pub: pub,
      clearRetained: clearRetained,
      close: close,
      waitOnline: waitOnline,
      onStatus: onStatus,
      onConnect: onConnect,
      any: function () {
        return onlineClients().length > 0;
      },
      status: function () {
        return status;
      }
    };
  }

  /* ---------- «دیوار الماسی» hooks (invisible) ----------
     Amin's game above is untouched visually: with a signed diamond
     link (?diamond=&api=) the page claims its seat, then plays the
     exact same menu/room/game.  Behind the scenes each own move is
     reported to the Axo validator so the prize cannot be forged.
     Without the link, free play behaves exactly as before. */
  var SS_DIAMOND_PENDING = 'axo:diamond:pending';
  var SS_DIAMOND_SESSION = 'axo:diamond:session';
  var SS_DIAMOND_QUEUE = 'axo:diamond:queue';
  var SS_DIAMOND_SEEN = 'axo:diamond:seen';
  var DIAMOND_API_RE = /^https:\/\/[a-z0-9-]+\.(?:app\.lhr\.life|free\.pinggy\.net)$/;
  var DIAMOND_TOKEN_RE = /^\d+\.[01]\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

  function diamondRead(key) {
    try {
      var raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function diamondWrite(key, value) {
    try {
      if (value == null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  // Capture the signed link params, then strip them from the URL.
  try {
    var dq = new URL(location.href).searchParams;
    var dToken = dq.get('diamond'), dApi = dq.get('api');
    if (dToken || dApi) {
      if (dToken && dApi && DIAMOND_TOKEN_RE.test(dToken) &&
          DIAMOND_API_RE.test(dApi)) {
        diamondWrite(SS_DIAMOND_PENDING, { token: dToken, api: dApi });
        // Fresh link for the SAME game (e.g. tunnel/VM restarted
        // mid-game): keep the queued move reports + seen timeouts
        // so they flush to the new endpoint after re-claiming;
        // clearing them desynced the shadow validator (game #6).
        var prevSession = diamondRead(SS_DIAMOND_SESSION);
        var sameGame = prevSession &&
          String(prevSession.gameId) === dToken.split('.')[0] &&
          String(prevSession.seat) === dToken.split('.')[1];
        if (!sameGame) {
          diamondWrite(SS_DIAMOND_SESSION, null);
          diamondWrite(SS_DIAMOND_QUEUE, null);
          diamondWrite(SS_DIAMOND_SEEN, null);
        }
      }
      var clean = new URL(location.href);
      clean.searchParams.delete('diamond');
      clean.searchParams.delete('api');
      history.replaceState(null, '', clean.href);
    }
  } catch (e) {}

  function diamondPending() { return diamondRead(SS_DIAMOND_PENDING); }
  function diamondSession() { return diamondRead(SS_DIAMOND_SESSION); }
  function diamondActive(code) {
    var s = diamondSession();
    return !!(s && s.code && s.token && (!code || s.code === code));
  }

  function diamondPost(session, path, payload) {
    return fetch(session.api + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw err((data && data.error) || 'diamond_http_' + res.status);
        return data;
      });
    });
  }

  function diamondClaim() {
    var pending = diamondPending();
    if (!pending) return Promise.resolve(diamondSession());
    return diamondPost(pending, '/api/diamond/claim', { token: pending.token })
      .then(function (data) {
        var session = {
          api: pending.api, code: data.code, seat: data.seat,
          token: data.token, name: data.name,
          opponentName: data.opponent_name, gameId: data.game_id
        };
        diamondWrite(SS_DIAMOND_SESSION, session);
        diamondWrite(SS_DIAMOND_PENDING, null);
        diamondStartHeartbeat();
        diamondFlushQueue();
        return session;
      });
  }

  var diamondHeartbeatTimer = null;
  function diamondStartHeartbeat() {
    if (diamondHeartbeatTimer || !diamondSession()) return;
    var beat = function () {
      var s = diamondSession();
      if (!s) return;
      diamondPost(s, '/api/diamond/heartbeat',
        { code: s.code, token: s.token }).then(function (data) {
          var queue = diamondRead(SS_DIAMOND_QUEUE) || [];
          if (data && data.status === 'finished' && !queue.length) {
            clearInterval(diamondHeartbeatTimer);
            diamondHeartbeatTimer = null;
            diamondWrite(SS_DIAMOND_SESSION, null);
          }
        }).catch(function () {});
    };
    beat();
    diamondHeartbeatTimer = setInterval(beat, 5000);
  }

  // Sequential, persisted report queue: a reload or a dropped
  // tunnel response must not lose a move (server dedupes by id).
  var diamondSending = false;
  function diamondFlushQueue() {
    if (diamondSending) return;
    var s = diamondSession();
    var queue = diamondRead(SS_DIAMOND_QUEUE) || [];
    if (!s || !queue.length) return;
    diamondSending = true;
    var item = queue[0];
    diamondPost(s, '/api/diamond/action',
      Object.assign({ code: s.code, token: s.token }, item))
      .then(function () {
        var q = (diamondRead(SS_DIAMOND_QUEUE) || [])
          .filter(function (x) { return x.action_id !== item.action_id; });
        diamondWrite(SS_DIAMOND_QUEUE, q.length ? q : null);
        diamondSending = false;
        diamondFlushQueue();
      })
      .catch(function (e) {
        diamondSending = false;
        var msg = String((e && e.code) || '');
        if (/^diamond_http_(400|403|404|409|422)$/.test(msg) ||
            /مجاز نیست|تمام شده|نوبت شما نیست|گذشته است/.test(msg)) {
          // Definitive rejection: drop it so later moves can flow,
          // and tell the player plainly (money is at stake).
          var q = (diamondRead(SS_DIAMOND_QUEUE) || [])
            .filter(function (x) { return x.action_id !== item.action_id; });
          diamondWrite(SS_DIAMOND_QUEUE, q.length ? q : null);
          toast('ثبت حرکت بازی الماسی ناموفق بود؛ از دکمهٔ گروه لینک تازه بگیر.');
          diamondFlushQueue();
          return;
        }
        setTimeout(diamondFlushQueue, 3000); // transient: retry
      });
  }

  function diamondReport(action) {
    if (!diamondSession()) return;
    var queue = diamondRead(SS_DIAMOND_QUEUE) || [];
    action.action_id = action.action_id || ('a' + uid(14));
    if (!queue.some(function (x) { return x.action_id === action.action_id; })) {
      queue.push(action);
      diamondWrite(SS_DIAMOND_QUEUE, queue);
    }
    diamondFlushQueue();
  }

  // The timeout auto-step Amin's engine makes is observed in the
  // event log by both clients; report it (server checks the
  // deadline passed and the step is legal).  Deduped by event seq.
  function diamondScanEvents(events) {
    if (!diamondSession() || !Array.isArray(events)) return;
    var seen = diamondRead(SS_DIAMOND_SEEN) || {};
    var changed = false;
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (!ev || ev.t !== 'timeout' || seen[ev.seq]) continue;
      var next = events[i + 1];
      if (!next) continue;
      seen[ev.seq] = 1;
      changed = true;
      if (next.t === 'move' && next.c === ev.c && Array.isArray(next.to)) {
        diamondReport({
          type: 'move', r: next.to[0], c: next.to[1], timeout: true,
          action_id: 'timeout-' + ev.seq
        });
      } else if (next.t === 'turn') {
        diamondReport({
          type: 'pass', timeout: true,
          action_id: 'timeout-' + ev.seq
        });
      }
    }
    if (changed) diamondWrite(SS_DIAMOND_SEEN, seen);
  }

  function diamondLeave() {
    var s = diamondSession();
    if (!s) return Promise.resolve();
    return diamondPost(s, '/api/diamond/leave',
      { code: s.code, token: s.token }).catch(function () {});
  }

  if (diamondSession()) {
    diamondStartHeartbeat();
    diamondFlushQueue();
  }

  window.AXO = {
    BROKERS: BROKERS,
    AVATARS: AVATARS,
    SS_ONLINE: SS_ONLINE,
    esc: esc,
    uid: uid,
    err: err,
    genCode: genCode,
    normalizeCode: normalizeCode,
    roomFromLocation: roomFromLocation,
    baseUrl: baseUrl,
    inviteLink: inviteLink,
    topics: topics,
    normalizeName: normalizeName,
    validPic: validPic,
    sanitizeProfile: sanitizeProfile,
    publicProfile: publicProfile,
    getProfile: getProfile,
    saveProfile: saveProfile,
    newClientId: newClientId,
    getPrefs: getPrefs,
    setPref: setPref,
    getStats: getStats,
    recordOnlineResult: recordOnlineResult,
    getOnlineInfo: getOnlineInfo,
    setOnlineInfo: setOnlineInfo,
    clearOnlineInfo: clearOnlineInfo,
    avatars: AVATARS,
    builtinAv: builtinAv,
    avatarSVG: avatarSVG,
    avatarContent: avatarContent,
    avatarHTML: avatarHTML,
    compressImage: compressImage,
    testBeep: testBeep,
    toast: toast,
    createBus: createBus,
    diamondPending: diamondPending,
    diamondSession: diamondSession,
    diamondActive: diamondActive,
    diamondClaim: diamondClaim,
    diamondReport: diamondReport,
    diamondScanEvents: diamondScanEvents,
    diamondLeave: diamondLeave
  };
})();
