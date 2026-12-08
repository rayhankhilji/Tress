/**
 * A compact chess engine with drops (bughouse-style), used for each of the
 * three Triangle boards. Squares are 0..63 with a1 = 0, h1 = 7, a8 = 56.
 */

export type Color = 'w' | 'b';
export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
export type HandType = 'Q' | 'R' | 'B' | 'N' | 'P';
export const HAND_TYPES: HandType[] = ['Q', 'R', 'B', 'N', 'P'];

export interface Piece {
  id: number;
  type: PieceType;
  color: Color;
  /** Promoted pieces turn back into pawns when captured. */
  promoted: boolean;
}

export type Hand = Record<HandType, number>;

export interface Position {
  sq: (Piece | null)[];
  turn: Color;
  /** Castling rights: 1 = white king side, 2 = white queen side, 4 = black K, 8 = black Q. */
  castle: number;
  /** En-passant target square, or -1. */
  ep: number;
  hands: { w: Hand; b: Hand };
  /** Number of moves made on this board. */
  ply: number;
  nextId: number;
}

export interface Move {
  /** -1 for a drop. */
  from: number;
  to: number;
  piece: PieceType;
  drop?: boolean;
  captured?: Piece;
  /** Square the captured piece stood on (differs from `to` for en passant). */
  captureAt?: number;
  promotion?: PieceType;
  castle?: 'K' | 'Q';
}

export const VALUE: Record<PieceType, number> = { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 };

export const opposite = (c: Color): Color => (c === 'w' ? 'b' : 'w');
export const fileOf = (s: number) => s & 7;
export const rankOf = (s: number) => s >> 3;
export const squareName = (s: number) => 'abcdefgh'[fileOf(s)] + (rankOf(s) + 1);
export const emptyHand = (): Hand => ({ Q: 0, R: 0, B: 0, N: 0, P: 0 });

/* ---------- move tables ---------- */

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function leaper(deltas: [number, number][]): number[][] {
  return Array.from({ length: 64 }, (_, s) => {
    const out: number[] = [];
    for (const [df, dr] of deltas) {
      const f = fileOf(s) + df;
      const r = rankOf(s) + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) out.push(r * 8 + f);
    }
    return out;
  });
}

const KNIGHT = leaper([
  [1, 2],
  [2, 1],
  [-1, 2],
  [-2, 1],
  [1, -2],
  [2, -1],
  [-1, -2],
  [-2, -1],
]);
const KING = leaper(DIRS);
/** RAYS[s][d]: squares from s outward in direction d (0-3 orthogonal, 4-7 diagonal). */
const RAYS: number[][][] = Array.from({ length: 64 }, (_, s) =>
  DIRS.map(([df, dr]) => {
    const out: number[] = [];
    let f = fileOf(s) + df;
    let r = rankOf(s) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      out.push(r * 8 + f);
      f += df;
      r += dr;
    }
    return out;
  }),
);

/* ---------- setup ---------- */

export function startPosition(idBase = 0): Position {
  const sq: (Piece | null)[] = new Array(64).fill(null);
  const back: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  let id = idBase;
  for (let f = 0; f < 8; f++) {
    sq[f] = { id: id++, type: back[f], color: 'w', promoted: false };
    sq[8 + f] = { id: id++, type: 'P', color: 'w', promoted: false };
    sq[48 + f] = { id: id++, type: 'P', color: 'b', promoted: false };
    sq[56 + f] = { id: id++, type: back[f], color: 'b', promoted: false };
  }
  return { sq, turn: 'w', castle: 15, ep: -1, hands: { w: emptyHand(), b: emptyHand() }, ply: 0, nextId: id };
}

/* ---------- attacks ---------- */

export function attacked(pos: Position, s: number, by: Color): boolean {
  const { sq } = pos;
  for (const t of KNIGHT[s]) {
    const p = sq[t];
    if (p && p.color === by && p.type === 'N') return true;
  }
  for (const t of KING[s]) {
    const p = sq[t];
    if (p && p.color === by && p.type === 'K') return true;
  }
  // A pawn of `by` attacks s from one rank behind s (from by's point of view).
  const pr = rankOf(s) + (by === 'w' ? -1 : 1);
  if (pr >= 0 && pr < 8) {
    for (const df of [-1, 1]) {
      const f = fileOf(s) + df;
      if (f < 0 || f > 7) continue;
      const p = sq[pr * 8 + f];
      if (p && p.color === by && p.type === 'P') return true;
    }
  }
  for (let d = 0; d < 8; d++) {
    for (const t of RAYS[s][d]) {
      const p = sq[t];
      if (!p) continue;
      if (p.color === by && (p.type === 'Q' || (d < 4 ? p.type === 'R' : p.type === 'B'))) return true;
      break;
    }
  }
  return false;
}

export function kingSquare(pos: Position, c: Color): number {
  for (let s = 0; s < 64; s++) {
    const p = pos.sq[s];
    if (p && p.type === 'K' && p.color === c) return s;
  }
  return -1;
}

export function inCheck(pos: Position, c: Color = pos.turn): boolean {
  const k = kingSquare(pos, c);
  return k >= 0 && attacked(pos, k, opposite(c));
}

/* ---------- move generation ---------- */

export interface GenOptions {
  /** Restrict drops to these squares (used by the bots to keep search small). */
  dropFilter?: (s: number) => boolean;
  /** Skip drops entirely. */
  noDrops?: boolean;
}

export function pseudoMoves(pos: Position, opts: GenOptions = {}): Move[] {
  const { sq, turn } = pos;
  const moves: Move[] = [];
  const fwd = turn === 'w' ? 8 : -8;
  const lastRank = turn === 'w' ? 7 : 0;
  const startRank = turn === 'w' ? 1 : 6;

  const push = (from: number, to: number, piece: PieceType, extra: Partial<Move> = {}) => {
    const target = sq[to];
    const m: Move = { from, to, piece, ...extra };
    if (target && !m.captured) {
      m.captured = target;
      m.captureAt = to;
    }
    if (piece === 'P' && rankOf(to) === lastRank) {
      for (const promo of ['Q', 'R', 'B', 'N'] as PieceType[]) moves.push({ ...m, promotion: promo });
    } else moves.push(m);
  };

  for (let s = 0; s < 64; s++) {
    const p = sq[s];
    if (!p || p.color !== turn) continue;
    switch (p.type) {
      case 'P': {
        const one = s + fwd;
        if (one >= 0 && one < 64 && !sq[one]) {
          push(s, one, 'P');
          const two = one + fwd;
          if (rankOf(s) === startRank && !sq[two]) push(s, two, 'P');
        }
        for (const df of [-1, 1]) {
          const f = fileOf(s) + df;
          if (f < 0 || f > 7) continue;
          const t = s + fwd + df;
          if (t < 0 || t > 63) continue;
          const target = sq[t];
          if (target && target.color !== turn) push(s, t, 'P');
          else if (t === pos.ep) {
            const capSq = t - fwd;
            push(s, t, 'P', { captured: sq[capSq]!, captureAt: capSq });
          }
        }
        break;
      }
      case 'N':
        for (const t of KNIGHT[s]) if (!sq[t] || sq[t]!.color !== turn) push(s, t, 'N');
        break;
      case 'K': {
        for (const t of KING[s]) if (!sq[t] || sq[t]!.color !== turn) push(s, t, 'K');
        const rank = turn === 'w' ? 0 : 56;
        const opp = opposite(turn);
        if (s === rank + 4) {
          const kBit = turn === 'w' ? 1 : 4;
          const qBit = turn === 'w' ? 2 : 8;
          const rookOk = (rs: number) => sq[rs]?.type === 'R' && sq[rs]?.color === turn;
          if (pos.castle & kBit && rookOk(rank + 7) && !sq[rank + 5] && !sq[rank + 6]) {
            if (!attacked(pos, rank + 4, opp) && !attacked(pos, rank + 5, opp) && !attacked(pos, rank + 6, opp)) {
              push(s, rank + 6, 'K', { castle: 'K' });
            }
          }
          if (pos.castle & qBit && rookOk(rank) && !sq[rank + 1] && !sq[rank + 2] && !sq[rank + 3]) {
            if (!attacked(pos, rank + 4, opp) && !attacked(pos, rank + 3, opp) && !attacked(pos, rank + 2, opp)) {
              push(s, rank + 2, 'K', { castle: 'Q' });
            }
          }
        }
        break;
      }
      default: {
        const d0 = p.type === 'B' ? 4 : 0;
        const d1 = p.type === 'R' ? 4 : 8;
        for (let d = d0; d < d1; d++) {
          for (const t of RAYS[s][d]) {
            const target = sq[t];
            if (target && target.color === turn) break;
            push(s, t, p.type);
            if (target) break;
          }
        }
      }
    }
  }

  if (!opts.noDrops) {
    const hand = pos.hands[turn];
    for (const type of HAND_TYPES) {
      if (!hand[type]) continue;
      for (let s = 0; s < 64; s++) {
        if (sq[s]) continue;
        if (type === 'P' && (rankOf(s) === 0 || rankOf(s) === 7)) continue;
        if (opts.dropFilter && !opts.dropFilter(s)) continue;
        moves.push({ from: -1, to: s, piece: type, drop: true });
      }
    }
  }
  return moves;
}

/** Apply a move (no legality check). Captured pieces are NOT added to any hand here. */
export function makeMove(pos: Position, m: Move): Position {
  const sq = pos.sq.slice();
  const turn = pos.turn;
  let { castle, nextId } = pos;
  let hands = pos.hands;
  let ep = -1;

  if (m.drop) {
    hands = { ...hands, [turn]: { ...hands[turn], [m.piece]: hands[turn][m.piece as HandType] - 1 } };
    sq[m.to] = { id: nextId++, type: m.piece, color: turn, promoted: false };
  } else {
    const p = sq[m.from]!;
    if (m.captureAt !== undefined) sq[m.captureAt] = null;
    sq[m.from] = null;
    sq[m.to] = m.promotion ? { ...p, type: m.promotion, promoted: true } : p;
    if (m.castle) {
      const rank = turn === 'w' ? 0 : 56;
      const [rf, rt] = m.castle === 'K' ? [rank + 7, rank + 5] : [rank, rank + 3];
      sq[rt] = sq[rf];
      sq[rf] = null;
    }
    if (p.type === 'P' && Math.abs(m.to - m.from) === 16) ep = (m.to + m.from) / 2;
    if (p.type === 'K') castle &= turn === 'w' ? ~3 : ~12;
    for (const [s, bit] of [
      [0, 2],
      [7, 1],
      [56, 8],
      [63, 4],
    ] as const) {
      if (m.from === s || m.to === s) castle &= ~bit;
    }
  }
  return { sq, turn: opposite(turn), castle, ep, hands, ply: pos.ply + 1, nextId };
}

export function legalMoves(pos: Position, opts: GenOptions = {}): Move[] {
  const me = pos.turn;
  return pseudoMoves(pos, opts).filter((m) => {
    const after = makeMove(pos, m);
    const k = kingSquare(after, me);
    return k >= 0 && !attacked(after, k, opposite(me));
  });
}

export function sameMove(a: Move, b: Move): boolean {
  return (
    a.from === b.from &&
    a.to === b.to &&
    !!a.drop === !!b.drop &&
    (a.drop ? a.piece === b.piece : true) &&
    (a.promotion ?? null) === (b.promotion ?? null)
  );
}

export function moveSan(m: Move): string {
  if (m.castle) return m.castle === 'K' ? 'O-O' : 'O-O-O';
  if (m.drop) return `${m.piece === 'P' ? '' : m.piece}@${squareName(m.to)}`;
  const piece = m.piece === 'P' ? '' : m.piece;
  const from = m.piece === 'P' && m.captured ? squareName(m.from)[0] : m.piece === 'P' ? '' : squareName(m.from);
  return `${piece}${from}${m.captured ? '×' : m.piece === 'P' ? '' : '–'}${squareName(m.to)}${m.promotion ? `=${m.promotion}` : ''}`;
}

function leavesKingSafe(pos: Position, m: Move): boolean {
  const after = makeMove(pos, m);
  const k = kingSquare(after, pos.turn);
  return k >= 0 && !attacked(after, k, opposite(pos.turn));
}

/** True if the side to move has at least one legal move (stops at the first). */
export function hasLegalMove(pos: Position): boolean {
  // Board moves first: they're usually enough, and drops are numerous.
  for (const m of pseudoMoves(pos, { noDrops: true })) if (leavesKingSafe(pos, m)) return true;
  for (const m of pseudoMoves(pos)) if (m.drop && leavesKingSafe(pos, m)) return true;
  return false;
}

/** The engine's own move matching `want` (from/to/drop/promotion), if it's legal. */
export function findLegal(pos: Position, want: Pick<Move, 'from' | 'to'> & Partial<Move>): Move | null {
  const m = pseudoMoves(pos, want.drop ? {} : { noDrops: true }).find((x) => sameMove(x, want as Move));
  return m && leavesKingSafe(pos, m) ? m : null;
}

/** Standard algebraic notation (without check marks); drops are written like N@f3. */
export function toSan(pos: Position, m: Move): string {
  if (m.castle) return m.castle === 'K' ? 'O-O' : 'O-O-O';
  const to = squareName(m.to);
  if (m.drop) return `${m.piece}@${to}`;
  if (m.piece === 'P') {
    const base = m.captured ? `${squareName(m.from)[0]}x${to}` : to;
    return m.promotion ? `${base}=${m.promotion}` : base;
  }
  const rivals = pseudoMoves(pos, { noDrops: true }).filter(
    (x) => x.piece === m.piece && x.to === m.to && x.from !== m.from && leavesKingSafe(pos, x),
  );
  let dis = '';
  if (rivals.length) {
    const sameFile = rivals.some((x) => fileOf(x.from) === fileOf(m.from));
    const sameRank = rivals.some((x) => rankOf(x.from) === rankOf(m.from));
    dis = !sameFile ? squareName(m.from)[0] : !sameRank ? squareName(m.from)[1] : squareName(m.from);
  }
  return `${m.piece}${dis}${m.captured ? 'x' : ''}${to}`;
}
