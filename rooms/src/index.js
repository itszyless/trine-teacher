// trine-rooms: one Durable Object per multiplayer room.
// The Pages app forwards WebSocket upgrades for /api/room/:code here.
//
// No accounts: each browser makes up a random `sid` and sends it when it connects. If the
// connection drops (locked phone, reload, bad wifi) the same sid gets its seat and score back.
// Sockets hibernate and the game is stored, so a room also survives the object being restarted.

import { DurableObject } from 'cloudflare:workers';

const COLORS = ['#7c3aed', '#ea580c', '#0d8a8a', '#db2777', '#3f3f46', '#4d7c0f'];
const MAX_PLAYERS = 6;
const SEAT_MS = 10 * 60_000; // how long a disconnected player keeps their seat
const HOST_MS = 20_000; // how long the host may be gone before someone else can start games
const IDLE_MS = 6 * 3600_000; // a room nobody touches is deleted after this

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
// Take a found trio off the table. New cards (or the last three on the table) drop into the
// gaps, so no other card moves while people are reaching for it. Same as settle() in app.js.
function settle(board, ids, deck) {
  if (board.length <= 12 && deck.length) return board.map((k) => (ids.includes(cid(k)) ? deck.shift() : k));
  const keep = board.length - 3;
  const spare = board.slice(keep).filter((k) => !ids.includes(cid(k)));
  return board.slice(0, keep).map((k) => (ids.includes(cid(k)) ? spare.shift() : k));
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.g = null;
    this.conns = new Map(); // player id -> socket
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.g = (await ctx.storage.get('g')) || null;
      if (!this.g) return;
      for (const ws of ctx.getWebSockets()) {
        const a = ws.deserializeAttachment();
        const p = a && this.g.players.find((o) => o.id === a.pid);
        if (p) { this.conns.set(p.id, ws); p.sel = a.sel || []; p.ack = a.ack || 0; }
      }
      for (const p of this.g.players) if (!this.conns.has(p.id)) { p.sel = []; p.away = p.away || Date.now(); }
    });
  }

  // ---------- connecting ----------
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const q = new URL(request.url).searchParams;
    const name = (q.get('name') || '').trim().slice(0, 16) || 'Player';
    const create = q.get('create') === '1';
    const sid = /^[\w-]{8,64}$/.test(q.get('sid') || '') ? q.get('sid') : crypto.randomUUID();

    const [client, ws] = Object.values(new WebSocketPair());
    const fail = (error) => {
      ws.accept();
      ws.send(JSON.stringify({ type: 'error', error }));
      ws.close(4000, error);
      return new Response(null, { status: 101, webSocket: client });
    };

    let p = this.g && this.g.players.find((o) => o.sid === sid);
    const back = !!p;
    if (!p) {
      if (create) {
        if (this.g) return fail('exists');
        this.g = { phase: 'lobby', players: [], hostId: null, ownerId: null, board: [], deck: [], t0: 0, over: 0, nextId: 1 };
      } else if (!this.g) return fail('notFound');
      if (this.g.players.length >= MAX_PLAYERS) {
        // a full room gives away the seat of whoever has been gone longest
        const gone = this.g.players.filter((o) => !this.conns.has(o.id)).sort((a, b) => a.away - b.away)[0];
        if (!gone) return fail('full');
        this.drop(gone);
      }
      p = { id: this.g.nextId++, sid, name, color: COLORS.find((c) => !this.g.players.some((o) => o.color === c)), score: 0, misses: 0, sel: [], ack: 0, away: 0 };
      this.g.players.push(p);
      if (!this.g.ownerId) this.g.ownerId = p.id;
    }

    const old = this.conns.get(p.id);
    this.ctx.acceptWebSocket(ws);
    this.conns.set(p.id, ws);
    if (old) try { old.close(4001, 'moved'); } catch { /* already gone */ }
    p.away = 0; p.sel = []; p.ack = 0;
    this.remember(p);

    this.send(ws, { type: 'welcome', v: 2, you: p.id });
    if (!back) this.broadcast({ type: 'event', k: 'joinedBy', name: p.name }, ws);
    await this.commit();
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- socket events ----------
  playerOf(ws) {
    const a = ws.deserializeAttachment();
    if (!a || !this.g || this.conns.get(a.pid) !== ws) return null;
    return this.g.players.find((o) => o.id === a.pid) || null;
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 500) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    const p = this.playerOf(ws), g = this.g;
    if (!p || !m) return;

    if (m.type === 'cur') {
      const c = m.c;
      const num = (v) => typeof v === 'number' && Number.isFinite(v) && v > -1 && v < 2;
      const ok = c === null || (c && num(c.x) && num(c.y) && (c.id === undefined || (Number.isInteger(c.id) && c.id >= 0 && c.id < 81)));
      if (ok) this.broadcast({ type: 'cur', id: p.id, c: c && { id: c.id, x: c.x, y: c.y } }, ws);
    } else if (m.type === 'sel') {
      // `on` says what the card should become, so a repeated message can't undo itself
      if (Number.isInteger(m.n)) p.ack = m.n;
      if (g.phase === 'playing' && Number.isInteger(m.id) && g.board.some((k) => cid(k) === m.id)) {
        const has = p.sel.includes(m.id), on = typeof m.on === 'boolean' ? m.on : !has;
        if (on && !has) p.sel = [...p.sel, m.id];
        if (!on && has) p.sel = p.sel.filter((x) => x !== m.id);
        if (p.sel.length === 3) { await this.check(p); return; }
      }
      this.remember(p);
      this.sendState();
    } else if (m.type === 'start') {
      if (p.id === g.hostId && this.conns.size >= 2 && g.phase !== 'playing') await this.newGame();
    } else if (m.type === 'leave') {
      this.drop(p);
      try { ws.close(4002, 'left'); } catch { /* already gone */ }
      await this.commit();
    }
  }

  async webSocketClose(ws) { await this.gone(ws); }
  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    const p = this.playerOf(ws);
    if (!p) return;
    this.conns.delete(p.id);
    p.away = Date.now(); p.sel = [];
    this.broadcast({ type: 'cur', id: p.id, c: null });
    await this.commit();
  }

  async alarm() {
    const g = this.g;
    if (!g) { await this.ctx.storage.deleteAll(); return; }
    const now = Date.now();
    for (const p of g.players.filter((o) => !this.conns.has(o.id) && now - o.away >= SEAT_MS)) this.drop(p);
    if (now - (g.touched || 0) >= IDLE_MS) for (const p of g.players.slice()) {
      const ws = this.conns.get(p.id);
      this.drop(p);
      if (ws) try { ws.close(4000, 'idle'); } catch { /* already gone */ }
    }
    await this.commit(true);
  }

  // ---------- game ----------
  async newGame() {
    const g = this.g;
    g.deck = shuffle(ALL.map((k) => k.slice()));
    g.board = g.deck.splice(0, 12);
    g.players.forEach((p) => { p.score = 0; p.misses = 0; p.sel = []; this.remember(p); });
    g.t0 = Date.now();
    g.over = 0;
    g.phase = 'playing';
    this.ensurePlayable();
    await this.commit();
  }

  ensurePlayable() {
    const g = this.g;
    while (!hasTrio(g.board) && g.deck.length) g.board.push(...g.deck.splice(0, 3));
    if (!hasTrio(g.board) && !g.deck.length) { g.phase = 'over'; g.over = Date.now(); g.players.forEach((p) => { p.sel = []; }); }
  }

  async check(p) {
    const g = this.g;
    const ids = p.sel.slice();
    const cards = ids.map((id) => g.board.find((k) => cid(k) === id));
    p.sel = [];
    if (cards.every(Boolean) && isTrio(...cards)) {
      p.score++;
      this.broadcast({ type: 'found', by: p.id, ids });
      g.board = settle(g.board, ids, g.deck);
      // anyone holding a card that just left the table loses it from their selection
      g.players.forEach((o) => { o.sel = o.sel.filter((id) => !ids.includes(id)); });
      this.ensurePlayable();
    } else {
      p.misses++;
      this.broadcast({ type: 'miss', by: p.id, ids });
    }
    g.players.forEach((o) => this.remember(o));
    await this.commit();
  }

  // ---------- bookkeeping ----------
  drop(p) {
    const g = this.g;
    this.conns.delete(p.id);
    g.players = g.players.filter((o) => o !== p);
    if (g.ownerId === p.id) g.ownerId = null;
    this.broadcast({ type: 'event', k: 'leftBy', name: p.name });
    this.broadcast({ type: 'cur', id: p.id, c: null });
  }

  // The room's creator is host whenever they're here; otherwise the first player who is.
  pickHost() {
    const g = this.g, on = (id) => this.conns.has(id);
    if (g.ownerId && on(g.ownerId)) { g.hostId = g.ownerId; return; }
    const host = g.players.find((p) => p.id === g.hostId);
    if (host && (on(host.id) || Date.now() - host.away < HOST_MS)) return;
    const next = g.players.find((p) => on(p.id)) || g.players[0];
    g.hostId = next.id;
    if (!g.ownerId) g.ownerId = next.id;
  }

  // what must survive hibernation but isn't worth a storage write
  remember(p) {
    const ws = this.conns.get(p.id);
    if (ws) ws.serializeAttachment({ pid: p.id, sel: p.sel, ack: p.ack });
  }

  // save, plan the next clean-up, tell everyone
  async commit(fromAlarm) {
    const g = this.g;
    if (!g || !g.players.length) {
      this.g = null;
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!fromAlarm || !g.touched) g.touched = Date.now();
    this.pickHost();
    this.sendState();
    const now = Date.now();
    let next = g.touched + IDLE_MS;
    for (const p of g.players) if (!this.conns.has(p.id)) {
      next = Math.min(next, p.away + SEAT_MS);
      if (p.id === g.hostId && this.conns.size) next = Math.min(next, p.away + HOST_MS);
    }
    await this.ctx.storage.put('g', g);
    await this.ctx.storage.setAlarm(Math.max(next, now + 1000));
  }

  sendState() {
    const g = this.g;
    this.broadcast({
      type: 'state',
      now: Date.now(),
      g: {
        phase: g.phase, hostId: g.hostId, t0: g.t0, over: g.over,
        board: g.board, deckLeft: g.deck.length,
        players: g.players.map((p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, misses: p.misses, sel: p.sel, ack: p.ack, on: this.conns.has(p.id) })),
      },
    });
  }

  send(ws, msg) { try { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch { /* closed */ } }
  broadcast(msg, except) {
    const s = JSON.stringify(msg);
    for (const ws of this.conns.values()) if (ws !== except) this.send(ws, s);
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
