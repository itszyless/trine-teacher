/* Multiplayer client. Loaded after app.js; uses the hooks app.js exposes on window.SetGame.
   The server (rooms/src/index.js) owns the table. This side shows your own taps at once and
   keeps its seat through dropped connections, locked phones and reloads. */
(() => {
  'use strict';
  const A = window.SetGame;
  const { $, T, esc, cid } = A;

  const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
  const SEATS = 6;
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const genCode = () => [...rnd(5)].map((b) => CODE_ABC[b % 32]).join('');
  const genSid = () => [...rnd(16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const boardEl = $('board'), wrapEl = $('boardWrap'), cursorsEl = $('cursors');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  let mp = null; // the room we're in, see enter()
  const inMP = () => !!(mp && mp.g && mp.g.phase !== 'lobby');
  const player = (id) => mp && mp.g && mp.g.players.find((p) => p.id === id);
  const me = () => mp && player(mp.you);
  const online = () => mp.g.players.filter((p) => p.on !== false).length;
  const cardById = (id) => boardEl.querySelector(`.card[data-id="${id}"]`);
  const live = () => !!(mp && mp.ws && mp.ws.readyState === 1 && mp.up);
  const send = (m) => { if (live()) mp.ws.send(JSON.stringify(m)); };
  const setErr = (key) => { $('mpErr').textContent = key ? T(key) : ''; };

  // The seat is remembered per tab, so a reload comes back to it and two tabs are two players.
  const seat = {
    get() { try { return JSON.parse(sessionStorage.getItem('setSeat')); } catch (e) { return null; } },
    set(v) { try { v ? sessionStorage.setItem('setSeat', JSON.stringify(v)) : sessionStorage.removeItem('setSeat'); } catch (e) {} },
  };
  function setUrl(code) {
    const u = new URL(location.href);
    code ? u.searchParams.set('room', code) : u.searchParams.delete('room');
    history.replaceState(null, '', u);
  }

  // ---------- connection ----------
  function enter({ code, create, sid, name, quiet }) {
    if (mp) quit();
    mp = {
      code, create: !!create, sid: sid || genSid(), name, quiet: !!quiet,
      ws: null, up: false, joined: false, tries: 0, rx: 0, v: 1,
      you: null, g: null, offset: 0,
      sel: [], seq: 0, blocked: 0, leaving: new Set(), hold: 0, queued: null,
      cursors: new Map(),
    };
    mp.beat = setInterval(beat, 5000);
    setErr('connecting');
    busy(true);
    dial();
  }

  function dial() {
    const s = mp;
    if (!s) return;
    clearTimeout(s.retry); clearTimeout(s.slow);
    hangUp(s);
    const q = new URLSearchParams({ name: s.name, sid: s.sid });
    if (s.create && !s.joined) q.set('create', '1');
    let ws;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/room/${s.code}?${q}`); } catch (e) { lost(s); return; }
    s.ws = ws;
    s.slow = setTimeout(() => { if (s.ws === ws && !s.up) { hangUp(s); lost(s); } }, 8000);
    ws.onmessage = (e) => {
      if (mp !== s || s.ws !== ws) return;
      s.rx = Date.now();
      if (e.data === 'pong') return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      onMessage(m);
    };
    ws.onclose = (e) => {
      if (mp !== s || s.ws !== ws) return;
      s.ws = null;
      if (e.code === 4001) { fail('errMoved'); return; }
      lost(s);
    };
  }
  // Drop a socket without waiting for its close event, which a dead connection may never send.
  function hangUp(s) { const ws = s.ws; s.ws = null; s.up = false; if (ws) try { ws.close(); } catch (e) {} }

  function lost(s) {
    if (mp !== s) return;
    s.up = false; s.tries++;
    if (!s.joined && s.tries >= 3) { fail('errLost'); return; }
    if (s.joined) document.body.classList.add('offline');
    clearTimeout(s.retry);
    s.retry = setTimeout(dial, Math.min(5000, 300 * 2 ** (s.tries - 1)));
  }

  function beat() {
    if (!mp || !live()) return;
    if (mp.v >= 2 && Date.now() - mp.rx > 17000) { document.body.classList.add('offline'); dial(); return; }
    mp.ws.send('ping');
  }
  // Phones freeze background tabs: when we're back, find out quickly whether the socket survived.
  function wake() {
    if (!mp || document.hidden) return;
    keepAwake();
    if (!live()) { if (mp.joined) { mp.tries = 0; dial(); } return; }
    if (mp.v < 2) return;
    const s = mp, ws = s.ws, at = Date.now();
    ws.send('ping');
    setTimeout(() => { if (mp === s && s.ws === ws && s.rx < at) dial(); }, 2500);
  }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
  window.addEventListener('online', wake);

  function fail(key) {
    const { quiet, code, joined, create } = mp;
    quit();
    seat.set(null);
    if (quiet && !joined) { setUrl(null); return; } // the room we were in before a reload is gone
    const link = key !== 'errNotFound' && (joined ? code : invited); // no such room: offer to host one instead
    openJoin(create && !joined ? '' : code, link);
    setErr(key);
  }

  function onMessage(m) {
    switch (m.type) {
      case 'welcome':
        mp.you = m.you; mp.v = m.v || 1; mp.up = true; mp.tries = 0; mp.seq = 0; mp.sel = [];
        clearTimeout(mp.slow);
        mp.fresh = !mp.joined && !mp.create && !mp.quiet;
        mp.joined = true;
        seat.set({ code: mp.code, sid: mp.sid, name: mp.name });
        setUrl(mp.code);
        setErr(''); busy(false);
        document.body.classList.remove('offline');
        keepAwake();
        break;
      case 'error':
        if (m.error === 'exists' && mp.create) { enter({ code: genCode(), create: true, name: mp.name }); return; }
        fail({ full: 'errFull', notFound: 'errNotFound', started: 'errStarted' }[m.error] || 'errLost');
        break;
      case 'state':
        mp.offset = m.now - Date.now();
        mp.queued = m.g;
        clearTimeout(mp.qt);
        if (mp.hold > Date.now()) mp.qt = setTimeout(flush, mp.hold - Date.now());
        else flush();
        break;
      case 'event': if (inMP()) A.addLog({ t: 'note', k: m.k, v: { name: m.name } }); break;
      case 'found': {
        flush(); // two sets in quick succession: show the first result before the second
        const p = player(m.by);
        m.ids.forEach((id) => {
          mp.leaving.add(id);
          const el = cardById(id); if (!el) return;
          el.style.setProperty('--pc', p ? p.color : 'var(--good)');
          A.mark(el, false); el.classList.add('good');
        });
        mp.hold = Date.now() + (reduced() ? 250 : 620);
        if (p) {
          A.addLog({ t: 'move', cs: m.ids.map(A.card), ok: true, by: p.name, color: p.color });
          glow(p);
        }
        break;
      }
      case 'miss': {
        const p = player(m.by);
        if (m.by === mp.you) {
          mp.blocked = Date.now() + 500;
          m.ids.forEach((id) => { const el = cardById(id); if (el) { el.classList.add('bad'); setTimeout(() => el.classList.remove('bad'), 500); } });
        }
        if (p) A.addLog({ t: 'note', k: 'missBy', v: { name: p.name } });
        break;
      }
      case 'cur': drawCursor(m.id, m.c); break;
    }
  }

  // ---------- applying server state ----------
  function flush() {
    if (!mp || !mp.queued) return;
    clearTimeout(mp.qt);
    const g = mp.queued;
    mp.queued = null; mp.hold = 0; mp.leaving.clear();
    apply(g);
  }
  function apply(g) {
    const prev = mp.g;
    mp.g = g;
    const p = me();
    if (p) {
      // taps the server hasn't seen yet stay as they are
      if (p.ack !== undefined && p.ack < mp.seq) p.sel = mp.sel.filter((id) => g.board.some((k) => cid(k) === id));
      mp.sel = p.sel;
    }
    if (g.phase === 'lobby') {
      renderRoom();
      if (document.body.dataset.screen !== 'room') { ['join', 'settings'].forEach(A.closeOverlay); A.show('room'); }
      if (mp.fresh) { mp.fresh = false; A.firstRules(); }
      return;
    }
    if (!prev || prev.phase === 'lobby' || prev.t0 !== g.t0) enterGame();
    A.setBoard(g.board, p ? p.sel : [], { sets: p ? p.score : 0, misses: p ? p.misses : 0 });
    renderScores();
    if (g.phase === 'over') { drawEnd(); if (!prev || prev.phase !== 'over') setTimeout(() => { if (inMP() && mp.g.phase === 'over') A.openOverlay('end'); }, 500); }
  }

  function enterGame() {
    ['join', 'end', 'rules', 'settings', 'confirm'].forEach(A.closeOverlay);
    document.body.classList.add('mp');
    cursorsEl.replaceChildren(); mp.cursors.clear();
    A.reset();
    A.addLog({ t: 'note', k: 'newGame' });
    A.startClock();
    renderScores(); // so the table is measured with the scores in place
    A.show('game');
  }

  // ---------- hooks used by app.js ----------
  A.mp = {
    active: inMP,
    any: () => !!mp,
    elapsed: () => Math.max(0, Math.floor(((mp.g.over || Date.now() + mp.offset) - mp.g.t0) / 1000)),
    deckLeft: () => mp.g.deckLeft,
    // one ring and one initial per player holding this card, in their colour
    ring(el, id) {
      const who = mp.g.players.filter((p) => p.sel.includes(id));
      el.style.setProperty('--rings', who.map((p, k) => `inset 0 0 0 ${4 * (k + 1)}px ${p.color}`).join(', ') || '0 0 transparent');
      el.classList.toggle('picked', who.length > 0);
      el.querySelector('.holders').innerHTML = who.map((p) => `<i style="--pc:${p.color}">${esc(initial(p))}</i>`).join('');
    },
    select(i, el) {
      const p = me();
      if (!p || !live() || mp.g.phase !== 'playing' || Date.now() < mp.blocked) return;
      const id = cid(A.board[i]);
      if (mp.leaving.has(id)) return;
      const on = !mp.sel.includes(id);
      if (on && mp.sel.length >= 3) return;
      mp.sel = p.sel = on ? [...mp.sel, id] : mp.sel.filter((x) => x !== id);
      A.mark(el, on);
      A.mp.ring(el, id);
      send({ type: 'sel', id, on, n: ++mp.seq });
    },
    again: () => send({ type: 'start' }),
    refresh: () => refresh(),
    askLeave,
  };

  // ---------- UI ----------
  const initial = (p) => [...p.name][0].toUpperCase();
  const tag = (key) => `<em>${esc(T(key))}</em>`;

  // the scorer's pill lights up in their colour; nothing covers the cards
  function glow(p) {
    const s = mp;
    s.glow = p.id;
    renderScores();
    clearTimeout(s.glowT);
    s.glowT = setTimeout(() => { s.glow = null; if (mp === s && inMP()) renderScores(); }, 1600);
  }
  function renderScores() {
    const top = Math.max(...mp.g.players.map((p) => p.score));
    $('scores').innerHTML = mp.g.players.map((p) => {
      const cls = ['score', p.id === mp.you && 'me', p.on === false && 'away', p.id === mp.glow && 'glow'].filter(Boolean).join(' ');
      return `<div class="${cls}" style="--pc:${p.color}"><i>${esc(initial(p))}</i><span>${esc(p.name)}</span>${top > 0 && p.score === top ? '<svg class="icon" aria-hidden="true"><use href="#i-crown"/></svg>' : ''}<b>${p.score}</b></div>`;
    }).join('');
  }

  function drawEnd() {
    const ps = mp.g.players.slice().sort((a, b) => b.score - a.score || a.misses - b.misses);
    if (!ps.length) return;
    const top = ps.filter((p) => p.score === ps[0].score);
    $('endHead').textContent = top.length > 1 ? T('tie') : T('wins', { name: ps[0].name });
    $('endStats').className = 'ranking';
    $('endStats').innerHTML = ps.map((p) => `<div class="${p.score === ps[0].score ? 'first' : ''}" style="--pc:${p.color}"><i>${esc(initial(p))}</i><span>${esc(p.name)}</span>${p.id === mp.you ? tag('you') : ''}<small>${p.misses} ✕</small><b>${p.score}</b></div>`).join('');
    const host = mp.g.hostId === mp.you;
    $('againBtn').hidden = !host;
    $('againBtn').disabled = online() < 2;
    $('endNote').textContent = !host ? T('waiting') : online() < 2 ? T('needTwo') : '';
  }

  const inviteUrl = () => `${location.origin}/?room=${mp.code}`;
  function renderRoom() {
    const g = mp.g, host = g.hostId === mp.you, n = online();
    if ($('roomCode').dataset.code !== mp.code) {
      $('roomCode').dataset.code = mp.code;
      $('roomCode').innerHTML = [...mp.code].map((c) => `<span>${c}</span>`).join('');
      drawQr();
    }
    $('pcount').textContent = `${g.players.length}/${SEATS}`;
    $('seats').innerHTML = Array.from({ length: SEATS }, (_, i) => {
      const p = g.players[i];
      if (!p) return '<li class="free"><i></i></li>';
      return `<li class="${p.on === false ? 'away' : ''}" style="--pc:${p.color}"><i>${esc(initial(p))}</i><span>${esc(p.name)}</span>` +
        `<small>${(p.id === mp.you ? tag('you') : '') + (p.id === g.hostId ? tag('hostTag') : '') + (p.on === false ? tag('away') : '')}</small></li>`;
    }).join('');
    $('startBtn').hidden = !host;
    $('startBtn').disabled = n < 2;
    $('lobbyNote').textContent = !host ? T('waiting') : n < 2 ? T('needTwo') : '';
  }

  let qrLib = null;
  function drawQr() {
    const code = mp.code;
    $('qr').replaceChildren();
    qrLib = qrLib || new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    qrLib.then(() => {
      if (!mp || mp.code !== code) return;
      const q = window.qrcode(0, 'M'); q.addData(inviteUrl()); q.make();
      $('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    }).catch(() => { qrLib = null; });
  }

  function refresh() {
    if (mp && mp.g) { renderRoom(); if (inMP()) { renderScores(); if (mp.g.phase === 'over') drawEnd(); } }
    drawJoin();
    $('shareText').textContent = T(canShare ? 'share' : 'copyLink');
  }

  // Keep the screen on while in a room; the browser drops this whenever the tab is hidden.
  let lock = null;
  async function keepAwake() {
    if (!mp || !navigator.wakeLock || (lock && !lock.released)) return;
    try { lock = await navigator.wakeLock.request('screen'); if (!mp) lock.release(); } catch (e) { /* not allowed, e.g. low battery */ }
  }

  // ---------- joining ----------
  let invited = null; // room code from an invite link
  function drawJoin() {
    $('joinTitle').textContent = T(invited ? 'invited' : 'friends');
    $('codeLabel').textContent = T(invited ? 'code' : 'or');
    $('hostBtn').hidden = !!invited;
    $('joinBtn').classList.toggle('primary', !!invited);
  }
  function openJoin(code, link) {
    invited = link || null;
    try { if (!$('mpName').value) $('mpName').value = localStorage.getItem('mpName') || ''; } catch (e) {}
    $('mpCode').value = code || '';
    drawJoin(); setErr(''); busy(false);
    A.openOverlay('join');
    setTimeout(() => { if (!$('mpName').value) $('mpName').focus(); }, 80);
  }
  function busy(on) { $('hostBtn').disabled = $('joinBtn').disabled = on; }
  function go(code, create) {
    const name = $('mpName').value.trim();
    if (!name) { setErr('errName'); $('mpName').focus(); return; }
    try { localStorage.setItem('mpName', name); } catch (e) {}
    enter({ code, create, name });
  }

  // ---------- leaving ----------
  function quit() {
    const s = mp;
    if (!s) return;
    const game = document.body.classList.contains('mp');
    mp = null;
    clearInterval(s.beat); [s.retry, s.slow, s.qt].forEach(clearTimeout);
    hangUp(s);
    if (lock) { lock.release().catch(() => {}); lock = null; }
    cursorsEl.replaceChildren();
    document.body.classList.remove('mp', 'offline');
    $('againBtn').hidden = $('againBtn').disabled = false;
    ['end', 'confirm'].forEach(A.closeOverlay);
    if (game) A.reset();
    if (s.joined) A.show('home');
  }
  function leave() { send({ type: 'leave' }); quit(); seat.set(null); setUrl(null); }
  async function askLeave() {
    if (inMP() && mp.g.phase === 'playing' && !(await A.confirmBox(T('leaveQ'), T('leave')))) return;
    if (mp) leave();
  }

  // ---------- cursors ----------
  // sent relative to the card under the mouse (or the board), so they land on the
  // same card even when two screens lay the table out differently
  let lastCur = 0;
  wrapEl.addEventListener('pointermove', (e) => {
    if (!inMP() || e.pointerType !== 'mouse') return;
    const t = performance.now(); if (t - lastCur < 45) return; lastCur = t;
    const card = e.target.closest('.card');
    const r = (card || boardEl).getBoundingClientRect();
    const cl = (v) => Math.max(-0.5, Math.min(1.5, v));
    const c = { x: cl((e.clientX - r.left) / r.width), y: cl((e.clientY - r.top) / r.height) };
    if (card) c.id = +card.dataset.id;
    send({ type: 'cur', c });
  });
  wrapEl.addEventListener('pointerleave', (e) => { if (inMP() && e.pointerType === 'mouse') send({ type: 'cur', c: null }); });

  function drawCursor(id, c) {
    let el = mp.cursors.get(id);
    if (!c) { if (el) el.remove(); mp.cursors.delete(id); return; }
    const p = player(id); if (!p || !inMP()) return;
    if (!el) {
      el = document.createElement('div');
      el.className = 'cur';
      el.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1 1l5.5 13 2-5.5 5.5-2z"/></svg><span></span>';
      cursorsEl.appendChild(el);
      mp.cursors.set(id, el);
    }
    el.style.setProperty('--pc', p.color);
    el.querySelector('span').textContent = p.name;
    const base = (c.id !== undefined && cardById(c.id)) || boardEl;
    const r = base.getBoundingClientRect(), w = wrapEl.getBoundingClientRect();
    el.style.transform = `translate(${r.left - w.left + c.x * r.width}px, ${r.top - w.top + c.y * r.height}px)`;
    el.classList.add('on');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('on'), 4000);
  }

  // ---------- controls ----------
  const canShare = !!navigator.share && matchMedia('(pointer: coarse)').matches;
  $('mpBtn').addEventListener('click', () => openJoin());
  $('hostBtn').addEventListener('click', () => go(genCode(), true));
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('joinBtn').disabled) return;
    const code = $('mpCode').value.trim().toUpperCase();
    if (!code && !invited) { go(genCode(), true); return; } // Enter in the name field
    if (!CODE_RE.test(code)) { setErr('errNotFound'); return; }
    go(code, false);
  });
  $('mpCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('startBtn').addEventListener('click', () => send({ type: 'start' }));
  async function copyInvite() {
    if (!mp) return;
    try { await navigator.clipboard.writeText(inviteUrl()); } catch (e) { return; }
    $('shareText').textContent = T('copied');
    setTimeout(() => { $('shareText').textContent = T(canShare ? 'share' : 'copyLink'); }, 1500);
  }
  $('shareBtn').addEventListener('click', () => { if (!mp) return; if (canShare) navigator.share({ title: 'Set', url: inviteUrl() }).catch(() => {}); else copyInvite(); });
  $('roomCode').addEventListener('click', copyInvite);
  $('lobbyLeave').addEventListener('click', leave);
  $('leaveBtn').addEventListener('click', askLeave);
  $('endLeave').addEventListener('click', leave);

  // ---------- start ----------
  refresh();
  const room = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
  const last = seat.get();
  if (last && last.sid && CODE_RE.test(last.code) && (!room || room === last.code)) enter({ ...last, quiet: true });
  else if (CODE_RE.test(room)) openJoin(room, room);
})();
