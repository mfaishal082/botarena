/*
 * BotArena engine — pure, deterministic, no DOM, no network.
 * Loads in the browser as window.BotArena (classic script, file:// safe)
 * and in Node via require()/import of this CommonJS file.
 *
 * Rules (sealed-bid delivery orders):
 *  - A duel is exactly 30 delivery orders, played twice: leg 1 and leg 2
 *    with the seats swapped. Capacities reset to 24 at the start of each leg.
 *  - Each order needs 1-5 capacity units and has a price ceiling of 8-28.
 *  - A bot's cost is 3 points per capacity unit.
 *  - On every order both bots see the order size, the price ceiling and
 *    their own remaining capacity, then submit one hidden integer bid or pass.
 *  - A bid is valid only if it is an integer, strictly above cost, at or
 *    below the ceiling, and the bot has enough capacity left.
 *  - The lowest valid bid wins. Equal valid bids go to Seat A (fixed seat
 *    priority). The winner spends the capacity and earns bid - cost.
 *  - Higher total score over both legs wins the duel; equal totals draw.
 */
(function (global) {
  'use strict';

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1;
  var MAX_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;
  var LOG_FORMAT = 'botarena-duel';
  var LOG_VERSION = 1;

  /* ---------------- deterministic randomness ---------------- */

  // FNV-1a over a string, returned as an unsigned 32-bit integer.
  function hashString(str) {
    var h = 0x811c9dc5;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // mulberry32: small, fast, seedable PRNG. Same seed -> same stream.
  function mulberry32(seedInt) {
    var a = seedInt >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(parts) {
    return mulberry32(hashString(parts.join('|')));
  }

  /* ---------------- orders ---------------- */

  function generateOrders(seed) {
    var rng = rngFor(['botarena-orders', seed]);
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      var size = MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1));
      var ceiling = MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1));
      orders.push({ index: i, size: size, ceiling: ceiling, cost: size * COST_PER_UNIT });
    }
    return orders;
  }

  /* ---------------- bots ----------------
   * A bot is a function: decide(state, params, rng) -> integer bid | null (pass)
   * state = { orderIndex, ordersLeft, size, ceiling, cost, capacity, leg, seat }
   *   ordersLeft includes the current order. leg is 1 or 2. seat is 'A' or 'B'.
   * rng is a seeded function returning [0,1); use it instead of Math.random
   * so the duel stays reproducible.
   */

  function clampBid(bid, state) {
    if (bid === null || bid === undefined) return null;
    if (state.capacity < state.size) return null; // cannot carry it: pass
    bid = Math.round(bid);
    if (bid <= state.cost) return null; // never bid at a loss
    if (bid > state.ceiling) bid = state.ceiling;
    if (bid <= state.cost) return null;
    return bid;
  }

  var BOTS = [
    {
      id: 'sprint',
      name: 'Sprint',
      tagline: 'Bids low, wins volume',
      description:
        'Undercuts almost everything and lives on thin margins. Fills its hold early, ' +
        'so it can run dry before the expensive orders arrive.',
      versions: {
        v1: { label: 'v1', note: 'Cost + 3 + size, on orders up to 4 units.', params: { margin: 3, perUnit: 1, maxSize: 4 } },
        v2: { label: 'v2', note: 'Cost + 1 + size, and only small orders (up to 3 units) to save hold space.', params: { margin: 1, perUnit: 1, maxSize: 3 } }
      },
      decide: function (state, params) {
        if (state.size > params.maxSize) return null;
        return clampBid(state.cost + params.margin + params.perUnit * state.size, state);
      }
    },
    {
      id: 'marge',
      name: 'Marge',
      tagline: 'Bids for margin, not volume',
      description:
        'Only takes orders that pay properly. Bids just under the ceiling and lets ' +
        'the cheap freight go to whoever wants it.',
      versions: {
        v1: { label: 'v1', note: 'Bids ceiling - 2, only if profit would be at least 12.', params: { discount: 2, minProfit: 12 } },
        v2: { label: 'v2', note: 'Bids ceiling - 3 and accepts profit from 6, to win more often.', params: { discount: 3, minProfit: 6 } }
      },
      decide: function (state, params) {
        var bid = state.ceiling - params.discount;
        if (bid - state.cost < params.minProfit) return null;
        return clampBid(bid, state);
      }
    },
    {
      id: 'taktik',
      name: 'Taktik',
      tagline: 'Adapts to hold space and orders left',
      description:
        'Prices by scarcity: when capacity is tight relative to the orders remaining ' +
        'it charges more per unit; when space would otherwise go to waste it discounts.',
      versions: {
        v1: { label: 'v1', note: 'Margin per unit from 2 (space to spare) to 5 (space scarce).', params: { scarce: 5, spare: 2 } },
        v2: { label: 'v2', note: 'Sharper spread: 5 when scarce, 1 when spare, and bids harder late.', params: { scarce: 5, spare: 1, latePush: true } }
      },
      decide: function (state, params) {
        // Expected remaining demand if it won a fair share: ~1.5 units/order.
        var fairShareDemand = state.ordersLeft * 1.5;
        var ratio = state.capacity / Math.max(1, fairShareDemand);
        var perUnit;
        if (ratio < 0.55) perUnit = params.scarce;
        else if (ratio < 0.9) perUnit = Math.round((params.scarce + params.spare) / 2) + 1;
        else if (ratio < 1.4) perUnit = params.spare + 1;
        else perUnit = params.spare;
        if (params.latePush && state.ordersLeft <= 5 && state.capacity >= state.size) {
          perUnit = Math.max(1, perUnit - 1);
        }
        return clampBid(state.cost + perUnit * state.size, state);
      }
    },
    {
      id: 'zufall',
      name: 'Zufall-fix',
      tagline: 'Seeded pseudo-random bids',
      description:
        'Rolls a seeded die on every order: sometimes passes, otherwise bids anywhere ' +
        'between cost + 1 and the ceiling. Unpredictable to opponents, perfectly ' +
        'reproducible from the seed.',
      versions: {
        v1: { label: 'v1', note: 'Passes 15% of orders; bid skewed toward the low end.', params: { passRate: 0.15, bias: 0.6 } },
        v2: { label: 'v2', note: 'Passes 5%; bids biased harder toward the low end.', params: { passRate: 0.05, bias: 1.1 } }
      },
      decide: function (state, params, rng) {
        var roll = rng();
        if (roll < params.passRate) return null;
        var lo = state.cost + 4;
        var hi = state.ceiling;
        if (hi < lo) return null;
        var t = rng();
        if (params.bias) t = Math.pow(t, 1 + params.bias); // skew low
        return clampBid(lo + Math.floor(t * (hi - lo + 1)), state);
      }
    },
    {
      id: 'anker',
      name: 'Anker',
      tagline: 'Anchors to a share of the ceiling',
      description:
        'Ignores the opponent and bids a fixed share of whatever the customer will ' +
        'pay. Steady on rich orders, invisible on poor ones.',
      versions: {
        v1: { label: 'v1', note: 'Bids 85% of the ceiling.', params: { share: 0.85 } },
        v2: { label: 'v2', note: 'Bids 68% of the ceiling to undercut other anchors.', params: { share: 0.68 } }
      },
      decide: function (state, params) {
        return clampBid(Math.floor(state.ceiling * params.share), state);
      }
    },
    {
      id: 'fracht',
      name: 'Fracht',
      tagline: 'Profit per unit of hold space',
      description:
        'Judges every order by profit per capacity unit and only loads freight that ' +
        'earns its space. Small rich orders first; bulky cheap ones stay on the dock.',
      versions: {
        v1: { label: 'v1', note: 'Needs 3 profit per unit; bids cost + 3 per unit.', params: { perUnit: 3 } },
        v2: { label: 'v2', note: 'Needs 2 profit per unit; bids cost + 2 per unit.', params: { perUnit: 2 } }
      },
      decide: function (state, params) {
        var bid = Math.ceil(state.cost + params.perUnit * state.size);
        if (bid > state.ceiling) return null; // cannot earn its space here
        return clampBid(bid, state);
      }
    }
  ];

  function getBot(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  // Accepts 'sprint', 'sprint@v2', {id, version} or a custom bot object
  // {id, name, version?, decide(state, rng)} for developer-page experiments.
  function resolveBot(spec) {
    if (spec && typeof spec === 'object' && typeof spec.decide === 'function' && !getBot(spec.id)) {
      return {
        id: spec.id || 'custom',
        name: spec.name || spec.id || 'Custom bot',
        version: spec.version || 'custom',
        decide: function (state, rng) { return spec.decide(state, rng); }
      };
    }
    var id = spec;
    var version = 'v1';
    if (spec && typeof spec === 'object') {
      id = spec.id;
      version = spec.version || 'v1';
    } else if (typeof spec === 'string' && spec.indexOf('@') !== -1) {
      var parts = spec.split('@');
      id = parts[0];
      version = parts[1] || 'v1';
    }
    var bot = getBot(id);
    if (!bot) throw new Error('Unknown bot: ' + id);
    if (!bot.versions[version]) throw new Error('Unknown version ' + version + ' for bot ' + id);
    var params = bot.versions[version].params;
    return {
      id: bot.id,
      name: bot.name,
      version: version,
      decide: function (state, rng) { return bot.decide(state, params, rng); }
    };
  }

  /* ---------------- bid validation ---------------- */

  var REASONS = {
    pass: 'Passed',
    'not-integer': 'Not an integer bid',
    'insufficient-capacity': 'Not enough capacity left',
    'at-or-below-cost': 'At or below cost',
    'above-ceiling': 'Above the price ceiling'
  };

  function validateBid(bid, order, capacity) {
    if (bid === null || bid === undefined || bid === 'pass') {
      return { bid: null, valid: false, reason: 'pass', reasonText: REASONS.pass };
    }
    if (typeof bid !== 'number' || !isFinite(bid) || Math.floor(bid) !== bid) {
      return { bid: bid, valid: false, reason: 'not-integer', reasonText: REASONS['not-integer'] };
    }
    if (capacity < order.size) {
      return { bid: bid, valid: false, reason: 'insufficient-capacity', reasonText: REASONS['insufficient-capacity'] };
    }
    if (bid <= order.cost) {
      return { bid: bid, valid: false, reason: 'at-or-below-cost', reasonText: REASONS['at-or-below-cost'] };
    }
    if (bid > order.ceiling) {
      return { bid: bid, valid: false, reason: 'above-ceiling', reasonText: REASONS['above-ceiling'] };
    }
    return { bid: bid, valid: true, reason: 'ok', reasonText: 'Valid bid' };
  }

  /* ---------------- running a duel ---------------- */

  function runLeg(orders, seatA, seatB, seed, leg) {
    var capacity = { A: START_CAPACITY, B: START_CAPACITY };
    var score = { A: 0, B: 0 };
    var rngs = {
      A: rngFor(['botarena-bot', seed, seatA.id, seatA.version, leg]),
      B: rngFor(['botarena-bot', seed, seatB.id, seatB.version, leg])
    };
    var bots = { A: seatA, B: seatB };
    var entries = [];

    orders.forEach(function (order, i) {
      var checked = {};
      ['A', 'B'].forEach(function (seat) {
        var state = {
          orderIndex: i,
          ordersLeft: ORDERS_PER_LEG - i,
          size: order.size,
          ceiling: order.ceiling,
          cost: order.cost,
          capacity: capacity[seat],
          leg: leg,
          seat: seat
        };
        var raw = bots[seat].decide(state, rngs[seat]);
        checked[seat] = validateBid(raw, order, capacity[seat]);
      });

      var winner = null;
      var outcome;
      var a = checked.A;
      var b = checked.B;
      if (a.valid && b.valid) {
        if (a.bid < b.bid) { winner = 'A'; outcome = 'lower-bid'; }
        else if (b.bid < a.bid) { winner = 'B'; outcome = 'lower-bid'; }
        else { winner = 'A'; outcome = 'tie-seat-a'; }
      } else if (a.valid) { winner = 'A'; outcome = 'only-valid'; }
      else if (b.valid) { winner = 'B'; outcome = 'only-valid'; }
      else { outcome = 'no-valid-bids'; }

      var profit = 0;
      if (winner) {
        profit = checked[winner].bid - order.cost;
        capacity[winner] -= order.size;
        score[winner] += profit;
      }

      entries.push({
        leg: leg,
        index: i,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        bids: { A: checked.A, B: checked.B },
        winnerSeat: winner,
        outcome: outcome,
        explanation: explain(outcome, checked, winner, bots),
        profit: profit,
        capacityAfter: { A: capacity.A, B: capacity.B },
        scoreAfter: { A: score.A, B: score.B }
      });
    });

    return { leg: leg, seatA: seatA.id, seatB: seatB.id, entries: entries, score: score, capacityLeft: capacity };
  }

  function explain(outcome, checked, winner, bots) {
    function side(seat) {
      var c = checked[seat];
      var name = bots[seat].name + ' (Seat ' + seat + ')';
      if (c.reason === 'pass') return name + ' passed';
      if (!c.valid) return name + ' bid ' + c.bid + ', invalid: ' + c.reasonText.toLowerCase();
      return name + ' bid ' + c.bid;
    }
    var both = side('A') + '; ' + side('B') + '.';
    if (outcome === 'lower-bid') return both + ' Lowest valid bid wins, so ' + bots[winner].name + ' takes the order.';
    if (outcome === 'tie-seat-a') return both + ' Equal bids: fixed seat priority gives the order to Seat A.';
    if (outcome === 'only-valid') return both + ' Only one valid bid, so ' + bots[winner].name + ' takes the order.';
    return both + ' No valid bids: the order goes unfilled and nobody scores.';
  }

  function canonical(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonical(value[k]); }).join(',') + '}';
  }

  // cyrb53-style double hash -> 13-14 hex chars; we show the first 10.
  function logHash(log) {
    var copy = {};
    Object.keys(log).forEach(function (k) { if (k !== 'hash') copy[k] = log[k]; });
    var str = canonical(copy);
    var h1 = 0xdeadbeef ^ 0;
    var h2 = 0x41c6ce57 ^ 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var hex = (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
    return hex.slice(0, 10);
  }

  // Numeric seeds are the same seed whether typed in the UI ("42") or
  // passed from Node (42); normalize so the log and hash agree.
  function normalizeSeed(seed) {
    if (typeof seed === 'string' && /^-?\d+$/.test(seed.trim())) return Number(seed.trim());
    return seed;
  }

  function runDuel(options) {
    var seed = normalizeSeed(options.seed);
    var botA = resolveBot(options.botA);
    var botB = resolveBot(options.botB);
    var orders = generateOrders(seed);
    var leg1 = runLeg(orders, botA, botB, seed, 1); // botA in Seat A
    var leg2 = runLeg(orders, botB, botA, seed, 2); // seats swapped
    var totalA = leg1.score.A + leg2.score.B;
    var totalB = leg1.score.B + leg2.score.A;
    var log = {
      format: LOG_FORMAT,
      version: LOG_VERSION,
      seed: seed,
      bots: {
        A: { id: botA.id, name: botA.name, version: botA.version },
        B: { id: botB.id, name: botB.name, version: botB.version }
      },
      rules: {
        ordersPerLeg: ORDERS_PER_LEG,
        legs: 2,
        seatsSwappedInLeg2: true,
        startCapacityPerLeg: START_CAPACITY,
        costPerUnit: COST_PER_UNIT,
        tieBreak: 'Seat A'
      },
      orders: orders,
      legs: [leg1, leg2],
      totals: { A: totalA, B: totalB },
      winner: totalA === totalB ? 'draw' : totalA > totalB ? 'A' : 'B'
    };
    log.hash = logHash(log);
    return log;
  }

  function allEntries(log) {
    return log.legs[0].entries.concat(log.legs[1].entries);
  }

  // Which bot identity ('A' = first bot, 'B' = second bot) won an entry?
  function entryWinnerBot(log, entry) {
    if (!entry.winnerSeat) return null;
    if (entry.leg === 1) return entry.winnerSeat;
    return entry.winnerSeat === 'A' ? 'B' : 'A';
  }

  /* ---------------- export / import ---------------- */

  function exportLog(log) {
    return JSON.stringify(log, null, 2);
  }

  function importLog(text) {
    var log;
    try {
      log = typeof text === 'string' ? JSON.parse(text) : text;
    } catch (e) {
      throw new Error('Not valid JSON: ' + e.message);
    }
    if (!log || typeof log !== 'object') throw new Error('Duel log must be a JSON object.');
    if (log.format !== LOG_FORMAT) throw new Error('Expected format "' + LOG_FORMAT + '", got "' + log.format + '".');
    if (log.version !== LOG_VERSION) throw new Error('Unsupported duel log version: ' + log.version);
    if (log.seed === undefined || log.seed === null) throw new Error('Duel log is missing its seed.');
    if (!log.bots || !log.bots.A || !log.bots.B) throw new Error('Duel log is missing its bots.');
    if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_LEG) {
      throw new Error('Duel log must contain exactly ' + ORDERS_PER_LEG + ' orders.');
    }
    if (!Array.isArray(log.legs) || log.legs.length !== 2) throw new Error('Duel log must contain exactly 2 legs.');
    log.legs.forEach(function (leg, i) {
      if (!leg || !Array.isArray(leg.entries) || leg.entries.length !== ORDERS_PER_LEG) {
        throw new Error('Leg ' + (i + 1) + ' must contain exactly ' + ORDERS_PER_LEG + ' entries.');
      }
    });
    if (!log.totals || typeof log.totals.A !== 'number' || typeof log.totals.B !== 'number') {
      throw new Error('Duel log is missing numeric totals.');
    }
    if (log.hash && log.hash !== logHash(log)) {
      throw new Error('Hash mismatch: this log does not match its recorded hash (it may have been edited).');
    }
    // Strongest check: if both bots are known built-ins, re-run the duel from
    // the seed and require an identical result.
    if (getBot(log.bots.A.id) && getBot(log.bots.B.id)) {
      var rerun = runDuel({
        seed: log.seed,
        botA: { id: log.bots.A.id, version: log.bots.A.version },
        botB: { id: log.bots.B.id, version: log.bots.B.version }
      });
      if (rerun.hash !== logHash(log)) {
        throw new Error('Replay check failed: re-running this seed and these bots gives a different duel.');
      }
    }
    log.hash = logHash(log);
    return log;
  }

  /* ---------------- leaderboard ---------------- */

  function leaderboard(options) {
    var seed = normalizeSeed(options.seed);
    var version = options.version || 'v1';
    var ids = BOTS.map(function (b) { return b.id; });
    var table = {};
    ids.forEach(function (id) {
      table[id] = {
        id: id, name: getBot(id).name, version: version,
        played: 0, wins: 0, draws: 0, losses: 0,
        points: 0, totalScore: 0, totalAgainst: 0, averageScore: 0, difference: 0
      };
    });
    var duels = [];
    for (var i = 0; i < ids.length; i++) {
      for (var j = i + 1; j < ids.length; j++) {
        // Each pair meets in both seat orders; each duel itself swaps seats
        // between legs, so Seat A priority is tested from both sides.
        [[ids[i], ids[j]], [ids[j], ids[i]]].forEach(function (pair) {
          var duelSeed = seed + ':' + pair[0] + '-vs-' + pair[1];
          var log = runDuel({
            seed: duelSeed,
            botA: { id: pair[0], version: version },
            botB: { id: pair[1], version: version }
          });
          duels.push({
            seed: duelSeed, botA: pair[0], botB: pair[1],
            totalA: log.totals.A, totalB: log.totals.B, winner: log.winner, hash: log.hash
          });
          var rowA = table[pair[0]];
          var rowB = table[pair[1]];
          rowA.played++; rowB.played++;
          rowA.totalScore += log.totals.A; rowA.totalAgainst += log.totals.B;
          rowB.totalScore += log.totals.B; rowB.totalAgainst += log.totals.A;
          if (log.winner === 'A') { rowA.wins++; rowB.losses++; rowA.points += 3; }
          else if (log.winner === 'B') { rowB.wins++; rowA.losses++; rowB.points += 3; }
          else { rowA.draws++; rowB.draws++; rowA.points += 1; rowB.points += 1; }
        });
      }
    }
    var rows = ids.map(function (id) {
      var r = table[id];
      r.averageScore = r.played ? r.totalScore / r.played : 0;
      r.difference = r.totalScore - r.totalAgainst;
      return r;
    });
    rows.sort(function (x, y) {
      return y.points - x.points || y.difference - x.difference || y.averageScore - x.averageScore || x.name.localeCompare(y.name);
    });
    rows.forEach(function (r, idx) { r.rank = idx + 1; });
    return { seed: seed, version: version, rows: rows, duels: duels };
  }

  /* ---------------- version comparison ---------------- */

  function focalProfit(log, entry) {
    // Focal bot is bots.A in both runs.
    return entryWinnerBot(log, entry) === 'A' ? entry.profit : 0;
  }

  function versionComparison(options) {
    var botId = options.botId;
    var opponents = options.opponents;
    var seeds = options.seeds;
    if (!getBot(botId)) throw new Error('Unknown bot: ' + botId);
    if (!Array.isArray(opponents) || opponents.length !== 3) {
      throw new Error('Version comparison needs exactly 3 opponents.');
    }
    if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('Version comparison needs at least one seed.');

    var matches = [];
    var changedOrders = [];
    var totals = {
      v1: { score: 0, against: 0, wins: 0, draws: 0, losses: 0 },
      v2: { score: 0, against: 0, wins: 0, draws: 0, losses: 0 }
    };

    opponents.forEach(function (oppId) {
      seeds.forEach(function (seed) {
        var runs = {};
        ['v1', 'v2'].forEach(function (version) {
          var log = runDuel({
            seed: seed,
            botA: { id: botId, version: version },
            botB: { id: oppId, version: 'v1' }
          });
          runs[version] = log;
          var t = totals[version];
          t.score += log.totals.A;
          t.against += log.totals.B;
          if (log.winner === 'A') t.wins++;
          else if (log.winner === 'B') t.losses++;
          else t.draws++;
        });
        matches.push({
          opponent: oppId,
          opponentName: getBot(oppId).name,
          seed: seed,
          v1: { score: runs.v1.totals.A, against: runs.v1.totals.B, winner: runs.v1.winner, hash: runs.v1.hash },
          v2: { score: runs.v2.totals.A, against: runs.v2.totals.B, winner: runs.v2.winner, hash: runs.v2.hash },
          scoreDifference: runs.v2.totals.A - runs.v1.totals.A
        });
        var e1 = allEntries(runs.v1);
        var e2 = allEntries(runs.v2);
        for (var k = 0; k < e1.length; k++) {
          var w1 = entryWinnerBot(runs.v1, e1[k]);
          var w2 = entryWinnerBot(runs.v2, e2[k]);
          var p1 = focalProfit(runs.v1, e1[k]);
          var p2 = focalProfit(runs.v2, e2[k]);
          if (w1 !== w2 || p1 !== p2) {
            changedOrders.push({
              opponent: oppId,
              opponentName: getBot(oppId).name,
              seed: seed,
              leg: e1[k].leg,
              index: e1[k].index,
              size: e1[k].size,
              ceiling: e1[k].ceiling,
              v1: { winner: w1, profit: p1 },
              v2: { winner: w2, profit: p2 }
            });
          }
        }
      });
    });

    return {
      botId: botId,
      botName: getBot(botId).name,
      opponents: opponents.slice(),
      seeds: seeds.slice(),
      totals: totals,
      scoreDifference: totals.v2.score - totals.v1.score,
      matches: matches,
      changedOrders: changedOrders
    };
  }

  var api = {
    ORDERS_PER_LEG: ORDERS_PER_LEG,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS,
    getBot: getBot,
    resolveBot: resolveBot,
    generateOrders: generateOrders,
    validateBid: validateBid,
    runDuel: runDuel,
    allEntries: allEntries,
    entryWinnerBot: entryWinnerBot,
    exportLog: exportLog,
    importLog: importLog,
    logHash: logHash,
    leaderboard: leaderboard,
    versionComparison: versionComparison,
    hashString: hashString,
    normalizeSeed: normalizeSeed,
    mulberry32: mulberry32
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.BotArena = api;
})(typeof window !== 'undefined' ? window : globalThis);
