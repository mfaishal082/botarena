import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../game/engine.js');
const { decide, strategy } = await import('../strategy.ts');

function state(overrides = {}) {
  return {
    orderIndex: 0,
    ordersLeft: 30,
    size: 2,
    ceiling: 20,
    cost: 6,
    capacity: 24,
    leg: 1,
    seat: 'A',
    ...overrides
  };
}

test('strategy: deterministic — same state, same bid, params/rng ignored', () => {
  const rng = E.mulberry32(12345);
  for (let i = 0; i < 200; i++) {
    const s = state({
      orderIndex: i % 30,
      ordersLeft: 30 - (i % 30),
      size: 1 + (i % 5),
      ceiling: 8 + (i % 21),
      cost: 3 * (1 + (i % 5)),
      capacity: i % 25,
      leg: (i % 2) + 1,
      seat: i % 2 ? 'B' : 'A'
    });
    const first = decide(s);
    assert.equal(decide(s), first);
    assert.equal(decide(s, { anything: true }, rng), first);
    assert.equal(strategy.decide(s, rng), first);
  }
});

test('strategy: never bids invalidly across random states', () => {
  const rng = E.mulberry32(987654321);
  let bids = 0;
  let passes = 0;
  for (let i = 0; i < 20000; i++) {
    const size = 1 + Math.floor(rng() * 5);
    const s = state({
      orderIndex: Math.floor(rng() * 30),
      ordersLeft: 1 + Math.floor(rng() * 30),
      size,
      ceiling: 8 + Math.floor(rng() * 21),
      cost: size * 3,
      capacity: Math.floor(rng() * 25),
      leg: rng() < 0.5 ? 1 : 2,
      seat: rng() < 0.5 ? 'A' : 'B'
    });
    const bid = decide(s);
    if (bid === null) {
      passes++;
      continue;
    }
    bids++;
    assert.ok(Number.isInteger(bid), `integer bid, got ${bid}`);
    assert.ok(bid > s.cost, `bid ${bid} above cost ${s.cost}`);
    assert.ok(bid <= s.ceiling, `bid ${bid} at/below ceiling ${s.ceiling}`);
    assert.ok(s.capacity >= s.size, 'enough capacity');
    const checked = E.validateBid(bid, s, s.capacity);
    assert.equal(checked.valid, true, `engine accepts bid: ${checked.reasonText}`);
  }
  assert.ok(bids > 0 && passes > 0, `both bids (${bids}) and passes (${passes}) occur`);
});

test('strategy: passes when it cannot profit or cannot carry', () => {
  // Ceiling at/below cost: no profitable valid bid exists.
  assert.equal(decide(state({ size: 5, cost: 15, ceiling: 15 })), null);
  assert.equal(decide(state({ size: 5, cost: 15, ceiling: 8 })), null);
  // Not enough capacity left.
  assert.equal(decide(state({ size: 3, cost: 9, ceiling: 28, capacity: 2 })), null);
  assert.equal(decide(state({ capacity: 0 })), null);
  // Poor density early with a full hold: hold space is worth more later.
  assert.equal(decide(state({ size: 5, cost: 15, ceiling: 20 })), null);
  // The same poor order late, when capacity would waste, is taken.
  const late = decide(state({ size: 5, cost: 15, ceiling: 20, ordersLeft: 2, orderIndex: 28 }));
  assert.ok(late !== null && late > 15 && late <= 20, `late bid ${late}`);
});

test('strategy: benchmark vs built-in bots (seeds 1001-1100)', () => {
  const lines = [];
  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const bot of E.BOTS) {
    for (const version of ['v1', 'v2']) {
      let w = 0;
      let d = 0;
      let l = 0;
      for (let seed = 1001; seed <= 1100; seed++) {
        const log = E.runDuel({ seed, botA: strategy, botB: `${bot.id}@${version}` });
        if (log.winner === 'A') w++;
        else if (log.winner === 'B') l++;
        else d++;
      }
      wins += w;
      draws += d;
      losses += l;
      lines.push(`${bot.name} ${version}: ${w}W ${d}D ${l}L`);
      assert.ok(w >= 65, `${bot.name} ${version}: only ${w}/100 wins`);
    }
  }
  const games = wins + draws + losses;
  console.log(
    `strategy benchmark seeds 1001-1100: ${wins}W ${draws}D ${losses}L ` +
      `(${(100 * wins / games).toFixed(1)}% wins)\n  ` + lines.join('\n  ')
  );
  assert.ok(wins / games > 0.9, `overall win rate ${wins}/${games}`);
});
