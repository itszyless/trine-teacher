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
- When explaining a wrong pick: name the feature(s) that broke it (e.g. "**Colour**: two red, one blue") plus at most one short tip.
- NEVER give hints about the current table. You can't see which cards are on it. If the student asks for a hint, a card, or whether a trio is there, say finding it is their job and offer a way of searching instead (e.g. pick two cards and work out the third).
- Be VERY brief: 1-2 short sentences, max ~30 words. No intros, no praise padding, no headings or lists. Use **bold** for the key word only. Go longer only if the student asks for detail.
- If the student asks something unrelated to the game, answer briefly and steer back.`;

const LANGS = { en: 'English', de: 'German', es: 'Spanish', fr: 'French', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', pl: 'Polish', tr: 'Turkish' };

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
  const language = LANGS[body.lang] || 'English';
  const vocab = typeof body.vocab === 'string' ? body.vocab.slice(0, 800) : '';
  const langRule = language === 'English' ? '' :
    `\n\nLANGUAGE: Always reply in ${language}, even though the game state below is in English. Use these exact in-game words: ${vocab}.`;
  const messages = [{ role: 'system', content: `${SYSTEM}${langRule}\n\nLIVE GAME STATE\n${ctx}` }, ...history];

  if (env.AI) {
    for (const model of MODELS) {
      try {
        const r = await env.AI.run(model, { messages, max_tokens: 200, temperature: 0.5 });
        const text = extract(r).trim();
        if (text) return json({ reply: text, via: 'workers-ai' });
      } catch (e) { /* try next */ }
    }
  }

  try {
    const r = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'openai', messages, max_tokens: 200 }),
    });
    if (r.ok) {
      const text = extract(await r.json()).trim();
      if (text) return json({ reply: text, via: 'pollinations' });
    }
  } catch (e) { /* fall through */ }

  return json({ error: 'AI unavailable' }, 503);
}
