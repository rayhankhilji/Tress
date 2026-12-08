import { describe, expect, it } from 'vitest';
import {
  DIAG_LINES,
  KING,
  KNIGHT,
  NUM_SQUARES,
  ORTHO_LINES,
  THRONE,
  type Player,
  cellAt,
  cells,
  sq,
} from '../src/throne/geometry';
import {
  type Board,
  type PieceType,
  type State,
  applyMove,
  fromBoard,
  legalMoves,
  newGame,
  play,
} from '../src/throne/game';
import { chooseMove } from '../src/throne/ai';

let nextId = 5000;
function place(b: Board, owner: Player, type: PieceType, cell: number, extra: { crossed?: boolean; moved?: boolean } = {}) {
  b[cell] = { id: nextId++, type, owner, moved: extra.moved ?? false, crossed: extra.crossed ?? false };
}
const empty = (): Board => new Array(NUM_SQUARES + 1).fill(null);
function kings(): Board {
  const b = empty();
  for (const p of [0, 1, 2] as const) place(b, p, 'K', sq(p, 'e1'));
  return b;
}
const move = (s: State, from: number, to: number) => play(s, { from, to, piece: 'K' });

describe('round board geometry', () => {
  it('has 138 squares plus the Throne, with notches between armies', () => {
    expect(NUM_SQUARES).toBe(138);
    expect(THRONE).toBe(138);
    expect(cells.filter((c) => c.gap)).toHaveLength(18);
    expect(cellAt(3, 8)).toBe(-1);
    expect(cellAt(2, 8)).toBeGreaterThanOrEqual(0);
  });

  it('colours neighbours differently, including across the middle', () => {
    for (const c of cells) {
      for (const n of [cellAt(c.ring, c.file + 1), cellAt(c.ring + 1, c.file)]) {
        if (n >= 0) expect(cells[n].shade).not.toBe(c.shade);
      }
    }
    expect(cells[cellAt(0, 0)].shade).not.toBe(cells[cellAt(0, 15)].shade);
  });

  it('runs straight lines across the middle to the far side', () => {
    const inward = ORTHO_LINES[sq(0, 'e1')].find((l) => l[0] === sq(0, 'e2'))!;
    // e-file is file 4; across the middle is file 19, a no-man's-land file 3 rings deep.
    expect(inward).toEqual([cellAt(3, 4), cellAt(2, 4), cellAt(1, 4), cellAt(0, 4), cellAt(0, 19), cellAt(1, 19), cellAt(2, 19)]);
  });

  it('runs sideways lines around the ring, stopping at notches', () => {
    const around = ORTHO_LINES[cellAt(4, 0)];
    expect(around.some((l) => l.includes(cellAt(4, 7)))).toBe(true);
    expect(around.some((l) => l.includes(cellAt(4, 10)))).toBe(false);
    const inner = ORTHO_LINES[cellAt(0, 0)].find((l) => l[0] === cellAt(0, 1))!;
    expect(inner).toHaveLength(29);
  });

  it('has symmetric moves for every piece', () => {
    for (const table of [KNIGHT, KING]) {
      for (const c of cells) for (const t of table[c.id]) expect(table[t]).toContain(c.id);
    }
    for (const lines of [ORTHO_LINES, DIAG_LINES]) {
      for (const c of cells) for (const line of lines[c.id]) for (const t of line) expect(lines[t].flat()).toContain(c.id);
    }
  });
});

describe('Throne rules', () => {
  it('opens with the familiar 20 moves for each player', () => {
    const g = newGame();
    for (const p of [0, 1, 2] as const) expect(legalMoves({ ...g, turn: p })).toHaveLength(20);
  });

  it('lets only a king step onto the Throne, and only from the inner ring', () => {
    const b = kings();
    place(b, 0, 'Q', cellAt(0, 3));
    place(b, 0, 'K', cellAt(0, 5));
    b[sq(0, 'e1')] = null;
    const g = fromBoard(b, 0);
    const throneMoves = legalMoves(g).filter((m) => m.to === THRONE);
    expect(throneMoves.map((m) => m.piece)).toEqual(['K']);
  });

  it('wins when your king survives a full round on the Throne', () => {
    const b = kings();
    b[sq(0, 'e1')] = null;
    place(b, 0, 'K', cellAt(0, 4));
    place(b, 1, 'P', sq(1, 'a2'));
    place(b, 2, 'P', sq(2, 'a2'));
    let g = fromBoard(b, 0);
    g = move(g, cellAt(0, 4), THRONE);
    expect(g.result).toBeNull();
    g = play(g, { from: sq(1, 'a2'), to: sq(1, 'a3'), piece: 'P' });
    g = play(g, { from: sq(2, 'a2'), to: sq(2, 'a3'), piece: 'P' });
    expect(g.result).toEqual({ kind: 'throne', winner: 0 });
  });

  it('a king next to the Throne can knock the holder off', () => {
    const b = kings();
    b[sq(0, 'e1')] = null;
    b[sq(1, 'e1')] = null;
    place(b, 0, 'K', cellAt(0, 4));
    place(b, 1, 'K', cellAt(0, 14));
    let g = fromBoard(b, 0);
    g = move(g, cellAt(0, 4), THRONE);
    const knock = legalMoves(g).find((m) => m.to === THRONE);
    expect(knock?.captured?.type).toBe('K');
    g = play(g, knock!);
    expect(g.scores[1]).toBe(15);
    expect(g.board[sq(0, 'e1')]).toMatchObject({ type: 'K', owner: 0 });
    expect(g.shield[0]).toBe(true);
  });

  it('shields a respawned king until its owner moves', () => {
    const b = kings();
    place(b, 1, 'R', sq(0, 'e3'));
    place(b, 2, 'R', sq(0, 'a1'));
    let g = fromBoard(b, 1);
    g = play(g, { from: sq(0, 'e3'), to: sq(0, 'e1'), piece: 'R' }); // Onyx takes Ivory's king
    expect(g.kingsTaken[1]).toBe(1);
    const home = g.board.findIndex((pc) => pc?.type === 'K' && pc.owner === 0);
    expect(g.shield[0]).toBe(true);
    // Ember's rook can't take the shielded king even if it lines up.
    expect(legalMoves(g).some((m) => m.to === home)).toBe(false);
  });

  it('pawns cross the middle and promote on the far edge', () => {
    const b = kings();
    place(b, 0, 'P', cellAt(0, 2), { moved: true });
    let g = fromBoard(b, 0);
    const cross = legalMoves(g).find((m) => m.from === cellAt(0, 2));
    expect(cross?.to).toBe(cellAt(0, 17));
    g = play(g, cross!);
    expect(g.board[cellAt(0, 17)]).toMatchObject({ crossed: true });
    const b2 = kings();
    place(b2, 0, 'P', cellAt(3, 16), { moved: true, crossed: true });
    const promos = legalMoves(fromBoard(b2, 0)).filter((m) => m.promotion);
    expect(promos.map((m) => m.to)).toEqual([cellAt(4, 16), cellAt(4, 16), cellAt(4, 16), cellAt(4, 16)]);
  });

  it('ends on points at the round limit', () => {
    const b = kings();
    place(b, 0, 'R', sq(0, 'a1'));
    place(b, 1, 'Q', sq(0, 'a3'));
    let g = fromBoard(b, 0, { roundLimit: 1 });
    g = play(g, { from: sq(0, 'a1'), to: sq(0, 'a3'), piece: 'R' });
    while (!g.result) g = applyMove(g, legalMoves(g).find((m) => m.piece !== 'K' || m.to !== THRONE)!);
    expect(g.result).toEqual({ kind: 'points', winners: [0] });
  });
});

describe('Throne bots', () => {
  it('take a free queen', () => {
    const b = kings();
    place(b, 0, 'R', sq(0, 'a1'));
    place(b, 1, 'Q', sq(0, 'a3'));
    const m = chooseMove(fromBoard(b, 0), 1500, () => 0.5);
    expect(m?.to).toBe(sq(0, 'a3'));
  });

  it('see a winning step onto the Throne', () => {
    const b = kings();
    b[sq(0, 'e1')] = null;
    place(b, 0, 'K', cellAt(0, 4));
    const m = chooseMove(fromBoard(b, 0), 1200, () => 0.5);
    expect(m?.to).toBe(THRONE);
  });

  it('finish a quick game without errors', () => {
    let g = newGame({ roundLimit: 8 });
    while (!g.result) {
      const m = chooseMove(g, 300);
      g = m ? applyMove(g, m) : g;
    }
    expect(g.ply).toBeGreaterThan(0);
  });
});
