import { describe, expect, it } from 'vitest';
import { chooseMove } from '../src/triangle/ai';
import {
  type Move,
  type Position,
  emptyHand,
  findLegal,
  hasLegalMove,
  legalMoves,
  makeMove,
  startPosition,
  toSan,
} from '../src/triangle/chess';
import {
  type MoveRequest,
  type State,
  applyMove,
  boardsOf,
  checkFlags,
  clockAt,
  colorOf,
  moverOn,
  newGame,
  nextFlagAt,
  otherBoard,
  resign,
  shiftTime,
} from '../src/triangle/game';
import { type RoomData, handle, newRoom, viewFor } from '../src/triangle/room';

const S = (name: string) => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;
const req = (from: string, to: string): MoveRequest => ({ from: S(from), to: S(to) });
const play = (p: Position, moves: [string, string][]) =>
  moves.reduce((pos, [f, t]) => makeMove(pos, legalMoves(pos).find((m) => m.from === S(f) && m.to === S(t))!), p);

const SETTINGS = { baseMs: 60_000, incMs: 2_000 };
/** A game whose clocks start at t = 0. */
const fresh = () => newGame(SETTINGS, 0, 0);

function mv(s: State, board: number, from: string, to: string, at: number): State {
  const next = applyMove(s, board, req(from, to), at);
  if (!next) throw new Error(`illegal ${from}-${to} on board ${board}`);
  return next;
}

describe('chess engine', () => {
  it('has 20 opening moves and perft(2) = 400', () => {
    const p = startPosition();
    const moves = legalMoves(p);
    expect(moves).toHaveLength(20);
    expect(moves.reduce((n, m) => n + legalMoves(makeMove(p, m)).length, 0)).toBe(400);
  });

  it('perft(3) = 8902', () => {
    const p = startPosition();
    let n = 0;
    for (const a of legalMoves(p)) for (const b of legalMoves(makeMove(p, a))) n += legalMoves(makeMove(makeMove(p, a), b)).length;
    expect(n).toBe(8902);
  });

  it('allows drops on empty squares, but no pawns on the first or last rank', () => {
    const p = { ...startPosition(), hands: { w: { ...emptyHand(), P: 1, N: 1 }, b: emptyHand() } };
    const drops = legalMoves(p).filter((m) => m.drop);
    expect(drops.filter((m) => m.piece === 'N')).toHaveLength(32);
    expect(drops.filter((m) => m.piece === 'P')).toHaveLength(32);
    const after = makeMove(p, drops.find((m) => m.piece === 'N')!);
    expect(after.hands.w.N).toBe(0);
  });

  it('writes standard notation', () => {
    const p = startPosition();
    const san = (pos: Position, f: string, t: string) => toSan(pos, findLegal(pos, req(f, t))!);
    expect(san(p, 'g1', 'f3')).toBe('Nf3');
    expect(san(p, 'e2', 'e4')).toBe('e4');
    const q = play(p, [['e2', 'e4'], ['d7', 'd5']]);
    expect(san(q, 'e4', 'd5')).toBe('exd5');
    const r = play(p, [['d2', 'd4'], ['a7', 'a6'], ['g1', 'f3'], ['a6', 'a5']]);
    expect(san(r, 'b1', 'd2')).toBe('Nbd2');
    const h = { ...p, hands: { w: { ...emptyHand(), N: 1 }, b: emptyHand() } };
    expect(toSan(h, { from: -1, to: S('e4'), piece: 'N', drop: true })).toBe('N@e4');
  });

  it('knows when a side has no moves', () => {
    const mated = play(startPosition(), [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]);
    expect(hasLegalMove(mated)).toBe(false);
    // ...unless a piece in hand can block the check.
    expect(hasLegalMove({ ...mated, hands: { ...mated.hands, w: { ...emptyHand(), P: 1 } } })).toBe(true);
    expect(hasLegalMove(startPosition())).toBe(true);
  });
});

describe('Tress rules', () => {
  it('pairs every player with both opponents, white once and black once', () => {
    for (const p of [0, 1, 2] as const) {
      const [a, b] = boardsOf(p);
      expect(colorOf(a, p)).toBe('w');
      expect(colorOf(b, p)).toBe('b');
      expect(otherBoard(p, a)).toBe(b);
    }
  });

  it('lets every board move on its own, with no waiting for the others', () => {
    let s = fresh();
    // Ivory moves on board 0, then again nowhere else; Onyx can answer on board 0
    // or play board 1 first: both are fine.
    s = mv(s, 0, 'e2', 'e4', 1000);
    s = mv(s, 1, 'd2', 'd4', 1500); // Onyx on its white board first
    s = mv(s, 0, 'e7', 'e5', 2000); // then Onyx answers Ivory
    s = mv(s, 0, 'g1', 'f3', 2100); // Ivory again on board 0 while board 2 hasn't started
    expect(s.boards.map((b) => b.pos.ply)).toEqual([3, 1, 0]);
    expect(moverOn(s, 0)).toBe(1);
    expect(moverOn(s, 2)).toBe(2);
  });

  it('rejects moves before the start and out of turn', () => {
    const s = newGame(SETTINGS, 0); // three-second countdown
    expect(applyMove(s, 0, req('e2', 'e4'), 1000)).toBeNull();
    expect(applyMove(s, 0, req('e2', 'e4'), 3000)).not.toBeNull();
    expect(applyMove(s, 0, req('e7', 'e5'), 3000)).toBeNull();
  });

  it('runs a separate clock per board, with increment', () => {
    let s = fresh();
    s = mv(s, 0, 'e2', 'e4', 10_000);
    expect(s.boards[0].clock.w).toBe(60_000 - 10_000 + 2_000);
    // Board 1 hasn't moved: white's clock there has been running all along.
    expect(clockAt(s, 1, 10_000).w).toBe(50_000);
    expect(clockAt(s, 0, 15_000).b).toBe(55_000); // black's clock started when white moved
  });

  it('flags a player whose clock runs out, and ends the game', () => {
    const s = fresh();
    expect(nextFlagAt(s)).toBe(60_000);
    const f = checkFlags(s, 60_001);
    expect(f.result).toMatchObject({ kind: 'time' });
    // All three whites flag at the same moment; the first board wins the tie.
    expect(f.result && 'loser' in f.result && f.result.loser).toBe(0);
    expect(f.boards[0].status).toBe('flag');
    // A move after the flag records the flag instead.
    const late = applyMove(s, 0, req('e2', 'e4'), 70_000)!;
    expect(late.result).toMatchObject({ kind: 'time' });
  });

  it('sends a captured piece straight to the capturer’s other board', () => {
    let s = fresh();
    s = mv(s, 0, 'e2', 'e4', 100);
    s = mv(s, 0, 'd7', 'd5', 200);
    s = mv(s, 0, 'e4', 'd5', 300); // Ivory takes a pawn on board 0
    // Ivory's other board is board 2, where Ivory plays black.
    expect(s.boards[2].pos.hands.b.P).toBe(1);
    expect(s.log.at(-1)).toMatchObject({ san: 'exd5', gift: { piece: 'P', toBoard: 2 } });
    expect(s.scores[0]).toBe(1);
    // Ivory may drop it there as soon as it's Ivory's move on board 2.
    s = mv(s, 2, 'e2', 'e4', 400);
    const d = applyMove(s, 2, { from: -1, to: S('e5'), drop: true, piece: 'P' }, 500)!;
    expect(d.boards[2].pos.sq[S('e5')]).toMatchObject({ type: 'P', color: 'b' });
    expect(d.log.at(-1)?.san).toBe('P@e5');
  });

  it('ends the whole game at the first checkmate and freezes the clocks', () => {
    let s = fresh();
    s = mv(s, 1, 'e2', 'e4', 100); // other boards keep going meanwhile
    s = mv(s, 0, 'f2', 'f3', 200);
    s = mv(s, 0, 'e7', 'e5', 300);
    s = mv(s, 0, 'g2', 'g4', 400);
    s = mv(s, 0, 'd8', 'h4', 500); // Onyx mates Ivory
    expect(s.result).toEqual({ kind: 'mate', winner: 1, loser: 0, board: 0 });
    expect(s.log.at(-1)?.san).toBe('Qh4#');
    expect(clockAt(s, 2, 50_000)).toEqual(clockAt(s, 2, 500));
    expect(applyMove(s, 1, req('e7', 'e5'), 600)).toBeNull();
  });

  it('lets a player resign; the higher scorer of the others wins', () => {
    let s = fresh();
    s = mv(s, 0, 'e2', 'e4', 100);
    s = mv(s, 0, 'd7', 'd5', 200);
    s = mv(s, 0, 'e4', 'd5', 300);
    const r = resign(s, 1, 400);
    expect(r.result).toEqual({ kind: 'resign', loser: 1, winners: [0] });
  });

  it('shifts every timestamp when paused', () => {
    const s = shiftTime(fresh(), 5000);
    expect(s.startAt).toBe(5000);
    expect(clockAt(s, 0, 5000).w).toBe(60_000);
  });
});

describe('online rooms', () => {
  const A = 'tokenAAAAAAAAAAAAAAAA';
  const B = 'tokenBBBBBBBBBBBBBBBB';
  const C = 'tokenCCCCCCCCCCCCCCCC';
  const run = (r: RoomData, token: string, msg: Parameters<typeof handle>[2], now = 0) => {
    const o = handle(r, token, msg, now);
    if (o.error) throw new Error(o.error);
    return o.room;
  };

  function seated(): RoomData {
    let r = newRoom('ABCDEF');
    r = run(r, A, { t: 'hello', name: 'Ann' });
    r = run(r, B, { t: 'hello', name: 'Ben' });
    r = run(r, A, { t: 'sit', seat: 0 });
    r = run(r, B, { t: 'sit', seat: 1 });
    r = run(r, A, { t: 'seat', seat: 2, kind: 'bot', elo: 900 });
    return r;
  }

  it('makes the first visitor host and only lets the host start', () => {
    const r = seated();
    expect(r.hostToken).toBe(A);
    expect(handle(r, B, { t: 'start' }, 0).error).toBeTruthy();
    expect(run(r, A, { t: 'start' }).game).not.toBeNull();
  });

  it('needs every seat filled before starting', () => {
    let r = newRoom('ABCDEF');
    r = run(r, A, { t: 'hello', name: 'Ann' });
    r = run(r, A, { t: 'sit', seat: 0 });
    expect(handle(r, A, { t: 'start' }, 0).error).toMatch(/seat/);
  });

  it('only accepts moves from the player to move, and bot moves from the host', () => {
    let r = run(seated(), A, { t: 'start' }, 0);
    const t = 5000;
    expect(handle(r, B, { t: 'move', board: 0, req: req('e2', 'e4') }, t).error).toBeTruthy();
    r = run(r, A, { t: 'move', board: 0, req: req('e2', 'e4') }, t);
    expect(handle(r, C, { t: 'move', board: 2, req: req('e2', 'e4') }, t).error).toBeTruthy();
    r = run(r, A, { t: 'move', board: 2, req: req('e2', 'e4') }, t); // host plays for the bot
    expect(r.game!.boards.map((b) => b.pos.ply)).toEqual([1, 0, 1]);
    expect(handle(r, A, { t: 'move', board: 0, req: req('e4', 'e5') }, t).error).toBeTruthy();
  });

  it('never shows tokens to clients', () => {
    const r = seated();
    const v = viewFor(r, B, new Set([A, B]));
    expect(JSON.stringify(v)).not.toContain(A);
    expect(JSON.stringify(v)).not.toContain(B);
    expect(v.you).toMatchObject({ seat: 1, host: false });
    expect(v.seats.map((s) => s.kind)).toEqual(['human', 'human', 'bot']);
  });

  it('cleans up names and refuses unknown time controls', () => {
    let r = newRoom('ABCDEF');
    r = run(r, A, { t: 'hello', name: '  <b>Ann</b>  is here and has a long name ' });
    expect(r.names[A]).not.toMatch(/[<>]/);
    expect(r.names[A].length).toBeLessThanOrEqual(20);
    expect(handle(r, A, { t: 'tc', tc: '1+0' }, 0).error).toBeTruthy();
    expect(run(r, A, { t: 'tc', tc: '3+2' }).tc).toBe('3+2');
  });
});

describe('bots', () => {
  it('take a free queen', () => {
    const p = play(startPosition(), [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['d8', 'g5']]);
    const m = chooseMove(p, 1200, () => 0.5);
    expect(m && [m.from, m.to]).toEqual([S('f3'), S('g5')]);
  });

  it('find a mate in one', () => {
    const p = play(startPosition(), [['e2', 'e4'], ['e7', 'e5'], ['f1', 'c4'], ['b8', 'c6'], ['d1', 'h5'], ['g8', 'f6']]);
    const m = chooseMove(p, 1200, () => 0.5);
    expect(m && [m.from, m.to]).toEqual([S('h5'), S('f7')]);
  });

  it('play a full real-time game to a result', { timeout: 60000 }, () => {
    let s = newGame({ baseMs: 120_000, incMs: 0 }, 0, 0);
    // Each board's mover replies after 0.5-3 virtual seconds.
    const due = [0, 0, 0].map(() => 500 + Math.random() * 2500);
    let moves = 0;
    while (!s.result && moves < 600) {
      const live = [0, 1, 2].filter((b) => s.boards[b].status === 'live');
      const b = live.reduce((x, y) => (due[y] < due[x] ? y : x));
      const m: Move | null = chooseMove(s.boards[b].pos, 400);
      s = (m && applyMove(s, b, m, due[b])) || checkFlags(s, due[b] + 1);
      due[b] += 500 + Math.random() * 2500;
      moves++;
    }
    expect(s.result).not.toBeNull();
    expect(s.log.length).toBeGreaterThan(3);
  });
});
