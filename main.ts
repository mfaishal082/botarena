/*
 * BotArena entry builder.
 *
 * Run with Node 22.18 or later (type stripping handles this file as-is;
 * only erasable TypeScript syntax is used):
 *
 *   node main.ts
 *
 * Writes game/, screenshots/ and dossier.json to /output.
 * For local verification, override the destination with an argument or
 * the BOTARENA_OUTPUT environment variable:
 *
 *   node main.ts ./out
 *   BOTARENA_OUTPUT=./out node main.ts
 */
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type BotInfo = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  versions: { v1: { note: string }; v2: { note: string } };
};

type Engine = {
  BOTS: BotInfo[];
  runDuel: (options: { seed: number; botA: string; botB: string }) =>
    { totals: { A: number; B: number }; winner: string; hash: string };
};

const repoRoot: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = resolve(
  process.env.BOTARENA_OUTPUT || process.argv[2] || '/output'
);

const require: NodeJS.Require = createRequire(import.meta.url);
const engine: Engine = require(join(repoRoot, 'game', 'engine.js')) as Engine;

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}

function main(): void {
  mkdirSync(outputDir, { recursive: true });

  copyTree(join(repoRoot, 'game'), join(outputDir, 'game'));

  const screenshotsFrom: string = join(repoRoot, 'screenshots');
  const screenshots: string[] = existsSync(screenshotsFrom)
    ? readdirSync(screenshotsFrom).filter((name: string): boolean => name.endsWith('.png')).sort()
    : [];
  if (screenshots.length > 0) {
    copyTree(screenshotsFrom, join(outputDir, 'screenshots'));
  } else {
    mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
  }

  const example = engine.runDuel({ seed: 42, botA: 'sprint@v1', botB: 'taktik@v1' });

  const dossier: Record<string, unknown> = {
    name: 'BotArena',
    title: 'BotArena — sealed-bid delivery duels for autonomous bots',
    description:
      'A complete, offline browser app where two autonomous bot strategies bid in secret ' +
      'for delivery orders. A duel is exactly 30 orders played twice with the seats swapped; ' +
      'the lowest valid bid wins each order, ties go to Seat A, and the higher total wins. ' +
      'Every duel is deterministic from its seed and carries a short log hash, so any finished ' +
      'duel can be replayed order by order and verified.',
    entry: 'game/index.html',
    runsOffline: true,
    networkRequests: 'none',
    rules: {
      ordersPerLeg: 30,
      legs: 2,
      seatsSwappedInLeg2: true,
      capacitiesResetEachLeg: true,
      startCapacityPerLeg: 24,
      orderSizeRange: '1-5 capacity units',
      priceCeilingRange: '8-28 points',
      costPerUnit: 3,
      validBid: 'integer, strictly above cost, at or below ceiling, enough capacity left',
      winner: 'lowest valid bid; equal valid bids go to Seat A (fixed seat priority)',
      scoring: 'winner spends the capacity and earns bid - cost; higher total over both legs wins, equal totals draw'
    },
    screens: [
      {
        id: 'arena',
        name: 'Arena',
        description:
          'Live duel: choose both bots and versions plus a seed; play, pause, step forward and back ' +
          'through all 60 orders with sealed bids revealed on paddles, running scores, hold space, ' +
          'both legs and the final result.'
      },
      {
        id: 'replay',
        name: 'Replay',
        description:
          'Reopen any finished duel from its seed (or an imported log) and step through every order ' +
          'with a plain-language explanation of why it was won, lost, tied or left unfilled. ' +
          'Seed and duel-log hash are shown throughout.'
      },
      {
        id: 'leaderboard',
        name: 'Leaderboard',
        description:
          'Round-robin of all six built-in bots, each pair in both seat orders (30 duels): ' +
          'wins, draws, losses, league points (3/1/0) and average score.'
      },
      {
        id: 'versions',
        name: 'Version comparison',
        description:
          'One bot\'s v1 against its v2, facing the same three opponents on the same seeds: ' +
          'totals, score difference, match-by-match results and every order whose result changed.'
      },
      {
        id: 'developer',
        name: 'Developer',
        description:
          'The bot interface (a JavaScript function receiving the visible state and returning a bid ' +
          'or pass), how to add a bot, determinism and hash explanation, and JSON export/import of a ' +
          'full duel log with validation before replay.'
      }
    ],
    bots: engine.BOTS.map((bot: BotInfo): Record<string, unknown> => ({
      id: bot.id,
      name: bot.name,
      tagline: bot.tagline,
      description: bot.description,
      versions: { v1: bot.versions.v1.note, v2: bot.versions.v2.note }
    })),
    determinism: {
      seed: 'Order sequence and each bot\'s random stream derive from the seed alone.',
      hash: 'Short hash over the canonical duel log, shown on the Arena and Replay screens.',
      example: {
        seed: 42,
        botA: 'sprint@v1',
        botB: 'taktik@v1',
        totals: example.totals,
        winner: example.winner,
        hash: example.hash
      }
    },
    screenshots: screenshots.map((name: string): string => 'screenshots/' + name),
    urlPresets:
      'game/index.html?screen=arena|replay|leaderboard|versions|developer&seed=42&step=12&a=sprint&b=taktik&av=v1&bv=v1'
  };

  writeFileSync(join(outputDir, 'dossier.json'), JSON.stringify(dossier, null, 2) + '\n', 'utf8');

  console.log('BotArena entry written to ' + outputDir);
  console.log('  game/         copied');
  console.log('  screenshots/  ' + screenshots.length + ' file(s)');
  console.log('  dossier.json  written (example duel seed 42, hash #' + example.hash + ')');
}

main();
