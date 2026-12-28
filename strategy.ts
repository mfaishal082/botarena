/*
 * Deterministic BotArena bidding strategy.
 *
 * Self-contained: no imports, no randomness, no network, no state between
 * calls. The same visible state always produces the same bid (or pass),
 * so a duel using this strategy is exactly reproducible from its seed.
 *
 * Rules it plays under (sealed-bid delivery duel):
 *  - 30 orders per leg, two legs with seats swapped, capacity 24 per leg.
 *  - Order size 1-5 units, price ceiling 8-28, cost 3 points per unit.
 *  - A valid bid is an integer strictly above cost, at or below the
 *    ceiling, with enough capacity left. Lowest valid bid wins the order;
 *    equal bids go to Seat A. The winner spends the capacity and earns
 *    bid - cost.
 *
 * How it chooses a bid (see STRATEGY.md for benchmarks):
 *  1. Value density first. An order's density is its maximum possible
 *     profit per capacity unit, (ceiling - cost) / size. Capacity is the
 *     scarce resource (24 units against ~90 units of demand per leg), so
 *     the strategy only bids when density clears a threshold. The
 *     threshold rises steeply as capacity per remaining order falls
 *     (protect the hold for richer freight) and relaxes when capacity
 *     would otherwise go to waste late in the leg.
 *  2. Margin second. It asks a margin per unit that grows with capacity
 *     scarcity and with the order's density, plus a flat point, plus one
 *     extra point from Seat B (where ties are lost anyway, so a winning
 *     bid may as well earn more / preserve capacity by losing cheap ties
 *     it cannot win). The margin is capped at 3.2 points per unit: above
 *     that, bids stop beating disciplined per-unit bidders and only win
 *     orders nobody else wanted, at the cost of filling the hold early.
 *  3. It never bids invalidly: insufficient capacity, a ceiling at or
 *     below cost, or density below threshold all return null (pass), and
 *     the final bid is clamped into (cost, ceiling].
 *
 * Parameters were tuned by simulation against the six built-in bots
 * (Sprint, Marge, Taktik, Zufall-fix, Anker, Fracht, v1 and v2) over
 * seeds 1-400, then validated untouched on seeds 1001-2000:
 * 96.4% duel wins, worst matchup 76.7% (Fracht v2). See STRATEGY.md.
 */

export type StrategyState = {
  orderIndex: number; // 0-29 within the leg
  ordersLeft: number; // includes the current order (30 down to 1)
  size: number; // capacity units this order needs (1-5)
  ceiling: number; // maximum acceptable bid (8-28)
  cost: number; // 3 * size
  capacity: number; // own remaining capacity this leg (starts at 24)
  leg: number; // 1 or 2
  seat: string; // 'A' (wins ties) or 'B'
};

/* Tuned constants (see header). */
const DENSITY_FLOOR = 2.4; // min max-profit per unit at the starting ratio
const DENSITY_SCARCITY_SLOPE = 9; // threshold rise as capacity tightens
const DENSITY_SURPLUS_RELAX = 1.5; // threshold fall when capacity would waste
const MARGIN_PER_UNIT = 2.6; // base asked profit per capacity unit
const MARGIN_SCARCITY_SLOPE = 3; // extra margin per unit when capacity tight
const MARGIN_DENSITY_BONUS = 0.5; // shade up on richer orders
const MARGIN_FLAT = 1; // flat points added to every bid's margin
const MARGIN_SEAT_B = 1; // extra point from Seat B (ties are lost there)
const MARGIN_CAP_PER_UNIT = 3.2; // never ask more than this per unit
const START_RATIO = 0.8; // starting capacity per order: 24 / 30

/**
 * Decide one order. Compatible with the engine's bot interface:
 * decide(state, params, rng) -> integer bid | null. Params and rng are
 * accepted for compatibility and deliberately ignored (determinism).
 */
export function decide(
  state: StrategyState,
  _params?: unknown,
  _rng?: () => number
): number | null {
  const size: number = state.size;
  const ceiling: number = state.ceiling;
  const cost: number = state.cost;

  // Hard validity guards: never bid what cannot be carried or paid for.
  if (!Number.isFinite(size) || size <= 0) return null;
  if (state.capacity < size) return null;
  const surplus: number = ceiling - cost; // most profit this order can pay
  if (surplus <= 0) return null;

  const ordersLeft: number = Math.max(1, state.ordersLeft);
  const ratio: number = state.capacity / ordersLeft; // capacity per order left
  const scarcity: number = Math.max(0, START_RATIO - ratio);
  const surplusCapacity: number = Math.max(0, ratio - START_RATIO);

  // 1. Density gate: only spend scarce hold space on rich-enough freight.
  const density: number = surplus / size;
  const densityThreshold: number =
    DENSITY_FLOOR +
    DENSITY_SCARCITY_SLOPE * scarcity -
    DENSITY_SURPLUS_RELAX * surplusCapacity;
  if (density < densityThreshold) return null;

  // 2. Margin: per-unit ask rising with scarcity and order richness.
  const marginPerUnit: number =
    MARGIN_PER_UNIT +
    MARGIN_SCARCITY_SLOPE * scarcity +
    MARGIN_DENSITY_BONUS * Math.max(0, density - 2);
  let margin: number = Math.round(marginPerUnit * size + MARGIN_FLAT);
  if (state.seat === 'B') margin += MARGIN_SEAT_B;

  // 3. Cap the ask, then clamp into the valid range (cost, ceiling].
  margin = Math.min(margin, Math.floor(MARGIN_CAP_PER_UNIT * size));
  margin = Math.max(1, Math.min(surplus, margin));
  const bid: number = cost + margin;
  if (bid <= cost || bid > ceiling) return null; // unreachable, belt-and-braces
  return bid;
}

/* Bot object in the shape the engine's resolveBot accepts for custom bots. */
export const strategy: {
  id: string;
  name: string;
  version: string;
  decide: (state: StrategyState, rng?: () => number) => number | null;
} = {
  id: 'strategy',
  name: 'Strategy',
  version: 'v1',
  decide: (state: StrategyState): number | null => decide(state)
};

export default decide;
