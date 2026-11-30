/* Trine Teacher — learn the "find three cards" game by playing. */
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

  // ---------- svg ----------
  function shapeSvg(s, x, y, c, f) {
    const fill = f === 0 ? `var(--c${c})` : f === 1 ? `url(#p${c})` : 'transparent';
    const st = `stroke:var(--c${c});fill:${fill}`;
    if (s === 0) return `<circle class="shape" cx="${x}" cy="${y}" r="16" style="${st}"/>`;
    if (s === 1) return `<polygon class="shape" points="${x},${y - 16.5} ${x + 17.5},${y + 14} ${x - 17.5},${y + 14}" style="${st}"/>`;
    return `<rect class="shape" x="${x - 15}" y="${y - 15}" width="30" height="30" style="${st}"/>`;
  }
  function cardSvg(k, portrait) {
    const [n, c, s, f] = k;
    const count = n + 1, step = 43;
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
  const teacherEl = $('teacher'), scrim = $('scrim'), dot = document.querySelector('.dot');
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n+/g, '<br>');

  // ---------- state ----------
  let deck, board, sel, stats, t0, tick, over, portrait = false, seen = new Set();
  let events, chat, log, hintIdx, hinted = [], lastWrong;
  const MP = () => window.Trine && window.Trine.mp; // set by mp.js
  const inMP = () => !!(MP() && MP().active());

  function newGame() {
    deck = shuffle(ALL.map((k) => k.slice()));
    board = deck.splice(0, 12);
    sel = []; stats = { trios: 0, misses: 0, hints: 0 }; over = false;
    events = []; chat = []; log = []; hintIdx = 0; hinted = []; lastWrong = null;
    seen = new Set();
    t0 = Date.now(); clearInterval(tick); tick = setInterval(updateTime, 1000);
    closeOverlay('end');
    drawLog();
    addLog({ t: 'note', k: 'newGame' });
    ensurePlayable();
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
    return Math.floor(((over ? over : Date.now()) - t0) / 1000);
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
    const n = board.length || 12;
    const gap = r.width < 520 ? 7 : r.width < 900 ? 10 : 12;
    let best = null;
    for (const ar of [1.45, 0.69]) {
      // like a real table: always 3 rows (or 3 columns on tall screens), never gaps
      const opts = n % 3 === 0 ? [...new Set([n / 3, 3])] : Array.from({ length: n }, (_, i) => i + 1);
      for (const cols of opts) {
        const rows = Math.ceil(n / cols);
        let w = (r.width - gap * (cols - 1)) / cols;
        let h = (r.height - gap * (rows - 1)) / rows;
        if (w <= 0 || h <= 0) continue;
        if (w / h > ar) w = h * ar; else h = w / ar;
        const area = w * h * (ar > 1 ? 1.06 : 1);
        if (!best || area > best.area) best = { area, w, h, cols, ar };
      }
    }
    if (!best) return;
    boardEl.style.setProperty('--gap', gap + 'px');
    boardEl.style.setProperty('--cols', best.cols);
    boardEl.style.setProperty('--cw', Math.floor(best.w) + 'px');
    boardEl.style.setProperty('--ch', Math.floor(best.h) + 'px');
    const p = best.ar < 1;
    if (p !== portrait) {
      portrait = p;
      boardEl.querySelectorAll('.card').forEach((el) => { const k = board[+el.dataset.i]; if (k) el.querySelector('svg').outerHTML = cardSvg(k, portrait); });
    }
  }

  function render() {
    layout();
    const frag = document.createDocumentFragment();
    let newCount = 0;
    board.forEach((k, i) => {
      const id = cid(k);
      const el = document.createElement('button');
      el.className = 'card';
      el.dataset.i = i;
      el.dataset.id = id;
      el.setAttribute('aria-label', `${T('card', { n: i + 1 })}: ${desc(k)}`);
      el.setAttribute('aria-pressed', sel.includes(i));
      el.innerHTML = `<span class="num">${i + 1}</span>${cardSvg(k, portrait)}`;
      if (sel.includes(i)) el.classList.add('sel');
      if (hinted.includes(i)) el.classList.add('hint');
      if (inMP()) MP().ring(el, id);
      if (!seen.has(id)) { el.classList.add('enter'); el.style.setProperty('--d', newCount++ * 45 + 'ms'); seen.add(id); }
      frag.appendChild(el);
    });
    boardEl.replaceChildren(frag);
    updateSelbar();
  }

  function cardEl(i) { return boardEl.querySelector(`.card[data-i="${i}"]`); }

  function updateSelbar() {
    document.querySelectorAll('.slots i').forEach((s, i) => s.classList.toggle('on', i < sel.length));
    const t = $('selText');
    if (inMP()) { t.innerHTML = MP().chips(); return; }
    if (sel.length === 2) {
      const f = third(board[sel[0]], board[sel[1]]);
      t.innerHTML = `<span>${esc(T('needs'))}</span>${mini(f)}<span class="sel-desc">${esc(desc(f))}</span>`;
    } else if (sel.length === 1) t.textContent = `${T('card', { n: sel[0] + 1 })} · ${desc(board[sel[0]])}`;
    else t.textContent = T('pick');
  }

  // ---------- picking ----------
  let locked = false;
  boardEl.addEventListener('click', (e) => {
    const el = e.target.closest('.card');
    if (!el) return;
    const i = +el.dataset.i;
    if (inMP()) { MP().select(i, el); return; }
    if (locked || over) return;
    if (sel.includes(i)) { sel = sel.filter((x) => x !== i); el.classList.remove('sel'); el.setAttribute('aria-pressed', false); updateSelbar(); return; }
    sel.push(i); el.classList.add('sel'); el.setAttribute('aria-pressed', true);
    updateSelbar();
    if (sel.length === 3) check();
  });

  function check() {
    locked = true;
    const idx = sel.slice();
    const cs = idx.map((i) => board[i]);
    const nums = idx.map((i) => '#' + (i + 1)).join(', ');
    if (isTrio(...cs)) {
      clearHints();
      stats.trios++;
      events.push(`Found trio ${nums} (${analyseEn(cs)})`);
      addLog({ t: 'move', cs, ok: true });
      idx.forEach((i) => { const el = cardEl(i); el.classList.remove('sel'); el.classList.add('good'); });
      updateStats(['found', 'avg']);
      setTimeout(() => {
        const sorted = idx.slice().sort((x, y) => y - x);
        if (board.length > 12 || !deck.length) sorted.forEach((i) => board.splice(i, 1));
        else idx.forEach((i) => { board[i] = deck.shift(); });
        sel = [];
        ensurePlayable();
        render(); updateStats(); locked = false;
      }, 650);
    } else {
      stats.misses++;
      const fix = third(cs[0], cs[1]);
      const fixPos = board.findIndex((k) => cid(k) === cid(fix));
      lastWrong = { idx, cs, fix, fixPos };
      events.push(`Wrong pick ${nums} (${analyseEn(cs)})`);
      idx.forEach((i) => cardEl(i).classList.add('bad'));
      updateStats('misses');
      addLog({ t: 'move', cs, ok: false });
      toast(analyse(cs).filter((a) => a.kind === 'broken').map(brokenLine).join(' · '));
      askAI(`I picked ${nums} and it was NOT a trio. The game already showed me which feature broke. Give me ONE short tip (max 15 words) to avoid this next time.`, { hidden: true, quiet: true });
      setTimeout(() => {
        idx.forEach((i) => { const el = cardEl(i); if (el) { el.classList.remove('bad', 'sel'); el.setAttribute('aria-pressed', false); } });
        sel = []; updateSelbar(); locked = false;
      }, 700);
    }
  }

  // ---------- hints ----------
  function clearHints() { hinted = []; hintIdx = 0; boardEl.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); }
  $('hintBtn').addEventListener('click', () => {
    if (over || locked || (MP() && MP().any())) return;
    const t = trios(board);
    if (!t.length) return;
    const pick = (hinted.length && t.find((x) => hinted.every((h) => x.includes(h)))) || t[0];
    if (hintIdx >= 2) { hinted.forEach((h) => { const el = cardEl(h); if (el) { el.classList.remove('hint'); void el.offsetWidth; el.classList.add('hint'); } }); return; }
    const i = pick[hintIdx];
    stats.hints++; hintIdx++; hinted.push(i);
    const el = cardEl(i); if (el) el.classList.add('hint');
    events.push(`Used a hint (card #${i + 1} highlighted)`);
  });

  // ---------- log (re-rendered on language change) ----------
  function entryHtml(e) {
    if (e.t === 'note') return `<div class="note">${esc(T(e.k, e.v))}</div>`;
    if (e.t === 'user') return `<div class="q">${esc(e.text)}</div>`;
    if (e.t === 'ai') return `<div class="a">${md(e.text)}</div>`;
    if (e.t === 'move' && e.by) return `<div class="move good by" style="--pc:${e.color}"><div class="who"><i></i>${esc(T('foundBy', { name: e.by }))}</div><div class="mv">${e.cs.map(mini).join('')}</div></div>`;
    if (e.t === 'move') {
      const a = analyse(e.cs);
      const cells = a.map((x) => `<span class="f ${x.kind}"><small>${esc(F(x.i))}</small><b>${x.kind === 'broken' ? '✕' : esc(T(x.kind))}</b></span>`).join('');
      const why = a.filter((x) => x.kind === 'broken').map((x) => `<div class="why">${esc(brokenLine(x))}</div>`).join('');
      return `<div class="move ${e.ok ? 'good' : 'bad'}"><div class="mv">${e.cs.map(mini).join('')}<span class="mark">${e.ok ? '✓' : '✕'}</span></div><div class="feats">${cells}</div>${why}</div>`;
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
    if ((e.t === 'ai' || e.t === 'move') && narrow() && !teacherEl.classList.contains('open')) dot.classList.add('on');
  }

  // ---------- AI ----------
  function context() {
    const lines = [];
    lines.push(`Time ${fmt(elapsed())} · trios found ${stats.trios} · avg time per trio ${stats.trios ? fmt(Math.round(elapsed() / stats.trios)) : 'n/a'} · misses ${stats.misses} · hints used ${stats.hints} · cards left in deck ${deck.length} · game ${over ? 'OVER' : 'in progress'}`);
    lines.push(`TABLE (${board.length} cards, numbered as shown on screen):`);
    board.forEach((k, i) => lines.push(`#${i + 1}: ${descEn(k)}`));
    const t = trios(board);
    lines.push(`[SECRET — only reveal as a nudge or if the student explicitly asks for the answer] Valid trios on the table: ${t.length}${t.length ? ' → ' + t.slice(0, 4).map((x) => x.map((i) => '#' + (i + 1)).join('+')).join(', ') : ''}`);
    if (sel.length) {
      const cs = sel.map((i) => board[i]);
      lines.push(`CURRENT SELECTION: ${sel.map((i) => `#${i + 1} (${descEn(board[i])})`).join(', ')}`);
      if (sel.length === 2) {
        const f = third(cs[0], cs[1]);
        const pos = board.findIndex((k) => cid(k) === cid(f));
        lines.push(`The only card that completes this pair: ${descEn(f)} — ${pos >= 0 ? `it IS on the table as #${pos + 1} (secret unless asked)` : 'it is NOT on the table, so this pair cannot form a trio right now'}.`);
      }
    } else lines.push('CURRENT SELECTION: none');
    if (lastWrong) {
      const w = lastWrong;
      lines.push(`LAST WRONG PICK: ${w.idx.map((i, n) => `#${i + 1} (${descEn(w.cs[n])})`).join(', ')}. Per feature: ${analyseEn(w.cs)}. The card that would have completed the first two: ${descEn(w.fix)} (${w.fixPos >= 0 ? 'on the table' : 'not on the table'}).`);
    }
    if (events.length) lines.push('RECENT EVENTS (oldest first): ' + events.slice(-14).join(' | '));
    return lines.join('\n');
  }
  function vocab() {
    const d = L[lang];
    return d.feat.map((f, i) => `${FEATS_EN[i]}=${f} (${EN[i].map((v, j) => `${v}=${d.vals[i][j]}`).join(', ')})`).join('; ');
  }

  async function askAI(text, opts = {}) {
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
  function openChat() { teacherEl.classList.add('open'); scrim.classList.add('open'); dot.classList.remove('on'); hideToast(); setTimeout(() => (logEl.scrollTop = logEl.scrollHeight), 50); }
  function closeChat() { teacherEl.classList.remove('open'); scrim.classList.remove('open'); }
  $('chatBtn').addEventListener('click', openChat);
  $('closeChat').addEventListener('click', closeChat);
  scrim.addEventListener('click', closeChat);
  let toastT;
  function toast(text) { if (!narrow()) return; $('toastText').textContent = text; $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(hideToast, 4000); }
  function hideToast() { $('toast').classList.remove('show'); }
  $('toastBtn').addEventListener('click', openChat);

  // ---------- overlays ----------
  function openOverlay(id) { const o = $(id); o.classList.add('open'); o.setAttribute('aria-hidden', 'false'); }
  function closeOverlay(id) { const o = $(id); o.classList.remove('open'); o.setAttribute('aria-hidden', 'true'); }
  document.querySelectorAll('.overlay').forEach((o) => o.addEventListener('click', (e) => { if ((e.target === o && !o.dataset.lock) || e.target.closest('[data-close]')) closeOverlay(o.id); }));
  $('rulesBtn').addEventListener('click', () => openOverlay('rules'));
  $('settingsBtn').addEventListener('click', () => openOverlay('settings'));
  $('exGood').innerHTML = [[1, 0, 0, 0], [1, 1, 1, 1], [1, 2, 2, 2]].map(mini).join('');
  $('exBad').innerHTML = [[0, 0, 1, 0], [1, 0, 1, 0], [2, 1, 1, 0]].map(mini).join('');

  function drawEndStats() {
    const acc = stats.trios + stats.misses ? Math.round((stats.trios / (stats.trios + stats.misses)) * 100) : 100;
    $('endStats').innerHTML = [[T('time'), fmt(elapsed())], [T('trios'), stats.trios], [T('avg'), stats.trios ? fmt(Math.round(elapsed() / stats.trios)) : '–'], [T('accuracy'), acc + '%'], [T('hints'), stats.hints]]
      .map(([a, b]) => `<div><span>${esc(a)}</span><b>${b}</b></div>`).join('');
  }
  function endGame() {
    if (over) return;
    over = Date.now();
    clearInterval(tick);
    events.push('Game over: deck empty, no trio left');
    drawEndStats();
    addLog({ t: 'note', k: 'over' });
    setTimeout(() => openOverlay('end'), 500);
  }
  $('againBtn').addEventListener('click', () => (MP() && MP().any() ? MP().again() : newGame()));
  $('reviewBtn').addEventListener('click', () => { closeOverlay('end'); if (narrow()) openChat(); askAI('The game just ended. Give me a short review (max 3 sentences): what went well, which feature tripped me up most, and one thing to practise.', { hidden: true }); });
  $('newBtn').addEventListener('click', () => { if (stats.trios + stats.misses === 0 || over || confirm(T('confirmNew'))) newGame(); });

  // ---------- settings: language ----------
  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = T(el.dataset.t); });
    document.querySelectorAll('[data-th]').forEach((el) => { el.innerHTML = T(el.dataset.th); });
    document.querySelectorAll('[data-tt]').forEach((el) => { el.title = T(el.dataset.tt); el.setAttribute('aria-label', T(el.dataset.tt)); });
    document.querySelectorAll('[data-tp]').forEach((el) => { el.placeholder = T(el.dataset.tp); el.setAttribute('aria-label', T(el.dataset.tp)); });
    $('featList').innerHTML = [0, 1, 2, 3].map((i) => `<li><b>${esc(F(i))}</b>${L[lang].vals[i].map(esc).join(' · ')}</li>`).join('');
    $('langs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === lang));
    if (board) {
      boardEl.querySelectorAll('.card').forEach((el) => el.setAttribute('aria-label', `${T('card', { n: +el.dataset.i + 1 })}: ${desc(board[+el.dataset.i])}`));
      updateSelbar(); drawLog();
      if (over && !inMP()) drawEndStats();
      if (MP()) MP().refresh();
    }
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
  const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
  function setTheme(v) {
    if (v === 'auto') delete root.dataset.theme; else root.dataset.theme = v;
    try { v === 'auto' ? localStorage.removeItem('theme') : localStorage.setItem('theme', v); } catch (e) {}
    syncTheme();
  }
  function syncTheme() {
    const cur = root.dataset.theme || 'auto';
    $('themeSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === cur));
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f1efe9';
  }
  $('themeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setTheme(b.dataset.v); });
  $('themeBtn').addEventListener('click', () => setTheme((root.dataset.theme || (sysDark() ? 'dark' : 'light')) === 'dark' ? 'light' : 'dark'));
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncTheme);

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.overlay.open').forEach((o) => closeOverlay(o.id));
      closeChat();
      if (sel.length && !locked && !inMP()) { sel = []; boardEl.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel')); updateSelbar(); }
    }
  });

  window.Trine = {
    $, T, esc, cid, mini, addLog, openOverlay, closeOverlay, updateSelbar, newGame,
    state: { get board() { return board; } },
    bump(id) { const el = $(id); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); },
    setSel(ids) {
      sel = ids.map((x) => board.findIndex((k) => cid(k) === x)).filter((x) => x >= 0);
      document.querySelectorAll('.slots i').forEach((s, n) => s.classList.toggle('on', n < sel.length));
    },
    setBoard(cards, ids, st) {
      board = cards;
      sel = ids.map((x) => board.findIndex((k) => cid(k) === x)).filter((x) => x >= 0);
      stats = st;
      render();
      updateStats();
    },
    resetForMP() {
      seen = new Set(); log = []; over = false; locked = false; hinted = []; hintIdx = 0; lastWrong = null;
      drawLog();
      addLog({ t: 'note', k: 'newGame' });
      clearInterval(tick); tick = setInterval(updateTime, 1000);
    },
  };

  new ResizeObserver(() => layout()).observe(wrapEl);
  applyLang();
  newGame();
  drawLog();
  syncTheme();
  try { if (!params.has('demo') && !localStorage.getItem('seenRules')) { openOverlay('rules'); localStorage.setItem('seenRules', '1'); } } catch (e) {}
})();
