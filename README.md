<p align="center">
  <img src="docs/banner.svg" alt="Trine: learn the find-three-cards game by playing" width="100%">
</p>

<p align="center">
  <a href="https://trine-teacher.pages.dev"><b>Play it → trine-teacher.pages.dev</b></a>
  &nbsp;·&nbsp; free &nbsp;·&nbsp; no sign-up &nbsp;·&nbsp; multiplayer up to 6 &nbsp;·&nbsp; 9 languages &nbsp;·&nbsp; phone, tablet, desktop
</p>

---

Trine is a trainer for the classic pattern game where you hunt for three cards that "match". You learn by playing: every pick is checked straight away, every wrong pick shows exactly which feature broke, and a built-in teacher answers questions about your move, the table, or the whole game.

<p align="center">
  <img src="docs/desktop-dark.png" alt="Trine in dark mode: the table, live stats and the move log" width="100%">
</p>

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

> **Tip:** any two cards have exactly one card that completes them. Trine shows you that card as soon as you pick two.

<p align="center">
  <img src="docs/rules.png" alt="Rules screen with a valid and an invalid example" width="80%">
</p>

## What it does

- **Instant feedback.** Each pick in the log gets a four-cell strip (number, colour, shape, shading) marked *same*, *diff* or ✕, plus the exact values that broke it, e.g. `Colour: gold, red, gold`.
- **A teacher that's watching.** After a wrong pick you get one short tip. Ask anything in the box: *"why was that wrong?"*, *"is there a trio with #4?"*, *"how am I doing?"*. It sees the whole game but won't spoil a trio unless you ask for the answer.
- **Live stats.** Time, trios found, **Avg** (average time per trio, updating every second), misses, and cards left in the deck.
- **Hints.** Highlights one card of a trio; press again for a second one.
- **Real table layout.** Always full rows of three, like on a real table: 3×4, 3×5, 3×6.
- **9 languages**, switched live in settings: English, Deutsch, Español, Français, Italiano, Português, Nederlands, Polski, Türkçe. The teacher replies in your language too.
- **Light / dark / auto** theme, smooth animations, no scrolling, works on any screen size.

<table>
  <tr>
    <td width="33%"><img src="docs/mobile.png" alt="Phone layout with two cards selected"></td>
    <td width="33%"><img src="docs/mobile-log.png" alt="Phone layout with the move log open"></td>
    <td width="33%"><img src="docs/settings.png" alt="Settings in German with language and theme options"></td>
  </tr>
  <tr>
    <td align="center"><sub>Phone · the card you still need</sub></td>
    <td align="center"><sub>Phone · move log</sub></td>
    <td align="center"><sub>Settings · live language switch</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/desktop-light.png" alt="Light mode with hint highlights" width="100%">
</p>

## Multiplayer

Play the same table live with up to 6 friends.

1. Press **Multiplayer**, type your name and **Host a game**. You get a 5-letter code (click it to copy an invite link).
2. Friends press **Multiplayer**, enter the code and **Join**, or just open the link.
3. Once at least 2 players are in, the host presses **Start game**.

Everyone sees the same cards at the same moment. Each player has a colour: their mouse pointer shows up on everyone's screen, and the cards they're holding get an outline in their colour, stacked when several players pick the same card. The first player to complete a trio scores it. Scores sit under the table and in the side panel, and the end screen ranks everyone. The host can start a rematch with the same room.

Multiplayer is the real game: no hints, no teacher, and no "card you still need" helper.

<p align="center">
  <img src="docs/mp-game.png" alt="Multiplayer: four players, coloured cursors and selection outlines, live scores" width="100%">
</p>

<table>
  <tr>
    <td width="60%"><img src="docs/mp-lobby.png" alt="Multiplayer lobby with room code and players"></td>
    <td width="40%"><img src="docs/mp-mobile.png" alt="Multiplayer on a phone"></td>
  </tr>
  <tr>
    <td align="center"><sub>Lobby · share the code, host starts</sub></td>
    <td align="center"><sub>Phone · same table, live</sub></td>
  </tr>
</table>

Rooms run on a **Cloudflare Durable Object** (one per room code) in the `rooms/` worker. The server owns the deck and checks every trio, so all players stay in sync and nobody can fake a score. Cursor positions are sent relative to the card under the mouse, so they land on the right card even when two screens lay the table out differently.

## How the teacher works

```
browser ──POST /api/teach──▶ Cloudflare Pages Function ──▶ Workers AI (Llama 3.3 70B)
   │                                                     └─▶ fallback: Pollinations (free, keyless)
   └─ game engine computes every fact: valid trios, broken features, the completing card
```

Language models are bad at counting features, so they never have to: the game engine works out every fact and sends it with your question, and the model only phrases the explanation. If the AI is unreachable, the game keeps working and the log still shows exactly what broke.

Everything runs on free tiers. There are no API keys in the browser and nothing to sign up for.

## Project layout

```
public/
  index.html        markup
  style.css         theme tokens, layout, animations
  app.js            game engine, rendering, log, settings
  mp.js             multiplayer client: lobby, live sync, cursors
  i18n.js           translations (add a language here)
functions/api/
  teach.js          AI endpoint (Cloudflare Pages Function)
  room/[code].js    forwards room WebSockets to the Durable Object
rooms/
  src/index.js      Room Durable Object: deck, picks, scores
  wrangler.toml     worker config
wrangler.toml       Pages config: Workers AI + Durable Object bindings
```

## Run it locally

```sh
npx wrangler pages dev
```

Open http://localhost:8788. The AI endpoint uses your Cloudflare account's Workers AI binding, even locally.

URL options: `?lang=de`, `?theme=dark`, `?demo` (skips the rules screen) and `?room=CODE` (opens the join screen).

To test multiplayer locally, run the rooms worker with the site's files: `cd rooms && npx wrangler dev --assets ../public`. That serves the game and the rooms on one port (the AI teacher isn't available there).

## Deploy

```sh
cd rooms && npx wrangler deploy && cd ..                                     # room server
npx wrangler pages project create trine-teacher --production-branch main   # once
npx wrangler pages deploy
```

## Adding a language

Copy the `en` block in [`public/i18n.js`](public/i18n.js), translate the strings, and add the language name to `LANGS` in [`functions/api/teach.js`](functions/api/teach.js) so the teacher replies in it.
