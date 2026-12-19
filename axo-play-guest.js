/* AXO online game — guest (thin remote client) adapter */
(function () {
  'use strict';

  function make(ctx) {
    var A = ctx.A, v = ctx.v, bus = ctx.bus, env = ctx.env, code = env.code;
    var info = env.info || {};
    var topics = A.topics(code);
    var ui = ctx.ui;

    function err(c) { var e = new Error(c); e.code = c; return e; }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function validPid(pid) { return typeof pid === 'string' && /^c[a-z0-9]{8,30}$/.test(pid); }
    function cleanProfile(raw) {
      if (!raw || !A.normalizeName(raw.name)) return null;
      var p = A.sanitizeProfile(raw);
      if (!p.clientId) p.clientId = A.newClientId();
      return p;
    }

    var profile = cleanProfile(profileFromContext()) || { name: 'حریف', av: 101, pic: '', clientId: A.newClientId() };
    function profileFromContext() { return ctx.profile; }
    var myPid = validPid(info.pid) ? info.pid : profile.clientId;
    profile.clientId = myPid;

    var hostP = cleanProfile(info.host) || { name: 'میزبان', av: 101, pic: '', clientId: '' };
    var hostPid = validPid(hostP.clientId) ? hostP.clientId : (validPid(info.hostPid) ? info.hostPid : null);

    var round = +info.round || 0;
    var currentRound = round;
    var latest = null;
    var localFinal = false;
    var roomClosed = false;
    var hostSeenAt = Date.now();
    var hasHost = false;
    var stopped = false;
    var reqSeq = 0;
    var pending = new Map();
    var waiters = [];
    var recorded = {};
    var guestRematch = false, hostRematch = false, peerGone = false, rematchStarting = false;

    function saveInfoRound(r) {
      try {
        var oi = A.getOnlineInfo() || {};
        oi.room = code; oi.role = 'guest'; oi.round = r;
        oi.host = A.publicProfile(hostP); oi.guest = A.publicProfile(profile); oi.pid = myPid;
        if (!validPid(oi.pid)) oi.pid = myPid;
        A.setOnlineInfo(oi);
      } catch (e) {}
    }

    function recordOnce(snap) {
      if (!snap || snap.status !== 'over' || !snap.game) return;
      var key = snap.id || 'x';
      if (recorded[key]) return;
      recorded[key] = 1;
      try {
        var seen = JSON.parse(localStorage.getItem('axo:recorded:v1') || '[]');
        if (!Array.isArray(seen)) seen = [];
        if (seen.indexOf(key) >= 0) return;
        seen.push(key);
        if (seen.length > 40) seen = seen.slice(-40);
        localStorage.setItem('axo:recorded:v1', JSON.stringify(seen));
      } catch (e) {}
      A.recordOnlineResult(!!(snap.result && snap.result.won));
    }

    function wakeWaiters() {
      if (!waiters.length) return;
      var list = waiters.slice();
      waiters = [];
      for (var i = 0; i < list.length; i++) {
        var w = list[i];
        var val;
        try { val = w.fn(); } catch (e) { val = null; }
        if (val) { clearTimeout(w.timer); w.resolve(val); }
        else waiters.push(w);
      }
    }
    function waitUntil(fn, ms, codeName) {
      var val;
      try { val = fn(); } catch (e) {}
      if (val) return Promise.resolve(val);
      return new Promise(function (resolve, reject) {
        var w = { fn: fn, resolve: resolve, reject: reject, timer: null };
        w.timer = setTimeout(function () {
          var idx = waiters.indexOf(w);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(err(codeName || 'timeout'));
        }, ms || 5000);
        waiters.push(w);
      });
    }

    function rejectPending(codeName) {
      pending.forEach(function (p) { clearTimeout(p.timer); try { p.reject(err(codeName)); } catch (e) {} });
      pending.clear();
    }

    function request(payload, timeoutMs) {
      return new Promise(function (resolve, reject) {
        if (stopped) return reject(err(roomClosed ? 'room_closed' : 'left'));
        var id = 'g' + (++reqSeq).toString(36) + Math.random().toString(36).slice(2, 7);
        var entry = {
          resolve: resolve, reject: reject, timer: null
        };
        entry.timer = setTimeout(function () {
          pending.delete(id);
          reject(err('timeout'));
        }, timeoutMs || 6000);
        pending.set(id, entry);
        var msg = Object.assign({ t: payload.t, pid: myPid, reqId: id, code: code, round: currentRound }, payload);
        bus.pub(topics.req, msg);
      });
    }

    function latestRev() { return (latest && latest.axo && +latest.axo.rev) || 0; }
    function waitRev(rev, timeoutMs) {
      return waitUntil(function () {
        return latest && latest.axo && +latest.axo.round === currentRound && latestRev() >= +rev ? latest : null;
      }, timeoutMs || 4500, 'timeout');
    }

    function onState(msg) {
      if (stopped) return;
      if (!msg || !msg.axo || msg.axo.code !== code) return;
      var r = +msg.axo.round || 0;
      if (r < currentRound) return;
      if (r > currentRound) {
        currentRound = r; round = r; saveInfoRound(r);
        latest = null; localFinal = false; hostRematch = false; guestRematch = false; peerGone = false; rematchStarting = false;
      }
      hostSeenAt = Date.now();
      hasHost = true;
      if (msg.axo.hostPid && validPid(msg.axo.hostPid)) hostPid = msg.axo.hostPid;
      if (localFinal) return;
      if (latest && latest.axo && +latest.axo.round === currentRound && +msg.axo.rev <= +latest.axo.rev) return;
      latest = msg;
      if (msg.status === 'over') {
        localFinal = true;
        recordOnce(msg);
      }
      wakeWaiters();
      ui.sync(adapter);
    }

    function onRes(msg) {
      if (!msg || msg.to !== myPid) return;
      if (msg.t !== 'ack') return;
      var p = pending.get(msg.reqId);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(msg.reqId);
      if (msg.ok) p.resolve(msg);
      else p.reject(err(msg.code || 'error'));
    }

    function onCtl(msg) {
      if (!msg || (msg.code && msg.code !== code)) return;
      if (msg.t === 'rematch-state') {
        hostRematch = !!msg.hostReady;
        if (msg.guestGone) { peerGone = true; guestRematch = false; }
        ui.sync(adapter);
        return;
      }
      if (msg.t === 'rematch-failed') {
        rematchStarting = false; guestRematch = false;
        A.toast('شروع دوباره ممکن نشد؛ دوباره امتحان کن');
        ui.sync(adapter);
        return;
      }
      if (msg.t === 'rematch-go') {
        var nr = +msg.round || (currentRound + 1);
        currentRound = nr; round = nr;
        guestRematch = false; hostRematch = false; peerGone = false; roomClosed = false; rematchStarting = false;
        latest = null; localFinal = false;
        saveInfoRound(nr);
        location.href = 'play.html?room=' + encodeURIComponent(code);
        return;
      }
      if (msg.t === 'closed') {
        peerGone = true; roomClosed = true; guestRematch = false;
        rejectPending('room_closed');
        ui.sync(adapter);
      }
    }

    function onMeta(msg) {
      if (!msg || msg.code !== code) return;
      if (msg.status === 'closed') {
        roomClosed = true; peerGone = true; guestRematch = false;
        ui.sync(adapter);
      }
    }

    function onHb(msg) {
      if (!msg || msg.role !== 'host') return;
      if (hostPid && msg.pid && msg.pid !== hostPid) return;
      if (!hostPid && validPid(msg.pid)) hostPid = msg.pid;
      hostSeenAt = Date.now();
      hasHost = true;
    }

    bus.sub(topics.state, onState);
    bus.sub(topics.res, onRes);
    bus.sub(topics.ctl, onCtl);
    bus.sub(topics.meta, onMeta);
    bus.sub(topics.hb, onHb);

    function sendHello() {
      if (stopped || roomClosed) return;
      var pub = A.publicProfile(profile);
      pub.clientId = myPid;
      bus.pub(topics.req, { t: 'hello', pid: myPid, code: code, round: currentRound, profile: pub });
    }

    var helloTimer = setInterval(function () {
      if (stopped || localFinal || roomClosed) return;
      sendHello();
    }, 3000);
    sendHello();
    bus.onConnect(function () { sendHello(); });

    var hostTimeoutSynthetic = function () {
      if (!latest || localFinal || roomClosed) return;
      var g = latest.game;
      if (!g || g.over || latest.status !== 'playing') return;
      if (Date.now() - hostSeenAt <= 30000) return;
      var s = clone(latest);
      s.status = 'over';
      s.game.over = true;
      s.game.winner = '2';
      s.game.turn = null;
      s.game.phase = 'over';
      s.game.deadline_ms = 0;
      s.game.ready_ms = 0;
      s.game.moves = [];
      if (s.game.players && s.game.players['0']) s.game.players['0'].out = true;
      s.result = Object.assign({}, s.result || {}, { won: true, coins: 0, cups: 0 });
      s.axo = Object.assign({}, s.axo, { rev: (+s.axo.rev || 0) + 1, ts: Date.now(), synthetic: 'host_timeout' });
      latest = s;
      localFinal = true;
      peerGone = true;
      recordOnce(s);
      wakeWaiters();
      ui.sync(adapter);
    };

    function updateNet() {
      var netEl = document.getElementById('axoNet');
      if (!netEl) return;
      var cls = '', txt = 'بازی آنلاین · کد ' + code;
      var st = bus.status();
      if (st !== 'online') { cls = 'bad'; txt = 'اینترنت قطع شد؛ در حال اتصال مجدد…'; }
      else if (!latest) { txt = 'در حال اتصال به میزبان…'; }
      else if (latest.status === 'playing' && !localFinal && !roomClosed) {
        var silent = Date.now() - hostSeenAt;
        if (silent > 22000) { cls = 'bad'; txt = 'ارتباط میزبان قطع شد · ' + Math.max(0, Math.ceil((30000 - silent) / 1000)) + ' ثانیه فرصت'; }
        else if (silent > 8000) { cls = 'warn'; txt = 'ارتباط میزبان ضعیف شد…'; }
      } else if (roomClosed) { txt = 'اتاق بسته شد'; }
      netEl.className = cls;
      var sp = netEl.querySelector('span');
      if (sp) { if (sp.textContent !== txt) sp.textContent = txt; }
      else if (netEl.textContent !== txt) netEl.textContent = txt;
    }

    var tickTimer = setInterval(function () {
      if (stopped) return;
      hostTimeoutSynthetic();
      updateNet();
    }, 1000);

    function stopAll() {
      if (stopped) return;
      stopped = true;
      clearInterval(helloTimer);
      clearInterval(tickTimer);
      rejectPending('left');
    }

    async function goHome() {
      if (A.diamondActive && A.diamondActive(code) &&
          !(latest && latest.status === 'over')) A.diamondLeave();
      try {
        if (!roomClosed) await request({ t: latest && latest.status === 'over' ? 'bye' : 'leave' }, 1400);
      } catch (e) {}
      stopAll();
      try { bus.close(); } catch (e) {}
      location.href = 'index.html';
    }

    function rematchClick() {
      if (A.diamondActive && A.diamondActive(code)) return;
      if (stopped || roomClosed || peerGone || rematchStarting || guestRematch) return;
      guestRematch = true;
      rematchStarting = !!hostRematch;
      ui.sync(adapter);
      request({ t: 'rematch', ready: true }, 5000).then(function () {
        ui.sync(adapter);
      }).catch(function (e) {
        var c = e && e.code;
        if (c === 'peer_left' || c === 'not_over') {
          peerGone = true; guestRematch = false; rematchStarting = false;
          ui.sync(adapter);
        } else if (c !== 'timeout' && c !== 'left' && c !== 'room_closed') {
          guestRematch = false; rematchStarting = false;
          A.toast('درخواست بازی مجدد نرسید؛ دوباره امتحان کن');
          ui.sync(adapter);
        }
      });
    }

    var adapter = {
      role: 'guest',
      code: code,
      bus: bus,
      queueJoin: async function () { return { state: 'matched', match: 'axo_' + code }; },
      match: async function (id, since, chatSince) {
        if (A.diamondActive && A.diamondActive(code) && latest && latest.game) {
          A.diamondScanEvents(latest.game.events);
        }
        if (!latest) {
          if (roomClosed) throw err('room_closed');
          await waitUntil(function () { return latest; }, 5000, 'host_offline');
        }
        var s = latest;
        var ev = (s.game && s.game.events ? s.game.events : []).filter(function (e) { return e.seq > (+since || 0); });
        var chat = (s.chat || []).filter(function (c) { return c.id > (+chatSince || 0); });
        return Object.assign({}, s, { game: Object.assign({}, s.game, { events: ev }), chat: chat });
      },
      move: async function (id, r, c, since) {
        var ack = await request({ t: 'move', r: r, c: c }, 6000);
        if (A.diamondActive && A.diamondActive(code)) {
          A.diamondReport({ type: 'move', r: r, c: c });
        }
        var s = await waitRev(ack.rev, 4500);
        return clone(s);
      },
      wall: async function (id, axis, r, c, since) {
        var ack = await request({ t: 'wall', axis: axis, row: r, col: c }, 6000);
        if (A.diamondActive && A.diamondActive(code)) {
          A.diamondReport({ type: 'wall', axis: axis, row: r, col: c });
        }
        var s = await waitRev(ack.rev, 4500);
        return clone(s);
      },
      chat: async function (id, text) {
        var ack = await request({ t: 'chat', text: text }, 6000);
        await waitRev(ack.rev, 4500);
        return { ok: true, id: ack.chatId };
      },
      leave: async function () {
        if (A.diamondActive && A.diamondActive(code) &&
            !(latest && latest.status === 'over')) A.diamondLeave();
        try {
          var m = latest;
          await request({ t: m && m.status === 'over' ? 'bye' : 'leave' }, 3000);
        } catch (e) {}
        stopAll();
        try { bus.close(); } catch (e) {}
        return { left: true };
      },
      goHome: goHome,
      rematchClick: rematchClick,
      resultState: function () {
        return {
          role: 'guest', localReady: guestRematch, peerReady: hostRematch,
          peerGone: !!(peerGone || roomClosed) && !hostRematch, closed: roomClosed,
          starting: rematchStarting || (guestRematch && hostRematch)
        };
      },
      _internal: {}
    };

    addEventListener('pagehide', function () { stopAll(); });
    return adapter;
  }

  window.AXOPlayParts = window.AXOPlayParts || {};
  window.AXOPlayParts.createGuest = make;
})();
