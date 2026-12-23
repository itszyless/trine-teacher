// Plays real games against a running room server.
//   cd rooms && npx wrangler dev --port 8790 --assets ../public
//   node --test rooms/test/room.test.mjs   (Node 22+, BASE=ws://host:port to point elsewhere)
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'ws://localhost:8790';
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 5 }, () => ABC[(Math.random() * 32) | 0]).join('');
const cid = (k) => k[0] * 27 + k[1] * 9 + k[2] * 3 + k[3];
const isTrio = (a, b, c) => [0, 1, 2, 3].every((i) => (a[i] + b[i] + c[i]) % 3 === 0);
function pick(board, good) {
  for (const a of board) for (const b of board) for (const c of board)
    if (cid(a) < cid(b) && cid(b) < cid(c) && isTrio(a, b, c) === good) return [a, b, c].map(cid);
  return null;
}

class Player {
  constructor(code, name, { create, sid = crypto.randomUUID() } = {}) {
    Object.assign(this, { code, name, sid, log: [], waits: [], n: 0 });
    this.ws = new WebSocket(`${BASE}/api/room/${code}?name=${name}&sid=${sid}${create ? '&create=1' : ''}`);
    this.closed = new Promise((r) => { this.ws.onclose = (e) => r(e.code); });
    this.ws.onmessage = (e) => {
      const m = e.data === 'pong' ? { type: 'pong' } : JSON.parse(e.data);
      if (m.type === 'state') this.g = m.g;
      if (m.type === 'welcome') this.id = m.you;
      this.log.push(m);
      this.waits = this.waits.filter((w) => !w());
    };
  }
  until(what, fn) {
    return new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error(`${this.name}: timed out waiting for ${what}`)), 5000);
      const w = () => { if (!fn(this)) return false; clearTimeout(t); ok(this); return true; };
      if (!w()) this.waits.push(w);
    });
  }
  get me() { return this.g?.players.find((p) => p.id === this.id); }
  ready() { return this.until('a seat', (p) => p.me); }
  send(m) { this.ws.send(JSON.stringify(m)); }
  tap(id, on = true) { this.send({ type: 'sel', id, on, n: ++this.n }); }
  take(ids) { ids.forEach((id) => this.tap(id)); return this.until('the verdict', (p) => p.me.ack === p.n); }
}
async function table(...names) {
  const code = newCode(), ps = [];
  for (const [i, n] of names.entries()) ps.push(await new Player(code, n, { create: i === 0 }).ready());
  await ps[0].until('everyone', (p) => p.g.players.length === names.length);
  return ps;
}
async function start(ps) { ps[0].send({ type: 'start' }); await Promise.all(ps.map((p) => p.until('the deal', () => p.g.phase === 'playing'))); }
const bye = (ps) => ps.forEach((p) => { try { p.send({ type: 'leave' }); } catch {} });

test('two players play a whole game and always see the same table', async () => {
  const ps = await table('Ann', 'Bo');
  await start(ps);
  let turns = 0;
  while (ps[0].g.phase === 'playing') {
    const p = ps[turns++ % 2], before = p.g, ids = pick(before.board, true);
    await p.take(ids);
    await Promise.all(ps.map((o) => o.until('the score', () => o.g.players.reduce((s, x) => s + x.score, 0) === turns)));
    assert.deepEqual(ps[0].g, ps[1].g);
    // cards that stay don't move, except those pulled in from the end of the table
    const after = ps[0].g.board, moved = before.board.filter((k, i) => !ids.includes(cid(k)) && after[i] && cid(after[i]) !== cid(k));
    if (ps[0].g.phase === 'playing') assert.ok(moved.every((k) => before.board.indexOf(k) >= before.board.length - 3), 'cards moved');
    assert.equal(new Set(after.map(cid)).size, after.length);
    assert.equal(after.length + ps[0].g.deckLeft + turns * 3, 81);
  }
  assert.equal(ps[0].g.deckLeft, 0);
  assert.equal(pick(ps[0].g.board, true), null);
  await start(ps); // rematch
  assert.ok(ps[1].g.players.every((p) => p.score === 0));
  bye(ps);
});

test('when two players grab the same trio only the first scores', async () => {
  const ps = await table('Ann', 'Bo');
  await start(ps);
  const ids = pick(ps[0].g.board, true);
  ps.forEach((p) => ids.forEach((id) => p.tap(id)));
  await Promise.all(ps.map((p) => p.until('both handled', () => p.g.players.every((o) => o.ack === 3))));
  assert.equal(ps[0].g.players.reduce((s, p) => s + p.score, 0), 1);
  bye(ps);
});

test('a wrong pick is a miss and a repeated tap does not undo itself', async () => {
  const [a, b] = await table('Ann', 'Bo');
  await start([a, b]);
  const ids = pick(a.g.board, false);
  a.tap(ids[0]); a.tap(ids[0]);
  await a.until('taps', () => a.me.ack === 2);
  assert.deepEqual(a.me.sel, [ids[0]]);
  a.tap(ids[1]); await a.take([ids[2]]);
  assert.deepEqual([a.me.score, a.me.misses, a.me.sel.length], [0, 1, 0]);
  bye([a, b]);
});

test('a dropped player gets seat and score back, and can join late', async () => {
  const [a, b] = await table('Ann', 'Bo');
  await start([a, b]);
  await b.take(pick(b.g.board, true));
  b.ws.close();
  await a.until('Bo away', () => a.g.players[1].on === false);
  const b2 = await new Player(b.code, 'Bo', { sid: b.sid }).ready();
  assert.deepEqual([b2.id, b2.me.score, b2.me.on], [b.id, 1, true]);
  const c = await new Player(b.code, 'Cy').ready();
  assert.equal(c.g.phase, 'playing');
  // same seat opened somewhere else: the old one is told and closed
  const b3 = await new Player(b.code, 'Bo', { sid: b.sid }).ready();
  assert.equal(await b2.closed, 4001);
  assert.equal(b3.g.players.filter((p) => p.on).length, 3);
  bye([a, b3, c]);
});

test('host moves on when they leave, and rooms close when empty', async () => {
  const [a, b, c] = await table('Ann', 'Bo', 'Cy');
  a.send({ type: 'leave' });
  await b.until('new host', () => b.g.players.length === 2 && b.g.hostId === b.id);
  bye([b, c]);
  await Promise.all([b.closed, c.closed]);
  const late = new Player(a.code, 'Di');
  await late.until('an error', () => late.log.some((m) => m.error === 'notFound'));
});

test('six seats; a seventh is refused; codes cannot be taken over; only the host starts', async () => {
  const ps = await table('A', 'B', 'C', 'D', 'E', 'F');
  assert.equal(new Set(ps[0].g.players.map((p) => p.color)).size, 6);
  const g = new Player(ps[0].code, 'G');
  await g.until('full', () => g.log.some((m) => m.error === 'full'));
  const h = new Player(ps[0].code, 'H', { create: true });
  await h.until('exists', () => h.log.some((m) => m.error === 'exists'));
  ps[1].send({ type: 'start' }); ps[1].ws.send('ping');
  await ps[1].until('pong', () => ps[1].log.some((m) => m.type === 'pong'));
  assert.equal(ps[1].g.phase, 'lobby');
  assert.ok(!JSON.stringify(ps[1].log).includes(ps[0].sid), 'seat keys must never reach other players');
  bye(ps);
});
