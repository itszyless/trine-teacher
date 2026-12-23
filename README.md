<p align="center">
  <img src="docs/home.webp" alt="Trine home screen: three cards that form a trio, with buttons to play solo or with friends" width="100%">
</p>

<p align="center">
  <a href="https://trine-teacher.pages.dev"><b>Play it → trine-teacher.pages.dev</b></a>
  &nbsp;·&nbsp; free &nbsp;·&nbsp; no sign-up &nbsp;·&nbsp; multiplayer up to 6 &nbsp;·&nbsp; 9 languages &nbsp;·&nbsp; phone, tablet, desktop
</p>

---

Trine is the classic pattern game where you hunt for three cards that "match". Play solo, with a teacher that explains every mistake, or live with friends, each on their own device.

## The rules in 30 seconds

81 cards. Each card has **four features**, each with **three options**:

| Feature | Options |
| --- | --- |
| Number | one · two · three |
| Colour | red · blue · gold |
| Shape | circle · triangle · square |
| Shading | solid · striped · empty |

A **trio** is three cards where, **for every feature**, the three cards are either **all the same** or **all different**. If two match and one doesn't, on any feature, it's not a trio.

12 cards are dealt in three rows. If there's no trio on the table, three more come out. The game ends when the deck is empty and no trio is left.

> **Tip:** any two cards have exactly one card that completes them. Pick two, picture the third, then look for it.

<p align="center">
  <img src="docs/rules.webp" alt="Rules screen with a valid and an invalid example" width="80%">
</p>

## What it does

- **No hints.** Nothing on screen points at a trio or tells you which card you're missing, in solo or multiplayer.
- **Instant feedback.** Each solo pick is logged with its four features marked *same*, *different* or ✕, plus the exact values that broke it, e.g. `Colour: gold, red, gold`.
- **A teacher.** After a wrong pick you get one short tip, and you can ask about your moves or the rules. It is never told what's on the table, so it can't give a trio away.
- **Cards stay put.** When a trio is taken, new cards drop into the gaps. Nothing else moves while you're reaching for it.
- **Any screen.** Phone, tablet or desktop, upright or sideways, without scrolling the table. Light, dark or automatic.
- **9 languages**, switched live: English, Deutsch, Español, Français, Italiano, Português, Nederlands, Polski, Türkçe.

<p align="center">
  <img src="docs/solo.webp" alt="Solo game with two cards picked and the move log" width="100%">
</p>

## Multiplayer

2 to 6 players, each on their own device, on the same table. No account.

1. Press **Play with friends**, type your name and **Host a game**.
2. Friends scan the QR code, open the invite link, or type the 5-letter code.
3. The host presses **Start game** once two players are in. Others can still join later.

The first player to complete a trio scores it. The cards someone is holding get a ring and badge in their colour, and mouse pointers show up on everyone's screen.

<p align="center">
  <img src="docs/multiplayer.webp" alt="Multiplayer: three players, live scores, coloured rings on held cards" width="100%">
</p>

<table>
  <tr>
    <td width="52%"><img src="docs/room.webp" alt="Waiting room with room code, QR code and players"></td>
    <td width="16%"><img src="docs/phone-home.webp" alt="Home screen on a phone"></td>
    <td width="16%"><img src="docs/phone-multiplayer.webp" alt="Multiplayer on a phone"></td>
    <td width="16%"><img src="docs/phone-dark.webp" alt="Dark theme on a phone, in German"></td>
  </tr>
</table>

**Dropped connections.** Lock your phone, reload or lose wifi and you come back to the same seat and score; seats are kept for 10 minutes. If the host is gone for 20 seconds someone else can start games, and the host gets the role back on return. Seats belong to a browser tab, so two tabs are two players.

**How it works.** Each room is a **Cloudflare Durable Object** in the `rooms/` worker. It owns the deck and checks every trio, so players stay in sync and nobody can fake a score. The game is stored, so rooms also survive the server restarting.

## How the teacher works

```
browser ──POST /api/teach──▶ Cloudflare Pages Function ──▶ Workers AI (Llama 3.3 70B)
   │                                                     └─▶ fallback: Pollinations (free, keyless)
   └─ game engine computes every fact: which features matched, which one broke
```

Language models are bad at counting features, so they never have to: the game engine works out what each pick got right and wrong and sends that with your question, and the model only phrases the explanation. If the AI is unreachable, the game keeps working and the log still shows exactly what broke.

Everything runs on free tiers. There are no API keys in the browser and nothing to sign up for.

## Project layout

```
public/
  index.html        markup
  style.css         theme tokens, layout, animations
  app.js            game engine, rendering, log, settings
  mp.js             multiplayer client: lobby, live sync, cursors
  i18n.js           translations (add a language here)
  fonts/, vendor/   Gabarito (OFL) and qrcode-generator (MIT), served locally
functions/api/
  teach.js          AI endpoint (Cloudflare Pages Function)
  room/[code].js    forwards room WebSockets to the Durable Object
rooms/
  src/index.js      Room Durable Object: deck, picks, scores, seats
  test/             plays whole games against a running server
  wrangler.toml     worker config
wrangler.toml       Pages config: Workers AI + Durable Object bindings
```

## Run it locally

```sh
npx wrangler pages dev
```

Open http://localhost:8788. The AI endpoint uses your Cloudflare account's Workers AI binding, even locally.

URL options: `?lang=de`, `?theme=dark`, `?demo` (doesn't show the rules on first play) and `?room=CODE` (opens the join screen).

To test multiplayer locally, run the rooms worker with the site's files: `cd rooms && npx wrangler dev --assets ../public`. That serves the game and the rooms on one port (the AI teacher isn't available there). With it running on port 8790 (`--port 8790`), `node --test rooms/test/room.test.mjs` tests the server.

## Deploy

Deploy the room server first: the site expects it to be up to date.

```sh
cd rooms && npx wrangler deploy && cd ..                                     # room server
npx wrangler pages project create trine-teacher --production-branch main   # once
npx wrangler pages deploy
```

## Adding a language

Copy the `en` block in [`public/i18n.js`](public/i18n.js), translate the strings, and add the language name to `LANGS` in [`functions/api/teach.js`](functions/api/teach.js) so the teacher replies in it.
