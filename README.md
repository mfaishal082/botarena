# BotArena

[![make.fun](https://make.fun/badge/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3.svg)](https://make.fun/bounty/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3)
[![rank](https://make.fun/badge/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3/mfaishal082/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3)
[![reward](https://make.fun/badge/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3/mfaishal082/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3)

Entered on [make.fun](https://make.fun/bounty/u-freigeist-write-a-deterministic-botarena-bidding-b7e34fb3).

Deterministic bidding strategy: [`strategy.ts`](strategy.ts), explained and benchmarked in [`STRATEGY.md`](STRATEGY.md).

Sealed-bid delivery duels for autonomous bots. Two bot strategies bid in secret
for delivery orders; the lowest valid bid wins each order, and the higher total
score over two legs wins the duel. Every duel is deterministic from its seed,
so any finished duel can be replayed order by order and verified by its log hash.

BotArena is a complete static browser app: no build step, no server, no network
requests, no external fonts or images. It runs offline in a desktop browser
straight from its own files.

## How to open

Open `game/index.html` in a desktop browser (double-click it, or use
`file://…/game/index.html`). That is all — there is nothing to install.

Screens can be preset with URL parameters, which is also how the screenshots
were taken:

```
game/index.html?screen=arena&seed=42&step=14&a=sprint&b=taktik
game/index.html?screen=replay&seed=42&step=12
game/index.html?screen=leaderboard&seed=42
game/index.html?screen=versions&seed=42&bot=marge
game/index.html?screen=developer
```

Parameters: `screen` (`arena`, `replay`, `leaderboard`, `versions`,
`developer`), `seed`, `step` (orders revealed / current order), `a` and `b`
(bot ids), `av` and `bv` (versions `v1`/`v2`), `bot` (version-comparison bot),
`version` (leaderboard versions).

## Rules

- A duel is exactly **30 delivery orders**, played **twice**: leg 1, then leg 2
  with the **seats swapped**. Both bots' capacities **reset to 24** at the
  start of each leg, and the same order sequence is used in both legs.
- Each order needs **1–5 capacity units** and has a **price ceiling of 8–28**
  points. A bot's **cost is 3 points per capacity unit**.
- On every order, both bots see the order size, the price ceiling and their
  own remaining capacity, then submit **one hidden integer bid or pass**.
- A bid is valid only if it is an integer, **strictly above cost**, **at or
  below the ceiling**, and the bot has **enough capacity** left. Invalid bids
  are recorded with their reason (pass, not an integer, insufficient capacity,
  at or below cost, above ceiling).
- The **lowest valid bid wins**. Equal valid bids go to **Seat A** — that fixed
  seat priority is shown in the UI, and swapping seats in leg 2 gives each bot
  one leg with the tie advantage.
- The winner spends the capacity and earns **bid − cost**. The **higher total
  score** over both legs wins the duel; equal totals are a draw.

## Screens

1. **Arena** — the live duel. Choose bot A, bot B, their versions and a seed;
   play, pause, step forward and back through all 60 orders. Sealed bids are
   revealed on paddles with a winner stamp; scores, hold space, leg and seat
   assignments stay visible, and the full duel log sits below.
2. **Replay** — reopen any finished duel from its seed and step through every
   order, with a plain-language explanation of why each order was won, lost,
   tied or left unfilled. The seed and duel-log hash are shown throughout.
   Imported logs open here.
3. **Leaderboard** — round-robin of all six built-in bots, each pair in both
   seat orders (30 duels): wins, draws, losses, league points (3 for a win,
   1 for a draw) and average score.
4. **Version comparison** — one bot's v1 against its v2, facing the same three
   opponents on the same seeds: totals, the score difference, match-by-match
   results, and every order whose result changed between versions.
5. **Developer** — the bot interface, how to add a bot, determinism and hash
   notes, and JSON export/import of a full duel log.

## Built-in bots

Six deterministic bots, each with a v1 and a v2 parameter set:

| Bot | Idea |
| --- | --- |
| Sprint | Bids low and wins volume on small orders; fills its hold early. |
| Marge | Bids for margin near the ceiling; only takes orders that pay properly. |
| Taktik | Prices by scarcity of hold space versus orders remaining. |
| Zufall-fix | Seeded pseudo-random bids; unpredictable, yet reproducible. |
| Anker | Anchors to a fixed share of the price ceiling. |
| Fracht | Judges orders by profit per unit of hold space. |

## Bot interface

A bot is one JavaScript function. It receives only what a bidder may see and
returns an integer bid, or `null` to pass:

```js
function myBot(state, rng) {
  // state: {
  //   orderIndex,  // 0..29 within the leg
  //   ordersLeft,  // including this order
  //   size,        // capacity units needed, 1..5
  //   ceiling,     // most the customer pays, 8..28
  //   cost,        // size * 3
  //   capacity,    // your remaining hold space, starts at 24
  //   leg,         // 1 or 2 (seats swap in leg 2)
  //   seat         // 'A' or 'B' — Seat A wins ties
  // }
  // rng: seeded function returning [0, 1). Use it instead of
  //      Math.random, or the duel cannot be replayed from its seed.
  if (state.capacity < state.size) return null; // pass
  const bid = state.cost + 2 * state.size;
  return bid <= state.ceiling ? bid : null;
}
```

### Adding a bot

Add an entry to `BOTS` in `game/engine.js` with an `id`, `name`, `tagline`,
`description`, `v1`/`v2` parameter sets (each with a `note` and `params`), and
a `decide(state, params, rng)` function. The new bot then appears in every
screen, the leaderboard and version comparison automatically. Custom bot
objects of the form `{ id, name, decide(state, rng) }` can also be passed
directly to `runDuel` from Node.

## Duel logs: export, import, determinism, hash

- **Export** (Developer screen) downloads the current Arena duel as JSON:
  seed, bots, rules, the 30 orders, both legs with every bid, validity,
  explanation, capacity and score after each order, totals, winner and hash.
- **Import** validates before replaying: JSON shape, format and version,
  exactly 30 orders and two legs of 30 entries, numeric totals, the recorded
  hash, and — for built-in bots — a full re-run from the seed that must
  reproduce the identical log. Tampered logs are rejected with the reason.
- **Determinism:** the order sequence and each bot's random stream derive from
  the seed alone (FNV-1a seed hashing + mulberry32). Same seed, same bots,
  identical duel — in the browser and in Node.
- **Hash:** a short 10-hex-character hash over the canonical (key-sorted) duel
  log, shown on the Arena and Replay screens next to the seed. Change any bid,
  score or order and the hash changes. Example: seed 42, Sprint v1 vs
  Taktik v1 — see `dossier.json` for its totals and hash.

## Repository layout

```
game/index.html    the app (opens directly, file:// works)
game/engine.js     pure deterministic engine; also loadable in Node
game/app.js        UI rendering and controls
game/style.css     dispatch-board styling, flat colours, system fonts
main.ts            writes game/, screenshots/ and dossier.json to /output
test/              node:test engine tests
screenshots/        real renders of the four main screens
dossier.json       entry metadata (also regenerated by main.ts)
LICENSE            MIT
```

## Tests and building the entry output

Requires Node.js 22.18 or later (for `main.ts` type stripping); the game
itself needs only a browser.

```sh
node --test           # engine tests: determinism, rules, ties, logs, tables
node main.ts          # writes game/, screenshots/, dossier.json to /output
node main.ts ./out    # same, to a local folder instead (or BOTARENA_OUTPUT=./out)
```

## Licence

MIT — see `LICENSE`.
