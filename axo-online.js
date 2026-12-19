/* AXO online play glue: detects online context, hooks GC, patches result sheet */
(function () {
  'use strict';
  var A = window.AXO;
  if (!A) return;

  var params = new URL(location.href).searchParams;
  var roomParam = A.normalizeCode(params.get('room'));
  var info = A.getOnlineInfo();
  var prof = A.getProfile();
  var env = null;

  if (roomParam) {
    if (info && info.room === roomParam && (info.role === 'host' || info.role === 'guest')) {
      env = { code: roomParam, role: info.role, info: info };
    } else {
      env = {
        code: roomParam, role: 'guest',
        info: { room: roomParam, role: 'guest', pid: prof ? prof.clientId : '', host: null, guest: prof, round: 0 }
      };
    }
  } else if (info && info.room) {
    var ic = A.normalizeCode(info.room);
    if (ic) env = { code: ic, role: info.role === 'host' ? 'host' : 'guest', info: info };
  }

  var onlineClient = null;
  var realGC = null;

  function errTextMap(code) {
    return ({
      host_offline: 'ارتباط با میزبان برقرار نشد؛ کمی بعد دوباره تلاش میشه',
      room_closed: 'اتاق بسته شده',
      timeout: 'پاسخ میزبان نرسید؛ دوباره امتحان کن',
      over: 'بازی تموم شده',
      peer_left: 'حریف اتاق رو ترک کرده',
      left: 'از اتاق خارج شدی',
      online_setup: 'چیدن میز آنلاین ممکن نشد؛ دوباره امتحان کن',
      unauthorized: 'این اتاق مال تو نیست'
    })[code] || null;
  }

  function resultHTML(html, code) {
    var safe = A.esc(code);
    html = html.replace('<p>بازی تمرینی با ربات</p>',
      '<p>بازی آنلاین دو نفره · کد اتاق <bdi dir="ltr" class="axo-room-code">' + safe + '</bdi></p>');
    html = html.replace(/<a class="btn btn-block" href="play\.html\?start=[^"]*">[^<]*<\/a>/,
      '<button type="button" class="btn btn-block" id="axoRematch">بازی مجدد</button>');
    html = html.replace(/<a class="btn btn-light btn-block" href="index\.html">[^<]*<\/a>/,
      '<button type="button" class="btn btn-light btn-block" id="axoHome">بازگشت به منو</button>');
    html += '<p class="axo-res-note" id="axoResNote" role="status" aria-live="polite"></p>';
    return html;
  }

  function syncSheet(adapter) {
    var btn = document.getElementById('axoRematch');
    if (!btn || !adapter || typeof adapter.resultState !== 'function') return;
    var st = adapter.resultState();
    var note = document.getElementById('axoResNote');
    if (A.diamondActive && A.diamondActive(env.code)) {
      btn.textContent = 'بازی الماسی تمام شد';
      btn.disabled = true;
      if (note) {
        note.textContent = 'نتیجه و جایزه از بات ثبت می‌شه.';
        note.hidden = false;
      }
      return;
    }
    var label = 'بازی مجدد', disabled = false, rec = false, text = '';
    if (st.role === 'host') {
      if (st.starting) { label = 'شروع دوباره…'; disabled = true; text = 'در حال چیدن میز تازه…'; }
      else if (st.peerGone) { label = 'حریف رفت'; disabled = true; text = 'حریف دیگه توی اتاق نیست؛ برای بازی تازه به منو برگرد.'; }
      else if (st.localReady) {
        label = st.peerReady ? 'شروع دوباره…' : 'در انتظار حریف…'; disabled = true;
        text = 'درخواست بازی مجدد فرستاده شد؛ منتظر جواب حریف بمان…';
      } else if (st.peerReady) { label = 'قبول بازی مجدد'; disabled = false; rec = true; text = 'حریف بازی مجدد را می‌خواهد!'; }
    } else {
      if (st.closed) { label = 'اتاق بسته شد'; disabled = true; text = 'میزبان اتاق را بست.'; }
      else if (st.starting) { label = 'شروع دوباره…'; disabled = true; text = 'میزبان هم آماده است؛ در حال شروع…'; }
      else if (st.localReady) {
        label = st.peerReady ? 'شروع دوباره…' : 'در انتظار میزبان…'; disabled = true;
        text = 'درخواست فرستاده شد؛ منتظر جواب میزبان بمان…';
      } else if (st.peerReady) { label = 'قبول بازی مجدد'; disabled = false; rec = true; text = 'میزبان بازی مجدد را پیشنهاد می‌دهد.'; }
      else if (st.peerGone) { label = 'حریف رفت'; disabled = true; text = 'ارتباط میزبان قطع شد؛ برای بازی تازه به منو برگرد.'; }
    }
    btn.textContent = label;
    btn.disabled = disabled || !!st.starting;
    btn.classList.toggle('axo-rec', rec);
    if (note) { note.textContent = text; note.hidden = !text; }
  }

  function bindSheet(adapter, node) {
    var rematch = node.querySelector('#axoRematch');
    var home = node.querySelector('#axoHome');
    if (rematch) rematch.addEventListener('click', function () { adapter.rematchClick(); syncSheet(adapter); });
    if (home) home.addEventListener('click', function () { adapter.goHome(); });
    syncSheet(adapter);
  }

  var ui = { resultHTML: resultHTML, bindSheet: bindSheet, sync: syncSheet };

  function setupOnline(v, engine) {
    var bus = A.createBus();
    var ctx = { A: A, v: v, engine: engine, bus: bus, env: env, code: env.code, profile: prof || { name: 'بازیکن', av: A.builtinAv(), pic: '', clientId: A.newClientId() }, ui: ui };
    var parts = window.AXOPlayParts || {};
    var adapter = env.role === 'host' ? parts.createHost(ctx) : parts.createGuest(ctx);
    adapter.transformResultHTML = function (html) { return resultHTML(html, env.code); };
    adapter.attachResultSheet = function (node) { bindSheet(adapter, node); };
    onlineClient = adapter;
    return adapter;
  }

  function install(v) {
    realGC = v;
    var demoVal;
    Object.defineProperty(v, 'demo', {
      configurable: true, enumerable: true,
      get: function () { return demoVal; },
      set: function (d) {
        demoVal = d;
        if (!d || !d.divar) return;
        var engine = d.divar;

        // custom profile faces everywhere in the game UI (bot faces keep original renderer)
        var origFace = v.face;
        v.face = function (t, e, n) {
          if (t && !t.bot && (A.avatarSVG(t.av) || A.validPic(t.pic))) {
            return A.avatarHTML(t, { ring: e || '#4C8DFF', cls: n || '' });
          }
          return origFace(t, e, n);
        };

        // extra error copy for online-only error codes
        var origErr = v.errText;
        v.errText = function (t) {
          var extra = t && errTextMap(t.code);
          return extra || origErr(t);
        };

        if (!env) return;
        document.body.classList.add('axo-online');

        // prefs synced with the shared AXO profile settings
        try {
          v.S.sound = !!A.getPrefs().sound;
          v.save();
        } catch (e) {}
        var origSetSound = v.setSound;
        v.setSound = function (on) {
          origSetSound(on);
          try { A.setPref('sound', !!on); } catch (e) {}
        };

        // wrap result sheet produced by the game once the match is over
        var origSheet = v.sheet;
        v.sheet = function (html, opts) {
          if (onlineClient && typeof html === 'string' && html.indexOf('dv-res') >= 0) {
            var patched = resultHTML(html, env.code);
            var node = origSheet(patched, opts);
            try { bindSheet(onlineClient, node); } catch (e) {}
            return node;
          }
          return origSheet(html, opts);
        };

        // make sure the local bot session cannot leak into an online match
        try {
          if (env.role === 'guest') {
            sessionStorage.removeItem('arg-demo:demo_divar');
          } else {
            var cur = JSON.parse(sessionStorage.getItem('arg-demo:demo_divar') || 'null');
            if (!cur || cur._axoRoom !== env.code || cur._axoRole !== 'host') {
              sessionStorage.removeItem('arg-demo:demo_divar');
              sessionStorage.removeItem('arg-demo:dmid');
            }
          }
        } catch (e) {}

        var adapter = setupOnline(v, engine);
        d.divar = adapter;

        // online status pill
        try {
          var stage = document.getElementById('stage');
          if (stage && !document.getElementById('axoNet')) {
            var net = document.createElement('div');
            net.id = 'axoNet';
            net.setAttribute('role', 'status');
            net.setAttribute('aria-live', 'polite');
            net.innerHTML = '<i></i><span>بازی آنلاین · کد ' + A.esc(env.code) + '</span>';
            stage.appendChild(net);
          }
        } catch (e) {}

        // route exit/home actions through the adapter so the room is closed cleanly
        function showLeaveDialog() {
          if (!onlineClient || document.getElementById('axoLeaveDlg')) return;
          var wrap = document.createElement('div');
          wrap.id = 'axoLeaveDlg';
          wrap.className = 'scrim center gc-ui axo-leave-scrim';
          wrap.innerHTML = '<div class="sheet axo-leave-sheet" role="alertdialog" aria-modal="true" aria-labelledby="axoLeaveTitle">' +
            '<div class="dlg"><span class="dlg-ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15m-6.5-7 7 7-7 7" stroke-width="2.4"/></svg></span>' +
            '<h2 id="axoLeaveTitle">از بازی آنلاین بیرون می‌ری؟</h2>' +
            '<p>اگه وسط بازی خارج بشی بازی رو واگذار می‌کنی و اتاق بسته می‌شه. برگشتی هم در کار نیست؛ برای بازی تازه باید اتاق جدید بسازی.</p>' +
            '<div class="dlg-acts"><button type="button" class="btn" id="axoStay">ادامهٔ بازی</button>' +
            '<button type="button" class="btn btn-danger-soft" id="axoLeaveOk">خروج و واگذاری</button></div></div></div>';
          document.body.appendChild(wrap);
          function close() {
            document.removeEventListener('keydown', onKey);
            if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
          }
          function onKey(ev) { if (ev.key === 'Escape') close(); }
          wrap.addEventListener('click', function (ev) { if (ev.target === wrap) close(); });
          document.addEventListener('keydown', onKey);
          wrap.querySelector('#axoStay').addEventListener('click', close);
          wrap.querySelector('#axoLeaveOk').addEventListener('click', function () {
            this.disabled = true;
            close();
            if (onlineClient) onlineClient.goHome();
          });
          setTimeout(function () {
            var stay = wrap.querySelector('#axoStay');
            if (stay) { try { stay.focus({ preventScroll: true }); } catch (e) {} }
          }, 40);
        }

        document.addEventListener('click', function (e) {
          if (!onlineClient) return;
          var t = e.target;
          if (!t || !t.closest) return;
          // let the game close its own chat / quick-message overlays first
          if (document.body.classList.contains('tc-open')) return;
          var qb = document.getElementById('quickBtn');
          if (qb && qb.getAttribute('aria-expanded') === 'true') return;
          var homeBtn = t.closest('#home');
          if (homeBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();
            onlineClient.goHome();
            return;
          }
          var exitBtn = t.closest('#exit');
          if (!exitBtn) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (document.getElementById('axoRematch')) { onlineClient.goHome(); return; }
          if (document.querySelector('.scrim')) return;
          showLeaveDialog();
        }, true);
      }
    });
  }

  Object.defineProperty(window, 'GC', {
    configurable: true, enumerable: true,
    get: function () { return realGC; },
    set: function (v) { install(v); }
  });
})();
