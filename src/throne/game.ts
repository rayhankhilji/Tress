import {
  DIAG_LINES,
  INNER_RING,
  KING,
  KNIGHT,
  NUM_CELLS,
  ORTHO_LINES,
  PAWN,
  PLAYERS,
  THRONE,
  type Player,
  cellAt,
  cells,
  isPromotionCell,
  nextPlayer,
  sq,
} from './geometry';

export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export interface Piece {
  id: number;
  type: PieceType;
  owner: Player;
  moved: boolean;
  /** Pawns only: has crossed the middle and now walks outward. */
  crossed: boolean;
}

export type Board = (Piece | null)[];

export interface Move {
  from: number;
  to: number;
  piece: PieceType;
  captured?: Piece;
  promotion?: PieceType;
  crosses?: boolean;
}

export const POINTS: Record<PieceType, number> = { K: 15, Q: 9, R: 5, B: 3, N: 3, P: 1 };
export const PLAYER_NAMES = ['Ivory', 'Onyx', 'Ember'] as const;

export interface Settings {
  /** The game ends on points after this many full rounds. */
  roundLimit: number;
}

export const DEFAULT_SETTINGS: Settings = { roundLimit: 30 };

export type Result =
  | { kind: 'throne'; winner: Player }
  | { kind: 'points'; winners: Player[] };

export interface LogEntry {
  ply: number;
  player: Player;
  move: Move | null;
  /** Set when a king was captured and sent home. */
  kingTaken?: Player;
}

export interface State {
  board: Board;
  turn: Player;
  ply: number;
  scores: [number, number, number];
  kingsTaken: [number, number, number];
  /** A freshly respawned king can't be captured until its owner has moved. */
  shield: [boolean, boolean, boolean];
  captures: [Piece[], Piece[], Piece[]];
  log: LogEntry[];
  result: Result | null;
  settings: Settings;
  nextId: number;
}

const BACK_RANK: PieceType[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
const LETTERS = 'abcdefgh';

export function newGame(settings: Settings = DEFAULT_SETTINGS): State {
  const board: Board = new Array(NUM_CELLS).fill(null);
  let id = 0;
  for (const p of PLAYERS) {
    for (let f = 0; f < 8; f++) {
      board[sq(p, `${LETTERS[f]}1`)] = { id: id++, type: BACK_RANK[f], owner: p, moved: false, crossed: false };
      board[sq(p, `${LETTERS[f]}2`)] = { id: id++, type: 'P', owner: p, moved: false, crossed: false };
    }
  }
  return fromBoard(board, 0, settings, id);
}

export function fromBoard(board: Board, turn: Player = 0, settings: Settings = DEFAULT_SETTINGS, nextId = 1000): State {
  return {
    board,
    turn,
    ply: 0,
    scores: [0, 0, 0],
    kingsTaken: [0, 0, 0],
    shield: [false, false, false],
    captures: [[], [], []],
    log: [],
    result: null,
    settings,
    nextId,
  };
}

export const round = (s: State) => Math.floor(s.ply / 3) + 1;

export function kingCell(board: Board, p: Player): number {
  for (let i = 0; i < NUM_CELLS; i++) {
    const pc = board[i];
    if (pc && pc.type === 'K' && pc.owner === p) return i;
  }
  return -1;
}

/** Rule switches, kept tweakable for balance testing. */
export const RULES = { throneKingOnly: true };

const canEnterThrone = (t: PieceType) => (RULES.throneKingOnly ? t === 'K' : t === 'K' || t === 'Q' || t === 'R' || t === 'B');

/** Every cell the piece on `from` attacks (could capture on), ignoring shields. */
export function attacks(board: Board, from: number): number[] {
  const pc = board[from];
  if (!pc) return [];
  const out: number[] = [];
  if (from === THRONE) {
    // From the Throne, one step back onto the inner ring.
    return canEnterThrone(pc.type) ? INNER_RING.slice() : [];
  }
  switch (pc.type) {
    case 'P': {
      const info = pc.crossed ? PAWN.crossed[from] : PAWN.home[from];
      for (const c of info.captures) out.push(c.to);
      return out;
    }
    case 'N':
      return KNIGHT[from];
    case 'K':
      out.push(...KING[from]);
      break;
    default: {
      const lines = pc.type === 'R' ? ORTHO_LINES[from] : pc.type === 'B' ? DIAG_LINES[from] : [...ORTHO_LINES[from], ...DIAG_LINES[from]];
      for (const line of lines) {
        for (const c of line) {
          out.push(c);
          if (board[c]) break;
        }
      }
    }
  }
  if (cells[from].ring === 0 && canEnterThrone(pc.type)) out.push(THRONE);
  return out;
}

export function isAttackedBy(board: Board, target: number, by: Player): boolean {
  for (let i = 0; i < NUM_CELLS; i++) {
    const pc = board[i];
    if (pc && pc.owner === by && attacks(board, i).includes(target)) return true;
  }
  return false;
}

/** Opponents threatening p's king right now (shield ignored). */
export function kingThreats(s: State, p: Player): Player[] {
  const k = kingCell(s.board, p);
  if (k < 0) return [];
  return PLAYERS.filter((q) => q !== p && isAttackedBy(s.board, k, q));
}

export function legalMoves(s: State, p: Player = s.turn): Move[] {
  if (s.result) return [];
  const { board } = s;
  const moves: Move[] = [];
  const target = (to: number) => {
    const t = board[to];
    if (!t) return { ok: true as const, cap: undefined };
    if (t.owner === p) return { ok: false as const };
    if (t.type === 'K' && s.shield[t.owner]) return { ok: false as const };
    return { ok: true as const, cap: t };
  };

  for (let from = 0; from < NUM_CELLS; from++) {
    const pc = board[from];
    if (!pc || pc.owner !== p) continue;
    if (pc.type === 'P') {
      const info = pc.crossed ? PAWN.crossed[from] : PAWN.home[from];
      const addPawn = (to: number, crosses: boolean, cap?: Piece) => {
        const willCross = pc.crossed || crosses;
        const m: Move = { from, to, piece: 'P', captured: cap, crosses: crosses || undefined };
        if (willCross && isPromotionCell(to)) {
          for (const promo of ['Q', 'R', 'B', 'N'] as PieceType[]) moves.push({ ...m, promotion: promo });
        } else moves.push(m);
      };
      if (info.push && !board[info.push.to]) {
        addPawn(info.push.to, info.push.crosses);
        if (info.double !== null && !pc.moved && !board[info.double]) addPawn(info.double, false);
      }
      for (const c of info.captures) {
        const t = board[c.to];
        if (!t) continue;
        const r = target(c.to);
        if (r.ok && r.cap) addPawn(c.to, c.crosses, r.cap);
      }
      continue;
    }
    const seen = new Set<number>();
    for (const to of attacks(board, from)) {
      if (seen.has(to)) continue;
      seen.add(to);
      const r = target(to);
      if (r.ok) moves.push({ from, to, piece: pc.type, captured: r.cap });
    }
  }
  return moves;
}

/** Where a captured king reappears: its e1, else the nearest free home cell. */
export function respawnCell(board: Board, p: Player): number {
  const order = ['e1', 'd1', 'f1', 'c1', 'g1', 'b1', 'h1', 'a1', 'e2', 'd2', 'f2', 'c2', 'g2', 'b2', 'h2', 'a2'];
  for (const name of order) {
    const c = sq(p, name);
    if (!board[c]) return c;
  }
  // Fall back to any free cell in the player's sector, outermost first.
  for (let r = 4; r >= 0; r--) {
    for (let f = 0; f < 8; f++) {
      const c = cellAt(r, 10 * p + f);
      if (c >= 0 && !board[c]) return c;
    }
  }
  return -1;
}

/**
 * Apply a move without validating it. Used by play() and by the bots' search,
 * so it skips the move log.
 */
export function applyMove(s: State, m: Move, withLog = false): State {
  const p = s.turn;
  const board = s.board.slice();
  const pc = board[m.from]!;
  const scores = s.scores.slice() as State['scores'];
  const kingsTaken = s.kingsTaken.slice() as State['kingsTaken'];
  const shield = s.shield.slice() as State['shield'];
  let captures = s.captures;
  let nextId = s.nextId;
  let kingTaken: Player | undefined;

  shield[p] = false;
  board[m.from] = null;
  board[m.to] = {
    ...pc,
    type: m.promotion ?? pc.type,
    moved: true,
    crossed: pc.crossed || !!m.crosses,
  };

  if (m.captured) {
    scores[p] += POINTS[m.captured.type];
    if (withLog) {
      captures = captures.map((c) => c.slice()) as State['captures'];
      captures[p].push(m.captured);
    }
    if (m.captured.type === 'K') {
      const victim = m.captured.owner;
      kingsTaken[p]++;
      kingTaken = victim;
      const home = respawnCell(board, victim);
      if (home >= 0) board[home] = { id: nextId++, type: 'K', owner: victim, moved: true, crossed: false };
      shield[victim] = true;
    }
  }

  const ply = s.ply + 1;
  const turn = nextPlayer(p);
  const next: State = {
    ...s,
    board,
    turn,
    ply,
    scores,
    kingsTaken,
    shield,
    captures,
    nextId,
    log: withLog ? [...s.log, { ply, player: p, move: m, kingTaken }] : s.log,
  };
  next.result = judge(next);
  return next;
}

/** Decide whether the game is over at the start of `s.turn`'s turn. */
export function judge(s: State): Result | null {
  const onThrone = s.board[THRONE];
  if (onThrone && onThrone.type === 'K' && onThrone.owner === s.turn) {
    return { kind: 'throne', winner: s.turn };
  }
  if (s.ply >= s.settings.roundLimit * 3) {
    const best = Math.max(...s.scores);
    return { kind: 'points', winners: PLAYERS.filter((p) => s.scores[p] === best) };
  }
  return null;
}

export function sameMove(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && (a.promotion ?? null) === (b.promotion ?? null);
}

/** Play a validated move for the side to move. */
export function play(s: State, move: Move): State {
  const m = legalMoves(s).find((x) => sameMove(x, move));
  if (!m) throw new Error('illegal move');
  return applyMove(s, m, true);
}

/** Skip a turn (only used when a player has no moves at all). */
export function pass(s: State): State {
  const ply = s.ply + 1;
  const shield = s.shield.slice() as State['shield'];
  shield[s.turn] = false;
  const next: State = { ...s, ply, shield, turn: nextPlayer(s.turn), log: [...s.log, { ply, player: s.turn, move: null }] };
  next.result = judge(next);
  return next;
}

export function squareName(cell: number): string {
  if (cell === THRONE) return 'Throne';
  const c = cells[cell];
  return PLAYER_NAMES[c.sector][0] + c.square;
}

export function moveText(m: Move): string {
  const piece = m.piece === 'P' ? '' : m.piece;
  return `${piece}${squareName(m.from)}${m.captured ? '×' : '–'}${squareName(m.to)}${m.promotion ? `=${m.promotion}` : ''}`;
}
