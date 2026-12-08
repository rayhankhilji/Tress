import { CELLS, type Player } from './geometry';
import {
  type Board,
  type GameState,
  type Move,
  PIECE_VALUE,
  applyToBoard,
  attackersOf,
  kingCell,
  legalMoves,
  opponents,
} from './game';

const KING_VALUE = 100;
const value = (t: Move['piece']) => (t === 'K' ? KING_VALUE : PIECE_VALUE[t]);

/**
 * Worst material loss p risks on this board: the most valuable piece that is
 * attacked and either undefended or attacked by something cheaper.
 */
function exposure(board: Board, p: Player, opp: Player[]): number {
  let worst = 0;
  for (let i = 0; i < board.length; i++) {
    const pc = board[i];
    if (!pc || pc.owner !== p || pc.type === 'K') continue;
    const v = value(pc.type);
    if (v <= worst) continue;
    let cheapest = Infinity;
    for (const q of opp) {
      for (const a of attackersOf(board, i, q)) cheapest = Math.min(cheapest, value(board[a]!.type));
    }
    if (cheapest === Infinity) continue;
    const defended = attackersOf(board, i, p).length > 0;
    const loss = defended ? Math.max(0, v - cheapest) : v;
    worst = Math.max(worst, loss);
  }
  return worst;
}

/** Distance (in ranks) a pawn still has to travel: its own 4 ranks plus 4 more. */
function pawnProgress(owner: Player, cell: number): number {
  const c = CELLS[cell];
  return c.seg === owner ? c.rank : 9 - c.rank;
}

export function scoreMove(state: GameState, m: Move): number {
  const p = state.turn;
  const opp = opponents(state, p);
  const after = applyToBoard(state.board, m);
  let score = 0;

  if (m.captured) score += value(m.captured.type);
  if (m.promotion) score += PIECE_VALUE[m.promotion] - 1;

  score -= 0.9 * exposure(after, p, opp);

  for (const q of opp) {
    const k = kingCell(after, q);
    if (k >= 0 && attackersOf(after, k, p).length) score += 0.35;
  }
  if (m.castle) score += 0.6;
  if (m.piece === 'P') score += 0.08 * (pawnProgress(p, m.to) - pawnProgress(p, m.from));
  if ((m.piece === 'N' || m.piece === 'B') && CELLS[m.from].seg === p && CELLS[m.from].rank === 1) score += 0.25;
  if (m.piece === 'K' && !m.castle && state.ply < 60) score -= 0.3;
  // Prefer cells near the centre of the board.
  const c = CELLS[m.to];
  score += 0.03 * (6 - c.x - c.y);
  return score;
}

/** Pick a move for the side to move. `rng` returns numbers in [0, 1). */
export function chooseMove(state: GameState, rng: () => number = Math.random): Move {
  const moves = legalMoves(state);
  if (!moves.length) throw new Error('no legal moves');
  let best = moves[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    const s = scoreMove(state, m) + rng() * 0.25;
    if (s > bestScore) {
      bestScore = s;
      best = m;
    }
  }
  return best;
}
