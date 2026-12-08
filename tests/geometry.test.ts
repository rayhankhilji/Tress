import { describe, expect, it } from 'vitest';
import {
  CELLS,
  DIAG_RAYS,
  KING,
  KNIGHT,
  NUM_CELLS,
  ORTHO,
  ORTHO_RAYS,
  PAWN,
  cellAt,
  rotate,
  sq,
  step,
} from '../src/engine/geometry';

describe('cells', () => {
  it('has 96 cells with unique segment coordinates', () => {
    expect(CELLS).toHaveLength(NUM_CELLS);
    const names = new Set(CELLS.map((c) => `${c.seg}${c.square}`));
    expect(names.size).toBe(96);
    for (const c of CELLS) expect(cellAt(c.seg, c.file, c.rank)).toBe(c.id);
  });

  it('colours a1 dark and h1 light for every player', () => {
    for (const p of [0, 1, 2] as const) {
      expect(CELLS[sq(p, 'a1')].shade).toBe(1);
      expect(CELLS[sq(p, 'h1')].shade).toBe(0);
    }
  });
});

describe('orthogonal steps', () => {
  it('are reversible', () => {
    for (const c of CELLS) {
      for (const d of ORTHO) {
        const s = step(c.id, d);
        if (!s) continue;
        const back = step(s.id, rotate([-d[0], -d[1]], s.rot));
        expect(back?.id).toBe(c.id);
      }
    }
  });

  it('alternate colours', () => {
    for (const c of CELLS) for (const d of ORTHO) {
      const s = step(c.id, d);
      if (s) expect(CELLS[s.id].shade).not.toBe(c.shade);
    }
  });

  it('give every cell 2 to 4 neighbours', () => {
    for (const c of CELLS) {
      const n = ORTHO.map((d) => step(c.id, d)).filter(Boolean).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(4);
    }
  });

  it('join the halves of a segment along d|e', () => {
    for (const p of [0, 1, 2] as const) {
      for (let r = 1; r <= 4; r++) {
        const d = cellAt(p, 3, r);
        expect(ORTHO.map((v) => step(d, v)?.id)).toContain(cellAt(p, 4, r));
      }
    }
  });

  it('join neighbouring segments along rank 4', () => {
    // Player p's e-h files continue into player p+1's d-a files.
    expect(ORTHO_RAYS[sq(0, 'e1')]).toContainEqual([sq(0, 'e2'), sq(0, 'e3'), sq(0, 'e4'), sq(1, 'd4'), sq(1, 'd3'), sq(1, 'd2'), sq(1, 'd1')]);
    // Player p's a-d files continue into player p-1's h-e files.
    expect(ORTHO_RAYS[sq(0, 'a1')]).toContainEqual([sq(0, 'a2'), sq(0, 'a3'), sq(0, 'a4'), sq(2, 'h4'), sq(2, 'h3'), sq(2, 'h2'), sq(2, 'h1')]);
  });

  it('keep ranks straight across the d|e line', () => {
    expect(ORTHO_RAYS[sq(1, 'a3')]).toContainEqual([sq(1, 'b3'), sq(1, 'c3'), sq(1, 'd3'), sq(1, 'e3'), sq(1, 'f3'), sq(1, 'g3'), sq(1, 'h3')]);
  });
});

describe('diagonals', () => {
  it('keep their colour', () => {
    for (const c of CELLS) for (const ray of DIAG_RAYS[c.id]) for (const t of ray) expect(CELLS[t].shade).toBe(c.shade);
  });

  it('branch only through the centre', () => {
    // d4 sits on the centre point; going "up-right" from c3 through d4 has two continuations.
    const rays = DIAG_RAYS[sq(0, 'c3')].filter((r) => r[0] === sq(0, 'd4'));
    expect(rays).toHaveLength(2);
    const ends = rays.map((r) => r.map((c) => CELLS[c].seg + CELLS[c].square));
    expect(ends).toContainEqual(['0d4', '1d4', '1c3', '1b2', '1a1']);
    expect(ends).toContainEqual(['0d4', '2d4', '2c3', '2b2', '2a1']);
  });

  it('match the flat 8x8 view across a seam', () => {
    // From Ivory's c3, the up-left diagonal is b4 then Ember's h4 ("a5" in a flat view).
    expect(DIAG_RAYS[sq(0, 'c3')]).toContainEqual([sq(0, 'b4'), sq(2, 'h4')]);
    // From Ivory's d4, up-left runs into Ember's f4 ("c5"), g3, h2.
    expect(DIAG_RAYS[sq(0, 'd4')]).toContainEqual([sq(2, 'f4'), sq(2, 'g3'), sq(2, 'h2')]);
  });
});

describe('leapers', () => {
  it('knight moves are symmetric and change colour', () => {
    for (const c of CELLS) {
      for (const t of KNIGHT[c.id]) {
        expect(KNIGHT[t]).toContain(c.id);
        expect(CELLS[t].shade).not.toBe(c.shade);
      }
    }
  });

  it('knights on the home row move as in normal chess', () => {
    const names = (ids: readonly number[]) => ids.map((c) => CELLS[c].seg + CELLS[c].square).sort();
    expect(names(KNIGHT[sq(0, 'b1')])).toEqual(['0a3', '0c3', '0d2']);
    expect(names(KNIGHT[sq(0, 'g1')])).toEqual(['0e2', '0f3', '0h3']);
  });

  it('king moves are symmetric', () => {
    for (const c of CELLS) for (const t of KING[c.id]) expect(KING[t]).toContain(c.id);
  });

  it('a king in the open has 8 neighbours', () => {
    expect(KING[sq(0, 'c2')]).toHaveLength(8);
  });
});

describe('pawns', () => {
  it('advance into the neighbouring segment and then toward its first rank', () => {
    const e4 = PAWN[0][sq(0, 'e4')];
    expect(e4.push).toBe(sq(1, 'd4'));
    expect(PAWN[0][sq(1, 'd4')].push).toBe(sq(1, 'd3'));
    expect(PAWN[0][sq(1, 'd2')].push).toBe(sq(1, 'd1'));
    expect(PAWN[0][sq(1, 'd1')].push).toBeNull();
  });

  it('double-step from the second rank only', () => {
    expect(PAWN[2][sq(2, 'c2')].double).toBe(sq(2, 'c4'));
    expect(PAWN[2][sq(2, 'c3')].double).toBeNull();
  });

  it('capture diagonally forward', () => {
    const caps = PAWN[1][sq(1, 'c2')].captures.sort();
    expect(caps).toEqual([sq(1, 'b3'), sq(1, 'd3')].sort());
  });
});
