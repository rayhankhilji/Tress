import {
  type Color,
  HAND_TYPES,
  type Move,
  type Position,
  VALUE,
  attacked,
  fileOf,
  inCheck,
  kingSquare,
  legalMoves,
  makeMove,
  opposite,
  rankOf,
} from './chess';

/**
 * Triangle bots play the single board they've been asked about: a negamax
 * alpha-beta search with drops and a capture-only quiescence search. A
 * capture is worth a bit extra because the piece also lands in the bot's
 * hand on its other board. Strength comes from an Elo-style rating.
 */

export interface BotConfig {
  depth: number;
  noise: number;
  randomRate: number;
  /** Chance of a short-sighted move that ignores the opponent's reply. */
  blunderRate: number;
  timeMs: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function botConfig(elo: number): BotConfig {
  return {
    depth: elo < 600 ? 1 : elo < 1000 ? 2 : elo < 1450 ? 3 : 4,
    noise: clamp((1700 - elo) / 1600, 0.1, 0.75),
    randomRate: clamp((450 - elo) / 1000, 0, 0.3),
    blunderRate: clamp((1150 - elo) / 1400, 0, 0.5),
    timeMs: elo >= 1450 ? 1500 : 700,
  };
}

/** Share of a captured piece's value credited for landing in the other hand. */
const GIFT = 0.5;
const MATE = 100000;

const CENTER = Array.from({ length: 64 }, (_, s) => {
  const f = fileOf(s);
  const r = rankOf(s);
  return 3.5 - Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5));
});

const KING_RING: number[][] = Array.from({ length: 64 }, (_, s) => {
  const out: number[] = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      const f = fileOf(s) + df;
      const r = rankOf(s) + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) out.push(r * 8 + f);
    }
  return out;
});

function handValue(pos: Position, c: Color): number {
  let v = 0;
  for (const t of HAND_TYPES) v += pos.hands[c][t] * VALUE[t];
  return v;
}

function handCount(pos: Position, c: Color): number {
  let n = 0;
  for (const t of HAND_TYPES) n += pos.hands[c][t];
  return n;
}

function sideScore(pos: Position, c: Color): number {
  let v = handValue(pos, c) * 0.95;
  let king = -1;
  for (let s = 0; s < 64; s++) {
    const p = pos.sq[s];
    if (!p || p.color !== c) continue;
    if (p.type === 'K') {
      king = s;
      continue;
    }
    v += VALUE[p.type];
    if (p.type === 'N' || p.type === 'B') v += 0.08 * CENTER[s];
    if (p.type === 'P') v += 0.04 * (c === 'w' ? rankOf(s) - 1 : 6 - rankOf(s)) + 0.03 * CENTER[s];
  }
  if (king >= 0) {
    // Drops make an open king very dangerous.
    const opp = opposite(c);
    const oppHand = handCount(pos, opp);
    let open = 0;
    let hit = 0;
    for (const t of KING_RING[king]) {
      const p = pos.sq[t];
      if (!p) open++;
      if (attacked(pos, t, opp)) hit++;
    }
    v -= 0.25 * hit + 0.06 * open * Math.min(oppHand, 5);
    const homeRank = c === 'w' ? 0 : 7;
    if (rankOf(king) !== homeRank) v -= 0.3;
  }
  return v;
}

export function evaluate(pos: Position): number {
  return sideScore(pos, pos.turn) - sideScore(pos, opposite(pos.turn));
}

function orderScore(m: Move): number {
  let v = 0;
  if (m.captured) v += 10 * VALUE[m.captured.type] - VALUE[m.piece] + 50;
  if (m.promotion === 'Q') v += 80;
  if (m.drop) v += 5;
  return v;
}

const ordered = (moves: Move[]) => moves.map((m) => [orderScore(m), m] as const).sort((a, b) => b[0] - a[0]).map((x) => x[1]);

class Timeout extends Error {}
interface Ctx {
  deadline: number;
  nodes: number;
}

/** Drops considered inside the search: near either king, where they matter most. */
function dropFilter(pos: Position) {
  const mine = kingSquare(pos, pos.turn);
  const theirs = kingSquare(pos, opposite(pos.turn));
  const near = (a: number, b: number, d: number) => b >= 0 && Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b))) <= d;
  return (s: number) => near(s, theirs, 2) || near(s, mine, 1);
}

function quiesce(pos: Position, alpha: number, beta: number, gift: number, depth: number, ctx: Ctx): number {
  const stand = evaluate(pos) + gift;
  if (depth === 0) return stand;
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  const caps = ordered(legalMoves(pos, { noDrops: true }).filter((m) => m.captured || m.promotion));
  for (const m of caps) {
    const g = m.captured ? GIFT * VALUE[m.captured.type] : 0;
    const v = -quiesce(makeMove(pos, m), -beta, -alpha, -(gift + g), depth - 1, ctx);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function negamax(pos: Position, depth: number, alpha: number, beta: number, gift: number, ply: number, ctx: Ctx): number {
  if (++ctx.nodes % 256 === 0 && Date.now() > ctx.deadline) throw new Timeout();
  const moves = legalMoves(pos, { dropFilter: dropFilter(pos) });
  if (!moves.length) {
    // The filter may have hidden a saving drop; check the full list before calling it mate.
    if (!legalMoves(pos).length) return inCheck(pos) ? -MATE + ply : 0;
  }
  if (depth === 0) return quiesce(pos, alpha, beta, gift, 6, ctx);
  let best = -Infinity;
  for (const m of ordered(moves)) {
    const g = m.captured ? GIFT * VALUE[m.captured.type] : 0;
    const v = -negamax(makeMove(pos, m), depth - 1, -beta, -alpha, -(gift + g), ply + 1, ctx);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best === -Infinity ? evaluate(pos) + gift : best;
}

function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Pick a move; `maxMs` caps the search time (the rating sets the rest). */
export function chooseMove(
  pos: Position,
  elo: number,
  rng: () => number = Math.random,
  maxMs = Infinity,
): Move | null {
  const moves = legalMoves(pos);
  if (!moves.length) return null;
  const cfg = botConfig(elo);
  if (rng() < cfg.randomRate) return moves[Math.floor(rng() * moves.length)];
  if (rng() < cfg.blunderRate) {
    // Like a beginner: likes the look of the move, doesn't check the reply
    // (but never misses a mate in one).
    let best = moves[0];
    let bestScore = -Infinity;
    for (const m of moves) {
      const after = makeMove(pos, m);
      const g = m.captured ? GIFT * VALUE[m.captured.type] : 0;
      const mate = !legalMoves(after, { noDrops: true }).length && inCheck(after) && !legalMoves(after).length;
      const v = mate ? MATE : -evaluate(after) + g + gaussian(rng) * 0.4;
      if (v > bestScore) {
        bestScore = v;
        best = m;
      }
    }
    return best;
  }

  const ctx: Ctx = { deadline: Date.now() + Math.min(cfg.timeMs, maxMs), nodes: 0 };
  let scores = new Map<Move, number>();
  let order = ordered(moves);
  for (let depth = 1; depth <= cfg.depth; depth++) {
    const found = new Map<Move, number>();
    try {
      for (const m of order) {
        const g = m.captured ? GIFT * VALUE[m.captured.type] : 0;
        found.set(m, -negamax(makeMove(pos, m), depth - 1, -Infinity, Infinity, -g, 1, ctx));
      }
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
    scores = found;
    order = [...order].sort((a, b) => found.get(b)! - found.get(a)!);
    if (Math.max(...found.values()) > MATE / 2) break;
  }

  let best = order[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const base = scores.get(m) ?? -Infinity;
    const v = Math.abs(base) > MATE / 2 ? base : base + gaussian(rng) * cfg.noise;
    if (v > bestScore) {
      bestScore = v;
      best = m;
    }
  }
  return best;
}
