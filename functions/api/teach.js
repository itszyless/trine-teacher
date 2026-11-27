// Cloudflare Pages Function: POST /api/teach
// Uses Cloudflare Workers AI (free daily allowance) and falls back to the
// free, keyless Pollinations text API if Workers AI is unavailable.

const MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fast',
];

const SYSTEM = `You are a warm, sharp teacher helping a student learn a card game by playing it.

THE GAME
- 81 cards. Each card has 4 features, each with 3 options:
  number (one, two, three), colour (red, blue, gold), shape (circle, triangle, square), shading (solid, striped, empty).
- A "trio" is 3 cards where, for EACH of the 4 features separately, the three cards are either all the same or all different.
- If any single feature has "two the same, one different", it is not a trio.
- Any two cards have exactly one card that completes them.
- 12 cards are on the table; if none form a trio, 3 more are dealt. The game ends when the deck is empty and no trio remains.

HOW TO TEACH
- You receive the live game state below. It is computed by the game engine and is ALWAYS correct. Trust it; never recompute trios yourself and never contradict it.
- Refer to cards by their number, like "#4".
- When explaining a wrong pick: name the feature(s) that broke it and why (e.g. "two are red, one is blue"), mention what was right, then give one practical tip. Mention what card would complete the first two only if useful.
- Do not reveal a full valid trio unless the student explicitly asks for the answer. Prefer nudges: a feature to focus on, or one card to start from.
- Keep replies short: 2-5 sentences, plain language, friendly, no headings, no lists unless asked. You may use **bold** for key words.
- If the student asks something unrelated to the game, answer briefly and steer back.`;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function extract(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (typeof r.response === 'string') return r.response;
  if (r.choices?.[0]?.message?.content) return r.choices[0].message.content;
  if (r.result?.response) return r.result.response;
  return '';
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }

  const history = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1500) }));
  if (!history.length || history[history.length - 1].role !== 'user') return json({ error: 'no question' }, 400);

  const ctx = typeof body.context === 'string' ? body.context.slice(0, 7000) : '';
  const messages = [{ role: 'system', content: `${SYSTEM}\n\nLIVE GAME STATE\n${ctx}` }, ...history];

  if (env.AI) {
    for (const model of MODELS) {
      try {
        const r = await env.AI.run(model, { messages, max_tokens: 380, temperature: 0.5 });
        const text = extract(r).trim();
        if (text) return json({ reply: text, via: 'workers-ai' });
      } catch (e) { /* try next */ }
    }
  }

  try {
    const r = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'openai', messages, max_tokens: 380 }),
    });
    if (r.ok) {
      const text = extract(await r.json()).trim();
      if (text) return json({ reply: text, via: 'pollinations' });
    }
  } catch (e) { /* fall through */ }

  return json({ error: 'AI unavailable' }, 503);
}
