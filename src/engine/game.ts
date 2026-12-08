import {
  CELLS,
  DIAG_RAYS,
  KING,
  KNIGHT,
  NUM_CELLS,
  ORTHO_RAYS,
  PAWN,
  PLAYERS,
  type Player,
  cellAt,
  nextPlayer,
} from './geometry';

export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export interface Piece {
  id: number;
  type: PieceType;
  owner: Player;
  moved: boolean;
}

export type Board = (Piece | null)[];

export interface Move {
  from: number;
  to: number;
  piece: PieceType;
  /** Cell of the captured piece (differs from `to` only for en passant). */
  captureAt?: number;
  captured?: Piece;
  promotion?: PieceType;
  castle?: { rookFrom: number; rookTo: number; side: 'K' | 'Q' };
  /** Set on a pawn's two-square advance: the square it passed over. */
  passed?: number;
}

export interface EnPassant {
  passed: number;
  pawn: number;
}

export type EliminationReason = 'checkmate' | 'stalemate' | 'king-captured' | 'resigned';

export interface Elimination {
  player: Player;
  reason: EliminationReason;
  by: Player[];
  ply: number;
}

export interface LogEntry {
  ply: number;
  player: Player;
  /** null for a resignation. */
  move: Move | null;
  /** Players left in check by this move. */
  checks: Player[];
  eliminations: Elimination[];
}

export interface GameState {
  board: Board;
  turn: Player;
  alive: [boolean, boolean, boolean];
  /** En-passant opportunity created by each player's last move. */
  ep: [EnPassant | null, EnPassant | null, EnPassant | null];
  eliminations: Elimination[];
  /** Captured pieces, grouped by the player who captured them. */
  captures: [Piece[], Piece[], Piece[]];
  log: LogEntry[];
  ply: number;
  /** Plies since the last capture or pawn move. */
  quietPlies: number;
  result: GameResult | null;
}

export type GameResult = { kind: 'win'; winner: Player } | { kind: 'draw'; reason: string };

export const PIECE_VALUE: Record<PieceType, number> = { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 };
export const PLAYER_NAMES = ['Ivory', 'Onyx', 'Ember'] as const;
const BACK_RANK: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

export function emptyBoard(): Board {
  return new Array<Piece | null>(NUM_CELLS).fill(null);
}

export function newGame(): GameState {
  const board = emptyBoard();
  let pid = 0;
  for (const p of PLAYERS) {
    for (let f = 0; f < 8; f++) {
      board[cellAt(p, f, 1)] = { id: pid++, type: BACK_RANK[f], owner: p, moved: false };
      board[cellAt(p, f, 2)] = { id: pid++, type: 'P', owner: p, moved: false };
    }
  }
  return fromBoard(board, 0);
}

/** Build a state from an arbitrary position (used by tests and puzzles). */
export function fromBoard(board: Board, turn: Player = 0): GameState {
  return {
    board,
    turn,
    alive: [true, true, true],
    ep: [null, null, null],
    eliminations: [],
    captures: [[], [], []],
    log: [],
    ply: 0,
    quietPlies: 0,
    result: null,
  };
}

export function kingCell(board: Board, p: Player): number {
  for (let i = 0; i < NUM_CELLS; i++) {
    const pc = board[i];
    if (pc && pc.owner === p && pc.type === 'K') return i;
  }
  return -1;
}

/** Does the piece on `from` attack `target` (ignoring whose piece sits there)? */
export function pieceAttacks(board: Board, from: number, target: number): boolean {
  const pc = board[from];
  if (!pc || from === target) return false;
  switch (pc.type) {
    case 'K':
      return KING[from].includes(target);
    case 'N':
      return KNIGHT[from].includes(target);
    case 'P':
      return PAWN[pc.owner][from].captures.includes(target);
    default: {
      const rays = pc.type === 'R' ? ORTHO_RAYS[from] : pc.type === 'B' ? DIAG_RAYS[from] : [...ORTHO_RAYS[from], ...DIAG_RAYS[from]];
      for (const ray of rays) {
        for (const c of ray) {
          if (c === target) return true;
          if (board[c]) break;
        }
      }
      return false;
    }
  }
}

/** Cells holding pieces of `by` that attack `target`. */
export function attackersOf(board: Board, target: number, by: Player): number[] {
  const out: number[] = [];
  for (let i = 0; i < NUM_CELLS; i++) {
    const pc = board[i];
    if (pc && pc.owner === by && pieceAttacks(board, i, target)) out.push(i);
  }
  return out;
}

export function isAttacked(board: Board, target: number, by: Player): boolean {
  for (let i = 0; i < NUM_CELLS; i++) {
    const pc = board[i];
    if (pc && pc.owner === by && pieceAttacks(board, i, target)) return true;
  }
  return false;
}

export function opponents(state: GameState, p: Player): Player[] {
  return PLAYERS.filter((q) => q !== p && state.alive[q]);
}

/** Opponents currently attacking p's king. */
export function checkers(state: GameState, p: Player, board: Board = state.board): Player[] {
  const k = kingCell(board, p);
  if (k < 0) return [];
  return opponents(state, p).filter((q) => isAttacked(board, k, q));
}

export function inCheck(state: GameState, p: Player): boolean {
  return checkers(state, p).length > 0;
}

function isPromotionSquare(owner: Player, cell: number): boolean {
  const c = CELLS[cell];
  return c.seg !== owner && c.rank === 1;
}

/** Moves obeying piece movement, without the "own king safe" filter. */
export function pseudoMoves(state: GameState, p: Player): Move[] {
  const { board } = state;
  const moves: Move[] = [];
  const add = (from: number, to: number, extra: Partial<Move> = {}) => {
    const pc = board[from]!;
    const target = board[to];
    const m: Move = { from, to, piece: pc.type, ...extra };
    if (target && !m.captured) {
      m.captured = target;
      m.captureAt = to;
    }
    if (pc.type === 'P' && isPromotionSquare(p, to)) {
      for (const promo of ['Q', 'R', 'B', 'N'] as PieceType[]) moves.push({ ...m, promotion: promo });
    } else {
      moves.push(m);
    }
  };
  const canLand = (to: number) => {
    const t = board[to];
    return !t || t.owner !== p;
  };

  for (let from = 0; from < NUM_CELLS; from++) {
    const pc = board[from];
    if (!pc || pc.owner !== p) continue;
    switch (pc.type) {
      case 'P': {
        const info = PAWN[p][from];
        if (info.push !== null && !board[info.push]) {
          add(from, info.push);
          if (info.double !== null && !board[info.double] && !pc.moved) {
            add(from, info.double, { passed: info.push });
          }
        }
        for (const to of info.captures) {
          const t = board[to];
          if (t && t.owner !== p) {
            add(from, to);
          } else if (!t) {
            for (const q of PLAYERS) {
              const ep = state.ep[q];
              if (q === p || !ep || ep.passed !== to) continue;
              const victim = board[ep.pawn];
              if (victim && victim.owner === q && victim.type === 'P') {
                add(from, to, { captured: victim, captureAt: ep.pawn });
              }
            }
          }
        }
        break;
      }
      case 'N':
        for (const to of KNIGHT[from]) if (canLand(to)) add(from, to);
        break;
      case 'K':
        for (const to of KING[from]) if (canLand(to)) add(from, to);
        break;
      default: {
        const rays = pc.type === 'R' ? ORTHO_RAYS[from] : pc.type === 'B' ? DIAG_RAYS[from] : [...ORTHO_RAYS[from], ...DIAG_RAYS[from]];
        const seen = new Set<number>();
        for (const ray of rays) {
          for (const to of ray) {
            const t = board[to];
            if (t && t.owner === p) break;
            if (!seen.has(to)) {
              seen.add(to);
              add(from, to);
            }
            if (t) break;
          }
        }
      }
    }
  }
  moves.push(...castlingMoves(state, p));
  return moves;
}

function castlingMoves(state: GameState, p: Player): Move[] {
  const { board } = state;
  const e1 = cellAt(p, 4, 1);
  const king = board[e1];
  if (!king || king.type !== 'K' || king.owner !== p || king.moved) return [];
  const opp = opponents(state, p);
  const attacked = (c: number) => opp.some((q) => isAttacked(board, c, q));
  if (attacked(e1)) return [];
  const out: Move[] = [];
  const sides: { side: 'K' | 'Q'; rookFile: number; empty: number[]; safe: number[]; kingTo: number; rookTo: number }[] = [
    { side: 'K', rookFile: 7, empty: [5, 6], safe: [5, 6], kingTo: 6, rookTo: 5 },
    { side: 'Q', rookFile: 0, empty: [1, 2, 3], safe: [3, 2], kingTo: 2, rookTo: 3 },
  ];
  for (const s of sides) {
    const rookFrom = cellAt(p, s.rookFile, 1);
    const rook = board[rookFrom];
    if (!rook || rook.type !== 'R' || rook.owner !== p || rook.moved) continue;
    if (s.empty.some((f) => board[cellAt(p, f, 1)])) continue;
    if (s.safe.some((f) => attacked(cellAt(p, f, 1)))) continue;
    out.push({
      from: e1,
      to: cellAt(p, s.kingTo, 1),
      piece: 'K',
      castle: { rookFrom, rookTo: cellAt(p, s.rookTo, 1), side: s.side },
    });
  }
  return out;
}

/** Apply only the piece movement of a move to a copy of the board. */
export function applyToBoard(board: Board, m: Move): Board {
  const b = board.slice();
  const pc = b[m.from]!;
  if (m.captureAt !== undefined) b[m.captureAt] = null;
  b[m.from] = null;
  b[m.to] = { ...pc, type: m.promotion ?? pc.type, moved: true };
  if (m.castle) {
    const rook = b[m.castle.rookFrom]!;
    b[m.castle.rookFrom] = null;
    b[m.castle.rookTo] = { ...rook, moved: true };
  }
  return b;
}

export function legalMoves(state: GameState, p: Player = state.turn): Move[] {
  if (state.result || !state.alive[p]) return [];
  const opp = opponents(state, p);
  return pseudoMoves(state, p).filter((m) => {
    const b = applyToBoard(state.board, m);
    const k = kingCell(b, p);
    return !opp.some((q) => isAttacked(b, k, q));
  });
}

function eliminate(state: GameState, e: Elimination) {
  if (!state.alive[e.player]) return;
  state.alive[e.player] = false;
  state.ep[e.player] = null;
  state.eliminations.push(e);
  // A fallen player's army leaves the board.
  for (let i = 0; i < NUM_CELLS; i++) if (state.board[i]?.owner === e.player) state.board[i] = null;
}

function aliveCount(state: GameState): number {
  return state.alive.filter(Boolean).length;
}

function hasOnlyKings(state: GameState): boolean {
  return state.board.every((pc) => !pc || pc.type === 'K');
}

/**
 * Pass the turn to the next living player. A player with no legal moves is
 * eliminated on the spot (checkmate if in check, stalemate otherwise).
 */
function advanceTurn(state: GameState, newElims: Elimination[]) {
  let p = state.turn;
  for (let guard = 0; guard < 4; guard++) {
    if (aliveCount(state) <= 1) break;
    p = nextPlayer(p);
    if (!state.alive[p]) continue;
    state.turn = p;
    if (legalMoves(state, p).length > 0) return;
    const by = checkers(state, p);
    const e: Elimination = { player: p, reason: by.length ? 'checkmate' : 'stalemate', by, ply: state.ply };
    eliminate(state, e);
    newElims.push(e);
  }
  finishIfOver(state);
}

function finishIfOver(state: GameState) {
  const alive = PLAYERS.filter((p) => state.alive[p]);
  if (alive.length === 1) {
    state.result = { kind: 'win', winner: alive[0] };
    state.turn = alive[0];
  } else if (alive.length === 0) {
    state.result = { kind: 'draw', reason: 'no players left' };
  } else if (hasOnlyKings(state)) {
    state.result = { kind: 'draw', reason: 'only kings remain' };
  } else if (state.quietPlies >= 50 * alive.length) {
    state.result = { kind: 'draw', reason: `50 rounds without a capture or pawn move` };
  }
}

function cloneState(s: GameState): GameState {
  return {
    ...s,
    board: s.board.slice(),
    alive: [...s.alive] as GameState['alive'],
    ep: [...s.ep] as GameState['ep'],
    eliminations: s.eliminations.slice(),
    captures: s.captures.map((c) => c.slice()) as GameState['captures'],
    log: s.log.slice(),
  };
}

export function sameMove(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && (a.promotion ?? null) === (b.promotion ?? null);
}

/** Play a move for the side to move. Throws if the move is illegal. */
export function play(state: GameState, move: Move): GameState {
  const m = legalMoves(state).find((x) => sameMove(x, move));
  if (!m) throw new Error('illegal move');
  const p = state.turn;
  const s = cloneState(state);
  s.ply++;
  s.ep[p] = null;
  s.board = applyToBoard(s.board, m);
  if (m.passed !== undefined) s.ep[p] = { passed: m.passed, pawn: m.to };
  s.quietPlies = m.captured || m.piece === 'P' ? 0 : s.quietPlies + 1;

  const elims: Elimination[] = [];
  if (m.captured) {
    s.captures[p].push(m.captured);
    if (m.captured.type === 'K') {
      const e: Elimination = { player: m.captured.owner, reason: 'king-captured', by: [p], ply: s.ply };
      eliminate(s, e);
      elims.push(e);
    }
  }
  const checks = opponents(s, p).filter((q) => {
    const k = kingCell(s.board, q);
    return k >= 0 && isAttacked(s.board, k, p);
  });
  advanceTurn(s, elims);
  s.log.push({ ply: s.ply, player: p, move: m, checks, eliminations: elims });
  return s;
}

/** The side to move gives up. */
export function resign(state: GameState, p: Player = state.turn): GameState {
  if (state.result || !state.alive[p]) return state;
  const s = cloneState(state);
  const e: Elimination = { player: p, reason: 'resigned', by: [], ply: s.ply };
  eliminate(s, e);
  const elims = [e];
  if (s.turn === p) advanceTurn(s, elims);
  else finishIfOver(s);
  s.log.push({ ply: s.ply, player: p, move: null, checks: [], eliminations: elims });
  return s;
}

export function materialOf(board: Board, p: Player): number {
  let total = 0;
  for (const pc of board) if (pc && pc.owner === p) total += PIECE_VALUE[pc.type];
  return total;
}

/** Square name with segment initial, e.g. "Oe4" for Onyx's e4. */
export function squareName(cell: number): string {
  const c = CELLS[cell];
  return PLAYER_NAMES[c.seg][0] + c.square;
}

export function moveText(m: Move): string {
  if (m.castle) return m.castle.side === 'K' ? 'O-O' : 'O-O-O';
  const piece = m.piece === 'P' ? '' : m.piece;
  const sep = m.captured ? '×' : '–';
  const promo = m.promotion ? `=${m.promotion}` : '';
  const ep = m.captured && m.captureAt !== m.to ? ' e.p.' : '';
  return `${piece}${squareName(m.from)}${sep}${squareName(m.to)}${promo}${ep}`;
}
