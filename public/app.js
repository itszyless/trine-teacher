/* Trine: find three cards that match. Game engine, table, log, teacher and settings.
   Multiplayer lives in mp.js and talks to this file through window.Trine. */
(() => {
  'use strict';

  // ---------- language ----------
  const L = window.I18N;
  const params = new URLSearchParams(location.search);
  let lang = (() => {
    const q = params.get('lang');
    if (q && L[q]) return q;
    try { const s = localStorage.getItem('lang'); if (s && L[s]) return s; } catch (e) {}
    const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
    return L[nav] ? nav : 'en';
  })();
  const T = (key, vars) => {
    let s = (L[lang][key] ?? L.en[key] ?? key);
    if (vars) for (const k in vars) s = s.replace(`{${k}}`, vars[k]);
    return s;
  };
  const V = (f, v) => L[lang].vals[f][v];
  const F = (f) => L[lang].feat[f];

  // ---------- card model ----------
  // card = [number, colour, shape, shading], each 0..2
  const EN = [['one', 'two', 'three'], ['red', 'blue', 'gold'], ['circle', 'triangle', 'square'], ['solid', 'striped', 'empty']];
  const FEATS_EN = ['number', 'colour', 'shape', 'shading'];
  const ALL = [];
  for (let n = 0; n < 3; n++) for (let c = 0; c < 3; c++) for (let s = 0; s < 3; s++) for (let f = 0; f < 3; f++) ALL.push([n, c, s, f]);
  const cid = (k) => k[0] * 27 + k[1] * 9 + k[2] * 3 + k[3];
  const isTrio = (a, b, c) => [0, 1, 2, 3].every((i) => (a[i] + b[i] + c[i]) % 3 === 0);
  const third = (a, b) => a.map((v, i) => (3 - ((v + b[i]) % 3)) % 3);
  const descEn = (k) => `${EN[0][k[0]]} ${EN[1][k[1]]} ${EN[3][k[3]]} ${EN[2][k[2]]}${k[0] ? 's' : ''}`;
  const desc = (k) => `${V(0, k[0])} · ${V(1, k[1])} · ${V(3, k[3])} · ${V(2, k[2])}`;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function trios(cards) {
    const out = [];
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++)
      if (isTrio(cards[i], cards[j], cards[k])) out.push([i, j, k]);
    return out;
  }

  // per-feature breakdown: kind = same | diff | broken
  function analyse(cs) {
    return [0, 1, 2, 3].map((i) => {
      const v = cs.map((c) => c[i]);
      const u = new Set(v).size;
      return { i, v, kind: u === 1 ? 'same' : u === 3 ? 'diff' : 'broken' };
    });
  }
  const analyseEn = (cs) => analyse(cs).map((a) => `${FEATS_EN[a.i]} = ${a.kind === 'same' ? 'all ' + EN[a.i][a.v[0]] : a.kind === 'diff' ? 'all different' : a.v.map((x) => EN[a.i][x]).join('/') + ' ✗ BROKEN'}`).join('; ');
  const brokenLine = (a) => `${F(a.i)}: ${a.v.map((x) => V(a.i, x)).join(', ')}`;

  const settle = (board, ids, deck) => {
    // Take a found trio off the table. New cards (or the last three on the table) drop into
    // the gaps, so no other card moves. Same as settle() in rooms/src/index.js.
    if (board.length <= 12 && deck.length) return board.map((k) => (ids.includes(cid(k)) ? deck.shift() : k));
    const keep = board.length - 3;
    const spare = board.slice(keep).filter((k) => !ids.includes(cid(k)));
    return board.slice(0, keep).map((k) => (ids.includes(cid(k)) ? spare.shift() : k));
  };

  // ---------- svg ----------
  function shapeSvg(s, x, y, c, f) {
    const fill = f === 0 ? `var(--c${c})` : f === 1 ? `url(#p${c})` : 'transparent';
    const st = `stroke:var(--c${c});fill:${fill}`;
    // drawn around 0,0 and moved into place, so the stripes are centred in every shape
    const at = `class="shape" transform="translate(${x} ${y})" style="${st}"`;
    if (s === 0) return `<circle r="17.5" ${at}/>`;
    if (s === 1) return `<polygon points="0,-17 18.5,15.5 -18.5,15.5" ${at}/>`;
    return `<rect x="-16" y="-16" width="32" height="32" ${at}/>`;
  }
  function cardSvg(k, portrait) {
    const [n, c, s, f] = k;
    const count = n + 1, step = 44;
    const w = portrait ? 100 : 150, h = portrait ? 150 : 100;
    let out = '';
    for (let i = 0; i < count; i++) {
      const off = (i - (count - 1) / 2) * step;
      out += portrait ? shapeSvg(s, 50, 75 + off, c, f) : shapeSvg(s, 75 + off, 50, c, f);
    }
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${out}</svg>`;
  }
  const mini = (k) => `<div class="mini">${cardSvg(k, false)}</div>`;

  // ---------- dom ----------
  const $ = (id) => document.getElementById(id);
  const boardEl = $('board'), wrapEl = $('boardWrap'), logEl = $('log');
  const panelEl = $('panel'), scrim = $('scrim'), dot = document.querySelector('.dot');
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n+/g, '<br>');

  // ---------- state ----------
  let deck = [], board = [], sel = [], stats = { trios: 0, misses: 0 }, t0 = 0, tick, over = false, portrait = false, seen = new Set();
  let events = [], chat = [], log = [], lastWrong = null;
  let gen = 0; // goes up whenever the table is replaced, so late timers and replies can tell they're stale
  let solo = false; // a solo game is on the table
  let pausedAt = 0;
  const MP = () => window.Trine && window.Trine.mp; // set by mp.js
  const inMP = () => !!(MP() && MP().active());

  // ---------- screens ----------
  function show(screen) {
    document.body.dataset.screen = screen;
    if (screen !== 'game') closeChat();
    if (!inMP()) screen === 'game' ? resume() : pause();
    if (screen === 'game') layout();
  }
  function pause() { if (solo && !over && !pausedAt) pausedAt = Date.now(); }
  function resume() { if (pausedAt) { t0 += Date.now() - pausedAt; pausedAt = 0; updateTime(); } }

  function playSolo() {
    show('game');
    if (!solo || over) newGame();
    firstRules();
  }
  function firstRules() {
    try { if (params.has('demo') || localStorage.getItem('seenRules')) return; localStorage.setItem('seenRules', '1'); } catch (e) { return; }
    openOverlay('rules');
  }

  function newGame() {
    gen++;
    solo = true; pausedAt = 0; locked = false;
    deck = shuffle(ALL.map((k) => k.slice()));
    board = deck.splice(0, 12);
    sel = []; stats = { trios: 0, misses: 0 }; over = false;
    events = []; chat = []; log = []; lastWrong = null;
    seen = new Set();
    t0 = Date.now(); clearInterval(tick); tick = setInterval(updateTime, 1000);
    closeOverlay('end');
    drawLog();
    addLog({ t: 'note', k: 'newGame' });
    ensurePlayable();
    boardEl.replaceChildren();
    render();
    updateStats();
  }

  function ensurePlayable() {
    while (!trios(board).length && deck.length) {
      board.push(...deck.splice(0, 3));
      events.push(`No trio among ${board.length - 3} cards, dealt 3 more`);
      addLog({ t: 'note', k: 'dealt', v: { n: board.length - 3 } });
    }
    if (!trios(board).length && !deck.length) endGame();
  }

  // ---------- stats ----------
  function elapsed() {
    if (inMP()) return MP().elapsed();
    return Math.floor(((over || pausedAt || Date.now()) - t0) / 1000);
  }
  const deckLeft = () => (inMP() ? MP().deckLeft() : deck.length);
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
  function updateTime() {
    const e = elapsed();
    $('time').textContent = fmt(e);
    $('avg').textContent = stats.trios ? fmt(Math.round(e / stats.trios)) : '–';
  }
  function updateStats(bump) {
    $('found').textContent = stats.trios;
    $('misses').textContent = stats.misses;
    $('deckLeft').textContent = deckLeft();
    updateTime();
    if (bump) for (const id of [].concat(bump)) { const el = $(id); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  }

  // ---------- board layout ----------
  function layout() {
    const r = wrapEl.getBoundingClientRect();
    if (r.width < 50 || r.height < 50) return; // table not on screen
    const n = board.length || 12;
    const gap = r.width < 520 ? 8 : r.width < 900 ? 10 : 14;
    let best = null;
    for (const ar of [1.45, 0.69]) {
      // like a real table: always 3 rows (or 3 columns on tall screens), never gaps
      for (const cols of new Set([Math.ceil(n / 3), 3])) {
        const rows = Math.ceil(n / cols);
        let w = (r.width - gap * (cols - 1)) / cols;
        let h = (r.height - gap * (rows - 1)) / rows;
        if (w <= 0 || h <= 0) continue;
        if (w / h > ar) w = h * ar; else h = w / ar;
        const cap = Math.min(1, (ar > 1 ? 320 : 230) / w);
        w *= cap; h *= cap;
        const area = w * h * (ar > 1 ? 1.06 : 1);
        if (!best || area > best.area) best = { area, w, h, cols, rows, ar };
      }
    }
    if (!best) return;
    // three rows fill column by column, so extra cards join on the right and nothing else moves
    const byCol = best.cols !== 3 && best.rows === 3;
    boardEl.classList.toggle('by-col', byCol);
    boardEl.style.setProperty('--gap', gap + 'px');
    boardEl.style.setProperty('--cols', best.cols);
    boardEl.style.setProperty('--cw', Math.floor(best.w) + 'px');
    boardEl.style.setProperty('--ch', Math.floor(best.h) + 'px');
    const p = best.ar < 1;
    if (p !== portrait) {
      portrait = p;
      boardEl.querySelectorAll('.card').forEach((el) => { el.querySelector('svg').outerHTML = cardSvg(ALL[+el.dataset.id], portrait); });
    }
  }

  // Cards that stay on the table keep their element: a tap that is under way when someone
  // else's move arrives still lands.
  function render() {
    layout();
    const have = new Map([...boardEl.children].map((el) => [+el.dataset.id, el]));
    const keep = new Set(board.map(cid));
    for (const [id, el] of have) if (!keep.has(id) || el.classList.contains('good')) { el.remove(); have.delete(id); }
    let fresh = 0;
    board.forEach((k, i) => {
      const id = cid(k);
      let el = have.get(id);
      if (!el) {
        el = document.createElement('button');
        el.className = 'card';
        el.dataset.id = id;
        el.innerHTML = `<span class="num"></span>${cardSvg(k, portrait)}<span class="holders"></span>`;
        if (!seen.has(id)) { el.classList.add('enter'); el.style.setProperty('--d', fresh++ * 40 + 'ms'); seen.add(id); }
      }
      el.dataset.i = i;
      el.firstChild.textContent = i + 1;
      el.setAttribute('aria-label', `${T('card', { n: i + 1 })}: ${desc(k)}`);
      mark(el, sel.includes(i));
      if (inMP()) MP().ring(el, id);
      if (boardEl.children[i] !== el) boardEl.insertBefore(el, boardEl.children[i] || null);
    });
  }
  boardEl.addEventListener('animationend', (e) => { if (e.animationName === 'enter') e.target.classList.remove('enter'); });

  function mark(el, on) { el.classList.toggle('sel', on); el.setAttribute('aria-pressed', on); }
  function cardEl(i) { return boardEl.querySelector(`.card[data-i="${i}"]`); }

  // ---------- picking ----------
  let locked = false;
  boardEl.addEventListener('click', (e) => {
    const el = e.target.closest('.card');
    if (!el) return;
    const i = +el.dataset.i;
    if (inMP()) { MP().select(i, el); return; }
    if (locked || over) return;
    if (sel.includes(i)) { sel = sel.filter((x) => x !== i); mark(el, false); return; }
    sel.push(i); mark(el, true);
    if (sel.length === 3) check();
  });

  function check() {
    locked = true;
    const g = gen;
    const idx = sel.slice();
    const cs = idx.map((i) => board[i]);
    const nums = idx.map((i) => '#' + (i + 1)).join(', ');
    if (isTrio(...cs)) {
      stats.trios++;
      events.push(`Found trio ${nums} (${analyseEn(cs)})`);
      addLog({ t: 'move', cs, ok: true });
      idx.forEach((i) => { const el = cardEl(i); mark(el, false); el.classList.add('good'); });
      updateStats(['found', 'avg']);
      setTimeout(() => {
        if (g !== gen) return;
        board = settle(board, cs.map(cid), deck);
        sel = [];
        ensurePlayable();
        render(); updateStats(); locked = false;
      }, 650);
    } else {
      stats.misses++;
      lastWrong = cs;
      events.push(`Wrong pick ${nums} (${analyseEn(cs)})`);
      idx.forEach((i) => cardEl(i).classList.add('bad'));
      updateStats('misses');
      addLog({ t: 'move', cs, ok: false });
      toast(analyse(cs).filter((a) => a.kind === 'broken').map(brokenLine).join(' · '));
      askAI(`I picked ${nums} and it was NOT a trio. The game already showed me which feature broke. Give me ONE short tip (max 15 words) to avoid this next time.`, { hidden: true, quiet: true });
      setTimeout(() => {
        if (g !== gen) return;
        idx.forEach((i) => { const el = cardEl(i); if (el) { el.classList.remove('bad'); mark(el, false); } });
        sel = []; locked = false;
      }, 700);
    }
  }

  // ---------- log (re-rendered on language change) ----------
  const featCells = (cs) => analyse(cs).map((x) => `<span class="f ${x.kind}"><small>${esc(F(x.i))}</small><b>${x.kind === 'broken' ? '✕' : esc(T(x.kind))}</b></span>`).join('');
  function entryHtml(e) {
    if (e.t === 'note') return `<div class="note">${esc(T(e.k, e.v))}</div>`;
    if (e.t === 'user') return `<div class="q">${esc(e.text)}</div>`;
    if (e.t === 'ai') return `<div class="a">${md(e.text)}</div>`;
    if (e.t === 'move' && e.by) return `<div class="move good by" style="--pc:${e.color}"><div class="who"><i></i>${esc(T('foundBy', { name: e.by }))}</div><div class="mv">${e.cs.map(mini).join('')}</div></div>`;
    if (e.t === 'move') {
      const why = analyse(e.cs).filter((x) => x.kind === 'broken').map((x) => `<div class="why">${esc(brokenLine(x))}</div>`).join('');
      return `<div class="move ${e.ok ? 'good' : 'bad'}"><div class="mv">${e.cs.map(mini).join('')}<span class="mark">${e.ok ? '✓' : '✕'}</span></div><div class="feats">${featCells(e.cs)}</div>${why}</div>`;
    }
    return '';
  }
  function drawLog() {
    logEl.innerHTML = log.map(entryHtml).join('') || `<div class="empty">${esc(T('emptyLog'))}</div>`;
    logEl.scrollTop = logEl.scrollHeight;
  }
  function addLog(e) {
    log.push(e);
    logEl.querySelector('.empty')?.remove();
    const tmp = document.createElement('div');
    tmp.innerHTML = entryHtml(e);
    const el = tmp.firstElementChild;
    el.classList.add('pop');
    const typing = logEl.querySelector('.typing');
    typing ? logEl.insertBefore(el, typing) : logEl.appendChild(el);
    logEl.scrollTo({ top: logEl.scrollHeight, behavior: 'smooth' });
    if ((e.t === 'ai' || e.t === 'move') && narrow() && !panelEl.classList.contains('open')) dot.classList.add('on');
  }

  // ---------- AI ----------
  // The teacher explains moves already made. It is never told what is on the table, so it
  // can't give away a trio even when asked.
  function context() {
    const lines = [];
    lines.push(`Time ${fmt(elapsed())} · trios found ${stats.trios} · avg time per trio ${stats.trios ? fmt(Math.round(elapsed() / stats.trios)) : 'n/a'} · misses ${stats.misses} · cards left in deck ${deck.length} · game ${over ? 'OVER' : 'in progress'}`);
    if (lastWrong) lines.push(`LAST WRONG PICK: ${lastWrong.map(descEn).join(' + ')}. Per feature: ${analyseEn(lastWrong)}.`);
    if (events.length) lines.push('RECENT EVENTS (oldest first): ' + events.slice(-14).join(' | '));
    return lines.join('\n');
  }
  function vocab() {
    const d = L[lang];
    return d.feat.map((f, i) => `${FEATS_EN[i]}=${f} (${EN[i].map((v, j) => `${v}=${d.vals[i][j]}`).join(', ')})`).join('; ');
  }

  async function askAI(text, opts = {}) {
    const g = gen;
    chat.push({ role: 'user', content: text });
    if (!opts.hidden) addLog({ t: 'user', text });
    const typing = document.createElement('div');
    typing.className = 'typing'; typing.innerHTML = '<i></i><i></i><i></i>';
    logEl.appendChild(typing);
    logEl.scrollTo({ top: logEl.scrollHeight, behavior: 'smooth' });
    let reply = null;
    try {
      const res = await fetch('/api/teach', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: chat.slice(-12), context: context(), lang, vocab: vocab() }),
        signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.reply) reply = j.reply;
    } catch (e) { /* offline */ }
    typing.remove();
    if (g !== gen) return; // that game is gone
    if (reply) { chat.push({ role: 'assistant', content: reply }); addLog({ t: 'ai', text: reply }); }
    else { chat.pop(); if (!opts.quiet) addLog({ t: 'ai', text: T('offline') }); }
  }

  $('askForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('askInput').value.trim();
    if (!v) return;
    $('askInput').value = '';
    askAI(v);
  });

  // ---------- mobile sheet / toast ----------
  function openChat() { panelEl.classList.add('open'); scrim.classList.add('open'); dot.classList.remove('on'); hideToast(); setTimeout(() => (logEl.scrollTop = logEl.scrollHeight), 50); }
  function closeChat() { panelEl.classList.remove('open'); scrim.classList.remove('open'); }
  $('chatBtn').addEventListener('click', openChat);
  $('closeChat').addEventListener('click', closeChat);
  scrim.addEventListener('click', closeChat);
  let toastT;
  function toast(text) { if (!narrow()) return; $('toastText').textContent = text; $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(hideToast, 4000); }
  function hideToast() { $('toast').classList.remove('show'); }
  $('toastBtn').addEventListener('click', openChat);

  // ---------- overlays ----------
  let back = null; // where focus returns to
  function openOverlay(id) {
    const o = $(id);
    if (!o.classList.contains('open')) back = document.activeElement;
    if (id === 'rules' && !inMP()) pause();
    o.classList.add('open'); o.setAttribute('aria-hidden', 'false');
    setTimeout(() => { if (o.classList.contains('open') && !o.contains(document.activeElement)) o.querySelector('.btn.primary:not([hidden]), .tool')?.focus({ preventScroll: true, focusVisible: false }); }, 60);
  }
  function closeOverlay(id) {
    const o = $(id);
    if (!o.classList.contains('open')) return;
    o.classList.remove('open'); o.setAttribute('aria-hidden', 'true');
    if (id === 'rules' && !inMP() && document.body.dataset.screen === 'game') resume();
    if (back && back.isConnected && o.contains(document.activeElement)) back.focus({ preventScroll: true, focusVisible: false });
    if (id === 'confirm') settleConfirm(false);
  }
  document.querySelectorAll('.overlay').forEach((o) => o.addEventListener('click', (e) => { if ((e.target === o && !o.dataset.lock) || e.target.closest('[data-close]')) closeOverlay(o.id); }));

  let answer = null;
  function settleConfirm(v) { const a = answer; answer = null; if (a) a(v); }
  function confirmBox(text, yes) {
    settleConfirm(false);
    $('confirmText').textContent = text;
    $('confirmYes').textContent = yes;
    openOverlay('confirm');
    return new Promise((r) => { answer = r; });
  }
  $('confirmYes').addEventListener('click', () => { const a = answer; answer = null; closeOverlay('confirm'); if (a) a(true); });
  $('confirmNo').addEventListener('click', () => closeOverlay('confirm'));

  $('rulesBtn').addEventListener('click', () => openOverlay('rules'));
  $('settingsBtn').addEventListener('click', () => openOverlay('settings'));
  $('soloBtn').addEventListener('click', playSolo);
  $('homeBtn').addEventListener('click', () => { if (MP() && MP().any()) MP().askLeave(); else show('home'); });
  $('exGood').innerHTML = [[1, 0, 0, 0], [1, 1, 1, 1], [1, 2, 2, 2]].map(mini).join('');
  $('exBad').innerHTML = [[0, 0, 1, 0], [1, 0, 1, 0], [2, 1, 1, 0]].map(mini).join('');

  function drawEndStats() {
    const acc = stats.trios + stats.misses ? Math.round((stats.trios / (stats.trios + stats.misses)) * 100) : 100;
    $('endHead').textContent = T('endTitle');
    $('endStats').className = 'endstats';
    $('endStats').innerHTML = [[T('trios'), stats.trios], [T('time'), fmt(elapsed())], [T('avg'), stats.trios ? fmt(Math.round(elapsed() / stats.trios)) : '–'], [T('accuracy'), acc + '%']]
      .map(([a, b]) => `<div><span>${esc(a)}</span><b>${b}</b></div>`).join('');
  }
  function endGame() {
    if (over) return;
    over = Date.now();
    clearInterval(tick);
    events.push('Game over: deck empty, no trio left');
    drawEndStats();
    addLog({ t: 'note', k: 'over' });
    const g = gen;
    setTimeout(() => { if (g === gen) openOverlay('end'); }, 500);
  }
  $('againBtn').addEventListener('click', () => (MP() && MP().any() ? MP().again() : newGame()));
  $('reviewBtn').addEventListener('click', () => { closeOverlay('end'); if (narrow()) openChat(); askAI('The game just ended. Give me a short review (max 3 sentences): what went well, which feature tripped me up most, and one thing to practise.', { hidden: true }); });
  $('newBtn').addEventListener('click', async () => { if (stats.trios + stats.misses === 0 || over || await confirmBox(T('confirmNew'), T('new'))) newGame(); });

  // ---------- home: three cards that always form a trio ----------
  let fan = [];
  function drawFan() {
    $('fan').innerHTML = fan.map((k) => `<div class="fcard">${cardSvg(k, true)}</div>`).join('');
    $('fanFeats').innerHTML = featCells(fan);
  }
  function nextFan() {
    const [a, b] = shuffle(ALL.slice());
    fan = [a, b, third(a, b)];
    drawFan();
  }
  nextFan();
  setInterval(() => {
    if (document.hidden || document.body.dataset.screen !== 'home' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    nextFan();
  }, 5000);

  // ---------- settings: language ----------
  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = T(el.dataset.t); });
    document.querySelectorAll('[data-th]').forEach((el) => { el.innerHTML = T(el.dataset.th); });
    document.querySelectorAll('[data-tt]').forEach((el) => { el.title = T(el.dataset.tt); el.setAttribute('aria-label', T(el.dataset.tt)); });
    document.querySelectorAll('[data-tp]').forEach((el) => { el.placeholder = T(el.dataset.tp); el.setAttribute('aria-label', T(el.dataset.tp)); });
    $('featList').innerHTML = [0, 1, 2, 3].map((i) => `<li><b>${esc(F(i))}</b>${L[lang].vals[i].map(esc).join(' · ')}</li>`).join('');
    $('langs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === lang));
    drawFan();
    boardEl.querySelectorAll('.card').forEach((el) => el.setAttribute('aria-label', `${T('card', { n: +el.dataset.i + 1 })}: ${desc(ALL[+el.dataset.id])}`));
    drawLog();
    if (over && !inMP()) drawEndStats();
    if (MP()) MP().refresh();
  }
  $('langs').innerHTML = Object.keys(L).map((k) => `<button data-v="${k}"><b>${k.toUpperCase()}</b>${esc(L[k].name)}</button>`).join('');
  $('langs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    lang = b.dataset.v;
    try { localStorage.setItem('lang', lang); } catch (err) {}
    applyLang();
  });

  // ---------- settings: theme ----------
  const root = document.documentElement;
  function setTheme(v) {
    if (v === 'auto') delete root.dataset.theme; else root.dataset.theme = v;
    try { v === 'auto' ? localStorage.removeItem('theme') : localStorage.setItem('theme', v); } catch (e) {}
    syncTheme();
  }
  function syncTheme() {
    const cur = root.dataset.theme || 'auto';
    $('themeSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === cur));
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).getPropertyValue('--felt').trim() || '#1d6b4f';
  }
  $('themeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTheme(b.dataset.v); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncTheme);

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = [...document.querySelectorAll('.overlay.open')].filter((o) => !o.dataset.lock);
    if (open.length) { open.forEach((o) => closeOverlay(o.id)); return; }
    closeChat();
    if (sel.length && !locked && !inMP()) { sel = []; boardEl.querySelectorAll('.sel').forEach((el) => mark(el, false)); }
  });

  // ---------- for mp.js ----------
  window.Trine = {
    $, T, esc, cid, card: (id) => ALL[id], addLog, openOverlay, closeOverlay, confirmBox, show, mark, firstRules,
    get board() { return board; },
    setBoard(cards, ids, st) {
      board = cards;
      sel = ids.map((x) => board.findIndex((k) => cid(k) === x)).filter((x) => x >= 0);
      stats = st;
      render();
      updateStats();
    },
    // empty the table: before a multiplayer game, and after leaving one
    reset() {
      gen++;
      solo = false; pausedAt = 0; seen = new Set(); log = []; board = []; sel = []; over = false; locked = false; lastWrong = null;
      boardEl.replaceChildren();
      drawLog();
      clearInterval(tick);
    },
    startClock() { clearInterval(tick); tick = setInterval(updateTime, 1000); },
  };

  new ResizeObserver(() => layout()).observe(wrapEl);
  applyLang();
  syncTheme();
})();
