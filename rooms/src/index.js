// trine-rooms: one Durable Object per multiplayer room.
// The Pages app forwards WebSocket upgrades for /api/room/:code here.

import { DurableObject } from 'cloudflare:workers';

const COLORS = ['#10b981', '#8b5cf6', '#06b6d4', '#ec4899', '#f97316', '#64748b'];
const MAX_PLAYERS = 6;

const ALL = [];
for (let n = 0; n < 3; n++) for (let c = 0; c < 3; c++) for (let s = 0; s < 3; s++) for (let f = 0; f < 3; f++) ALL.push([n, c, s, f]);
const cid = (k) => k[0] * 27 + k[1] * 9 + k[2] * 3 + k[3];
const isTrio = (a, b, c) => [0, 1, 2, 3].every((i) => (a[i] + b[i] + c[i]) % 3 === 0);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
function hasTrio(cards) {
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++)
    if (isTrio(cards[i], cards[j], cards[k])) return true;
  return false;
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sockets = new Map(); // ws -> player
    this.g = null;
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const url = new URL(request.url);
    const name = (url.searchParams.get('name') || '').trim().slice(0, 16) || 'Player';
    const create = url.searchParams.get('create') === '1';

    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    const fail = (error) => { ws.send(JSON.stringify({ type: 'error', error })); ws.close(4000, error); return new Response(null, { status: 101, webSocket: client }); };

    if (create) {
      if (this.g) return fail('exists');
      this.g = { phase: 'lobby', players: [], hostId: null, board: [], deck: [], t0: 0, over: 0, nextId: 1 };
    } else if (!this.g) return fail('notFound');
    if (this.g.phase === 'playing') return fail('started');
    if (this.g.players.length >= MAX_PLAYERS) return fail('full');

    const p = { id: this.g.nextId++, name, color: COLORS.find((c) => !this.g.players.some((o) => o.color === c)), score: 0, misses: 0, sel: [] };
    this.g.players.push(p);
    if (!this.g.hostId) this.g.hostId = p.id;
    this.sockets.set(ws, p);

    ws.addEventListener('message', (e) => this.onMessage(ws, p, e.data));
    const bye = () => this.leave(ws, p);
    ws.addEventListener('close', bye);
    ws.addEventListener('error', bye);

    ws.send(JSON.stringify({ type: 'welcome', you: p.id }));
    this.broadcast({ type: 'event', k: 'joinedBy', name: p.name, color: p.color }, ws);
    this.sendState();
    return new Response(null, { status: 101, webSocket: client });
  }

  onMessage(ws, p, data) {
    if (typeof data !== 'string' || data.length > 500) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const g = this.g;
    if (!g) return;

    if (m.type === 'cur') {
      const c = m.c;
      const num = (v) => typeof v === 'number' && Number.isFinite(v) && v > -1 && v < 2;
      const ok = c === null || (c && num(c.x) && num(c.y) && (c.id === undefined || (Number.isInteger(c.id) && c.id >= 0 && c.id < 81)));
      if (ok) this.broadcast({ type: 'cur', id: p.id, c: c && { id: c.id, x: c.x, y: c.y } }, ws);
    } else if (m.type === 'start') {
      if (p.id === g.hostId && g.players.length >= 2 && g.phase !== 'playing') this.newGame();
    } else if (m.type === 'sel') {
      if (g.phase !== 'playing' || !Number.isInteger(m.id) || !g.board.some((k) => cid(k) === m.id)) return;
      p.sel = p.sel.includes(m.id) ? p.sel.filter((x) => x !== m.id) : [...p.sel, m.id];
      if (p.sel.length === 3) this.check(p);
      else this.sendState();
    }
  }

  newGame() {
    const g = this.g;
    g.deck = shuffle(ALL.map((k) => k.slice()));
    g.board = g.deck.splice(0, 12);
    g.players.forEach((p) => { p.score = 0; p.misses = 0; p.sel = []; });
    g.t0 = Date.now();
    g.over = 0;
    g.phase = 'playing';
    this.ensurePlayable();
    this.sendState();
  }

  ensurePlayable() {
    const g = this.g;
    while (!hasTrio(g.board) && g.deck.length) g.board.push(...g.deck.splice(0, 3));
    if (!hasTrio(g.board) && !g.deck.length) { g.phase = 'over'; g.over = Date.now(); g.players.forEach((p) => { p.sel = []; }); }
  }

  check(p) {
    const g = this.g;
    const ids = p.sel.slice();
    const cards = ids.map((id) => g.board.find((k) => cid(k) === id));
    p.sel = [];
    if (cards.every(Boolean) && isTrio(...cards)) {
      p.score++;
      this.broadcast({ type: 'found', by: p.id, ids });
      if (g.board.length > 12 || !g.deck.length) g.board = g.board.filter((k) => !ids.includes(cid(k)));
      else g.board = g.board.map((k) => (ids.includes(cid(k)) ? g.deck.shift() : k));
      // anyone holding a card that just left the table loses it from their selection
      g.players.forEach((o) => { o.sel = o.sel.filter((id) => !ids.includes(id)); });
      this.ensurePlayable();
    } else {
      p.misses++;
      this.broadcast({ type: 'miss', by: p.id, ids });
    }
    this.sendState();
  }

  leave(ws, p) {
    if (!this.sockets.has(ws)) return;
    this.sockets.delete(ws);
    const g = this.g;
    if (!g) return;
    g.players = g.players.filter((o) => o.id !== p.id);
    if (!g.players.length) { this.g = null; return; }
    if (g.hostId === p.id) g.hostId = g.players[0].id;
    if (g.phase === 'playing' && g.players.length < 1) g.phase = 'over';
    this.broadcast({ type: 'event', k: 'leftBy', name: p.name, color: p.color });
    this.broadcast({ type: 'cur', id: p.id, c: null });
    this.sendState();
  }

  sendState() {
    const g = this.g;
    if (!g) return;
    this.broadcast({
      type: 'state',
      now: Date.now(),
      g: {
        phase: g.phase, hostId: g.hostId, t0: g.t0, over: g.over,
        board: g.board, deckLeft: g.deck.length,
        players: g.players.map(({ id, name, color, score, misses, sel }) => ({ id, name, color, score, misses, sel })),
      },
    });
  }

  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const ws of this.sockets.keys()) {
      if (ws === except) continue;
      try { ws.send(s); } catch { /* closed */ }
    }
  }
}

// The worker has no public route (workers_dev = false); this handler only serves `wrangler dev`,
// so the room protocol can be tested locally without the Pages app in front.
export default {
  async fetch(request, env) {
    const m = new URL(request.url).pathname.match(/^\/api\/room\/([A-HJ-NP-Z2-9]{5})$/);
    if (!m) return new Response('trine-rooms', { status: 404 });
    try { return await env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request); } catch (e) { return new Response('Room error', { status: 500 }); }
  },
};
