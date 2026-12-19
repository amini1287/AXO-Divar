/* AXO menu UI: onboarding, profile chip, settings, create/join room, invite links */
(function () {
  'use strict';
  var A = window.AXO;
  if (!A) return;
  var esc = A.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var fa = function (n) { return String(n == null ? '' : n).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };
  var validPid = function (pid) { return typeof pid === 'string' && /^c[a-z0-9]{8,30}$/.test(pid); };

  var layer = document.createElement('div');
  layer.id = 'axoLayer';
  document.body.appendChild(layer);

  var st = {
    profile: A.getProfile(),
    sheet: { dismiss: true, onClose: null },
    hostCleanup: null,
    joinCancel: null,
    joinBus: null,
    navigating: false
  };

  var layerBusy = false;
  var joinToken = 0;

  /* ---------- sheets ---------- */
  function showSheet(html, opts) {
    opts = opts || {};
    if (st.sheet.onClose) {
      var old = st.sheet.onClose;
      st.sheet.onClose = null;
      try { old(); } catch (e) {}
    }
    layer.innerHTML = '<div class="axo-scrim' + (opts.center ? ' center' : '') + '"><div class="axo-sheet" role="dialog" aria-modal="true">' +
      (opts.center ? '' : '<div class="axo-grab"></div>') + html + '</div></div>';
    document.body.classList.add('axo-locked');
    st.sheet = { dismiss: opts.dismiss !== false, onClose: opts.onClose || null };
    var scrim = layer.firstChild;
    var root = scrim.firstChild;
    if (st.sheet.dismiss) {
      scrim.addEventListener('click', function (e) {
        if (e.target === scrim) closeSheet();
      });
      $$('[data-close]', root).forEach(function (b) { b.addEventListener('click', closeSheet); });
    }
    setTimeout(function () {
      if (!root.isConnected) return;
      var f = root.querySelector('input:not([type=hidden]):not([type=file]), button.btn, button.axo-btn');
      if (f && !('ontouchstart' in window)) { try { f.focus({ preventScroll: true }); } catch (e) {} }
    }, 80);
    return root;
  }
  function closeSheet() {
    var s = st.sheet;
    st.sheet = { dismiss: true, onClose: null };
    layer.innerHTML = '';
    document.body.classList.remove('axo-locked');
    if (s.onClose) { try { s.onClose(); } catch (e) {} }
  }
  addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && st.sheet.dismiss && layer.firstChild) closeSheet();
  });

  /* ---------- profile chip ---------- */
  function refreshChip() {
    var chip = document.getElementById('axoChip');
    if (!chip) return;
    var p = st.profile;
    if (!p) { chip.hidden = true; chip.innerHTML = ''; return; }
    chip.hidden = false;
    chip.innerHTML = A.avatarHTML(p, { size: 29, ring: '#7dd3fc' }) +
      '<span class="axo-chip-name">' + esc(p.name) + '</span>' +
      '<svg class="axo-gear" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z"/></svg>';
    chip.setAttribute('aria-label', 'تنظیمات و پروفایل ' + p.name);
  }

  /* ---------- shared profile form ---------- */
  function profileFormHTML(p, label) {
    return '<form class="axo-profile-form" id="axoProfileForm" novalidate>' +
      '<div class="axo-profile-row">' +
        '<div class="axo-ava-lg" id="axoPreview"></div>' +
        '<label class="axo-field"><span>اسم نمایشی</span><input class="axo-input" id="axoName" maxlength="16" autocomplete="nickname" placeholder="مثلاً آرش" value="' + esc(p && p.name || '') + '"></label>' +
      '</div>' +
      '<div class="axo-pick-head"><span>عکس پروفایل</span><small>۱۲ طرح آماده یا عکس خودت</small></div>' +
      '<div class="axo-grid" id="axoAvGrid"></div>' +
      '<p class="axo-err" id="axoFormErr" role="alert" hidden></p>' +
      '<button class="axo-btn block" id="axoProfileSave" type="submit">' + label + '</button>' +
    '</form>';
  }

  function bindProfileForm(root, existing, opts) {
    opts = opts || {};
    var temp = {
      name: existing && existing.name || '',
      av: existing && existing.av || A.builtinAv(),
      pic: existing && existing.pic || ''
    };
    if (!temp.pic && !A.avatarSVG(temp.av)) temp.av = A.builtinAv();
    var form = $('#axoProfileForm', root);
    var preview = $('#axoPreview', root);
    var grid = $('#axoAvGrid', root);
    var nameEl = $('#axoName', root);
    var errEl = $('#axoFormErr', root);
    function showErr(msg) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
    }
    var uploadSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5M12 16V3m0 0L7.5 7.5M12 3l4.5 4.5"/></svg>';
    function draw() {
      preview.innerHTML = A.avatarHTML(temp, { size: 74, ring: '#ffffff22' });
      var h = '';
      A.AVATARS.forEach(function (av) {
        var sel = !temp.pic && temp.av === av.id;
        h += '<button type="button" class="axo-avbtn' + (sel ? ' sel' : '') + '" data-av="' + av.id + '" aria-label="' + esc(av.name) + '" aria-pressed="' + sel + '">' +
          A.avatarHTML({ av: av.id }, { size: 54, ring: 'transparent' }) + '</button>';
      });
      h += '<label class="axo-avbtn upload' + (temp.pic ? ' sel' : '') + '" tabindex="0" role="button" aria-label="بارگذاری عکس">' +
        (temp.pic ? '<img src="' + esc(temp.pic) + '" alt=""><span class="axo-up-badge">تغییر عکس</span>' : uploadSvg + '<span>عکس خودم</span>') +
        '<input type="file" accept="image/*" aria-label="انتخاب عکس"></label>';
      grid.innerHTML = h;
      $$('[data-av]', grid).forEach(function (b) {
        b.addEventListener('click', function () {
          temp.av = +b.getAttribute('data-av');
          temp.pic = '';
          showErr('');
          draw();
        });
      });
      var file = $('input[type=file]', grid);
      var lbl = $('.axo-avbtn.upload', grid);
      lbl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); }
      });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        showErr('');
        A.compressImage(f).then(function (url) {
          temp.pic = url;
          draw();
        }, function () {
          showErr('عکس خونده نشد؛ یه عکس JPG یا PNG دیگه امتحان کن.');
          file.value = '';
        });
      });
    }
    draw();
    nameEl.addEventListener('input', function () { showErr(''); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = A.normalizeName(nameEl.value);
      if (!name) {
        showErr('اسمت رو بین ۲ تا ۱۶ حرف بنویس.');
        nameEl.focus();
        return;
      }
      temp.name = name;
      var saved = A.saveProfile({ name: name, av: temp.av, pic: temp.pic, clientId: existing && existing.clientId });
      st.profile = saved;
      refreshChip();
      showErr('');
      if (opts.onSaved) opts.onSaved(saved);
    });
  }

  /* ---------- onboarding ---------- */
  function openOnboarding(onDone) {
    var html = '<div class="axo-head"><h2>خوش اومدی به دیوار!</h2></div>' +
      '<p class="axo-lead">قبل از شروع، یه اسم و عکس برای خودت انتخاب کن. بعداً هم از تنظیمات می‌تونی عوضشون کنی.</p>' +
      profileFormHTML(null, 'بزن بریم') +
      '<p class="axo-lead small">نیازی به ثبت‌نام نیست؛ پروفایل فقط توی همین مرورگر ذخیره می‌شه.</p>';
    var root = showSheet(html, { dismiss: false });
    bindProfileForm(root, null, {
      onSaved: function (p) {
        closeSheet();
        if (onDone) onDone(p);
      }
    });
  }

  /* ---------- settings ---------- */
  function resetLocalAccount() {
    try {
      ['axo:profile:v1', 'axo:prefs:v1', 'axo:stats:v1', 'axo:recorded:v1'].forEach(function (k) { localStorage.removeItem(k); });
      ['axo:online', 'arg-demo:demo_divar', 'arg-demo:dmid'].forEach(function (k) { sessionStorage.removeItem(k); });
    } catch (e) {}
    st.profile = null;
    refreshChip();
  }

  function openSettings() {
    if (!st.profile) { openOnboarding(function () { refreshChip(); }); return; }
    var prefs = A.getPrefs();
    var stats = A.getStats();
    var pct = stats.games ? Math.round(stats.wins / stats.games * 100) : 0;
    var html = '<div class="axo-head"><h2>تنظیمات</h2><button type="button" class="axo-x" data-close aria-label="بستن">×</button></div>' +
      profileFormHTML(st.profile, 'ذخیرهٔ مشخصات') +
      '<div class="axo-section-title">صدا و لمس</div>' +
      '<div class="axo-row"><div>صدای بازی<small>افکت حرکت، دیوار و پایان بازی</small></div>' +
        '<div class="axo-row-tools"><button type="button" class="axo-chipbtn" id="axoSndTest">پخش آزمایشی</button>' +
        '<input type="checkbox" class="axo-switch" id="axoSound" aria-label="صدای بازی"' + (prefs.sound ? ' checked' : '') + '></div></div>' +
      '<div class="axo-row"><div>لرزش (هپتیک)<small>روی گوشی‌های پشتیبانی‌شده</small></div>' +
        '<input type="checkbox" class="axo-switch" id="axoHaptics" aria-label="لرزش"' + (prefs.haptics ? ' checked' : '') + '></div>' +
      '<div class="axo-section-title">آمار بازی آنلاین</div>' +
      '<div class="axo-stats"><div class="axo-stat"><b>' + fa(stats.games) + '</b><span>بازی</span></div>' +
        '<div class="axo-stat"><b>' + fa(stats.wins) + '</b><span>برد</span></div>' +
        '<div class="axo-stat"><b>' + fa(pct) + '٪</b><span>نرخ برد</span></div></div>' +
      '<div class="axo-row"><div>بازی آنلاین چطوره؟<small>با «ساختن اتاق» یه لینک دعوت یا کد ۶ حرفی می‌گیری و دوستت مستقیم به همون بازی وصل می‌شه؛ بدون ثبت‌نام.</small></div></div>' +
      '<div class="axo-row"><div>پاک‌کردن حساب محلی<small>پروفایل، آمار و تنظیمات این مرورگر پاک می‌شه.</small></div>' +
        '<button type="button" class="axo-linkbtn danger" id="axoReset">پاک کن</button></div>';
    var root = showSheet(html, { dismiss: true });
    bindProfileForm(root, st.profile, {
      onSaved: function () { A.toast('مشخصات ذخیره شد'); }
    });
    $('#axoSound', root).addEventListener('change', function () {
      A.setPref('sound', this.checked);
      if (this.checked) A.testBeep('tap');
    });
    $('#axoSndTest', root).addEventListener('click', function () { A.testBeep('win'); });
    $('#axoHaptics', root).addEventListener('change', function () {
      A.setPref('haptics', this.checked);
      if (this.checked && navigator.vibrate) { try { navigator.vibrate(25); } catch (e) {} }
    });
    var reset = $('#axoReset', root), armed = false, armTimer = null;
    reset.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        reset.textContent = 'مطمئنی؟ دوباره بزن';
        clearTimeout(armTimer);
        armTimer = setTimeout(function () { armed = false; if (reset.isConnected) reset.textContent = 'پاک کن'; }, 3000);
        return;
      }
      clearTimeout(armTimer);
      closeSheet();
      resetLocalAccount();
      openOnboarding(function () { refreshChip(); });
    });
  }

  /* ---------- host: create room ---------- */
  function lobbyHTML(code, hostPub) {
    return '<div class="axo-head"><h2>اتاق آنلاین</h2><button type="button" class="axo-x" id="axoLobbyX" aria-label="بستن اتاق">×</button></div>' +
      '<p class="axo-lead">این لینک رو برای دوستت بفرست یا کدش رو بگو؛ با ورودش بازی خودکار شروع می‌شه.</p>' +
      '<div class="axo-code" id="axoLobbyCode" dir="ltr">' + esc(code) + '</div>' +
      '<div class="axo-linkrow"><input id="axoInviteLink" dir="ltr" readonly aria-label="لینک دعوت" value="' + esc(A.inviteLink(code)) + '">' +
        '<button type="button" class="axo-chipbtn" id="axoCopyLink">کپی لینک</button></div>' +
      '<div class="axo-invite-card">' + A.avatarHTML(hostPub, { size: 40, ring: '#7dd3fc' }) +
        '<div><b>میزبان: ' + esc(hostPub.name) + '</b><small>کلاسیک دو نفره · تختهٔ ۹×۹ · هر نفر ۱۰ دیوار</small></div></div>' +
      '<div class="axo-wait axo-wait-pulse" id="axoLobbyWait"><span class="axo-spin"></span><span>در انتظار ورود حریف…</span></div>' +
      '<button type="button" class="axo-btn light sm block" id="axoLobbyCancel">بستن اتاق</button>';
  }

  function copyText(text, btn) {
    function done(ok) {
      if (!btn.isConnected) return;
      if (!btn.dataset.label) btn.dataset.label = btn.textContent;
      btn.textContent = ok ? 'کپی شد ✓' : 'کپی نشد';
      if (ok) A.toast('لینک دعوت کپی شد');
      setTimeout(function () { if (btn.isConnected) btn.textContent = btn.dataset.label || 'کپی لینک'; }, 1600);
    }
    function fallback() {
      var inp = document.getElementById('axoInviteLink');
      var ok = false;
      if (inp) {
        inp.focus();
        inp.select();
        try { inp.setSelectionRange(0, inp.value.length); } catch (e) {}
        try { ok = document.execCommand('copy'); } catch (e) {}
      }
      done(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else fallback();
  }

  function startCreate(forcedCode) {
    if (st.navigating) return;
    if (!st.profile) { openOnboarding(function () { startCreate(forcedCode); }); return; }
    var bus = A.createBus();
    var cancelled = false, joined = false, hb = null, code = null, topics = null;
    function cleanup(clear) {
      if (cancelled) return;
      cancelled = true;
      if (hb) { clearInterval(hb); hb = null; }
      if (clear && topics) {
        try { bus.clearRetained(topics.meta); bus.clearRetained(topics.state); } catch (e) {}
        try { bus.close(900); } catch (e) {}
      } else {
        try { bus.close(); } catch (e) {}
      }
    }
    st.hostCleanup = function () { cleanup(true); };
    var root = showSheet(
      '<div class="axo-head"><h2>ساختن اتاق آنلاین</h2><button type="button" class="axo-x" id="axoBusyX" aria-label="لغو">×</button></div>' +
      '<div class="axo-wait"><span class="axo-spin"></span><span>در حال آماده‌سازی اتاق…</span></div>' +
      '<p class="axo-lead small">اتاق روی اینترنت ساخته می‌شه تا دوستت با لینک یا کد بهت وصل بشه.</p>',
      { dismiss: false, onClose: function () { cleanup(true); } }
    );
    root.querySelector('#axoBusyX').addEventListener('click', closeSheet);

    (async function () {
      try {
        var online = await bus.waitOnline(9000);
        if (cancelled) return;
        if (!online) { A.toast('اتصال اینترنت برقرار نشد؛ اتصالت رو بررسی کن و دوباره امتحان کن.'); closeSheet(); return; }
        code = A.normalizeCode(forcedCode) || A.genCode();
        topics = A.topics(code);
        var hostPub = A.publicProfile(st.profile);
        hostPub.clientId = st.profile.clientId;

        bus.sub(topics.join, function (msg) {
          if (cancelled || !msg || msg.t !== 'join') return;
          var pid = msg.pid;
          if (!validPid(pid)) return;
          if (joined) { sendJoinErr(pid, 'full'); return; }
          var gp = msg.profile;
          if (!gp || !A.normalizeName(gp.name)) { sendJoinErr(pid, 'bad_profile'); return; }
          var pub = A.publicProfile({ name: gp.name, av: gp.av, pic: gp.pic, clientId: pid });
          joined = true;
          var oi = { room: code, role: 'host', pid: hostPub.clientId, host: hostPub, guest: pub, round: 0, createdAt: Date.now() };
          A.setOnlineInfo(oi);
          st.navigating = true;
          st.hostCleanup = null;
          bus.pub(topics.meta, { t: 'meta', v: 1, code: code, status: 'playing', host: hostPub, guest: pub, round: 0, rev: 2, updatedAt: Date.now() }, { retain: true });
          bus.pub(topics.res, { t: 'join-ok', to: pid, code: code, host: hostPub, guest: pub, round: 0 });
          var w = document.getElementById('axoLobbyWait');
          if (w) { w.className = 'axo-wait ok'; w.textContent = 'حریف پیدا شد! در حال چیدن میز…'; }
          if (hb) { clearInterval(hb); hb = null; }
          setTimeout(function () {
            location.href = 'play.html?room=' + encodeURIComponent(code) + '&host=1';
          }, 650);
        });
        function sendJoinErr(to, c) {
          bus.pub(topics.res, { t: 'join-err', to: to, code: c });
        }

        bus.pub(topics.meta, { t: 'meta', v: 1, code: code, status: 'open', host: hostPub, guest: null, round: 0, rev: 1, updatedAt: Date.now() }, { retain: true });
        hb = setInterval(function () {
          if (!cancelled && !joined) bus.pub(topics.hb, { t: 'hb', role: 'host', pid: hostPub.clientId, code: code });
        }, 4000);

        // replace busy sheet without invoking its cancel-cleanup for the same room
        st.sheet.onClose = null;
        var lroot = showSheet(lobbyHTML(code, hostPub), {
          dismiss: false,
          onClose: function () { cleanup(true); }
        });
        lroot.querySelector('#axoLobbyX').addEventListener('click', closeSheet);
        lroot.querySelector('#axoLobbyCancel').addEventListener('click', closeSheet);
        var copyBtn = lroot.querySelector('#axoCopyLink');
        copyBtn.addEventListener('click', function () { copyText(A.inviteLink(code), copyBtn); });
      } catch (e) {
        if (cancelled) return;
        A.toast('ساختن اتاق ممکن نشد؛ دوباره امتحان کن.');
        closeSheet();
      }
    })();
  }

  /* ---------- guest: join room ---------- */
  function joinErrText(kind) {
    return ({
      offline: 'اتصال اینترنت برقرار نشد؛ اتصالت رو بررسی کن و دوباره امتحان کن.',
      not_found: 'اتاقی با این کد پیدا نشد یا میزبان آنلاین نیست. کد رو دوباره چک کن.',
      closed: 'این اتاق بسته شده یا بازی‌اش تموم شده. از میزبان بخواه اتاق تازه بسازه.',
      full: 'این اتاق پره یا بازی‌اش شروع شده.',
      no_answer: 'میزبان جواب نداد؛ ممکنه آنلاین نباشه. کمی بعد دوباره امتحان کن.',
      bad_profile: 'مشخصات پروفایل درست نیست؛ از تنظیمات دوباره ذخیره‌اش کن.',
      failed: 'ورود به اتاق ممکن نشد؛ دوباره امتحان کن.'
    })[kind] || 'ورود به اتاق ممکن نشد؛ دوباره امتحان کن.';
  }

  function openJoinSheet(opts) {
    opts = opts || {};
    if (!st.profile) { openOnboarding(function () { openJoinSheet(opts); }); return; }
    var html = '<div class="axo-head"><h2>ورود به اتاق</h2><button type="button" class="axo-x" data-close aria-label="بستن">×</button></div>' +
      '<p class="axo-lead">کد ۶ حرفی اتاق رو وارد کن یا لینک دعوت رو بچسبون.</p>' +
      '<form id="axoJoinForm" class="axo-profile-form" novalidate>' +
        '<label class="axo-field"><span>کد یا لینک دعوت</span><input class="axo-input ltr" id="axoCode" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="K7M2QX" aria-describedby="axoJoinErr"></label>' +
        '<p class="axo-err" id="axoJoinErr" role="alert" hidden></p>' +
        '<div class="axo-wait" id="axoJoinWait" hidden><span class="axo-spin"></span><span id="axoJoinWaitText">در حال پیدا کردن اتاق…</span></div>' +
        '<button class="axo-btn block" id="axoJoinSubmit" type="submit">ورود به اتاق</button>' +
      '</form>' +
      '<p class="axo-lead small">وقتی وارد شدی، بازی خودکار شروع می‌شه.</p>';
    var myToken = ++joinToken;
    var root = showSheet(html, {
      dismiss: true,
      onClose: function () {
        if (st.joinCancel) { var c = st.joinCancel; st.joinCancel = null; c(); }
      }
    });
    var input = $('#axoCode', root);
    var form = $('#axoJoinForm', root);
    var errEl = $('#axoJoinErr', root);
    var waitEl = $('#axoJoinWait', root);
    var waitTxt = $('#axoJoinWaitText', root);
    var btn = $('#axoJoinSubmit', root);
    function showErr(msg) { errEl.textContent = msg || ''; errEl.hidden = !msg; }
    input.value = opts.code || '';
    if (opts.error) showErr(opts.error);
    input.addEventListener('input', function () {
      showErr('');
      if (input.value.indexOf('://') < 0 && input.value.indexOf('room=') < 0) {
        var v = input.value.toUpperCase();
        if (v !== input.value) input.value = v;
      }
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (btn.disabled) return;
      var c = A.normalizeCode(input.value);
      if (!c) {
        showErr('کد اتاق ۶ حرف یا عدده؛ مثلاً K7M2QX. می‌تونی لینک دعوت رو هم بچسبونی.');
        input.focus();
        return;
      }
      begin(c);
    });

    function begin(code) {
      btn.disabled = true;
      input.disabled = true;
      showErr('');
      waitEl.hidden = false;
      waitEl.className = 'axo-wait';
      waitTxt.textContent = 'در حال پیدا کردن اتاق ' + code + '…';
      var bus = A.createBus();
      var done = false, hostMeta = null, timeoutId = null, joinRetry = null;
      st.joinBus = bus;
      function finishCleanup() {
        clearTimeout(timeoutId);
        if (joinRetry) { clearInterval(joinRetry); joinRetry = null; }
        try { bus.close(); } catch (e) {}
        if (st.joinBus === bus) st.joinBus = null;
        if (st.joinCancel === cancel) st.joinCancel = null;
      }
      function cancel() {
        if (done) return;
        done = true;
        finishCleanup();
      }
      st.joinCancel = cancel;
      function resetForm() {
        btn.disabled = false;
        input.disabled = false;
        waitEl.hidden = true;
      }
      function fail(kind) {
        if (done) return;
        done = true;
        finishCleanup();
        if (myToken !== joinToken || !root.isConnected) return;
        resetForm();
        showErr(joinErrText(kind));
      }
      var topics = null;
      function succeed(msg) {
        if (done) return;
        done = true;
        clearTimeout(timeoutId);
        if (joinRetry) { clearInterval(joinRetry); joinRetry = null; }
        var hostPub = msg.host || (hostMeta && hostMeta.host);
        if (!hostPub) hostPub = { name: 'میزبان', av: 101, pic: '', clientId: '' };
        var guestPub = msg.guest || A.publicProfile(st.profile);
        var oi = { room: code, role: 'guest', pid: st.profile.clientId, host: hostPub, guest: guestPub, round: +msg.round || 0, createdAt: Date.now() };
        A.setOnlineInfo(oi);
        st.navigating = true;
        st.joinBus = null;
        st.joinCancel = null;
        waitEl.className = 'axo-wait ok';
        waitEl.innerHTML = '<span>به اتاق وصل شدی! در حال شروع بازی…</span>';
        setTimeout(function () {
          location.href = 'play.html?room=' + encodeURIComponent(code);
        }, 300);
      }
      (async function () {
        var online = await bus.waitOnline(9000);
        if (done) return;
        if (!online) { fail('offline'); return; }
        topics = A.topics(code);
        bus.sub(topics.meta, function (msg) {
          if (done || !msg || msg.t !== 'meta' || msg.code !== code) return;
          hostMeta = msg;
          if (msg.status === 'closed' || msg.status === 'over') { fail('closed'); return; }
          if (msg.status === 'playing') {
            var gp = msg.guest;
            if (!(gp && gp.clientId === st.profile.clientId)) fail('full');
          }
        });
        bus.sub(topics.res, function (msg) {
          if (done || !msg || msg.to !== st.profile.clientId) return;
          if (msg.t === 'join-ok') { if (!msg.code || msg.code === code) succeed(msg); }
          else if (msg.t === 'join-err') fail(msg.code || 'failed');
        });
        await new Promise(function (r) { setTimeout(r, 650); });
        if (done) return;
        if (hostMeta) {
          if (hostMeta.status === 'closed' || hostMeta.status === 'over') { fail('closed'); return; }
          if (hostMeta.status === 'playing' && !(hostMeta.guest && hostMeta.guest.clientId === st.profile.clientId)) { fail('full'); return; }
        }
        waitTxt.textContent = 'در حال ورود به اتاق ' + code + '…';
        var sendJoin = function () {
          if (!done) bus.pub(topics.join, { t: 'join', v: 1, code: code, pid: st.profile.clientId, profile: A.publicProfile(st.profile) });
        };
        sendJoin();
        joinRetry = setInterval(sendJoin, 2000);
        var clearJoinRetry = function () { clearInterval(joinRetry); };
        if (st.joinCancel === cancel) {
          var prevCancel = cancel;
          st.joinCancel = function () { clearJoinRetry(); prevCancel(); };
        }
        timeoutId = setTimeout(function () {
          clearJoinRetry();
          if (done) return;
          fail(hostMeta ? 'no_answer' : 'not_found');
        }, 20000);
      })();
    }

    if (opts.auto && opts.code) {
      var autoCode = A.normalizeCode(opts.code);
      if (autoCode) begin(autoCode);
    }
  }

  /* ---------- boot ---------- */
  var q = new URL(location.href).searchParams;
  var rawRoom = q.get('room');
  var invite = A.roomFromLocation();
  var badRoom = !!(rawRoom && !invite);
  if (rawRoom) {
    try { history.replaceState(null, '', A.baseUrl()); } catch (e) {}
  }

  var chip = document.getElementById('axoChip');
  if (chip) chip.addEventListener('click', openSettings);
  var createBtn = document.getElementById('axoCreate');
  if (createBtn) createBtn.addEventListener('click', startCreate);
  var joinBtn = document.getElementById('axoJoin');
  if (joinBtn) joinBtn.addEventListener('click', function () { openJoinSheet({}); });
  refreshChip();

  function startInviteFlow() {
    if (invite) openJoinSheet({ code: invite, auto: true });
    else if (badRoom) openJoinSheet({ error: 'لینک دعوت معتبر نیست؛ کد اتاق رو دستی وارد کن.' });
  }

  // «دیوار الماسی»: claim the signed seat, then enter Amin's own
  // flow — creator sees his lobby with the room code, joiner
  // auto-joins that code.  No extra screens.
  function startDiamondFlow(session) {
    if (!st.profile) {
      var seeded = A.saveProfile({
        name: A.normalizeName(session.name) || 'بازیکن', av: 101, pic: ''
      });
      st.profile = seeded;
      refreshChip();
    }
    if (session.seat === 0) startCreate(session.code);
    else openJoinSheet({ code: session.code, auto: true });
  }

  if (A.diamondPending && A.diamondPending()) {
    A.diamondClaim().then(startDiamondFlow, function () {
      A.toast('لینک بازی الماسی نامعتبر یا منقضی شده؛ از دکمهٔ گروه لینک تازه بگیر.');
      if (!st.profile) openOnboarding(function () { refreshChip(); startInviteFlow(); });
      else startInviteFlow();
    });
  } else if (!st.profile) {
    openOnboarding(function () { refreshChip(); startInviteFlow(); });
  } else {
    startInviteFlow();
  }

  addEventListener('pagehide', function () {
    if (st.joinCancel) { var jc = st.joinCancel; st.joinCancel = null; jc(); }
    if (st.hostCleanup && !st.navigating) { var hc = st.hostCleanup; st.hostCleanup = null; try { hc(); } catch (e) {} }
  });

  window.AXOMenu = { openSettings: openSettings, startCreate: startCreate, openJoinSheet: openJoinSheet };
})();
