import { describe, expect, it } from 'vitest';
import { type Move, type Position, emptyHand, legalMoves, makeMove, startPosition } from '../src/triangle/chess';
import { boardsOf, colorOf, liveBoards, newGame, otherBoard, resolveTick, type State } from '../src/triangle/game';
import { chooseMove } from '../src/triangle/ai';

const S = (name: string) => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;
const mv = (pos: Position, from: string, to: string): Move => {
  const m = legalMoves(pos).find((x) => x.from === S(from) && x.to === S(to));
  if (!m) throw new Error(`no move ${from}-${to}`);
  return m;
};
/** Play one tick with the given [from, to] for each board. */
function tick(s: State, plan: [string, string][]): State {
  return resolveTick(
    s,
    plan.map(([f, t], b) => mv(s.boards[b].pos, f, t)),
  );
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
});

describe('Triangle', () => {
  it('pairs every player with both opponents, white once and black once', () => {
    for (const p of [0, 1, 2] as const) {
      const [a, b] = boardsOf(p);
      expect(colorOf(a, p)).toBe('w');
      expect(colorOf(b, p)).toBe('b');
      expect(otherBoard(p, a)).toBe(b);
    }
  });

  it('moves every board each tick, whites first', () => {
    let g = newGame();
    expect(liveBoards(g)).toEqual([0, 1, 2]);
    g = tick(g, [
      ['e2', 'e4'],
      ['d2', 'd4'],
      ['g1', 'f3'],
    ]);
    expect(g.tick).toBe(1);
    for (const b of g.boards) expect(b.pos.turn).toBe('b');
  });

  it('sends captured pieces to the capturer’s other board', () => {
    let g = newGame();
    g = tick(g, [
      ['e2', 'e4'],
      ['e2', 'e4'],
      ['e2', 'e4'],
    ]);
    g = tick(g, [
      ['d7', 'd5'],
      ['d7', 'd5'],
      ['d7', 'd5'],
    ]);
    // Ivory (white on board 0) takes Onyx's pawn; it lands in Ivory's hand on board 2, where Ivory is black.
    g = tick(g, [
      ['e4', 'd5'],
      ['g1', 'f3'],
      ['g1', 'f3'],
    ]);
    expect(g.scores).toEqual([1, 0, 0]);
    expect(g.boards[2].pos.hands.b.P).toBe(1);
    expect(g.log[2].transfers).toEqual([{ player: 0, piece: 'P', toBoard: 2 }]);
  });

  it('ends the whole game at the first checkmate', () => {
    let g = newGame();
    // Fool's mate on board 0 (Onyx mates Ivory); the other boards just shuffle knights.
    const plans: [string, string][][] = [
      [
        ['f2', 'f3'],
        ['g1', 'f3'],
        ['g1', 'f3'],
      ],
      [
        ['e7', 'e5'],
        ['g8', 'f6'],
        ['g8', 'f6'],
      ],
      [
        ['g2', 'g4'],
        ['f3', 'g1'],
        ['f3', 'g1'],
      ],
      [
        ['d8', 'h4'],
        ['f6', 'g8'],
        ['f6', 'g8'],
      ],
    ];
    for (const p of plans) g = tick(g, p);
    expect(g.result).toMatchObject({ kind: 'mate', winners: [1], losers: [0], boards: [0] });
  });

  it('decides on points at the move limit', () => {
    let g = newGame({ moveLimit: 1 });
    g = tick(g, [
      ['e2', 'e4'],
      ['e2', 'e4'],
      ['e2', 'e4'],
    ]);
    g = tick(g, [
      ['d7', 'd5'],
      ['d7', 'd5'],
      ['g8', 'f6'],
    ]);
    expect(g.result).toEqual({ kind: 'points', winners: [0, 1, 2] });
  });
});

describe('Triangle bots', () => {
  it('take a free queen', () => {
    let p = startPosition();
    for (const [f, t] of [
      ['e2', 'e4'],
      ['e7', 'e5'],
      ['g1', 'f3'],
      ['d8', 'g5'],
    ]) {
      p = makeMove(p, legalMoves(p).find((m) => m.from === S(f) && m.to === S(t))!);
    }
    const m = chooseMove(p, 1200, () => 0.5);
    expect(m && [m.from, m.to]).toEqual([S('f3'), S('g5')]);
  });

  it('find a mate in one', () => {
    let p = startPosition();
    for (const [f, t] of [
      ['e2', 'e4'],
      ['e7', 'e5'],
      ['f1', 'c4'],
      ['b8', 'c6'],
      ['d1', 'h5'],
      ['g8', 'f6'],
    ]) {
      p = makeMove(p, legalMoves(p).find((m) => m.from === S(f) && m.to === S(t))!);
    }
    const m = chooseMove(p, 1200, () => 0.5);
    expect(m && [m.from, m.to]).toEqual([S('h5'), S('f7')]);
  });

  it('play a full game to a result', { timeout: 60000 }, () => {
    let g = newGame({ moveLimit: 25 });
    while (!g.result) {
      g = resolveTick(
        g,
        [0, 1, 2].map((b) => (liveBoards(g).includes(b) ? chooseMove(g.boards[b].pos, 400) : null)),
      );
    }
    expect(g.tick).toBeGreaterThan(1);
  });
});
