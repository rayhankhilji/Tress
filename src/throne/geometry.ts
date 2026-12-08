/**
 * Geometry of the round Throne board.
 *
 * The board is a disc of 30 files (spokes) and 5 rings around a central
 * Throne. Ring 0 is the innermost ring, ring 4 the outer edge.
 *
 *   files 10p .. 10p+7  belong to player p's army (files a-h)
 *   files 10p+8, 10p+9  are no-man's-land between p and p+1 (files i, j)
 *
 * No-man's-land only exists on rings 0-2, so the outer edge has three notches
 * and the armies start on three separate "petals".
 *
 * Straight lines cross the middle: going inward from ring 0 on file f you
 * arrive on ring 0 of the opposite file (f + 15) and continue outward. We model
 * this with "virtual" coordinates where ring -1 on file f is ring 0 on file
 * f + 15, ring -2 is ring 1 on file f + 15, and so on.
 *
 * The Throne is not on any line. It is one step from every ring-0 cell, for
 * kings, queens, rooks and bishops only.
 */

export type Player = 0 | 1 | 2;
export const PLAYERS: readonly Player[] = [0, 1, 2];

export const FILES = 30;
export const HALF = FILES / 2;
export const RINGS = 5;
/** No-man's-land files exist on rings 0..GAP_RINGS-1. */
export const GAP_RINGS = 3;
export const ARMY_WIDTH = 8;
export const FILE_LETTERS = 'abcdefghij';

const mod = (n: number, m: number) => ((n % m) + m) % m;

export const isGapFile = (f: number) => mod(f, 10) >= ARMY_WIDTH;
export const fileOwner = (f: number): Player => Math.floor(mod(f, FILES) / 10) as Player;

export interface Cell {
  id: number;
  ring: number;
  file: number;
  /** Sector the cell belongs to (army or the no-man's-land to its right). */
  sector: Player;
  gap: boolean;
  /** Human-readable name, e.g. "e1" (rank 1 is the outer edge). */
  square: string;
  shade: 0 | 1;
}

export const cells: Cell[] = [];
const idAt = new Int16Array(RINGS * FILES).fill(-1);

for (let f = 0; f < FILES; f++) {
  for (let r = 0; r < RINGS; r++) {
    const gap = isGapFile(f);
    if (gap && r >= GAP_RINGS) continue;
    const id = cells.length;
    const letter = FILE_LETTERS[mod(f, 10)];
    cells.push({
      id,
      ring: r,
      file: f,
      sector: fileOwner(f),
      gap,
      square: `${letter}${RINGS - r}`,
      shade: ((r + f) % 2) as 0 | 1,
    });
    idAt[r * FILES + f] = id;
  }
}

export const NUM_SQUARES = cells.length;
/** The Throne's id comes right after the ordinary cells. */
export const THRONE = NUM_SQUARES;
export const NUM_CELLS = NUM_SQUARES + 1;

export function cellAt(ring: number, file: number): number {
  if (ring < 0 || ring >= RINGS) return -1;
  return idAt[ring * FILES + mod(file, FILES)];
}

/** Resolve virtual coordinates (ring may be negative = across the middle). */
export function virtualCell(ring: number, file: number): number {
  if (ring < 0) return cellAt(-ring - 1, file + HALF);
  return cellAt(ring, file);
}

/** A player's square by army-relative name, e.g. sq(1, 'e1'). */
export function sq(p: Player, name: string): number {
  const fileIdx = FILE_LETTERS.indexOf(name[0]);
  const rank = Number(name.slice(1));
  return cellAt(RINGS - rank, 10 * p + fileIdx);
}

type Vec = readonly [number, number];
const ORTHO: Vec[] = [
  [-1, 0],
  [1, 0],
  [0, 1],
  [0, -1],
];
const DIAG: Vec[] = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function lines(id: number, dirs: Vec[]): number[][] {
  const { ring, file } = cells[id];
  const out: number[][] = [];
  for (const [dr, df] of dirs) {
    const line: number[] = [];
    for (let k = 1; k < FILES; k++) {
      const c = virtualCell(ring + k * dr, file + k * df);
      if (c < 0 || c === id) break;
      line.push(c);
    }
    if (line.length) out.push(line);
  }
  return out;
}

function jumps(id: number, deltas: Vec[]): number[] {
  const { ring, file } = cells[id];
  const out = new Set<number>();
  for (const [dr, df] of deltas) {
    const c = virtualCell(ring + dr, file + df);
    if (c >= 0 && c !== id) out.add(c);
  }
  return [...out];
}

const KNIGHT_D: Vec[] = [
  [1, 2],
  [1, -2],
  [-1, 2],
  [-1, -2],
  [2, 1],
  [2, -1],
  [-2, 1],
  [-2, -1],
];

export const ORTHO_LINES: number[][][] = cells.map((c) => lines(c.id, ORTHO));
export const DIAG_LINES: number[][][] = cells.map((c) => lines(c.id, DIAG));
export const KNIGHT: number[][] = cells.map((c) => jumps(c.id, KNIGHT_D));
export const KING: number[][] = cells.map((c) => jumps(c.id, [...ORTHO, ...DIAG]));
/** Cells one step from the Throne. */
export const INNER_RING: number[] = cells.filter((c) => c.ring === 0).map((c) => c.id);

export interface PawnStep {
  to: number;
  /** True if this step carries the pawn across the middle. */
  crosses: boolean;
}

export interface PawnInfo {
  push: PawnStep | null;
  /** Two-step advance from the starting ring (never crosses). */
  double: number | null;
  captures: PawnStep[];
}

/**
 * Pawn moves. A pawn that has not crossed walks inward; after crossing the
 * middle it walks outward and promotes on the outer edge of its file.
 */
function pawnInfo(id: number, crossed: boolean): PawnInfo {
  const { ring, file } = cells[id];
  const dr = crossed ? 1 : -1;
  const step = (df: number): PawnStep | null => {
    const to = virtualCell(ring + dr, file + df);
    if (to < 0) return null;
    return { to, crosses: !crossed && ring === 0 };
  };
  const push = step(0);
  let double: number | null = null;
  if (!crossed && ring === RINGS - 2) {
    const d = cellAt(ring - 2, file);
    double = d >= 0 ? d : null;
  }
  const captures = [step(-1), step(1)].filter((s): s is PawnStep => s !== null);
  return { push, double, captures };
}

export const PAWN: { home: PawnInfo[]; crossed: PawnInfo[] } = {
  home: cells.map((c) => pawnInfo(c.id, false)),
  crossed: cells.map((c) => pawnInfo(c.id, true)),
};

/** A crossed pawn promotes on the last cell of its file (outer edge or a notch). */
export function isPromotionCell(id: number): boolean {
  const { ring, file } = cells[id];
  return cellAt(ring + 1, file) < 0;
}

export const nextPlayer = (p: Player): Player => ((p + 1) % 3) as Player;
