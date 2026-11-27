/* Trine Teacher — learn the "find three cards" game by playing. */
(() => {
  'use strict';

  // ---------- card model ----------
  const FEATS = ['number', 'colour', 'shape', 'shading'];
  const VALS = [
    ['one', 'two', 'three'],
    ['red', 'blue', 'gold'],
    ['circle', 'triangle', 'square'],
    ['solid', 'striped', 'empty'],
  ];
  const ALL = [];
  for (let n = 0; n < 3; n++) for (let c = 0; c < 3; c++) for (let s = 0; s < 3; s++) for (let f = 0; f < 3; f++) ALL.push([n, c, s, f]);
  const cid = (k) => k[0] * 27 + k[1] * 9 + k[2] * 3 + k[3];
  const isTrio = (a, b, c) => [0, 1, 2, 3].every((i) => (a[i] + b[i] + c[i]) % 3 === 0);
  const third = (a, b) => a.map((v, i) => (3 - ((v + b[i]) % 3)) % 3);
  const desc = (k) => `${VALS[0][k[0]]} ${VALS[1][k[1]]} ${VALS[3][k[3]]} ${VALS[2][k[2]]}${k[0] ? 's' : ''}`;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function trios(cards) {
    const out = [];
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++)
      if (isTrio(cards[i], cards[j], cards[k])) out.push([i, j, k]);
    return out;
  }

  // per-feature breakdown of three cards
  function analyse(cs) {
    return FEATS.map((name, i) => {
      const v = cs.map((c) => c[i]);
      const uniq = new Set(v).size;
      if (uniq === 1) return { name, ok: true, text: `all ${VALS[i][v[0]]}` };
      if (uniq === 3) return { name, ok: true, text: 'all different' };
      const odd = v.find((x) => v.filter((y) => y === x).length === 1);
      const pair = v.find((x) => v.filter((y) => y === x).length === 2);
      return { name, ok: false, text: `two ${VALS[i][pair]}, one ${VALS[i][odd]}`, pair: VALS[i][pair], odd: VALS[i][odd] };
    });
  }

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

  // ---------- state ----------
  let deck, board, sel, stats, t0, tick, over, portrait = false, seen = new Set(), events, chat, hintIdx, lastWrong;

  function newGame() {
    deck = shuffle(ALL.map((k) => k.slice()));
    board = deck.splice(0, 12);
    sel = []; stats = { trios: 0, misses: 0, hints: 0 }; over = false; events = []; chat = []; hintIdx = 0; lastWrong = null;
    seen = new Set();
    t0 = Date.now(); clearInterval(tick); tick = setInterval(updateTime, 1000);
    logEl.innerHTML = '';
    closeOverlay('end');
    note('New game · 81 cards shuffled, 12 dealt');
    say(`Hi! I'm watching the table with you. Find **three cards** where each feature (number, colour, shape, shading) is either **all the same** or **all different**. Pick a wrong trio and I'll show you exactly which feature broke it. Ask me anything, any time.`);
    ensurePlayable();
    render();
    updateStats();
  }

  function ensurePlayable() {
    while (!trios(board).length && deck.length) {
      board.push(...deck.splice(0, 3));
      events.push(`No trio among ${board.length - 3} cards, dealt 3 more`);
      note(`No trio among ${board.length - 3} cards — dealt 3 more`);
    }
    if (!trios(board).length && !deck.length) endGame();
  }

  function elapsed() { return Math.floor(((over ? over : Date.now()) - t0) / 1000); }
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  function updateTime() { $('time').textContent = fmt(elapsed()); }
  function updateStats(bump) {
    $('found').textContent = stats.trios;
    $('misses').textContent = stats.misses;
    $('deckLeft').textContent = deck.length;
    if (bump) { const el = $(bump); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    updateTime();
  }

  // ---------- board layout ----------
  function layout() {
    const r = wrapEl.getBoundingClientRect();
    const n = board.length || 12;
    const gap = r.width < 520 ? 7 : r.width < 900 ? 10 : 12;
    let best = null;
    for (const ar of [1.45, 0.69]) {
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols);
        let w = (r.width - gap * (cols - 1)) / cols;
        let h = (r.height - gap * (rows - 1)) / rows;
        if (w <= 0 || h <= 0) continue;
        if (w / h > ar) w = h * ar; else h = w / ar;
        const area = w * h * (ar > 1 ? 1.06 : 1); // slight preference for landscape cards
        if (!best || area > best.area) best = { area, w, h, cols, ar };
      }
    }
    if (!best) return;
    const cap = 1.0;
    boardEl.style.setProperty('--gap', gap + 'px');
    boardEl.style.setProperty('--cols', best.cols);
    boardEl.style.setProperty('--cw', Math.floor(best.w * cap) + 'px');
    boardEl.style.setProperty('--ch', Math.floor(best.h * cap) + 'px');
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
      el.setAttribute('aria-label', `Card ${i + 1}: ${desc(k)}`);
      el.setAttribute('aria-pressed', sel.includes(i));
      el.innerHTML = `<span class="num">${i + 1}</span>${cardSvg(k, portrait)}`;
      if (sel.includes(i)) el.classList.add('sel');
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
    if (!sel.length) t.textContent = 'Pick three cards that form a trio.';
    else if (sel.length === 1) t.textContent = `Card ${sel[0] + 1}: ${desc(board[sel[0]])}`;
    else if (sel.length === 2) t.textContent = `Completing card: ${desc(third(board[sel[0]], board[sel[1]]))}`;
  }

  // ---------- picking ----------
  let locked = false;
  boardEl.addEventListener('click', (e) => {
    const el = e.target.closest('.card');
    if (!el || locked || over) return;
    const i = +el.dataset.i;
    if (sel.includes(i)) { sel = sel.filter((x) => x !== i); el.classList.remove('sel'); el.setAttribute('aria-pressed', false); updateSelbar(); return; }
    sel.push(i); el.classList.add('sel'); el.setAttribute('aria-pressed', true);
    updateSelbar();
    if (sel.length === 3) check();
  });

  function check() {
    locked = true;
    const idx = sel.slice();
    const cs = idx.map((i) => board[i]);
    clearHints();
    if (isTrio(...cs)) {
      stats.trios++;
      const a = analyse(cs);
      events.push(`Found trio #${idx.map((i) => i + 1).join(', #')} (${a.map((x) => `${x.name}: ${x.text}`).join('; ')})`);
      moveMsg(cs, true);
      const diff = a.filter((x) => x.text === 'all different').length;
      say(`Nice! ${a.map((x) => `${cap(x.name)} **${x.text}**`).join(' · ')}.${diff === 4 ? ' All four different — the hardest kind to see.' : ''}`, 'good');
      idx.forEach((i) => { const el = cardEl(i); el.classList.remove('sel'); el.classList.add('good'); });
      updateStats('found');
      setTimeout(() => {
        const sorted = idx.slice().sort((x, y) => y - x);
        if (board.length > 12 || !deck.length) sorted.forEach((i) => board.splice(i, 1));
        else idx.forEach((i) => { board[i] = deck.shift(); });
        sel = []; hintIdx = 0;
        ensurePlayable();
        render(); updateStats(); locked = false;
      }, 650);
    } else {
      stats.misses++;
      const a = analyse(cs);
      const broken = a.filter((x) => !x.ok);
      const fix = third(cs[0], cs[1]);
      const fixPos = board.findIndex((k) => cid(k) === cid(fix));
      lastWrong = { idx, cs, broken, fix, fixPos };
      events.push(`Wrong pick #${idx.map((i) => i + 1).join(', #')} — broke on ${broken.map((b) => `${b.name} (${b.text})`).join(', ')}`);
      idx.forEach((i) => { const el = cardEl(i); el.classList.add('bad'); });
      updateStats('misses');
      moveMsg(cs, false);
      const local = localWrongExplanation(lastWrong);
      toast(`${broken.map((b) => cap(b.name)).join(' & ')}: ${broken.map((b) => b.text).join(' / ')}`);
      askAI(`I just picked cards #${idx.map((i) => i + 1).join(', #')} and it was NOT a trio. Explain what went wrong.`, { hidden: true, fallback: local, tone: 'bad' });
      setTimeout(() => {
        idx.forEach((i) => { const el = cardEl(i); if (el) el.classList.remove('bad', 'sel'), el.setAttribute('aria-pressed', false); });
        sel = []; updateSelbar(); locked = false;
      }, 700);
    }
  }

  function localWrongExplanation(w) {
    const lines = w.broken.map((b) => `**${cap(b.name)}** breaks it: two are ${b.pair}, one is ${b.odd}.`);
    const rest = analyse(w.cs).filter((x) => x.ok).map((x) => `${x.name} (${x.text})`);
    let s = lines.join(' ') + ' Each feature must be all the same or all different.';
    if (rest.length) s += ` You did get ${rest.join(', ')} right.`;
    s += `\nCards #${w.idx[0] + 1} and #${w.idx[1] + 1} need exactly **${desc(w.fix)}** to finish them — ${w.fixPos >= 0 ? "and that card is on the table. Can you spot it?" : "which isn't on the table right now."}`;
    return s;
  }

  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  // ---------- hints ----------
  function clearHints() { boardEl.querySelectorAll('.hint').forEach((e) => e.classList.remove('hint')); }
  $('hintBtn').addEventListener('click', () => {
    if (over || locked) return;
    const t = trios(board);
    if (!t.length) return;
    const pick = t[0];
    if (hintIdx >= 2) { say('You already have two cards highlighted — the third one is the card that completes them. Picture it, then find it.'); return; }
    const i = pick[hintIdx];
    stats.hints++;
    hintIdx++;
    const el = cardEl(i); if (el) el.classList.add('hint');
    events.push(`Used a hint (card #${i + 1} highlighted)`);
    note(`Hint ${hintIdx}: card ${i + 1} is part of a trio`);
  });

  // ---------- chat ----------
  function md(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/\n+/g, '<br>');
  }
  function push(el) { logEl.appendChild(el); logEl.scrollTo({ top: logEl.scrollHeight, behavior: 'smooth' }); return el; }
  function msg(cls, html) { const d = document.createElement('div'); d.className = 'msg ' + cls; d.innerHTML = html; return push(d); }
  function say(text, tone) { if (narrow() && !teacherEl.classList.contains('open')) dot.classList.add('on'); return msg('ai' + (tone ? ' ' + tone : ''), md(text)); }
  function note(text) { return msg('note', md(text)); }
  function moveMsg(cs, ok) { const d = document.createElement('div'); d.className = 'move ' + (ok ? 'good' : 'bad'); d.innerHTML = cs.map(mini).join('') + `<span class="mark">${ok ? '✓' : '✕'}</span>`; push(d); }

  function context() {
    const lines = [];
    lines.push(`Time ${fmt(elapsed())} · trios found ${stats.trios} · misses ${stats.misses} · hints used ${stats.hints} · cards left in deck ${deck.length} · game ${over ? 'OVER' : 'in progress'}`);
    lines.push(`TABLE (${board.length} cards, numbered as shown on screen):`);
    board.forEach((k, i) => lines.push(`#${i + 1}: ${desc(k)}`));
    const t = trios(board);
    lines.push(`[SECRET — only reveal as a nudge or if the student explicitly asks for the answer] Valid trios on the table: ${t.length}${t.length ? ' → ' + t.slice(0, 4).map((x) => x.map((i) => '#' + (i + 1)).join('+')).join(', ') : ''}`);
    if (sel.length) {
      const cs = sel.map((i) => board[i]);
      lines.push(`CURRENT SELECTION: ${sel.map((i) => `#${i + 1} (${desc(board[i])})`).join(', ')}`);
      if (sel.length === 2) {
        const f = third(cs[0], cs[1]);
        const pos = board.findIndex((k) => cid(k) === cid(f));
        lines.push(`The only card that completes this pair: ${desc(f)} — ${pos >= 0 ? `it IS on the table as #${pos + 1} (secret unless asked)` : 'it is NOT on the table, so this pair cannot form a trio right now'}.`);
      }
    } else lines.push('CURRENT SELECTION: none');
    if (lastWrong) {
      const w = lastWrong;
      lines.push(`LAST WRONG PICK: ${w.idx.map((i, n) => `#${i + 1} (${desc(w.cs[n])})`).join(', ')}. Per feature: ${analyse(w.cs).map((x) => `${x.name} = ${x.text}${x.ok ? ' ✓' : ' ✗ BROKEN'}`).join('; ')}. The card that would have completed the first two: ${desc(w.fix)} (${w.fixPos >= 0 ? 'it is on the table' : 'not on the table'}). Note: card numbers may have shifted if cards were replaced since.`);
    }
    if (events.length) lines.push('RECENT EVENTS (oldest first): ' + events.slice(-14).join(' | '));
    return lines.join('\n');
  }

  let pending = 0;
  async function askAI(text, opts = {}) {
    chat.push({ role: 'user', content: text });
    if (!opts.hidden) msg('user', md(text));
    const typing = push(Object.assign(document.createElement('div'), { className: 'msg ai typing', innerHTML: '<i></i><i></i><i></i>' }));
    pending++;
    let reply;
    try {
      const res = await fetch('/api/teach', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: chat.slice(-12), context: context() }),
        signal: AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined,
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.reply) throw new Error(j.error || 'no reply');
      reply = j.reply;
      $('aiStatus').textContent = 'Free AI · watches the whole game';
    } catch (e) {
      reply = opts.fallback || "I couldn't reach the AI just now, so here's what I know: the table and your stats are up top, and every trio needs each feature to be all-same or all-different. Try asking again in a moment.";
      $('aiStatus').textContent = 'AI offline · using built-in explanations';
    }
    pending--;
    typing.remove();
    chat.push({ role: 'assistant', content: reply });
    say(reply, opts.tone);
  }

  $('askForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('askInput').value.trim();
    if (!v) return;
    $('askInput').value = '';
    askAI(v);
  });
  $('chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) askAI(b.textContent === 'My selection' && !sel.length ? 'I have nothing selected. Which features should I look at first when scanning the table?' : b.dataset.q); });

  // ---------- mobile sheet / toast ----------
  function openChat() { teacherEl.classList.add('open'); scrim.classList.add('open'); dot.classList.remove('on'); hideToast(); setTimeout(() => logEl.scrollTo({ top: logEl.scrollHeight }), 50); }
  function closeChat() { teacherEl.classList.remove('open'); scrim.classList.remove('open'); }
  $('chatBtn').addEventListener('click', openChat);
  $('closeChat').addEventListener('click', closeChat);
  scrim.addEventListener('click', closeChat);
  let toastT;
  function toast(text) { if (!narrow()) return; $('toastText').textContent = text; $('toast').classList.add('show'); clearTimeout(toastT); toastT = setTimeout(hideToast, 4500); }
  function hideToast() { $('toast').classList.remove('show'); }
  $('toastBtn').addEventListener('click', openChat);

  // ---------- overlays ----------
  function openOverlay(id) { const o = $(id); o.classList.add('open'); o.setAttribute('aria-hidden', 'false'); }
  function closeOverlay(id) { const o = $(id); o.classList.remove('open'); o.setAttribute('aria-hidden', 'true'); }
  document.querySelectorAll('.overlay').forEach((o) => o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('[data-close]')) closeOverlay(o.id); }));
  $('rulesBtn').addEventListener('click', () => openOverlay('rules'));
  $('exGood').innerHTML = [[1, 0, 0, 0], [1, 1, 1, 1], [1, 2, 2, 2]].map(mini).join('');
  $('exBad').innerHTML = [[0, 0, 1, 0], [1, 0, 1, 0], [2, 1, 1, 0]].map(mini).join('');

  function endGame() {
    if (over) return;
    over = Date.now();
    clearInterval(tick);
    events.push('Game over: deck empty, no trio left');
    const acc = stats.trios + stats.misses ? Math.round((stats.trios / (stats.trios + stats.misses)) * 100) : 100;
    $('endStats').innerHTML = [['Time', fmt(elapsed())], ['Trios', stats.trios], ['Accuracy', acc + '%'], ['Hints', stats.hints]].map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
    note('Deck empty and no trio left — game over');
    setTimeout(() => openOverlay('end'), 500);
  }
  $('againBtn').addEventListener('click', newGame);
  $('reviewBtn').addEventListener('click', () => { closeOverlay('end'); if (narrow()) openChat(); askAI('The game just ended. Give me a short review: what went well, which features tripped me up, and one thing to practise next time.'); });
  $('newBtn').addEventListener('click', () => { if (stats.trios + stats.misses === 0 || over || confirm('Start a new game? This one will be lost.')) newGame(); });

  // ---------- theme ----------
  $('themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch (e) {}
    syncThemeColor();
  });
  function syncThemeColor() { document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#f1efe9'; }

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.overlay.open').forEach((o) => closeOverlay(o.id));
      closeChat();
      if (sel.length && !locked) { sel = []; boardEl.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel')); updateSelbar(); }
    }
  });

  new ResizeObserver(() => layout()).observe(wrapEl);
  newGame();
  syncThemeColor();
  try { if (!localStorage.getItem('seenRules')) { openOverlay('rules'); localStorage.setItem('seenRules', '1'); } } catch (e) {}
})();
