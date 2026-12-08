import { PLAYERS, THRONE, type Player, cells } from './geometry';
import { type Move, POINTS, type State, applyMove, legalMoves, round } from './game';

/**
 * Throne bots: a "paranoid" search (the bot assumes both opponents are out to
 * get it), with strength controlled by an Elo-style rating. Low ratings search
 * shallowly, misjudge positions and sometimes play a random move; high
 * ratings search deeper and look at capture sequences to the end.
 *
 * The ratings are rough labels for relative strength, not chess.com ratings.
 */

export interface BotConfig {
  depth: number;
  /** Standard deviation of evaluation noise, in pawns. */
  noise: number;
  /** Chance of playing a random legal move. */
  randomRate: number;
  quiesce: boolean;
  timeMs: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function botConfig(elo: number): BotConfig {
  return {
    depth: elo < 600 ? 1 : elo < 1000 ? 2 : elo < 1450 ? 3 : 4,
    noise: clamp((1750 - elo) / 500, 0, 3),
    randomRate: clamp((700 - elo) / 1200, 0, 0.5),
    quiesce: elo >= 900,
    timeMs: elo >= 1450 ? 1500 : 800,
  };
}

export const ELO_MIN = 100;
export const ELO_MAX = 2000;

export function eloLabel(elo: number): string {
  if (elo < 400) return 'Beginner';
  if (elo < 800) return 'Casual';
  if (elo < 1200) return 'Club';
  if (elo < 1600) return 'Strong';
  return 'Expert';
}

/* ---------- evaluation ---------- */

function playerValue(s: State, q: Player): number {
  let material = 0;
  let king = -1;
  for (let i = 0; i < s.board.length; i++) {
    const pc = s.board[i];
    if (!pc || pc.owner !== q) continue;
    if (pc.type === 'K') king = i;
    else material += POINTS[pc.type] + (pc.type === 'P' && pc.crossed ? 0.4 : 0);
  }
  // The Throne matters more as the game goes on.
  const phase = 0.5 + round(s) / s.settings.roundLimit;
  let throne = 0;
  if (king === THRONE) throne = 7 * phase;
  else if (king >= 0) throne = (4 - cells[king].ring) * 0.45 * phase;
  return material + s.scores[q] + throne;
}

const WIN = 100000;

/** Evaluation from `me`'s point of view. */
export function evaluate(s: State, me: Player): number {
  if (s.result) {
    if (s.result.kind === 'throne') return s.result.winner === me ? WIN : -WIN;
    return s.result.winners.includes(me) ? WIN / s.result.winners.length : -WIN;
  }
  const mine = playerValue(s, me);
  const others = PLAYERS.filter((q) => q !== me).map((q) => playerValue(s, q));
  return mine - 0.5 * (Math.max(...others) + (others[0] + others[1]) / 2);
}

/* ---------- search ---------- */

const PIECE_ORDER: Record<string, number> = { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 };

function orderScore(m: Move): number {
  let v = 0;
  if (m.captured) v += 100 * (m.captured.type === 'K' ? 20 : POINTS[m.captured.type]) - PIECE_ORDER[m.piece];
  if (m.to === THRONE) v += m.piece === 'K' ? 1500 : 300;
  if (m.promotion === 'Q') v += 800;
  return v;
}

function ordered(moves: Move[]): Move[] {
  return moves.map((m) => [orderScore(m), m] as const).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

class Timeout extends Error {}

interface Ctx {
  me: Player;
  quiesce: boolean;
  deadline: number;
  nodes: number;
}

function quiescence(s: State, ctx: Ctx, alpha: number, beta: number, depth: number): number {
  const stand = evaluate(s, ctx.me);
  if (s.result || depth === 0) return stand;
  const maximizing = s.turn === ctx.me;
  if (maximizing) {
    if (stand >= beta) return stand;
    alpha = Math.max(alpha, stand);
  } else {
    if (stand <= alpha) return stand;
    beta = Math.min(beta, stand);
  }
  const caps = ordered(legalMoves(s).filter((m) => m.captured || m.to === THRONE));
  let best = stand;
  for (const m of caps) {
    const v = quiescence(applyMove(s, m), ctx, alpha, beta, depth - 1);
    if (maximizing) {
      best = Math.max(best, v);
      alpha = Math.max(alpha, v);
    } else {
      best = Math.min(best, v);
      beta = Math.min(beta, v);
    }
    if (alpha >= beta) break;
  }
  return best;
}

function search(s: State, ctx: Ctx, depth: number, alpha: number, beta: number): number {
  if (++ctx.nodes % 512 === 0 && Date.now() > ctx.deadline) throw new Timeout();
  if (s.result) return evaluate(s, ctx.me);
  if (depth === 0) return ctx.quiesce ? quiescence(s, ctx, alpha, beta, 4) : evaluate(s, ctx.me);
  const moves = legalMoves(s);
  if (!moves.length) return evaluate(s, ctx.me);
  const maximizing = s.turn === ctx.me;
  let best = maximizing ? -Infinity : Infinity;
  for (const m of ordered(moves)) {
    const v = search(applyMove(s, m), ctx, depth - 1, alpha, beta);
    if (maximizing) {
      best = Math.max(best, v);
      alpha = Math.max(alpha, v);
    } else {
      best = Math.min(best, v);
      beta = Math.min(beta, v);
    }
    if (alpha >= beta) break;
  }
  return best;
}

function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Choose a move for the side to move. */
export function chooseMove(s: State, elo: number, rng: () => number = Math.random): Move | null {
  const moves = legalMoves(s);
  if (!moves.length) return null;
  const cfg = botConfig(elo);
  if (rng() < cfg.randomRate) return moves[Math.floor(rng() * moves.length)];

  const ctx: Ctx = { me: s.turn, quiesce: cfg.quiesce, deadline: Date.now() + cfg.timeMs, nodes: 0 };
  let scores = new Map<Move, number>();
  let rootOrder = ordered(moves);
  // Iterative deepening: keep the deepest fully searched result.
  for (let depth = 1; depth <= cfg.depth; depth++) {
    const found = new Map<Move, number>();
    try {
      for (const m of rootOrder) found.set(m, search(applyMove(s, m), ctx, depth - 1, -Infinity, Infinity));
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
    scores = found;
    rootOrder = [...rootOrder].sort((a, b) => found.get(b)! - found.get(a)!);
  }

  let best: Move = rootOrder[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const base = scores.get(m) ?? -Infinity;
    // Noise blurs judgement but never hides a forced win or loss.
    const v = Math.abs(base) >= WIN / 4 ? base : base + gaussian(rng) * cfg.noise;
    if (v > bestScore) {
      bestScore = v;
      best = m;
    }
  }
  return best;
}
