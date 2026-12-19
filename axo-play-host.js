/* AXO online game — authoritative host engine adapter */
(function () {
  'use strict';

  function make(ctx) {
    var A = ctx.A, v = ctx.v, engine = ctx.engine, bus = ctx.bus, env = ctx.env, code = env.code;
    var info = env.info || {};
    var topics = A.topics(code);
    var ui = ctx.ui;

    function cleanProfile(raw) {
      if (!raw || !A.normalizeName(raw.name)) return null;
      var p = A.sanitizeProfile(raw);
      if (!p.clientId) p.clientId = A.newClientId();
      return p;
    }
    function validPid(pid) {
      return typeof pid === 'string' && /^c[a-z0-9]{8,30}$/.test(pid);
    }
    function err(code) {
      var e = new Error(code);
      e.code = code;
      return e;
    }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    var prof = cleanProfile(ctx.profile) || { name: 'میزبان', av: 101, pic: '', clientId: A.newClientId() };
    var hostP = cleanProfile(info.host) || prof;
    if (!validPid(hostP.clientId)) hostP.clientId = prof.clientId;
    var hostPid = hostP.clientId;
    var guestP = cleanProfile(info.guest);
    var guestPid = guestP && validPid(guestP.clientId) ? guestP.clientId : (validPid(info.guestPid) ? info.guestPid : null);
    if (!guestPid && validPid(info.pid) && info.pid !== hostPid) guestPid = info.pid;
    if (guestP && guestPid) guestP.clientId = guestPid;

    var round = +info.round || 0;
    var metaRev = 0;
    var lastSig = '', lastPublishedId = '';
    var lastRev = 0;
    var hostRematch = false, guestRematch = false, rematchStarting = false;
    var guestGone = false, guestLeftAfterOver = false, guestInPlay = false;
    var guestSeenAt = Date.now();
    var roomClosed = false, stopped = false;
    var recorded = {};
    var pendingRematchTimer = null;
    var firstHelloDone = false;

    function readMatch() {
      var m = v.store.get('demo_divar', null);
      if (!m || m._axoRoom !== code || m._axoRole !== 'host') return null;
      return m;
    }
    function writeMatch(m) { v.store.set('demo_divar', m); }

    function recordIfOver(snap) {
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

    function sendRes(to, obj) {
      if (!to) return;
      obj = Object.assign({ t: 'res', to: to }, obj);
      bus.pub(topics.res, obj);
    }
    function sendCtl(obj) {
      bus.pub(topics.ctl, Object.assign({ t: 'ctl', from: 'host', code: code }, obj));
    }

    function pubMeta(status, extra) {
      var msg = {
        t: 'meta', v: 1, code: code, status: status,
        host: A.publicProfile(hostP), guest: guestP ? A.publicProfile(guestP) : null,
        round: round, rev: ++metaRev, updatedAt: Date.now()
      };
      if (extra) Object.assign(msg, extra);
      bus.pub(topics.meta, msg, { retain: true });
    }

    function playerPatch() {
      var m = readMatch();
      if (!m) return;
      var st = m.state;
      st.players['0'] = Object.assign({}, st.players['0'], { name: hostP.name, av: hostP.av, pic: hostP.pic || '', bot: false });
      if (guestP && st.players['2']) {
        st.players['2'] = Object.assign({}, st.players['2'], { name: guestP.name, av: guestP.av, pic: guestP.pic || '', bot: false });
      }
      writeMatch(m);
    }

    function doPublish(force) {
      var m = readMatch();
      if (!m) return Promise.resolve(null);
      return Promise.resolve()
        .then(function () { return engine.match(m.id, 0, 0, '2'); })
        .then(function (snap) {
          if (!snap || !snap.id) return null;
          var m2 = readMatch();
          if (!m2 || m2.id !== m.id) return null;
          if (snap.chat) {
            snap.chat = snap.chat.map(function (c) {
              var o = Object.assign({}, c);
              o.me = c.color === '2';
              return o;
            });
          }
          var sig = JSON.stringify([
            snap.status, snap.game && snap.game.seq, snap.game && snap.game.over,
            snap.game && snap.game.winner, snap.game && snap.game.turn,
            snap.chat ? snap.chat.map(function (c) { return c.id; }).join(',') : '',
            hostP.name, hostP.av, hostP.pic || '',
            guestP && guestP.name, guestP && guestP.av, guestP && guestP.pic || ''
          ]);
          if (!force && snap.id === lastPublishedId && sig === lastSig) {
            snap.axo = {
              code: code, role: 'guest', round: round, rev: lastRev,
              host: A.publicProfile(hostP), guest: guestP ? A.publicProfile(guestP) : null,
              hostPid: hostPid, guestPid: guestPid, ts: Date.now()
            };
            return snap;
          }
          var rev = (+m2._axoRev || 0) + 1;
          m2._axoRev = rev;
          m2._axoRound = round;
          writeMatch(m2);
          snap.axo = {
            code: code, role: 'guest', round: round, rev: rev,
            host: A.publicProfile(hostP), guest: guestP ? A.publicProfile(guestP) : null,
            hostPid: hostPid, guestPid: guestPid, ts: Date.now()
          };
          lastSig = sig;
          lastPublishedId = snap.id;
          lastRev = rev;
          bus.pub(topics.state, snap, { retain: true });
          return snap;
        })
        .catch(function () { return null; });
    }

    var publishChain = Promise.resolve();
    function publishState(force) {
      var job = publishChain.then(function () { return doPublish(force); }, function () { return doPublish(force); });
      publishChain = job.then(function () {}, function () {});
      return job;
    }

    /* start a fresh authoritative game and publish it */
    async function newGame() {
      await engine.queueJoin({ game: 'divar', solo: true, mode: 'free', players: 2, variant: 'classic' });
      var m = v.store.get('demo_divar', null);
      if (!m || !m.state) throw err('online_setup');
      if (!guestP) guestP = { name: 'حریف', av: 101, pic: '', clientId: guestPid || A.newClientId() };
      if (!guestP.clientId) guestP.clientId = guestPid || A.newClientId();
      guestPid = guestP.clientId;
      var now = Date.now() / 1000;
      var st = m.state;
      st.turn_s = 25;
      st.next_at = now + 2.0;
      st.deadline = st.next_at + st.turn_s;
      st.started = now;
      st.over = false;
      st.winner = null;
      st.phase = 'play';
      ['0', '2'].forEach(function (c) {
        var p = st.players[c];
        if (!p) return;
        var src = c === '0' ? hostP : guestP;
        p.name = src.name;
        p.av = src.av;
        p.pic = src.pic || '';
        p.bot = false;
        p.out = false;
        p.misses = 0;
      });
      m._axoRoom = code;
      m._axoRole = 'host';
      m._axoRound = round;
      m._axoRev = 0;
      m.chat = [];
      m.settled = false;
      m.status = 'playing';
      delete m.paused;
      writeMatch(m);
      lastSig = '';
      lastPublishedId = '';
      lastRev = 0;
      firstHelloDone = false;
      v.store.set('dmid', m.id);
      var oi = A.getOnlineInfo() || {};
      oi.room = code; oi.role = 'host'; oi.pid = hostPid;
      oi.host = A.publicProfile(hostP); oi.guest = A.publicProfile(guestP);
      oi.round = round;
      A.setOnlineInfo(oi);
      pubMeta('playing');
      await publishState(true);
      return { state: 'matched', match: m.id };
    }

    function forceEnd(winner, loser, why) {
      var m = readMatch();
      if (!m) return false;
      var st = m.state;
      if (st.over) return false;
      if (st.players[loser]) {
        st.players[loser].out = true;
        st.players[loser].misses = 0;
      }
      st.seq = (st.seq || 0) + 1;
      st.events = (st.events || []).concat([{ t: 'leave', c: loser, why: why, seq: st.seq }]).slice(-40);
      st.over = true;
      st.winner = winner;
      st.phase = 'over';
      m.status = 'playing';
      writeMatch(m);
      try { engine.match(m.id, 0, 0, winner === '0' ? '0' : '2'); } catch (e) {}
      return true;
    }

    function orphanedGuestSweep() {
      var m = readMatch();
      if (!m || m.status !== 'playing' || !m.state || m.state.over) return;
      if (!guestInPlay || guestGone) return;
      if (Date.now() - guestSeenAt > 30000) {
        guestGone = true;
        forceEnd('0', '2', 'timeout');
        pubMeta('over', { reason: 'guest_timeout' });
        publishState(true);
        syncUI();
      }
    }

    function closeRoom(clearState) {
      if (roomClosed) return;
      roomClosed = true;
      sendCtl({ t: 'closed', why: 'host_left' });
      pubMeta('closed', { closedAt: Date.now() });
      if (clearState) bus.clearRetained(topics.state);
    }

    function flush(ms) {
      return new Promise(function (r) { setTimeout(r, ms || 750); });
    }

    function stopAll() {
      if (stopped) return;
      stopped = true;
      clearInterval(hbTimer);
      clearInterval(tickTimer);
      clearTimeout(pendingRematchTimer);
    }

    async function goHome() {
      var m = readMatch();
      if (m && m.status === 'playing' && m.state && !m.state.over) {
        if (A.diamondActive && A.diamondActive(code)) A.diamondLeave();
        forceEnd('2', '0', 'left');
        recordIfOver({ id: m.id, status: 'over', game: m.state, result: { won: false } });
        pubMeta('over', { reason: 'host_left' });
        await publishState(true);
        closeRoom(false);
      } else {
        closeRoom(true);
      }
      await flush(800);
      stopAll();
      try { bus.close(); } catch (e) {}
      location.href = 'index.html';
    }

    function startRematch() {
      if (rematchStarting) return;
      rematchStarting = true;
      syncUI();
      sendCtl({ t: 'rematch-go', round: round + 1 });
      round += 1;
      hostRematch = false;
      guestRematch = false;
      setTimeout(async function () {
        try {
          await newGame();
          await flush(600);
          location.href = 'play.html?room=' + encodeURIComponent(code) + '&host=1';
        } catch (e) {
          rematchStarting = false;
          sendCtl({ t: 'rematch-failed' });
          syncUI();
        }
      }, 60);
    }

    function rematchClick() {
      if (A.diamondActive && A.diamondActive(code)) return;
      if (rematchStarting || roomClosed) return;
      if (guestGone || guestLeftAfterOver) return;
      if (hostRematch) return;
      hostRematch = true;
      if (guestRematch) { startRematch(); return; }
      sendCtl({ t: 'rematch-state', hostReady: true, guestReady: false, guestGone: false });
      syncUI();
    }

    function syncUI() { try { ui.sync(adapter); } catch (e) {} }

    function applyGuestProfile(raw) {
      var p = cleanProfile(raw);
      if (!p) return false;
      p.clientId = guestPid;
      var changed = !guestP || guestP.name !== p.name || guestP.av !== p.av || (guestP.pic || '') !== (p.pic || '');
      guestP = p;
      if (changed) playerPatch();
      return changed;
    }

    function onHello(msg) {
      guestInPlay = true;
      guestSeenAt = Date.now();
      var changed = applyGuestProfile(msg.profile);
      var oi = A.getOnlineInfo() || {};
      if (guestP && (!oi.guest || oi.guest.name !== guestP.name)) {
        oi.guest = A.publicProfile(guestP);
        A.setOnlineInfo(oi);
      }
      publishState(changed);
    }

    async function handleMoveReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      var m = readMatch();
      if (!m) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'not_found' }); return; }
      try {
        await engine.move(m.id, +msg.r, +msg.c, 0, '2');
        var snap = await publishState(false);
        var cur = readMatch() || m;
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true, seq: snap ? snap.game.seq : cur.state.seq, rev: snap ? snap.axo.rev : (+cur._axoRev || 0) });
      } catch (e) {
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: (e && e.code) || 'error' });
        publishState(false);
      }
    }

    async function handleWallReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      var m = readMatch();
      if (!m) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'not_found' }); return; }
      try {
        await engine.wall(m.id, String(msg.axis), +msg.row, +msg.col, 0, '2');
        var snap = await publishState(false);
        var cur = readMatch() || m;
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true, seq: snap ? snap.game.seq : cur.state.seq, rev: snap ? snap.axo.rev : (+cur._axoRev || 0) });
      } catch (e) {
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: (e && e.code) || 'error' });
        publishState(false);
      }
    }

    var lastGuestChatAt = 0;
    function handleChatReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      var m = readMatch();
      if (!m || m.status !== 'playing') { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'not_found' }); return; }
      var text = String(msg.text == null ? '' : msg.text).replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!text) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'empty' }); return; }
      var now = Date.now();
      if (now - lastGuestChatAt < 1500) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'chat_slow' }); return; }
      lastGuestChatAt = now;
      var chat = Array.isArray(m.chat) ? m.chat : [];
      var id = (chat.length ? chat[chat.length - 1].id : 0) + 1;
      chat.push({
        id: id, color: '2', name: guestP.name, av: guestP.av, pic: guestP.pic || '',
        bot: false, text: text, at: Math.round(now / 1000), me: false
      });
      m.chat = chat.slice(-60);
      m.chatAt = now - 11000;
      writeMatch(m);
      publishState(false).then(function (snap) {
        var cur = readMatch() || m;
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true, chatId: id, seq: cur.state.seq, rev: snap ? snap.axo.rev : (+cur._axoRev || 0) });
      });
    }

    function handleLeaveReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      var m = readMatch();
      if (m && m.status === 'playing' && m.state && !m.state.over) {
        guestGone = true;
        guestLeftAfterOver = true;
        forceEnd('0', '2', 'left');
        pubMeta('over', { reason: 'guest_left' });
        publishState(true).then(function () {
          sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true });
          sendCtl({ t: 'rematch-state', hostReady: false, guestReady: false, guestGone: true });
          syncUI();
        });
      } else {
        guestGone = true;
        guestLeftAfterOver = true;
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true });
        syncUI();
      }
    }

    function handleByeReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      guestGone = true;
      guestLeftAfterOver = true;
      guestRematch = false;
      sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true });
      sendCtl({ t: 'rematch-state', hostReady: hostRematch, guestReady: false, guestGone: true });
      syncUI();
    }

    function handleRematchReq(msg) {
      var reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : '';
      var m = readMatch();
      if (!m || !m.state || !m.state.over) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'not_over' }); return; }
      if (guestGone || guestLeftAfterOver) {
        sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: false, code: 'peer_left' });
        sendCtl({ t: 'rematch-state', hostReady: false, guestReady: false, guestGone: true });
        return;
      }
      if (rematchStarting) { sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true }); return; }
      sendRes(msg.pid, { t: 'ack', reqId: reqId, ok: true });
      if (!msg.ready) return;
      guestRematch = true;
      if (hostRematch) startRematch();
      else {
        sendCtl({ t: 'rematch-state', hostReady: false, guestReady: true, guestGone: false });
        syncUI();
      }
    }

    bus.sub(topics.req, function (msg) {
      if (stopped || roomClosed) return;
      var pid = msg && msg.pid;
      if (!validPid(pid)) return;
      if (guestPid && pid !== guestPid) return;
      if (!guestPid) guestPid = pid;
      if (msg._host !== code && msg.code && msg.code !== code) return;
      if (msg.t === 'hello') { onHello(msg); return; }
      var m = readMatch();
      if (!m) {
        if (msg.reqId) {
          if (msg.t === 'rematch') handleRematchReq(msg);
          else sendRes(pid, { t: 'ack', reqId: String(msg.reqId).slice(0, 64), ok: false, code: 'not_found' });
        }
        return;
      }
      var playing = m.status === 'playing' && m.state && !m.state.over;
      if (msg.t === 'move') { if (playing) { guestSeenAt = Date.now(); handleMoveReq(msg); } else sendRes(pid, { t: 'ack', reqId: String(msg.reqId || '').slice(0, 64), ok: false, code: 'over' }); return; }
      if (msg.t === 'wall') { if (playing) { guestSeenAt = Date.now(); handleWallReq(msg); } else sendRes(pid, { t: 'ack', reqId: String(msg.reqId || '').slice(0, 64), ok: false, code: 'over' }); return; }
      if (msg.t === 'chat') { if (playing) { guestSeenAt = Date.now(); handleChatReq(msg); } else sendRes(pid, { t: 'ack', reqId: String(msg.reqId || '').slice(0, 64), ok: false, code: 'not_found' }); return; }
      if (msg.t === 'leave') { guestSeenAt = Date.now(); handleLeaveReq(msg); return; }
      if (msg.t === 'bye') { handleByeReq(msg); return; }
      if (msg.t === 'rematch') { handleRematchReq(msg); return; }
    });

    bus.sub(topics.hb, function (msg) {
      if (stopped || roomClosed) return;
      if (msg && msg.role === 'guest' && msg.pid === guestPid) {
        guestSeenAt = Date.now();
        if (guestInPlay && !guestGone && msg.inPlay) guestSeenAt = Date.now();
      }
    });

    var hbTimer = setInterval(function () {
      if (stopped) return;
      bus.pub(topics.hb, { t: 'hb', role: 'host', code: code, pid: hostPid, round: round });
      orphanedGuestSweep();
    }, 4000);

    var tickTimer = setInterval(function () {
      if (stopped) return;
      orphanedGuestSweep();
      updateNet();
    }, 1000);

    function updateNet() {
      var netEl = document.getElementById('axoNet');
      if (!netEl) return;
      var st = bus.status();
      var cls = '', txt = 'بازی آنلاین · کد ' + code;
      var m = readMatch();
      if (st !== 'online') { cls = 'bad'; txt = 'اینترنت قطع شد؛ در حال اتصال مجدد…'; }
      else if (!m) { txt = 'در حال آماده‌سازی میز…'; }
      else if (m.status === 'playing' && m.state && !m.state.over) {
        if (guestInPlay && !guestGone) {
          var silent = Date.now() - guestSeenAt;
          if (silent > 22000) { cls = 'bad'; txt = 'ارتباط حریف قطع شد · ' + Math.max(0, Math.ceil((30000 - silent) / 1000)) + ' ثانیه فرصت'; }
          else if (silent > 8000) { cls = 'warn'; txt = 'ارتباط حریف ضعیف شد…'; }
        } else if (!guestInPlay) { txt = 'در انتظار ورود حریف…'; }
      }
      netEl.className = cls;
      var sp = netEl.querySelector('span');
      if (sp) { if (sp.textContent !== txt) sp.textContent = txt; }
      else if (netEl.textContent !== txt) netEl.textContent = txt;
    }

    var adapter = {
      role: 'host',
      code: code,
      bus: bus,
      queueJoin: function () { return newGame(); },
      match: async function (id, since, chatSince) {
        var m = readMatch();
        if (!m) throw err('not_found');
        if (id && m.id !== id) throw err('not_found');
        var snap = await engine.match(m.id, since == null ? 0 : since, chatSince == null ? null : chatSince, '0');
        if (A.diamondActive && A.diamondActive(code) && snap.game) {
          A.diamondScanEvents(snap.game.events);
        }
        recordIfOver(snap);
        publishState(false);
        return snap;
      },
      move: async function (id, r, c, since) {
        try {
          var snap = await engine.move(id, r, c, since == null ? 0 : since, '0');
          if (A.diamondActive && A.diamondActive(code)) {
            A.diamondReport({ type: 'move', r: r, c: c });
          }
          publishState(false);
          return snap;
        } catch (e) { publishState(false); throw e; }
      },
      wall: async function (id, axis, r, c, since) {
        try {
          var snap = await engine.wall(id, axis, r, c, since == null ? 0 : since, '0');
          if (A.diamondActive && A.diamondActive(code)) {
            A.diamondReport({ type: 'wall', axis: axis, row: r, col: c });
          }
          publishState(false);
          return snap;
        } catch (e) { publishState(false); throw e; }
      },
      chat: async function (id, text) {
        var res = await engine.chat(id, text);
        var m = readMatch();
        if (m && Array.isArray(m.chat) && m.chat.length) {
          var last = m.chat[m.chat.length - 1];
          last.color = '0'; last.name = hostP.name; last.av = hostP.av; last.pic = hostP.pic || ''; last.me = true; last.bot = false;
          writeMatch(m);
        }
        publishState(false);
        return res;
      },
      leave: async function () {
        var m = readMatch();
        if (m && m.status === 'playing' && m.state && !m.state.over) {
          if (A.diamondActive && A.diamondActive(code)) A.diamondLeave();
          forceEnd('2', '0', 'left');
          recordIfOver({ id: m.id, status: 'over', game: m.state, result: { won: false } });
          pubMeta('over', { reason: 'host_left' });
          await publishState(true);
          closeRoom(false);
        } else {
          closeRoom(true);
        }
        await flush(800);
        stopAll();
        try { bus.close(); } catch (e) {}
        return { left: true };
      },
      goHome: goHome,
      rematchClick: rematchClick,
      resultState: function () {
        return {
          role: 'host', localReady: hostRematch, peerReady: guestRematch,
          peerGone: !!(guestGone || guestLeftAfterOver), closed: false, starting: rematchStarting
        };
      },
      _internal: { newGame: newGame, publishState: publishState, syncUI: syncUI }
    };

    bus.onConnect(function () {
      if (stopped || roomClosed) return;
      setTimeout(function () {
        if (stopped || roomClosed) return;
        var m = readMatch();
        if (!m) return;
        pubMeta(m.status === 'over' ? 'over' : 'playing');
        publishState(true);
      }, 250);
    });

    /* initial publish after host reload (main init keeps stored match) */
    setTimeout(function () {
      if (stopped || roomClosed) return;
      var m = readMatch();
      if (!m) return;
      round = m._axoRound != null ? +m._axoRound : round;
      lastRev = +m._axoRev || 0;
      var st = m.state;
      guestInPlay = guestInPlay || false;
      if (m.id !== lastPublishedId) {
        pubMeta(m.status === 'over' ? 'over' : 'playing');
        publishState(true);
      }
    }, 40);

    /* stop host heartbeat timer cleanly if page goes away */
    addEventListener('pagehide', function () { stopAll(); });

    return adapter;
  }

  window.AXOPlayParts = window.AXOPlayParts || {};
  window.AXOPlayParts.createHost = make;
})();
