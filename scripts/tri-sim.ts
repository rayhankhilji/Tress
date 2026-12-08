/**
 * Bot-vs-bot simulation for Triangle.
 *   npx vite-node scripts/tri-sim.ts -- [games] [elo0] [elo1] [elo2] [moveLimit]
 */
import { newGame, resolveTick, liveBoards, PLAYER_NAMES } from '../src/triangle/game';
import { chooseMove } from '../src/triangle/ai';

const args = process.argv.slice(2).filter((a) => a !== '--').map(Number);
const [games = 10, e0 = 800, e1 = 800, e2 = 800, limit = 60] = args;
const elos = [e0, e1, e2];
let seed = Number(process.env.SEED ?? 4242);
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const wins = [0, 0, 0];
let mates = 0;
let ticks = 0;
let slowest = 0;
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  let s = newGame({ moveLimit: limit });
  while (!s.result) {
    const moves = [0, 1, 2].map((b) => {
      if (!liveBoards(s).includes(b)) return null;
      const player = s.boards[b].pos.turn === 'w' ? b : (b + 1) % 3;
      const t = Date.now();
      const m = chooseMove(s.boards[b].pos, elos[player], rng);
      slowest = Math.max(slowest, Date.now() - t);
      return m;
    });
    s = resolveTick(s, moves);
  }
  ticks += s.tick;
  const r = s.result;
  if (r.kind === 'mate') mates++;
  for (const w of r.winners) wins[w] += 1 / r.winners.length;
  process.stdout.write(`${g + 1}:${r.kind === 'mate' ? 'M' : 'P'}${r.winners.join('')}@${Math.ceil(s.tick / 2)} `);
}
console.log(`\n\nelos ${elos.join('/')}, ${games} games, ${((Date.now() - t0) / games / 1000).toFixed(1)}s/game, slowest move ${slowest}ms`);
console.log(`checkmate endings ${((100 * mates) / games).toFixed(0)}%, avg length ${(ticks / games / 2).toFixed(1)} moves per board`);
console.log('wins:', PLAYER_NAMES.map((n, i) => `${n} ${wins[i].toFixed(1)} (${elos[i]})`).join(', '));
