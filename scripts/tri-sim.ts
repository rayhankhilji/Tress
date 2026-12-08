/**
 * Bot-vs-bot simulation for Tress, in virtual time: each move takes the
 * bot's usual human-ish think time, and the board whose move comes up
 * soonest goes next.
 *   npx vite-node scripts/tri-sim.ts -- [games] [elo0] [elo1] [elo2] [minutes] [increment]
 */
import { chooseMove } from '../src/triangle/ai';
import { thinkTime } from '../src/triangle/bots';
import { SEAT_NAMES, applyMove, checkFlags, clockAt, moverOn, newGame } from '../src/triangle/game';

const args = process.argv.slice(2).filter((a) => a !== '--').map(Number);
const [games = 10, e0 = 800, e1 = 800, e2 = 800, minutes = 10, inc = 5] = args;
const elos = [e0, e1, e2];
let seed = Number(process.env.SEED ?? 4242);
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
Math.random = rng;

const wins = [0, 0, 0];
const kinds: Record<string, number> = {};
let totalMoves = 0;
let totalTime = 0;
for (let g = 0; g < games; g++) {
  let s = newGame({ baseMs: minutes * 60_000, incMs: inc * 1000 }, 0, 0);
  const due = [0, 1, 2].map((b) => thinkTime(clockAt(s, b, 0).w, s.settings.incMs, 0));
  let now = 0;
  while (!s.result) {
    const live = [0, 1, 2].filter((b) => s.boards[b].status === 'live');
    const b = live.reduce((x, y) => (due[y] < due[x] ? y : x));
    now = due[b];
    const m = chooseMove(s.boards[b].pos, elos[moverOn(s, b)], rng, 300);
    s = (m && applyMove(s, b, m, now)) || checkFlags(s, now + 1);
    if (!s.result) {
      const nb = s.boards[b];
      due[b] = now + thinkTime(clockAt(s, b, now)[nb.pos.turn], s.settings.incMs, nb.pos.ply);
    }
  }
  const r = s.result!;
  kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  const w = 'winners' in r ? r.winners : [r.winner];
  for (const p of w) wins[p] += 1 / w.length;
  totalMoves += s.log.length;
  totalTime += now;
  console.log(`game ${g + 1}: ${r.kind} → ${w.map((p) => SEAT_NAMES[p]).join('+')} after ${s.log.length} moves, ${(now / 60000).toFixed(1)} min`);
}
console.log(`\nwins: ${SEAT_NAMES.map((n, i) => `${n}(${elos[i]}) ${wins[i].toFixed(1)}`).join('  ')}`);
console.log(`endings: ${JSON.stringify(kinds)}  avg ${(totalMoves / games).toFixed(0)} moves, ${(totalTime / games / 60000).toFixed(1)} min`);
