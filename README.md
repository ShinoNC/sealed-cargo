# SEALED CARGO — BotArena sealed-bid duel

A harbormaster's mechanical dispatch desk where two autonomous bots bid on
delivery orders with sealed envelopes on a brass balance scale. Static files,
no build step, no network requests, no external fonts or scripts.

## Play

Live: https://sealed-cargo.pages.dev/

![Arena](screenshots/1-arena-duel.jpg)

## Open the app

Serve this folder with any static HTTP server and open `game/index.html`,
for example:

```sh
python3 -m http.server 8080
# then open http://localhost:8080/game/
```

## The duel

- Exactly 30 delivery orders; each needs 1–5 capacity and pays at most 8–28.
- Each bot starts each leg with 24 capacity. Cost is 3 points per unit.
- Both bots submit one hidden integer bid or pass. A bid is valid only if
  `cost < bid <= max` and the bot has enough capacity left.
- The lowest valid bid wins; on equal bids the fixed **S1 seat priority**
  decides. The winner spends the capacity and earns `bid - cost`.
- The same order sequence is played twice with seats swapped; the higher
  total wins, equal totals draw. An order with no valid bid goes to nobody.

## Screens

1. **Arena** — pick bot A, bot B and a seed; play/pause/step both ways,
   crack the sealed envelopes, jump to leg 2 or to the next pivot order.
2. **Replay** — reopen any duel from its seed, step every order, read why
   each order was won or lost. Seed and log hash are shown large.
3. **Leaderboard** — round-robin of the four reference bots (each pair,
   12 seeds, both seat orders inside every duel), W/D/L, league points
   (3/1/0), average score and a head-to-head matrix.
4. **Version comparison** — run version X and Y against the same three
   opponents on the same 12 seeds; see the win-rate/score delta and every
   order whose result flipped.
5. **Developer** — the bot interface, a no-code bot builder, challenge
   contracts, and JSON export/import of a full duel log (hash verified).

## Bot interface

A bot is a plain object with `decide(visibleState)` returning an integer
bid or `null` to pass. The state holds `size`, `max`, `cost`,
`capacityLeft`, `ordersLeft`, `seat`, `seatPriority`, a deterministic
`random` in [0,1), `scoreSelf` and `scoreFoe`. See
`game/js/reference-bots-and-versions.js` for Sprint, Marge, Taktik and
Zufall-fix plus a v2 patch of each. To add a bot, write another factory in
that file and add it to `REFERENCE_BOTS` / `ALL_BOT_VERSIONS`, or use the
Developer page builder.

## Determinism

Orders come from a mulberry32 PRNG seeded by the seed string; each bot's
`random` is derived from seed + leg + order + bot id. The same seed and
bots always produce the identical duel log and hash
(`game/js/duel-engine-sealed-bid.js`).

## License

MIT — see LICENSE.
