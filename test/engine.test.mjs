import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../game/engine.js');

test('orders: exactly 30, sizes 1-5, ceilings 8-28, cost = size * 3', () => {
  const orders = E.generateOrders(42);
  assert.equal(orders.length, 30);
  for (const order of orders) {
    assert.ok(order.size >= 1 && order.size <= 5, `size ${order.size}`);
    assert.ok(order.ceiling >= 8 && order.ceiling <= 28, `ceiling ${order.ceiling}`);
    assert.equal(order.cost, order.size * 3);
  }
});

test('determinism: same seed and bots give the identical log and hash', () => {
  const a = E.runDuel({ seed: 42, botA: 'sprint@v1', botB: 'zufall@v2' });
  const b = E.runDuel({ seed: 42, botA: 'sprint@v1', botB: 'zufall@v2' });
  assert.deepEqual(a, b);
  assert.equal(a.hash, b.hash);
  const c = E.runDuel({ seed: 43, botA: 'sprint@v1', botB: 'zufall@v2' });
  assert.notEqual(c.hash, a.hash);
  // A seed typed in the UI ("42") is the same seed as numeric 42.
  const typed = E.runDuel({ seed: '42', botA: 'sprint@v1', botB: 'zufall@v2' });
  assert.deepEqual(typed, a);
});

test('duel shape: 30 orders x 2 legs, seats swapped, capacities reset', () => {
  const log = E.runDuel({ seed: 7, botA: 'marge@v1', botB: 'anker@v1' });
  assert.equal(log.legs.length, 2);
  assert.equal(log.legs[0].entries.length, 30);
  assert.equal(log.legs[1].entries.length, 30);
  assert.equal(log.legs[0].seatA, 'marge');
  assert.equal(log.legs[0].seatB, 'anker');
  assert.equal(log.legs[1].seatA, 'anker');
  assert.equal(log.legs[1].seatB, 'marge');
  // Same order sequence in both legs.
  for (let i = 0; i < 30; i++) {
    assert.equal(log.legs[1].entries[i].size, log.legs[0].entries[i].size);
    assert.equal(log.legs[1].entries[i].ceiling, log.legs[0].entries[i].ceiling);
  }
  // Capacity at leg 2 start is a fresh 24: first entry can drop it by at most its size.
  const first = log.legs[1].entries[0];
  assert.ok(first.capacityAfter.A >= 24 - first.size);
  assert.ok(first.capacityAfter.B >= 24 - first.size);
});

test('capacity never goes negative and scores only grow', () => {
  for (const seed of [1, 2, 3, 42, 2026]) {
    for (const bot of E.BOTS) {
      const log = E.runDuel({ seed, botA: bot.id + '@v2', botB: 'taktik@v1' });
      for (const entry of E.allEntries(log)) {
        assert.ok(entry.capacityAfter.A >= 0 && entry.capacityAfter.B >= 0);
        assert.ok(entry.scoreAfter.A >= 0 && entry.scoreAfter.B >= 0);
      }
    }
  }
});

test('invalid bids are rejected with reasons', () => {
  const order = { size: 2, ceiling: 20, cost: 6 };
  assert.equal(E.validateBid(null, order, 24).reason, 'pass');
  assert.equal(E.validateBid(10.5, order, 24).reason, 'not-integer');
  assert.equal(E.validateBid('10', order, 24).reason, 'not-integer');
  assert.equal(E.validateBid(6, order, 24).reason, 'at-or-below-cost');
  assert.equal(E.validateBid(5, order, 24).reason, 'at-or-below-cost');
  assert.equal(E.validateBid(21, order, 24).reason, 'above-ceiling');
  assert.equal(E.validateBid(10, order, 1).reason, 'insufficient-capacity');
  const ok = E.validateBid(20, order, 24);
  assert.equal(ok.valid, true);
  assert.equal(E.validateBid(7, order, 24).valid, true);
});

test('tie goes to Seat A; scoring is bid minus cost', () => {
  const twin = (id) => ({ id, name: id, decide: (state) => state.cost + 5 <= state.ceiling ? state.cost + 5 : null });
  const log = E.runDuel({ seed: 42, botA: twin('twin-a'), botB: twin('twin-b') });
  let ties = 0;
  for (const entry of E.allEntries(log)) {
    if (entry.outcome === 'tie-seat-a') {
      ties++;
      assert.equal(entry.winnerSeat, 'A');
      assert.equal(entry.profit, entry.bids.A.bid - entry.cost);
      assert.equal(entry.profit, 5);
    }
  }
  assert.ok(ties > 0, 'expected at least one tied order');
  // Seat A priority in both legs means each bot gets the tie advantage once,
  // so identical twins finish level.
  assert.equal(log.totals.A, log.totals.B);
  assert.equal(log.winner, 'draw');
});

test('seat-swap totals add leg 1 and leg 2 for each bot identity', () => {
  const log = E.runDuel({ seed: 99, botA: 'fracht@v1', botB: 'sprint@v2' });
  assert.equal(log.totals.A, log.legs[0].score.A + log.legs[1].score.B);
  assert.equal(log.totals.B, log.legs[0].score.B + log.legs[1].score.A);
  const expectedWinner = log.totals.A === log.totals.B ? 'draw' : log.totals.A > log.totals.B ? 'A' : 'B';
  assert.equal(log.winner, expectedWinner);
});

test('export/import roundtrip preserves the duel exactly', () => {
  const log = E.runDuel({ seed: 'harbour-9', botA: 'anker@v2', botB: 'zufall@v1' });
  const imported = E.importLog(E.exportLog(log));
  assert.deepEqual(imported, log);
});

test('import rejects tampered, malformed and wrong-format logs', () => {
  const log = E.runDuel({ seed: 42, botA: 'sprint@v1', botB: 'taktik@v1' });
  const tampered = JSON.parse(E.exportLog(log));
  tampered.totals.A += 100;
  assert.throws(() => E.importLog(JSON.stringify(tampered)), /Hash mismatch|Replay check/);
  assert.throws(() => E.importLog('not json'), /Not valid JSON/);
  assert.throws(() => E.importLog('{"format":"other"}'), /Expected format/);
  const short = JSON.parse(E.exportLog(log));
  short.orders = short.orders.slice(0, 29);
  assert.throws(() => E.importLog(JSON.stringify(short)), /exactly 30 orders/);
});

test('hash is stable and sensitive to any change', () => {
  const log = E.runDuel({ seed: 42, botA: 'marge@v2', botB: 'fracht@v2' });
  assert.equal(E.logHash(log), log.hash);
  const changed = JSON.parse(E.exportLog(log));
  changed.legs[0].entries[0].profit += 1;
  assert.notEqual(E.logHash(changed), log.hash);
});

test('all six built-in bots have v1 and v2 and only bid validly or pass', () => {
  assert.equal(E.BOTS.length, 6);
  for (const bot of E.BOTS) {
    assert.ok(bot.versions.v1 && bot.versions.v2, bot.id);
    for (const version of ['v1', 'v2']) {
      const log = E.runDuel({ seed: 123, botA: { id: bot.id, version }, botB: 'anker@v1' });
      for (const entry of E.allEntries(log)) {
        for (const seat of ['A', 'B']) {
          const check = entry.bids[seat];
          assert.ok(check.valid || check.reason === 'pass',
            `${bot.id} ${version} produced ${check.reason} bid ${check.bid}`);
        }
      }
    }
  }
});

test('leaderboard: 30 duels, points 3/1/0, averages and ranks add up', () => {
  const result = E.leaderboard({ seed: 42, version: 'v1' });
  assert.equal(result.duels.length, 30);
  assert.equal(result.rows.length, 6);
  for (const row of result.rows) {
    assert.equal(row.played, 10);
    assert.equal(row.wins + row.draws + row.losses, 10);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.totalScore / 10) < 1e-9);
  }
  const totalPoints = result.rows.reduce((sum, r) => sum + r.points, 0);
  const decisive = result.duels.filter((d) => d.winner !== 'draw').length;
  const drawn = result.duels.length - decisive;
  assert.equal(totalPoints, decisive * 3 + drawn * 2);
  for (let i = 1; i < result.rows.length; i++) {
    assert.ok(result.rows[i - 1].points >= result.rows[i].points);
  }
  // Deterministic: same seed, same table.
  assert.deepEqual(E.leaderboard({ seed: 42, version: 'v1' }).rows, result.rows);
});

test('version comparison: same opponents and seeds, changed orders listed', () => {
  const result = E.versionComparison({
    botId: 'taktik',
    opponents: ['marge', 'fracht', 'anker'],
    seeds: [42, 43, 44]
  });
  assert.equal(result.matches.length, 9);
  assert.equal(result.scoreDifference, result.totals.v2.score - result.totals.v1.score);
  for (const match of result.matches) {
    assert.equal(match.scoreDifference, match.v2.score - match.v1.score);
  }
  for (const changed of result.changedOrders) {
    assert.ok(changed.winner === undefined); // shape guard: winner lives under v1/v2
    assert.ok(changed.v1.winner !== changed.v2.winner || changed.v1.profit !== changed.v2.profit);
    assert.ok(changed.leg === 1 || changed.leg === 2);
    assert.ok(changed.index >= 0 && changed.index < 30);
  }
  assert.throws(
    () => E.versionComparison({ botId: 'taktik', opponents: ['marge'], seeds: [1] }),
    /exactly 3 opponents/
  );
});
