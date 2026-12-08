import {
  type Color,
  type HandType,
  type Move,
  type Position,
  VALUE,
  findLegal,
  hasLegalMove,
  inCheck,
  makeMove,
  toSan,
  startPosition,
} from './chess';

/**
 * Tress: three players, three ordinary chessboards, one per pair.
 *
 *   board 0: Ivory (white) vs Onyx  (black)
 *   board 1: Onyx  (white) vs Ember (black)
 *   board 2: Ember (white) vs Ivory (black)
 *
 * Every board is its own real-time game with its own chess clock: you move
 * on whichever of your boards is waiting for you, whenever you like. A piece
 * you capture lands in your hand on your other board straight away. The
 * first checkmate (or flag) on any board ends the whole game.
 *
 * Everything here is pure and serialisable so the same code runs in the
 * browser and on the server. Times are milliseconds on one shared clock.
 */

export type Player = 0 | 1 | 2;
export const PLAYERS: readonly Player[] = [0, 1, 2];
export const SEAT_NAMES = ['Ivory', 'Onyx', 'Ember'] as const;
export const BOARD_COUNT = 3;

export const whiteOf = (board: number): Player => board as Player;
export const blackOf = (board: number): Player => ((board + 1) % 3) as Player;
export const playerOn = (board: number, c: Color): Player => (c === 'w' ? whiteOf(board) : blackOf(board));
export const colorOf = (board: number, p: Player): Color => (whiteOf(board) === p ? 'w' : 'b');
/** The two boards a player plays on: [as white, as black]. */
export const boardsOf = (p: Player): [number, number] => [p, (p + 2) % 3];
export const otherBoard = (p: Player, board: number): number => {
  const [a, b] = boardsOf(p);
  return board === a ? b : a;
};
export const opponentOn = (board: number, p: Player): Player =>
  whiteOf(board) === p ? blackOf(board) : whiteOf(board);
/** The board a player is not on. */
export const boardWithout = (p: Player): number => (p + 1) % 3;

export type BoardStatus = 'live' | 'mate' | 'stalemate' | 'flag';

export interface Clock {
  w: number;
  b: number;
}

export interface TriBoard {
  pos: Position;
  status: BoardStatus;
  last: Move | null;
  /** Remaining time for each side, as of `since`. The side to move's clock runs from `since`. */
  clock: Clock;
  since: number;
}

export interface Settings {
  baseMs: number;
  incMs: number;
}

export const TIME_CONTROLS: { id: string; label: string; kind: string; base: number; inc: number }[] = [
  { id: '3+2', label: '3 | 2', kind: 'Blitz', base: 3, inc: 2 },
  { id: '5+3', label: '5 | 3', kind: 'Blitz', base: 5, inc: 3 },
  { id: '10+5', label: '10 | 5', kind: 'Rapid', base: 10, inc: 5 },
  { id: '15+10', label: '15 | 10', kind: 'Rapid', base: 15, inc: 10 },
  { id: '30+0', label: '30 min', kind: 'Classical', base: 30, inc: 0 },
];
export const settingsFor = (id: string): Settings => {
  const tc = TIME_CONTROLS.find((t) => t.id === id) ?? TIME_CONTROLS[2];
  return { baseMs: tc.base * 60_000, incMs: tc.inc * 1000 };
};

export type Result =
  | { kind: 'mate' | 'time'; winner: Player; loser: Player; board: number }
  | { kind: 'resign'; loser: Player; winners: Player[] }
  | { kind: 'points'; winners: Player[] };

export interface LogEntry {
  board: number;
  player: Player;
  san: string;
  at: number;
  /** A captured piece that jumped to the capturer's other board. */
  gift?: { piece: HandType; toBoard: number };
  check?: boolean;
}

export interface State {
  boards: TriBoard[];
  scores: [number, number, number];
  result: Result | null;
  log: LogEntry[];
  settings: Settings;
  /** Clocks start (and moves are allowed) from here; a short countdown precedes it. */
  startAt: number;
  endAt: number | null;
}

export const COUNTDOWN_MS = 3000;

export function newGame(settings: Settings, now: number, countdown = COUNTDOWN_MS): State {
  const startAt = now + countdown;
  return {
    boards: [0, 1, 2].map((b) => ({
      pos: startPosition(b * 1000),
      status: 'live' as BoardStatus,
      last: null,
      clock: { w: settings.baseMs, b: settings.baseMs },
      since: startAt,
    })),
    scores: [0, 0, 0],
    result: null,
    log: [],
    settings,
    startAt,
    endAt: null,
  };
}

export const moverOn = (s: State, board: number): Player => playerOn(board, s.boards[board].pos.turn);

/** Live clock values for a board at time `now`. */
export function clockAt(s: State, board: number, now: number): Clock {
  const b = s.boards[board];
  if (b.status !== 'live' || s.result) return b.clock;
  const run = Math.max(0, now - Math.max(b.since, s.startAt));
  const c = { ...b.clock };
  c[b.pos.turn] -= run;
  return c;
}

/** True if `p` may move on `board` right now. */
export function canMove(s: State, board: number, p: Player, now: number): boolean {
  const b = s.boards[board];
  return !s.result && now >= s.startAt && b.status === 'live' && moverOn(s, board) === p;
}

export type MoveRequest = Pick<Move, 'from' | 'to'> & Partial<Pick<Move, 'drop' | 'piece' | 'promotion'>>;

/**
 * Play a move on one board. Returns the new state, or null if the move isn't
 * legal right now. If the mover's clock has already run out, the flag is
 * recorded instead and the move is ignored.
 */
export function applyMove(s: State, board: number, req: MoveRequest, now: number): State | null {
  if (s.result || now < s.startAt) return null;
  const b = s.boards[board];
  if (b.status !== 'live') return null;
  const flagged = checkFlags(s, now);
  if (flagged.result) return flagged;
  const move = findLegal(b.pos, req as Move);
  if (!move) return null;

  const turn = b.pos.turn;
  const mover = playerOn(board, turn);
  const clock = clockAt(s, board, now);
  clock[turn] += s.settings.incMs;
  const pos = makeMove(b.pos, move);
  const boards = s.boards.slice();
  const scores = s.scores.slice() as State['scores'];
  const entry: LogEntry = { board, player: mover, san: toSan(b.pos, move), at: now };

  if (move.captured) {
    const piece: HandType = move.captured.promoted ? 'P' : (move.captured.type as HandType);
    const to = otherBoard(mover, board);
    const c = colorOf(to, mover);
    const tb = boards[to];
    boards[to] = {
      ...tb,
      pos: { ...tb.pos, hands: { ...tb.pos.hands, [c]: { ...tb.pos.hands[c], [piece]: tb.pos.hands[c][piece] + 1 } } },
    };
    scores[mover] += VALUE[move.captured.type];
    entry.gift = { piece, toBoard: to };
  }

  let status: BoardStatus = 'live';
  let result: Result | null = null;
  const check = inCheck(pos);
  if (check) entry.check = true;
  if (!hasLegalMove(pos)) {
    if (check) {
      status = 'mate';
      result = { kind: 'mate', winner: mover, loser: playerOn(board, pos.turn), board };
      entry.san += '#';
      entry.check = false;
    } else status = 'stalemate';
  } else if (check) entry.san += '+';

  boards[board] = { pos, status, last: move, clock, since: now };
  const next: State = { ...s, boards, scores, log: [...s.log, entry] };
  if (result) return finish(next, result, now);
  if (boards.every((x) => x.status !== 'live')) return finish(next, { kind: 'points', winners: leaders(scores, PLAYERS) }, now);
  return next;
}

function finish(s: State, result: Result, now: number): State {
  // Freeze every clock at the moment the game ended.
  const boards = s.boards.map((b, i) => ({ ...b, clock: clockAt(s, i, now), since: now }));
  return { ...s, boards, result, endAt: now };
}

const leaders = (scores: number[], among: readonly Player[]): Player[] => {
  const best = Math.max(...among.map((p) => scores[p]));
  return among.filter((p) => scores[p] === best);
};

/** If any side to move has run out of time, that player loses. */
export function checkFlags(s: State, now: number): State {
  if (s.result || now < s.startAt) return s;
  let first: { board: number; at: number } | null = null;
  s.boards.forEach((b, i) => {
    if (b.status !== 'live') return;
    const at = Math.max(b.since, s.startAt) + b.clock[b.pos.turn];
    if (at <= now && (!first || at < first.at)) first = { board: i, at };
  });
  if (!first) return s;
  const { board, at } = first as { board: number; at: number };
  const b = s.boards[board];
  const loser = playerOn(board, b.pos.turn);
  const winner = opponentOn(board, loser);
  const ended = finish(s, { kind: 'time', winner, loser, board }, at);
  ended.boards[board] = { ...ended.boards[board], status: 'flag', clock: { ...ended.boards[board].clock, [b.pos.turn]: 0 } };
  return ended;
}

/** When the next flag could fall, or null if no clock is running. */
export function nextFlagAt(s: State): number | null {
  if (s.result) return null;
  let at: number | null = null;
  for (const b of s.boards) {
    if (b.status !== 'live') continue;
    const t = Math.max(b.since, s.startAt) + b.clock[b.pos.turn];
    if (at === null || t < at) at = t;
  }
  return at;
}

export function resign(s: State, p: Player, now: number): State {
  if (s.result) return s;
  const others = PLAYERS.filter((q) => q !== p);
  return finish(s, { kind: 'resign', loser: p, winners: leaders(s.scores, others) }, now);
}

/** Move every timestamp forward by `dt` (used to pause local games). */
export function shiftTime(s: State, dt: number): State {
  return {
    ...s,
    startAt: s.startAt + dt,
    boards: s.boards.map((b) => ({ ...b, since: b.since + dt })),
  };
}

export const winnersOf = (r: Result): Player[] => ('winners' in r ? r.winners : [r.winner]);
export const losersOf = (r: Result): Player[] => (r.kind === 'points' ? [] : [r.loser]);

/** Final standings, best first. */
export function standings(s: State): Player[] {
  if (!s.result) return [...PLAYERS].sort((a, b) => s.scores[b] - s.scores[a]);
  const w = winnersOf(s.result);
  const l = losersOf(s.result);
  const rank = (p: Player) => (w.includes(p) ? 0 : l.includes(p) ? 2 : 1);
  return [...PLAYERS].sort((a, b) => rank(a) - rank(b) || s.scores[b] - s.scores[a]);
}

/** Material balance of a board from white's point of view (pieces on board plus hands). */
export function materialOn(pos: Position): number {
  let v = 0;
  for (const p of pos.sq) if (p) v += (p.color === 'w' ? 1 : -1) * VALUE[p.type];
  for (const t of Object.keys(pos.hands.w) as HandType[]) v += (pos.hands.w[t] - pos.hands.b[t]) * VALUE[t];
  return v;
}
