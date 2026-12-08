/**
 * Bot-vs-bot simulation for Throne.
 *   npx vite-node scripts/sim.ts -- [games] [elo0] [elo1] [elo2] [roundLimit]
 */
import { newGame, applyMove, pass, PLAYER_NAMES, round, RULES } from '../src/throne/game';
if (process.env.KING_ONLY) RULES.throneKingOnly = process.env.KING_ONLY === '1';
console.log('king-only throne:', RULES.throneKingOnly);
import { chooseMove } from '../src/throne/ai';

const args = process.argv.slice(2).filter((a) => a !== '--').map(Number);
const [games = 20, e0 = 800, e1 = 800, e2 = 800, limit = 30] = args;
const elos = [e0, e1, e2];

let seed = Number(process.env.SEED ?? 12345);
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const wins = [0, 0, 0];
let throneWins = 0;
let totalPlies = 0;
let kings = 0;
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  let s = newGame({ roundLimit: limit });
  while (!s.result) {
    const m = chooseMove(s, elos[s.turn], rng);
    s = m ? applyMove(s, m) : pass(s);
  }
  totalPlies += s.ply;
  kings += s.kingsTaken.reduce((a, b) => a + b, 0);
  if (s.result.kind === 'throne') {
    throneWins++;
    wins[s.result.winner]++;
  } else for (const w of s.result.winners) wins[w] += 1 / s.result.winners.length;
  process.stdout.write(`${g + 1}:${s.result.kind === 'throne' ? 'T' + s.result.winner : 'P' + s.result.winners.join('')}@r${round(s)} `);
}
console.log(`\n\nelos ${elos.join('/')}, limit ${limit} rounds, ${games} games, ${((Date.now() - t0) / games / 1000).toFixed(1)}s/game`);
console.log(`throne wins ${((100 * throneWins) / games).toFixed(0)}%, avg length ${(totalPlies / games / 3).toFixed(1)} rounds, kings taken/game ${(kings / games).toFixed(1)}`);
console.log('wins:', PLAYER_NAMES.map((n, i) => `${n} ${wins[i].toFixed(1)} (${elos[i]})`).join(', '));
