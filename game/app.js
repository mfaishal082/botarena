/* BotArena UI. All game logic lives in engine.js; this file only renders
   state and wires controls. Works from file:// with no network. */
(function () {
  'use strict';
  var E = window.BotArena;

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function botName(id) {
    var bot = E.getBot(id);
    return bot ? bot.name : id;
  }
  function fillBotSelect(select, selectedId, shortLabel) {
    select.innerHTML = E.BOTS.map(function (bot) {
      return '<option value="' + esc(bot.id) + '"' + (bot.id === selectedId ? ' selected' : '') + '>' +
        esc(shortLabel ? bot.name : bot.name + ' — ' + bot.tagline) + '</option>';
    }).join('');
  }

  /* ---------- shared rendering pieces ---------- */

  // Seat occupants for an entry: leg 1 A=botA/B=botB, leg 2 swapped.
  function seatBots(log, leg) {
    return leg === 1
      ? { A: log.bots.A, B: log.bots.B }
      : { A: log.bots.B, B: log.bots.A };
  }

  function capacityBar(remaining, side) {
    var cells = '';
    for (var i = 0; i < E.START_CAPACITY; i++) {
      cells += '<i class="' + (i < remaining ? 'full-' + side : '') + '"></i>';
    }
    return '<div class="capacity-bar" aria-hidden="true">' + cells + '</div>';
  }

  function botCard(log, identity, entry, revealed) {
    // identity: 'A' = first bot, 'B' = second bot (stable across legs).
    var bot = log.bots[identity];
    var side = identity.toLowerCase();
    var leg = entry ? entry.leg : 1;
    var seat = leg === 1 ? identity : (identity === 'A' ? 'B' : 'A');
    var score = 0;
    var capacity = E.START_CAPACITY;
    if (entry && revealed) {
      // entry scores are per seat within the leg; add finished leg 1 if in leg 2.
      var legScore = entry.scoreAfter[seat];
      var legCapacity = entry.capacityAfter[seat];
      if (leg === 2) {
        score = log.legs[0].score[identity] + legScore;
      } else {
        score = legScore;
      }
      capacity = legCapacity;
    }
    return '<div class="bot-card side-' + side + '">' +
      '<span class="seat-tag">Seat ' + seat + (leg === 2 ? ' · swapped' : '') + '</span>' +
      '<p class="bot-name">' + esc(bot.name) + ' <span class="num">' + esc(bot.version) + '</span></p>' +
      '<p class="bot-sub">' + esc((E.getBot(bot.id) || {}).tagline || 'Imported bot') + '</p>' +
      '<div class="score-line"><span class="score num">' + score + '</span>' +
      '<span class="score-label">points<br>both legs</span></div>' +
      '<div><div class="capacity-label"><span>Hold space, this leg</span><span class="num">' +
      capacity + ' / ' + E.START_CAPACITY + '</span></div>' + capacityBar(capacity, side) + '</div>' +
      '</div>';
  }

  function paddle(log, entry, seat, revealed) {
    var occupant = seatBots(log, entry.leg)[seat];
    var who = esc(occupant.name) + ' · Seat ' + seat;
    if (!revealed) {
      return '<div class="paddle is-sealed"><span class="paddle-who">' + who + '</span>' +
        '<span class="paddle-bid">?</span><span class="paddle-note">bid sealed</span></div>';
    }
    var check = entry.bids[seat];
    var isWinner = entry.winnerSeat === seat;
    var cls = 'paddle paddle-' + seat.toLowerCase();
    var bidText;
    var note;
    if (check.reason === 'pass') {
      cls += ' is-pass'; bidText = 'Pass'; note = 'no bid submitted';
    } else if (!check.valid) {
      cls += ' is-invalid'; bidText = esc(check.bid); note = 'invalid — ' + esc(check.reasonText.toLowerCase());
    } else {
      bidText = esc(check.bid);
      note = isWinner ? 'earns ' + entry.profit + ' points' : 'valid, but beaten';
    }
    return '<div class="' + cls + '">' +
      (isWinner ? '<span class="winner-stamp">Winner</span>' : '') +
      '<span class="paddle-who">' + who + '</span>' +
      '<span class="paddle-bid num">' + bidText + '</span>' +
      '<span class="paddle-note">' + note + '</span></div>';
  }

  function stageHtml(log, step, mode) {
    // step = entries revealed (arena, 0..60) or current entry number (replay, 1..60).
    var entries = E.allEntries(log);
    var revealedCount = mode === 'arena' ? step : step;
    var currentIndex = Math.min(Math.max(revealedCount - 1, 0), 59);
    var entry = entries[currentIndex];
    var revealed = revealedCount > 0;
    var finished = revealedCount >= 60;
    var leg = entry.leg;
    var occupants = seatBots(log, leg);

    var verdict;
    if (!revealed) {
      verdict = 'Bids are sealed. Press Play or Step forward to reveal order 1.';
    } else if (entry.winnerSeat) {
      verdict = '<strong>' + esc(occupants[entry.winnerSeat].name) + '</strong> takes order ' +
        (entry.index + 1) + ' <span class="profit">+' + entry.profit + ' points</span>';
    } else {
      verdict = 'Order ' + (entry.index + 1) + ' goes unfilled — no valid bids.';
    }

    var finalBanner = '';
    if (finished) {
      if (log.winner === 'draw') {
        finalBanner = '<div class="final-banner">Draw — <span class="num">' + log.totals.A +
          ' : ' + log.totals.B + '</span>. Neither bot out-bid the other over 60 orders.</div>';
      } else {
        finalBanner = '<div class="final-banner">' + esc(log.bots[log.winner].name) +
          ' wins the duel <span class="num">' + log.totals.A + ' : ' + log.totals.B + '</span></div>';
      }
    }

    return '<div class="stage">' +
      '<div class="leg-banner">' +
        '<span class="leg-name">Leg ' + leg + ' of 2</span>' +
        '<span class="seat-map">Seat A: <strong>' + esc(occupants.A.name) + '</strong> · Seat B: <strong>' +
          esc(occupants.B.name) + '</strong>' + (leg === 2 ? ' (seats swapped, capacities reset)' : '') + '</span>' +
        '<span class="duel-meta">Seed <strong>' + esc(log.seed) + '</strong> · Log <strong>#' + esc(log.hash) + '</strong></span>' +
      '</div>' +
      '<div class="duel-grid">' +
        botCard(log, 'A', entry, revealed) +
        '<div class="ticket">' +
          '<p class="ticket-title">Delivery order ' + (entry.index + 1) + ' of 30 · leg ' + leg + '</p>' +
          '<div class="ticket-facts">' +
            '<span>Needs<strong class="num">' + entry.size + '</strong>capacity</span>' +
            '<span class="ceiling">Ceiling<strong class="num">' + entry.ceiling + '</strong>points</span>' +
            '<span>Cost<strong class="num">' + entry.cost + '</strong>points</span>' +
          '</div>' +
          '<div class="paddles">' + paddle(log, entry, 'A', revealed) + paddle(log, entry, 'B', revealed) + '</div>' +
          '<p class="verdict" aria-live="polite">' + verdict + '</p>' +
        '</div>' +
        botCard(log, 'B', entry, revealed) +
      '</div>' + finalBanner +
      '</div>';
  }

  function stripHtml(log, revealedCount, currentIndex) {
    var entries = E.allEntries(log);
    var html = '<div class="strip" aria-label="All 60 orders">';
    [1, 2].forEach(function (leg) {
      html += '<div class="strip-leg"><span class="strip-label">Leg ' + leg + '</span><div class="strip-cells">';
      entries.forEach(function (entry, i) {
        if (entry.leg !== leg) return;
        var winnerBot = E.entryWinnerBot(log, entry);
        var cls = 'strip-cell';
        if (i < revealedCount) cls += winnerBot ? ' won-' + winnerBot.toLowerCase() : ' unfilled';
        else cls += ' future';
        if (i === currentIndex && revealedCount > 0) cls += ' current';
        var label = 'Leg ' + leg + ' order ' + (entry.index + 1) +
          (i < revealedCount
            ? (winnerBot ? ', won by ' + log.bots[winnerBot].name : ', unfilled')
            : ', not yet revealed');
        html += '<button type="button" class="' + cls + '" data-strip-index="' + i +
          '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + (entry.index + 1) + '</button>';
      });
      html += '</div></div>';
    });
    html += '<p class="strip-legend">Order won by:' +
      '<span class="swatch" style="background:var(--red)"></span>' + esc(log.bots.A.name) +
      '<span class="swatch" style="background:var(--teal)"></span>' + esc(log.bots.B.name) +
      '<span class="swatch" style="background:var(--muted-bg)"></span>unfilled</p></div>';
    return html;
  }

  function bidCell(check) {
    if (check.reason === 'pass') return '<span class="tag-none">pass</span>';
    if (!check.valid) return esc(check.bid) + ' <span class="invalid">(' + esc(check.reasonText.toLowerCase()) + ')</span>';
    return '<strong>' + esc(check.bid) + '</strong>';
  }

  function logTableHtml(log, revealedCount, currentIndex, clickable) {
    var entries = E.allEntries(log);
    var rows = entries.map(function (entry, i) {
      var occupants = seatBots(log, entry.leg);
      var winnerBot = E.entryWinnerBot(log, entry);
      var winnerCell = winnerBot
        ? '<span class="tag-' + winnerBot.toLowerCase() + '">' + esc(log.bots[winnerBot].name) + '</span>'
        : '<span class="tag-none">unfilled</span>';
      var cls = (i === currentIndex && revealedCount > 0 ? 'current ' : '') +
        (i >= revealedCount ? 'future ' : '') + (clickable ? 'clickable' : '');
      return '<tr class="' + cls + '"' + (clickable ? ' data-log-index="' + i + '"' : '') + '>' +
        '<td>Leg ' + entry.leg + ' · #' + (entry.index + 1) + '</td>' +
        '<td>' + entry.size + '</td><td>' + entry.ceiling + '</td><td>' + entry.cost + '</td>' +
        '<td>' + bidCell(entry.bids.A) + '</td>' +
        '<td>' + bidCell(entry.bids.B) + '</td>' +
        '<td>' + winnerCell + '</td>' +
        '<td>' + (entry.winnerSeat ? '+' + entry.profit : '0') + '</td>' +
        '<td>' + entry.capacityAfter.A + ' / ' + entry.capacityAfter.B + '</td>' +
        '<td>' + entry.scoreAfter.A + ' : ' + entry.scoreAfter.B + '</td></tr>';
    }).join('');
    var occ1 = seatBots(log, 1);
    return '<div class="table-wrap"><h2>Duel log — seed ' + esc(log.seed) + ' · #' + esc(log.hash) + '</h2>' +
      '<table><thead><tr><th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>' +
      '<th>Seat A bid</th><th>Seat B bid</th><th>Winner</th><th>Profit</th>' +
      '<th>Capacity A/B</th><th>Leg score A:B</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p style="padding:0 16px 12px;color:var(--ink-soft)">Leg 1 seats: A = ' + esc(occ1.A.name) +
      ', B = ' + esc(occ1.B.name) + '. Leg 2 swaps them and resets both capacities to 24. ' +
      'Final totals: ' + esc(log.bots.A.name) + ' ' + log.totals.A + ' — ' + log.totals.B + ' ' +
      esc(log.bots.B.name) + '.</p></div>';
  }

  function updateStamp(log) {
    $('stamp-seed').textContent = log.seed;
    $('stamp-hash').textContent = '#' + log.hash;
  }

  /* ---------- arena ---------- */
  var arena = { log: null, step: 0, timer: null };

  function arenaRender() {
    $('arena-stage').innerHTML = stageHtml(arena.log, arena.step, 'arena');
    $('arena-strip').innerHTML = stripHtml(arena.log, arena.step, arena.step - 1);
    $('arena-log').innerHTML = logTableHtml(arena.log, arena.step, arena.step - 1, false);
    $('arena-progress').textContent = arena.step === 0
      ? 'Ready — 60 orders to reveal'
      : 'Order ' + arena.step + ' of 60 revealed' + (arena.step >= 60 ? ' — duel finished' : '');
    $('arena-back').disabled = arena.step <= 0;
    $('arena-forward').disabled = arena.step >= 60;
    $('arena-play').textContent = arena.timer ? 'Pause' : (arena.step >= 60 ? 'Play again' : 'Play');
    updateStamp(arena.log);
    Array.prototype.forEach.call(document.querySelectorAll('#arena-strip [data-strip-index]'), function (cell) {
      cell.addEventListener('click', function () {
        arenaPause();
        arena.step = Number(cell.getAttribute('data-strip-index')) + 1;
        arenaRender();
      });
    });
  }
  function arenaPause() {
    if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
  }
  function arenaNew(step) {
    arenaPause();
    arena.log = E.runDuel({
      seed: $('arena-seed').value.trim() || '42',
      botA: { id: $('arena-bot-a').value, version: $('arena-ver-a').value },
      botB: { id: $('arena-bot-b').value, version: $('arena-ver-b').value }
    });
    arena.step = step || 0;
    arenaRender();
  }

  /* ---------- replay ---------- */
  var replay = { log: null, step: 1 };

  function replayRender() {
    $('replay-stage').innerHTML = stageHtml(replay.log, replay.step, 'replay');
    var entry = E.allEntries(replay.log)[replay.step - 1];
    $('replay-why').innerHTML = '<div class="why"><strong>Why this order went the way it did —</strong> ' +
      esc(entry.explanation) + '</div>';
    $('replay-log').innerHTML = logTableHtml(replay.log, 60, replay.step - 1, true);
    $('replay-slider').value = replay.step;
    $('replay-progress').textContent = 'Order ' + replay.step + ' of 60 · seed ' +
      replay.log.seed + ' · log #' + replay.log.hash;
    $('replay-prev').disabled = replay.step <= 1;
    $('replay-next').disabled = replay.step >= 60;
    updateStamp(replay.log);
    Array.prototype.forEach.call(document.querySelectorAll('#replay-log [data-log-index]'), function (row) {
      row.addEventListener('click', function () {
        replay.step = Number(row.getAttribute('data-log-index')) + 1;
        replayRender();
      });
    });
  }
  function replayLoad(step) {
    replay.log = E.runDuel({
      seed: $('replay-seed').value.trim() || '42',
      botA: { id: $('replay-bot-a').value, version: $('replay-ver-a').value },
      botB: { id: $('replay-bot-b').value, version: $('replay-ver-b').value }
    });
    replay.step = step || 1;
    replayRender();
  }

  /* ---------- leaderboard ---------- */
  function leaderboardRender() {
    var result = E.leaderboard({
      seed: $('lb-seed').value.trim() || '42',
      version: $('lb-version').value
    });
    var rows = result.rows.map(function (r) {
      return '<tr class="' + (r.rank === 1 ? 'rank-1' : '') + '"><td>' + r.rank + '. ' + esc(r.name) +
        ' <span class="num">' + esc(r.version) + '</span></td>' +
        '<td>' + r.played + '</td><td>' + r.wins + '</td><td>' + r.draws + '</td><td>' + r.losses + '</td>' +
        '<td><strong>' + r.points + '</strong></td>' +
        '<td>' + r.averageScore.toFixed(1) + '</td>' +
        '<td>' + (r.difference > 0 ? '+' : '') + r.difference + '</td></tr>';
    }).join('');
    $('lb-stage').innerHTML =
      '<div class="table-wrap"><h2>Round-robin — seed ' + esc(result.seed) + ', all bots ' + esc(result.version) + '</h2>' +
      '<table><thead><tr><th>Bot</th><th>Played</th><th>Won</th><th>Drawn</th><th>Lost</th>' +
      '<th>League points</th><th>Average score</th><th>Score difference</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<p style="padding:0 16px 12px;color:var(--ink-soft)">15 pairs × both seat orders = 30 duels. ' +
      'Each duel is 30 orders played twice with seats swapped, so Seat A tie priority is tested from both sides. ' +
      'Change the seed and run it again — the table is fully reproducible.</p></div>';
  }

  /* ---------- version comparison ---------- */
  function winnerLabel(logWinner, focalName, opponentName) {
    if (logWinner === 'A') return esc(focalName);
    if (logWinner === 'B') return esc(opponentName);
    return 'draw';
  }
  function versionsRender() {
    var botId = $('vc-bot').value;
    var opponents = [$('vc-opp-1').value, $('vc-opp-2').value, $('vc-opp-3').value];
    var firstSeed = parseInt($('vc-seed').value, 10);
    if (isNaN(firstSeed)) firstSeed = 42;
    var count = Number($('vc-count').value);
    var seeds = [];
    for (var i = 0; i < count; i++) seeds.push(firstSeed + i);
    var result;
    try {
      result = E.versionComparison({ botId: botId, opponents: opponents, seeds: seeds });
    } catch (err) {
      $('vc-stage').innerHTML = '<p class="status error">' + esc(err.message) + '</p>';
      return;
    }
    var diff = result.scoreDifference;
    var verdict = diff > 0
      ? 'v2 scores more than v1 against the same opponents on the same seeds.'
      : diff < 0
        ? 'v2 scores less than v1 — this parameter change made ' + result.botName + ' worse, and the table below shows where.'
        : 'v1 and v2 score identically on these seeds.';
    var cards = '<div class="summary-grid">' +
      '<div class="summary-card"><div class="label">' + esc(result.botName) + ' v1 total</div>' +
      '<div class="big num">' + result.totals.v1.score + '</div><div class="label">' +
      result.totals.v1.wins + 'W · ' + result.totals.v1.draws + 'D · ' + result.totals.v1.losses + 'L</div></div>' +
      '<div class="summary-card"><div class="label">' + esc(result.botName) + ' v2 total</div>' +
      '<div class="big num">' + result.totals.v2.score + '</div><div class="label">' +
      result.totals.v2.wins + 'W · ' + result.totals.v2.draws + 'D · ' + result.totals.v2.losses + 'L</div></div>' +
      '<div class="summary-card ' + (diff > 0 ? 'positive' : diff < 0 ? 'negative' : '') + '">' +
      '<div class="label">Score difference, v2 − v1</div><div class="big num">' +
      (diff > 0 ? '+' : '') + diff + '</div><div class="label">' + esc(verdict) + '</div></div>' +
      '<div class="summary-card"><div class="label">Orders whose result changed</div>' +
      '<div class="big num">' + result.changedOrders.length + '</div><div class="label">of ' +
      (result.matches.length * 60) + ' orders compared</div></div></div>';

    var matchRows = result.matches.map(function (m) {
      return '<tr><td>' + esc(m.opponentName) + '</td><td>' + esc(m.seed) + '</td>' +
        '<td>' + m.v1.score + ' : ' + m.v1.against + '</td><td>' + winnerLabel(m.v1.winner, result.botName, m.opponentName) + '</td>' +
        '<td>' + m.v2.score + ' : ' + m.v2.against + '</td><td>' + winnerLabel(m.v2.winner, result.botName, m.opponentName) + '</td>' +
        '<td><strong>' + (m.scoreDifference > 0 ? '+' : '') + m.scoreDifference + '</strong></td></tr>';
    }).join('');
    var matches = '<div class="table-wrap"><h2>Match by match — ' + esc(result.botName) +
      ' v1 and v2 against the same three opponents, same seeds</h2>' +
      '<table><thead><tr><th>Opponent</th><th>Seed</th><th>v1 score</th><th>v1 winner</th>' +
      '<th>v2 score</th><th>v2 winner</th><th>Difference</th></tr></thead><tbody>' +
      matchRows + '</tbody></table></div>';

    var shown = result.changedOrders.slice(0, 40);
    function changedCell(side, opponentName) {
      if (!side.winner) return '<span class="tag-none">unfilled</span>';
      if (side.winner === 'A') return '<span class="tag-a">' + esc(result.botName) + ' +' + side.profit + '</span>';
      return '<span class="tag-b">' + esc(opponentName) + '</span>';
    }
    var changedRows = shown.map(function (c) {
      return '<tr><td>' + esc(c.opponentName) + '</td><td>' + esc(c.seed) + '</td>' +
        '<td>Leg ' + c.leg + ' · #' + (c.index + 1) + '</td><td>' + c.size + '</td><td>' + c.ceiling + '</td>' +
        '<td>' + changedCell(c.v1, c.opponentName) + '</td>' +
        '<td>' + changedCell(c.v2, c.opponentName) + '</td></tr>';
    }).join('');
    var changed = '<div class="table-wrap"><h2>Orders where the result changed' +
      (result.changedOrders.length > shown.length ? ' (first ' + shown.length + ' of ' + result.changedOrders.length + ')' : '') +
      '</h2><table><thead><tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size</th><th>Ceiling</th>' +
      '<th>With v1</th><th>With v2</th></tr></thead><tbody>' + changedRows + '</tbody></table></div>';

    $('vc-stage').innerHTML = cards + matches + changed;
  }

  /* ---------- developer ---------- */
  function developerRender() {
    $('dev-bot-list').innerHTML = '<div class="bot-list">' + E.BOTS.map(function (bot) {
      return '<div class="bot-entry"><h3>' + esc(bot.name) + '</h3>' +
        '<p class="tagline">' + esc(bot.tagline) + '</p><p>' + esc(bot.description) + '</p><ul>' +
        '<li><strong>v1:</strong> ' + esc(bot.versions.v1.note) + '</li>' +
        '<li><strong>v2:</strong> ' + esc(bot.versions.v2.note) + '</li></ul></div>';
    }).join('') + '</div>';
  }
  function importFromText(text) {
    var status = $('dev-import-status');
    try {
      var log = E.importLog(text);
      replay.log = log;
      replay.step = 1;
      status.className = 'status ok';
      status.textContent = 'Valid duel log: ' + log.bots.A.name + ' vs ' + log.bots.B.name +
        ', seed ' + log.seed + ', hash #' + log.hash + '. Opening it in Replay.';
      showScreen('replay');
      replayRender();
    } catch (err) {
      status.className = 'status error';
      status.textContent = 'Import rejected: ' + err.message;
    }
  }

  /* ---------- screens + URL presets ---------- */
  var SCREENS = ['arena', 'replay', 'leaderboard', 'versions', 'developer'];
  function showScreen(name) {
    if (SCREENS.indexOf(name) === -1) name = 'arena';
    SCREENS.forEach(function (screen) {
      $('screen-' + screen).hidden = screen !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.setAttribute('aria-selected', tab.getAttribute('data-screen') === name ? 'true' : 'false');
    });
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    fillBotSelect($('arena-bot-a'), params.get('a') || 'sprint');
    fillBotSelect($('arena-bot-b'), params.get('b') || 'taktik');
    fillBotSelect($('replay-bot-a'), params.get('a') || 'sprint');
    fillBotSelect($('replay-bot-b'), params.get('b') || 'taktik');
    fillBotSelect($('vc-bot'), params.get('bot') || 'marge', true);
    fillBotSelect($('vc-opp-1'), 'sprint', true);
    fillBotSelect($('vc-opp-2'), 'taktik', true);
    fillBotSelect($('vc-opp-3'), 'zufall', true);
    if (params.get('av')) $('arena-ver-a').value = params.get('av');
    if (params.get('bv')) $('arena-ver-b').value = params.get('bv');
    if (params.get('av')) $('replay-ver-a').value = params.get('av');
    if (params.get('bv')) $('replay-ver-b').value = params.get('bv');
    var seed = params.get('seed') || '42';
    $('arena-seed').value = seed;
    $('replay-seed').value = seed;
    $('lb-seed').value = seed;
    $('vc-seed').value = seed;
    if (params.get('version')) $('lb-version').value = params.get('version');

    var step = parseInt(params.get('step'), 10);
    arenaNew(isNaN(step) ? 0 : Math.min(60, Math.max(0, step)));
    replayLoad(isNaN(step) ? 12 : Math.min(60, Math.max(1, step)));
    leaderboardRender();
    versionsRender();
    developerRender();
    showScreen(params.get('screen') || 'arena');
    if ((params.get('screen') || 'arena') === 'replay') updateStamp(replay.log);
    else updateStamp(arena.log);

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (tab) {
      tab.addEventListener('click', function () { showScreen(tab.getAttribute('data-screen')); });
    });

    $('arena-new').addEventListener('click', function () { arenaNew(0); });
    $('arena-restart').addEventListener('click', function () { arenaPause(); arena.step = 0; arenaRender(); });
    $('arena-back').addEventListener('click', function () {
      arenaPause(); arena.step = Math.max(0, arena.step - 1); arenaRender();
    });
    $('arena-forward').addEventListener('click', function () {
      arenaPause(); arena.step = Math.min(60, arena.step + 1); arenaRender();
    });
    $('arena-play').addEventListener('click', function () {
      if (arena.timer) { arenaPause(); arenaRender(); return; }
      if (arena.step >= 60) arena.step = 0;
      arena.timer = setInterval(function () {
        arena.step = Math.min(60, arena.step + 1);
        if (arena.step >= 60) arenaPause();
        arenaRender();
      }, Number($('arena-speed').value));
      arenaRender();
    });
    $('arena-speed').addEventListener('change', function () {
      if (arena.timer) { arenaPause(); $('arena-play').click(); }
    });

    $('replay-load').addEventListener('click', function () { replayLoad(1); });
    $('replay-prev').addEventListener('click', function () {
      replay.step = Math.max(1, replay.step - 1); replayRender();
    });
    $('replay-next').addEventListener('click', function () {
      replay.step = Math.min(60, replay.step + 1); replayRender();
    });
    $('replay-slider').addEventListener('input', function () {
      replay.step = Number($('replay-slider').value); replayRender();
    });

    $('lb-run').addEventListener('click', leaderboardRender);
    $('vc-run').addEventListener('click', versionsRender);
    $('vc-bot').addEventListener('change', function () {
      // Keep opponents distinct from the focal bot where possible.
      var others = E.BOTS.map(function (b) { return b.id; }).filter(function (id) { return id !== $('vc-bot').value; });
      $('vc-opp-1').value = others[0];
      $('vc-opp-2').value = others[1];
      $('vc-opp-3').value = others[2];
    });

    $('dev-export-show').addEventListener('click', function () {
      $('dev-export-text').value = E.exportLog(arena.log);
    });
    $('dev-export-download').addEventListener('click', function () {
      var blob = new Blob([E.exportLog(arena.log)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = 'botarena-duel-seed-' + arena.log.seed + '-' + arena.log.hash + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    $('dev-import-run').addEventListener('click', function () {
      importFromText($('dev-import-text').value);
    });
    $('dev-import-file').addEventListener('change', function () {
      var file = $('dev-import-file').files[0];
      if (!file) return;
      file.text().then(function (text) {
        $('dev-import-text').value = text;
        importFromText(text);
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
