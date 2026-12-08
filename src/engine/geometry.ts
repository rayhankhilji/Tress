/**
 * Board geometry for Tress.
 *
 * The board is a hexagon made of six 4x4 quadrants ("kites") arranged around
 * a central point. Each player owns two neighbouring kites, which together
 * form their 8-file x 4-rank home segment:
 *
 *   kite 2p     = player p, files a-d   (the "L" kite)
 *   kite 2p + 1 = player p, files e-h   (the "R" kite)
 *
 * Inside a kite every cell has local coordinates (x, y) in 0..3, where x is the
 * distance from the kite's inner side "A" and y the distance from its inner
 * side "B". Cell (0, 0) touches the centre of the board. Side B of kite k is
 * glued to side A of kite k + 1 (mod 6):
 *
 *   kite 2p   and 2p+1 meet along player p's d|e line
 *   kite 2p+1 and 2p+2 meet along rank 4 of players p and p+1
 *
 * Six quadrants meet at the centre, so the board is a square grid with a
 * single "cone point" where 540 degrees of grid meet instead of 360. Orthogonal
 * moves are always unambiguous. A diagonal that runs exactly through the
 * centre point has two natural continuations; Tress allows both, which is the
 * classic three-handed rule that "a bishop through the centre may choose".
 */

export type Player = 0 | 1 | 2;
export const PLAYERS: readonly Player[] = [0, 1, 2];

export const NUM_CELLS = 96;
export const FILES = 'abcdefgh';

/** A direction vector in some kite's local frame. */
export type Vec = readonly [number, number];

export interface CellInfo {
  id: number;
  kite: number;
  x: number;
  y: number;
  /** Owner of the segment this cell belongs to. */
  seg: Player;
  /** 0..7 for files a..h, from the segment owner's point of view. */
  file: number;
  /** 1..4, from the segment owner's point of view. */
  rank: number;
  /** e.g. "e4" (without segment). */
  square: string;
  /** Light/dark colouring: 0 or 1. */
  shade: 0 | 1;
}

export const cellId = (kite: number, x: number, y: number): number => kite * 16 + x * 4 + y;

function buildInfo(id: number): CellInfo {
  const kite = id >> 4;
  const x = (id >> 2) & 3;
  const y = id & 3;
  const seg = (kite >> 1) as Player;
  let file: number;
  let rank: number;
  if (kite % 2 === 0) {
    rank = 4 - x;
    file = 3 - y;
  } else {
    file = x + 4;
    rank = 4 - y;
  }
  // Adding the kite index makes neighbouring cells across kite seams differ.
  // a1 is a dark square for every player, as in ordinary chess.
  const shade = ((x + y + kite + 1) % 2) as 0 | 1;
  return { id, kite, x, y, seg, file, rank, square: FILES[file] + rank, shade };
}

export const CELLS: readonly CellInfo[] = Array.from({ length: NUM_CELLS }, (_, i) => buildInfo(i));

/** Cell id from a segment owner's coordinates. file 0..7, rank 1..4. */
export function cellAt(seg: Player, file: number, rank: number): number {
  if (file < 0 || file > 7 || rank < 1 || rank > 4) throw new Error(`bad square ${file},${rank}`);
  if (file < 4) return cellId(2 * seg, 4 - rank, 3 - file);
  return cellId(2 * seg + 1, file - 4, 4 - rank);
}

/** Parse "e4" within a segment. */
export function sq(seg: Player, square: string): number {
  const file = FILES.indexOf(square[0]);
  const rank = Number(square.slice(1));
  return cellAt(seg, file, rank);
}

/** Rotate a vector by rot quarter-turns (+1 = counter-clockwise). */
export function rotate(v: Vec, rot: number): Vec {
  switch (((rot % 4) + 4) % 4) {
    case 0:
      return v;
    case 1:
      return [-v[1], v[0]];
    case 2:
      return [-v[0], -v[1]];
    default:
      return [v[1], -v[0]];
  }
}

export interface StepResult {
  id: number;
  /** Quarter-turns applied to the local frame when crossing a seam. */
  rot: number;
}

/** One orthogonal step. Returns null when stepping off the board. */
export function step(id: number, d: Vec): StepResult | null {
  const k = id >> 4;
  const x = (id >> 2) & 3;
  const y = id & 3;
  const nx = x + d[0];
  const ny = y + d[1];
  if (nx > 3 || ny > 3) return null;
  if (nx >= 0 && ny >= 0) return { id: cellId(k, nx, ny), rot: 0 };
  if (nx < 0) {
    // Across side A into the previous kite: (x, y) -> (y, -x - 1).
    return { id: cellId((k + 5) % 6, ny, -nx - 1), rot: -1 };
  }
  // Across side B into the next kite: (x, y) -> (-y - 1, x).
  return { id: cellId((k + 1) % 6, -ny - 1, nx), rot: 1 };
}

export interface DiagResult {
  id: number;
  dir: Vec;
}

/**
 * One diagonal step: an orthogonal step along each axis, in either order.
 * Everywhere except the centre point both orders agree; through the centre
 * they give the two possible continuations.
 */
export function diagStep(id: number, d: Vec): DiagResult[] {
  const out: DiagResult[] = [];
  const parts: [Vec, Vec][] = [
    [[d[0], 0], [0, d[1]]],
    [[0, d[1]], [d[0], 0]],
  ];
  for (const [first, second] of parts) {
    const s1 = step(id, first);
    if (!s1) continue;
    const s2 = step(s1.id, rotate(second, s1.rot));
    if (!s2) continue;
    const dir = rotate(d, s1.rot + s2.rot);
    if (!out.some((r) => r.id === s2.id)) out.push({ id: s2.id, dir });
  }
  return out;
}

export const ORTHO: readonly Vec[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
export const DIAG: readonly Vec[] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function orthoRays(id: number): number[][] {
  const rays: number[][] = [];
  for (const d0 of ORTHO) {
    const ray: number[] = [];
    let cur = id;
    let d = d0;
    for (let guard = 0; guard < 32; guard++) {
      const s = step(cur, d);
      if (!s) break;
      ray.push(s.id);
      d = rotate(d, s.rot);
      cur = s.id;
    }
    if (ray.length) rays.push(ray);
  }
  return rays;
}

function diagRays(id: number): number[][] {
  const rays: number[][] = [];
  const walk = (cur: number, d: Vec, path: number[]) => {
    const next = path.length < 32 ? diagStep(cur, d) : [];
    if (!next.length) {
      if (path.length) rays.push(path);
      return;
    }
    for (const n of next) walk(n.id, n.dir, [...path, n.id]);
  };
  for (const d of DIAG) walk(id, d, []);
  return rays;
}

function knightTargets(id: number): number[] {
  const out = new Set<number>();
  for (const d of ORTHO) {
    for (const p of [rotate(d, 1), rotate(d, -1)]) {
      for (const order of ['ddp', 'dpd', 'pdd']) {
        let cur = id;
        let dv = d;
        let pv = p;
        let ok = true;
        for (const c of order) {
          const s = step(cur, c === 'd' ? dv : pv);
          if (!s) {
            ok = false;
            break;
          }
          cur = s.id;
          dv = rotate(dv, s.rot);
          pv = rotate(pv, s.rot);
        }
        if (ok) out.add(cur);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

function kingTargets(id: number): number[] {
  const out = new Set<number>();
  for (const d of ORTHO) {
    const s = step(id, d);
    if (s) out.add(s.id);
  }
  for (const d of DIAG) for (const r of diagStep(id, d)) out.add(r.id);
  return [...out].sort((a, b) => a - b);
}

/** Direction a pawn of `owner` moves when standing on `id`. */
export function pawnForward(owner: Player, id: number): Vec {
  const { seg, kite } = CELLS[id];
  const isL = kite % 2 === 0;
  if (seg === owner) return isL ? [-1, 0] : [0, -1]; // toward rank 4 / the centre
  return isL ? [1, 0] : [0, 1]; // toward that player's rank 1
}

export interface PawnInfo {
  push: number | null;
  double: number | null;
  captures: number[];
}

function pawnInfo(owner: Player, id: number): PawnInfo {
  const fwd = pawnForward(owner, id);
  const s = step(id, fwd);
  const push = s ? s.id : null;
  let double: number | null = null;
  const c = CELLS[id];
  if (s && c.seg === owner && c.rank === 2) {
    const s2 = step(s.id, rotate(fwd, s.rot));
    double = s2 ? s2.id : null;
  }
  const captures = new Set<number>();
  for (const side of [rotate(fwd, 1), rotate(fwd, -1)]) {
    for (const r of diagStep(id, [fwd[0] + side[0], fwd[1] + side[1]])) captures.add(r.id);
  }
  return { push, double, captures: [...captures] };
}

export const ORTHO_RAYS: readonly (readonly number[])[][] = CELLS.map((c) => orthoRays(c.id));
export const DIAG_RAYS: readonly (readonly number[])[][] = CELLS.map((c) => diagRays(c.id));
export const KNIGHT: readonly (readonly number[])[] = CELLS.map((c) => knightTargets(c.id));
export const KING: readonly (readonly number[])[] = CELLS.map((c) => kingTargets(c.id));
export const PAWN: readonly (readonly PawnInfo[])[] = PLAYERS.map((p) => CELLS.map((c) => pawnInfo(p, c.id)));

export const nextPlayer = (p: Player): Player => ((p + 1) % 3) as Player;
