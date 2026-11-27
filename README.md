# Trine Teacher

Learn the classic "find three matching cards" pattern game by playing it, with a free AI teacher that watches the whole game.

**Live:** https://trine-teacher.pages.dev

## Rules

81 cards, each with four features that have three options:

| Feature | Options |
| --- | --- |
| Number | one, two, three |
| Colour | red, blue, gold |
| Shape | circle, triangle, square |
| Shading | solid, striped, empty |

A **trio** is three cards where every feature is either all the same or all different across the three cards. 12 cards are dealt; if no trio is on the table, three more are added. The game ends when the deck is empty and no trio is left.

## Features

- Count-up timer, trios found, misses, cards left in the deck
- Wrong pick: the teacher explains which feature broke it and what card would have completed your first two
- Chat with the teacher about your current selection, the board, or the whole game
- Hints, dark/light toggle, works on phone, tablet and desktop, no scrolling

## How the AI works

`functions/api/teach.js` is a Cloudflare Pages Function that calls **Cloudflare Workers AI** (Llama 3.3 70B, free daily allowance), falling back to the free keyless Pollinations API. The game engine computes every fact (valid trios, broken features, completing card) and sends it to the model, so the teacher never has to do the maths itself. If the AI can't be reached, the built-in explanation is shown instead.

## Run locally

```sh
npx wrangler pages dev
```

## Deploy

```sh
npx wrangler pages deploy
```
