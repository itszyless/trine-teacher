/* Multiplayer client. Loaded after app.js; uses the hooks app.js exposes on window.Trine. */
(() => {
  'use strict';
  const A = window.Trine;
  const { $, T, esc, cid, mini } = A;

  const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
  const genCode = () => Array.from({ length: 5 }, () => CODE_ABC[(Math.random() * CODE_ABC.length) | 0]).join('');
  const boardEl = $('board'), wrapEl = $('boardWrap'), cursorsEl = $('cursors');

  let mp = null; // { ws, code, create, you, g, offset, hold, queued, failed, cursors }
  const inMP = () => !!(mp && mp.g && mp.g.phase !== 'lobby');
  const me = () => mp && mp.g && mp.g.players.find((p) => p.id === mp.you);
  const player = (id) => mp && mp.g && mp.g.players.find((p) => p.id === id);
  const cardById = (id) => boardEl.querySelector(`.card[data-id="${id}"]`);
  const send = (m) => { if (mp && mp.ws.readyState === 1) mp.ws.send(JSON.stringify(m)); };
  const setErr = (key) => { $('mpErr').textContent = key ? T(key) : ''; };

  // ---------- connection ----------
  function connect(code, create) {
    const name = $('mpName').value.trim();
    if (!name) { setErr('errName'); $('mpName').focus(); return; }
    try { localStorage.setItem('mpName', name); } catch (e) {}
    if (mp) leave();
    setErr('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/room/${code}?name=${encodeURIComponent(name)}${create ? '&create=1' : ''}`);
    const sess = mp = { ws, code, create, you: null, g: null, offset: 0, hold: 0, queued: null, failed: false, cursors: new Map() };
    ws.onmessage = (e) => { if (mp !== sess) return; let m; try { m = JSON.parse(e.data); } catch (err) { return; } onMessage(m); };
    ws.onclose = () => { if (mp !== sess || sess.failed) return; leave(); openLobby(); setErr('errLost'); };
    sess.ping = setInterval(() => send({ type: 'ping' }), 25000);
  }

  function onMessage(m) {
    switch (m.type) {
      case 'welcome': mp.you = m.you; setErr(''); break;
      case 'error': {
        mp.failed = true;
        const retry = m.error === 'exists' && mp.create;
        leave();
        if (retry) { connect(genCode(), true); return; }
        openLobby();
        setErr({ full: 'errFull', notFound: 'errNotFound', started: 'errStarted' }[m.error] || 'errLost');
        break;
      }
      case 'state': {
        mp.offset = m.now - Date.now();
        const wait = mp.hold - Date.now();
        clearTimeout(mp.qt);
        if (wait > 0) { mp.queued = m.g; mp.qt = setTimeout(() => { if (mp && mp.queued) { const g = mp.queued; mp.queued = null; apply(g); } }, wait); }
        else { mp.queued = null; apply(m.g); }
        break;
      }
      case 'event': if (inMP()) A.addLog({ t: 'note', k: m.k, v: { name: m.name } }); break;
      case 'found': {
        const p = player(m.by);
        const cs = m.ids.map((id) => A.state.board.find((k) => cid(k) === id)).filter(Boolean);
        m.ids.forEach((id) => {
          const el = cardById(id); if (!el) return;
          el.style.boxShadow = '';
          el.style.setProperty('--pc', p ? p.color : 'var(--good)');
          el.classList.remove('sel'); el.classList.add('good', 'mp-good');
        });
        mp.hold = Date.now() + 650;
        if (p) A.addLog({ t: 'move', cs, ok: true, by: p.name, color: p.color });
        if (m.by === mp.you) A.bump('found');
        break;
      }
      case 'miss': {
        const p = player(m.by);
        if (m.by === mp.you) { m.ids.forEach((id) => { const el = cardById(id); if (el) el.classList.add('bad'); }); mp.hold = Date.now() + 550; A.bump('misses'); }
        if (p) A.addLog({ t: 'note', k: 'missBy', v: { name: p.name } });
        break;
      }
      case 'cur': drawCursor(m.id, m.c); break;
    }
  }

  // ---------- applying server state ----------
  function apply(g) {
    const prev = mp.g;
    mp.g = g;
    if (g.phase === 'lobby') { showRoom(); return; }
    if (!prev || prev.phase === 'lobby' || (prev.phase === 'over' && g.phase === 'playing')) enterGame();
    const p = me();
    A.setBoard(g.board.map((k) => k.slice()), p ? p.sel : [], { trios: p ? p.score : 0, misses: p ? p.misses : 0, hints: 0 });
    renderPlayers();
    if (g.phase === 'over') { drawEnd(); if (!prev || prev.phase !== 'over') setTimeout(() => A.openOverlay('end'), 500); }
  }

  function enterGame() {
    ['lobby', 'end', 'rules', 'settings'].forEach(A.closeOverlay);
    $('lobby').dataset.lock = '';
    document.body.classList.add('mp');
    A.resetForMP();
    refresh();
  }

  // ---------- hooks used by app.js ----------
  A.mp = {
    active: inMP,
    any: () => !!mp,
    elapsed: () => Math.max(0, Math.floor(((mp.g.over || Date.now() + mp.offset) - mp.g.t0) / 1000)),
    deckLeft: () => mp.g.deckLeft,
    // one ring per player holding this card, in their colour
    ring(el, id) {
      const who = mp.g.players.filter((p) => p.sel.includes(id));
      el.style.boxShadow = who.map((p, k) => `0 0 0 ${3 * (k + 1)}px ${p.color}`).join(', ');
      el.classList.toggle('picked', who.length > 0);
    },
    select(i, el) {
      if (mp.g.phase !== 'playing' || Date.now() < mp.hold) return;
      const p = me(); if (!p) return;
      const id = cid(A.state.board[i]);
      if (!p.sel.includes(id) && p.sel.length >= 3) return;
      p.sel = p.sel.includes(id) ? p.sel.filter((x) => x !== id) : [...p.sel, id];
      el.classList.toggle('sel', p.sel.includes(id));
      A.mp.ring(el, id);
      A.setSel(p.sel);
      send({ type: 'sel', id });
    },
    chips() {
      return mp.g.players.map((p) => `<span class="chip${p.id === mp.you ? ' me' : ''}" style="--pc:${p.color}"><i></i>${esc(p.name)}<b>${p.score}</b></span>`).join('');
    },
    again: () => send({ type: 'start' }),
    refresh: () => refresh(),
  };

  // ---------- UI ----------
  function rows(withScore) {
    const ps = withScore ? mp.g.players.slice().sort((a, b) => b.score - a.score) : mp.g.players;
    return ps.map((p) => `<li style="--pc:${p.color}"><i></i><span>${esc(p.name)}</span>` +
      (p.id === mp.g.hostId ? `<em>${esc(T('hostTag'))}</em>` : '') + (p.id === mp.you ? `<em>${esc(T('you'))}</em>` : '') +
      (withScore ? `<b>${p.score}</b>` : '') + '</li>').join('');
  }
  function renderPlayers() { if (mp && mp.g) $('plist').innerHTML = rows(true); }

  function drawEnd() {
    const ps = mp.g.players.slice().sort((a, b) => b.score - a.score);
    if (!ps.length) return;
    const top = ps.filter((p) => p.score === ps[0].score);
    $('endWinner').textContent = top.length > 1 ? T('tie') : T('wins', { name: ps[0].name });
    $('endStats').className = 'ranking';
    $('endStats').innerHTML = ps.map((p, n) => `<div style="--pc:${p.color}"><span>${n + 1}</span><i></i><em>${esc(p.name)}</em><small>${p.misses} ✕</small><b>${p.score}</b></div>`).join('');
    $('againBtn').hidden = mp.g.hostId !== mp.you;
  }

  function showRoom() {
    $('lobbyEntry').hidden = true;
    $('lobbyRoom').hidden = false;
    $('lobbyClose').hidden = true;
    $('lobby').dataset.lock = '1';
    renderRoom();
    A.openOverlay('lobby');
  }
  function renderRoom() {
    if (!mp || !mp.g) return;
    const g = mp.g, host = g.hostId === mp.you;
    $('roomCode').textContent = mp.code;
    $('pcount').textContent = `${g.players.length}/6`;
    $('lobbyPlayers').innerHTML = rows(false);
    $('startBtn').hidden = !host;
    $('startBtn').disabled = g.players.length < 2;
    $('lobbyNote').textContent = host ? (g.players.length < 2 ? T('needTwo') : '') : T('waiting');
  }
  function refresh() {
    const title = $('panelTitle');
    title.dataset.t = inMP() ? 'players' : 'log';
    title.textContent = T(title.dataset.t);
    $('tCode').textContent = inMP() ? mp.code : '';
    if (mp && mp.g) { renderPlayers(); renderRoom(); if (mp.g.phase === 'over') drawEnd(); }
    A.updateSelbar();
  }

  function openLobby(code) {
    $('lobbyEntry').hidden = false;
    $('lobbyRoom').hidden = true;
    $('lobbyClose').hidden = false;
    $('lobby').dataset.lock = '';
    try { if (!$('mpName').value) $('mpName').value = localStorage.getItem('mpName') || ''; } catch (e) {}
    if (code) $('mpCode').value = code;
    setErr('');
    A.openOverlay('lobby');
    setTimeout(() => { if (!$('mpName').value) $('mpName').focus(); }, 350);
  }

  function leave() {
    if (!mp) return;
    const wasGame = document.body.classList.contains('mp');
    const s = mp;
    mp = null;
    clearInterval(s.ping); clearTimeout(s.qt);
    try { s.ws.close(); } catch (e) {}
    cursorsEl.innerHTML = '';
    document.body.classList.remove('mp');
    $('lobby').dataset.lock = '';
    $('endStats').className = 'endstats';
    $('endWinner').textContent = '';
    $('againBtn').hidden = false;
    refresh();
    if (wasGame) { A.closeOverlay('end'); A.newGame(); }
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
    if (!mp) return;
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
  $('mpBtn').addEventListener('click', () => openLobby());
  $('lobbyClose').addEventListener('click', () => A.closeOverlay('lobby'));
  $('hostBtn').addEventListener('click', () => connect(genCode(), true));
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('mpCode').value.trim().toUpperCase();
    if (!CODE_RE.test(code)) { setErr('errNotFound'); return; }
    connect(code, false);
  });
  $('mpCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('startBtn').addEventListener('click', () => send({ type: 'start' }));
  const copyInvite = () => {
    if (!mp || !navigator.clipboard) return;
    navigator.clipboard.writeText(`${location.origin}/?room=${mp.code}`).then(() => {
      const b = $('copyBtn'); b.textContent = T('copied');
      setTimeout(() => { b.textContent = T('copyLink'); }, 1500);
    }).catch(() => {});
  };
  $('copyBtn').addEventListener('click', copyInvite);
  $('roomCode').addEventListener('click', copyInvite);
  $('lobbyLeave').addEventListener('click', () => { leave(); openLobby(); });
  $('leaveBtn').addEventListener('click', leave);
  $('endLeave').addEventListener('click', leave);
  window.addEventListener('pagehide', () => { if (mp) try { mp.ws.close(); } catch (e) {} });

  const room = new URLSearchParams(location.search).get('room');
  if (room && CODE_RE.test(room.toUpperCase())) { A.closeOverlay('rules'); openLobby(room.toUpperCase()); }
})();
