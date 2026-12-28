# BotArena bidding strategy — how it chooses a bid

`strategy.ts` exports a single deterministic `decide(state, params, rng)`
function (params and rng are accepted for engine compatibility and ignored:
no randomness, no network, no imports, no memory between calls). It returns
an integer bid or `null` to pass.

## The idea

Capacity is the scarce resource: 24 units per leg against roughly 90 units
of order demand, and only the winning bid spends capacity. So the strategy
treats hold space as inventory to be sold dear, not filled fast.

1. **Density gate.** Each order's value density is its maximum possible
   profit per capacity unit, `(ceiling - cost) / size`. The strategy bids
   only when density clears a threshold that depends on capacity per
   remaining order (`capacity / ordersLeft`, starting at 24/30 = 0.8):
   - threshold = 2.4 + 9 × scarcity − 1.5 × surplus capacity, where
     scarcity is how far the ratio has fallen below 0.8 and surplus
     capacity how far it sits above it.
   - Early, with a full hold, only rich freight (density ≳ 2.4/unit) is
     worth space. As capacity tightens the bar rises steeply, protecting
     the last units for the richest orders. Late in a leg, when capacity
     would otherwise go to waste, the bar relaxes and even poor orders
     are taken at a small profit.
2. **Margin.** When it bids, it asks a margin per unit of
   2.6 + 3 × scarcity + 0.5 × max(0, density − 2), times size, plus a flat
   1 point, plus 1 more point from Seat B (ties go to Seat A, so from
   Seat B a tied bid loses anyway; the extra point earns more when the
   bid does win and preserves capacity when it doesn't). The margin is
   capped at 3.2 points per unit — above that, bids stop beating
   disciplined per-unit bidders and merely win orders nobody else wanted,
   filling the hold early at the expense of later rich orders.
3. **Validity.** It passes when capacity is insufficient, when the ceiling
   is at or below cost, or when density is under the threshold. The final
   bid is clamped into `(cost, ceiling]`, so it never bids at a loss,
   above the ceiling, or beyond its capacity.

Leg and seat enter through `ordersLeft`, `capacity`, and the Seat B point;
both legs are played identically since capacities reset and seats swap.

## Tuning and benchmark

Parameters were tuned by coordinate-descent simulation against the six
built-in bots (Sprint, Marge, Taktik, Zufall-fix, Anker, Fracht — v1 and
v2 each) on seeds 1–400, optimising duel win rate with worst-matchup and
score-difference terms, then validated untouched on seeds 1001–2000
(1,000 duels per opponent, 12,000 duels total, strategy as bot A so each
duel plays both seats across the two legs):

| Opponent | W | D | L | Win % | Avg diff | Avg score |
|---|---:|---:|---:|---:|---:|---:|
| Sprint v1 | 981 | 1 | 18 | 98.1% | +38.7 | 123.5 |
| Sprint v2 | 966 | 2 | 32 | 96.6% | +43.3 | 113.0 |
| Marge v1 | 985 | 0 | 15 | 98.5% | +99.4 | 138.7 |
| Marge v2 | 952 | 7 | 41 | 95.2% | +48.6 | 133.9 |
| Taktik v1 | 988 | 0 | 12 | 98.8% | +56.4 | 138.6 |
| Taktik v2 | 988 | 2 | 10 | 98.8% | +57.0 | 138.4 |
| Zufall-fix v1 | 1000 | 0 | 0 | 100.0% | +57.3 | 131.0 |
| Zufall-fix v2 | 999 | 0 | 1 | 99.9% | +58.0 | 129.7 |
| Anker v1 | 997 | 1 | 2 | 99.7% | +65.4 | 134.2 |
| Anker v2 | 997 | 1 | 2 | 99.7% | +63.4 | 118.9 |
| Fracht v1 | 948 | 9 | 43 | 94.8% | +22.5 | 119.5 |
| Fracht v2 | 767 | 14 | 219 | 76.7% | +13.3 | 109.0 |
| **Total** | **11568** | **37** | **395** | **96.4%** | **+51.9** | **127.4** |

Fracht v2 (bids cost + 2/unit, passes above ceiling) is the hardest
matchup because it contests exactly the rich orders this strategy waits
for, at a lower margin. An uncapped variant scored higher on average
(~210/duel) by bidding near the ceiling and harvesting orders the
built-ins pass on, but lost most duels to Fracht v1 (37% wins); the
capped version above was chosen for win rate and worst-case robustness
against unknown opponents.

Reproduce: `node --test` runs determinism and validity checks plus a
100-seed-per-opponent benchmark summary (seeds 1001–1100).
