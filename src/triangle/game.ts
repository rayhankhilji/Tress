import {
  type Color,
  type HandType,
  type Move,
  type Position,
  VALUE,
  inCheck,
  legalMoves,
  makeMove,
  sameMove,
  startPosition,
} from './chess';

/**
 * Triangle: three players, three ordinary chessboards, one per pair.
 *
 *   board 0: Ivory (white) vs Onyx  (black)
 *   board 1: Onyx  (white) vs Ember (black)
 *   board 2: Ember (white) vs Ivory (black)
 *
 * Every turn ("tick") each live board makes one move, all at the same time.
 * On even ticks the white side of every board moves, on odd ticks the black
 * side, so every player moves exactly once per tick, alternating between
 * their two games. A captured piece goes into the capturer's hand on their
 * other board. The first checkmate on any board ends the game.
 */

export type Player = 0 | 1 | 2;
export const PLAYERS: readonly Player[] = [0, 1, 2];
export const PLAYER_NAMES = ['Ivory', 'Onyx', 'Ember'] as const;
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
export const opponentOn = (board: number, p: Player): Player => (whiteOf(board) === p ? blackOf(board) : whiteOf(board));

export type BoardStatus = 'live' | 'mate' | 'stalemate';

export interface TriBoard {
  pos: Position;
  status: BoardStatus;
  /** Last move played on this board. */
  last: Move | null;
}

export interface Settings {
  /** Moves per player per board before the game is decided on points. */
  moveLimit: number;
}
export const DEFAULT_SETTINGS: Settings = { moveLimit: 60 };

export type Result =
  | { kind: 'mate'; winners: Player[]; losers: Player[]; boards: number[] }
  | { kind: 'points'; winners: Player[] }
  | { kind: 'resign'; loser: Player; winners: Player[] };

export interface TickEntry {
  tick: number;
  moves: (Move | null)[];
  /** Pieces that changed boards this tick. */
  transfers: { player: Player; piece: HandType; toBoard: number }[];
}

export interface State {
  boards: TriBoard[];
  tick: number;
  scores: [number, number, number];
  result: Result | null;
  log: TickEntry[];
  settings: Settings;
}

export function newGame(settings: Settings = DEFAULT_SETTINGS): State {
  return {
    boards: [0, 1, 2].map((b) => ({ pos: startPosition(b * 1000), status: 'live' as BoardStatus, last: null })),
    tick: 0,
    scores: [0, 0, 0],
    result: null,
    log: [],
    settings,
  };
}

/** Colour to move on every live board this tick. */
export const phase = (s: State): Color => (s.tick % 2 === 0 ? 'w' : 'b');

/** The player who must move on `board` this tick, or null if the board is finished. */
export function moverOn(s: State, board: number): Player | null {
  const b = s.boards[board];
  if (s.result || b.status !== 'live') return null;
  return playerOn(board, b.pos.turn);
}

/** Boards waiting for a move this tick. */
export function liveBoards(s: State): number[] {
  return [0, 1, 2].filter((b) => moverOn(s, b) !== null);
}

export function boardMoves(s: State, board: number): Move[] {
  if (moverOn(s, board) === null) return [];
  return legalMoves(s.boards[board].pos);
}

/**
 * Play one tick: `moves[b]` is the move for each live board (ignored for
 * finished boards). Throws if a move is illegal.
 */
export function resolveTick(s: State, moves: (Move | null)[]): State {
  if (s.result) return s;
  const boards = s.boards.map((b) => ({ ...b }));
  const scores = s.scores.slice() as State['scores'];
  const played: (Move | null)[] = [null, null, null];
  const transfers: TickEntry['transfers'] = [];
  const gifts: { player: Player; board: number; piece: HandType }[] = [];

  for (let b = 0; b < 3; b++) {
    const mover = moverOn(s, b);
    if (mover === null) continue;
    const req = moves[b];
    const m = req && legalMoves(boards[b].pos).find((x) => sameMove(x, req));
    if (!m) throw new Error(`illegal or missing move on board ${b}`);
    boards[b] = { ...boards[b], pos: makeMove(boards[b].pos, m), last: m };
    played[b] = m;
    if (m.captured) {
      scores[mover] += VALUE[m.captured.type];
      const piece: HandType = m.captured.promoted ? 'P' : (m.captured.type as HandType);
      const to = otherBoard(mover, b);
      gifts.push({ player: mover, board: to, piece });
      transfers.push({ player: mover, piece, toBoard: to });
    }
  }

  // Captured pieces arrive in hands once every board has moved.
  for (const g of gifts) {
    const c = colorOf(g.board, g.player);
    const pos = boards[g.board].pos;
    boards[g.board] = {
      ...boards[g.board],
      pos: { ...pos, hands: { ...pos.hands, [c]: { ...pos.hands[c], [g.piece]: pos.hands[c][g.piece] + 1 } } },
    };
  }

  const next: State = { ...s, boards, scores, tick: s.tick + 1, log: [...s.log, { tick: s.tick, moves: played, transfers }] };

  // Anyone left without a legal move: checkmate ends the game, stalemate freezes that board.
  const winners: Player[] = [];
  const losers: Player[] = [];
  const mateBoards: number[] = [];
  for (let b = 0; b < 3; b++) {
    const board = boards[b];
    if (board.status !== 'live') continue;
    if (legalMoves(board.pos).length) continue;
    const toMove = playerOn(b, board.pos.turn);
    if (inCheck(board.pos)) {
      boards[b] = { ...board, status: 'mate' };
      losers.push(toMove);
      winners.push(opponentOn(b, toMove));
      mateBoards.push(b);
    } else {
      boards[b] = { ...board, status: 'stalemate' };
    }
  }
  if (losers.length) {
    next.result = { kind: 'mate', winners: [...new Set(winners)].filter((w) => !losers.includes(w)), losers, boards: mateBoards };
    if (!next.result.winners.length) next.result = pointsResult(next);
  } else if (next.tick >= s.settings.moveLimit * 2 || boards.every((b) => b.status !== 'live')) {
    next.result = pointsResult(next);
  }
  return next;
}

function pointsResult(s: State): Result {
  const best = Math.max(...s.scores);
  return { kind: 'points', winners: PLAYERS.filter((p) => s.scores[p] === best) };
}

export function resign(s: State, p: Player): State {
  if (s.result) return s;
  const others = PLAYERS.filter((q) => q !== p);
  const best = Math.max(...others.map((q) => s.scores[q]));
  return { ...s, result: { kind: 'resign', loser: p, winners: others.filter((q) => s.scores[q] === best) } };
}

/** Final standings, best first. */
export function standings(s: State): Player[] {
  if (!s.result) return [...PLAYERS].sort((a, b) => s.scores[b] - s.scores[a]);
  const r = s.result;
  const losers = r.kind === 'mate' ? r.losers : r.kind === 'resign' ? [r.loser] : [];
  const rank = (p: Player) => (r.winners.includes(p) ? 0 : losers.includes(p) ? 2 : 1);
  return [...PLAYERS].sort((a, b) => rank(a) - rank(b) || s.scores[b] - s.scores[a]);
}
