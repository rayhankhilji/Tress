import { CELLS, FILES, NUM_CELLS, PLAYERS, type Player } from '../engine/geometry';
import { type GameState, type Move, PLAYER_NAMES, kingCell, checkers } from '../engine/game';
import { pieceMarkup } from './pieces';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 1000;
const C = SIZE / 2;
const R = 420;
const COS30 = Math.cos(Math.PI / 6);

type Pt = [number, number];

function polar(r: number, deg: number): Pt {
  const a = (deg * Math.PI) / 180;
  return [C + r * Math.cos(a), C - r * Math.sin(a)];
}

/** Angle of kite k's outer vertex, with `view`'s home edge at the bottom. */
const kiteAngle = (view: Player, k: number) => 240 - 120 * view + 60 * k;

function gridPoint(view: Player, k: number, gx: number, gy: number): Pt {
  const a = kiteAngle(view, k);
  const V = polar(R, a);
  const MA = polar(R * COS30, a - 30);
  const MB = polar(R * COS30, a + 30);
  const s = gx / 4;
  const t = gy / 4;
  const w0 = (1 - s) * (1 - t);
  const wB = s * (1 - t);
  const wA = (1 - s) * t;
  const wV = s * t;
  return [w0 * C + wB * MB[0] + wA * MA[0] + wV * V[0], w0 * C + wB * MB[1] + wA * MA[1] + wV * V[1]];
}

interface CellGeom {
  poly: Pt[];
  center: Pt;
  size: number;
}

function cellGeometry(view: Player): CellGeom[] {
  return CELLS.map((c) => {
    const { kite: k, x, y } = c;
    const poly: Pt[] = [gridPoint(view, k, x, y), gridPoint(view, k, x + 1, y), gridPoint(view, k, x + 1, y + 1), gridPoint(view, k, x, y + 1)];
    const center = gridPoint(view, k, x + 0.5, y + 0.5);
    // Shoelace area -> characteristic size.
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % 4];
      area += x1 * y2 - x2 * y1;
    }
    return { poly, center, size: Math.sqrt(Math.abs(area) / 2) };
  });
}

const fmt = (p: Pt) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export interface BoardView {
  state: GameState;
  view: Player;
  selected: number | null;
  targets: Move[];
  showCoords: boolean;
  interactive: boolean;
}

export class BoardRenderer {
  readonly svg: SVGSVGElement;
  private cellsLayer = el('g', { class: 'cells' });
  private markLayer = el('g', { class: 'marks' });
  private pieceLayer = el('g', { class: 'pieces' });
  private hintLayer = el('g', { class: 'hints' });
  private frameLayer = el('g', { class: 'frame' });
  private pieceEls = new Map<number, SVGGElement>();
  private geom: CellGeom[] = [];
  private builtView: Player | null = null;
  private builtCoords: boolean | null = null;

  constructor(onCellClick: (cell: number) => void) {
    this.svg = el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'board', role: 'img', 'aria-label': 'Three-player chess board' });
    this.svg.append(this.frameLayer, this.cellsLayer, this.markLayer, this.pieceLayer, this.hintLayer);
    this.svg.addEventListener('click', (ev) => {
      const target = (ev.target as Element).closest('[data-cell]');
      if (target) onCellClick(Number(target.getAttribute('data-cell')));
    });
  }

  private build(view: Player, showCoords: boolean) {
    this.geom = cellGeometry(view);
    this.cellsLayer.replaceChildren();
    this.frameLayer.replaceChildren();

    // Coloured band along each player's home edge, plus their name.
    const outline = PLAYERS.flatMap((p) => [polar(R, kiteAngle(view, 2 * p)), polar(R, kiteAngle(view, 2 * p + 1))]);
    this.frameLayer.append(el('polygon', { points: outline.map(fmt).join(' '), class: 'rim' }));
    for (const p of PLAYERS) {
      const a = kiteAngle(view, 2 * p);
      const band = [polar(R, a), polar(R, a + 60), polar(R + 16, a + 60 - 1.2), polar(R + 16, a + 1.2)];
      this.frameLayer.append(el('polygon', { points: band.map(fmt).join(' '), class: `band owner-${p}` }));
      const mid = a + 30;
      const [lx, ly] = polar(R * COS30 + 52, mid);
      // Keep the text tangent to the rim and never upside down.
      let rot = 270 - mid;
      while (rot > 90) rot -= 180;
      while (rot <= -90) rot += 180;
      const label = el('text', { x: lx, y: ly, class: `seat-label owner-${p}`, transform: `rotate(${rot.toFixed(1)} ${lx.toFixed(1)} ${ly.toFixed(1)})` });
      label.textContent = PLAYER_NAMES[p];
      this.frameLayer.append(label);
    }

    for (let i = 0; i < NUM_CELLS; i++) {
      const c = CELLS[i];
      const g = this.geom[i];
      const poly = el('polygon', {
        points: g.poly.map(fmt).join(' '),
        class: `cell ${c.shade ? 'dark' : 'light'} seg-${c.seg}`,
        'data-cell': i,
      });
      this.cellsLayer.append(poly);
      if (showCoords) {
        // Tuck the label into the cell's outer corner, clear of the piece.
        const [tx, ty] = gridPoint(view, c.kite, c.x + 0.8, c.y + 0.8);
        const t = el('text', { x: tx, y: ty, class: 'coord', 'font-size': (g.size * 0.2).toFixed(1) });
        t.textContent = FILES[c.file] + c.rank;
        this.cellsLayer.append(t);
      }
    }
    this.builtView = view;
    this.builtCoords = showCoords;
  }

  render(v: BoardView) {
    const rebuilt = v.view !== this.builtView || v.showCoords !== this.builtCoords;
    if (rebuilt) this.build(v.view, v.showCoords);
    this.svg.classList.toggle('interactive', v.interactive);
    this.renderMarks(v);
    this.renderPieces(v, rebuilt);
    this.renderHints(v);
  }

  private polyFor(cell: number, cls: string) {
    return el('polygon', { points: this.geom[cell].poly.map(fmt).join(' '), class: cls });
  }

  private renderMarks(v: BoardView) {
    const marks: SVGElement[] = [];
    const last = [...v.state.log].reverse().find((l) => l.move)?.move;
    if (last) {
      marks.push(this.polyFor(last.from, 'mark last'), this.polyFor(last.to, 'mark last'));
    }
    if (v.selected !== null) marks.push(this.polyFor(v.selected, 'mark selected'));
    for (const p of PLAYERS) {
      if (!v.state.alive[p] || !checkers(v.state, p).length) continue;
      const k = kingCell(v.state.board, p);
      if (k >= 0) marks.push(this.polyFor(k, 'mark check'));
    }
    this.markLayer.replaceChildren(...marks);
  }

  private renderHints(v: BoardView) {
    const hints: SVGElement[] = [];
    const seen = new Set<number>();
    for (const m of v.targets) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      const g = this.geom[m.to];
      const capture = !!m.captured;
      hints.push(
        el('circle', {
          cx: g.center[0],
          cy: g.center[1],
          r: (capture ? 0.42 : 0.15) * g.size,
          class: capture ? 'hint capture' : 'hint',
          'data-cell': m.to,
        }),
      );
    }
    this.hintLayer.replaceChildren(...hints);
  }

  private renderPieces(v: BoardView, instant: boolean) {
    const present = new Set<number>();
    this.pieceLayer.classList.toggle('instant', instant);
    v.state.board.forEach((pc, cell) => {
      if (!pc) return;
      present.add(pc.id);
      let g = this.pieceEls.get(pc.id);
      if (!g) {
        g = el('g', { class: 'piece' });
        this.pieceEls.set(pc.id, g);
        this.pieceLayer.append(g);
      }
      if (g.dataset.type !== pc.type) {
        g.innerHTML = pieceMarkup(pc.type);
        g.dataset.type = pc.type;
      }
      g.setAttribute('class', `piece owner-${pc.owner}${cell === v.selected ? ' lifted' : ''}`);
      const geo = this.geom[cell];
      const scale = (geo.size * 0.92) / 100;
      g.style.transform = `translate(${geo.center[0].toFixed(1)}px, ${geo.center[1].toFixed(1)}px) scale(${scale.toFixed(3)})`;
    });
    for (const [id, g] of this.pieceEls) {
      if (!present.has(id)) {
        g.remove();
        this.pieceEls.delete(id);
      }
    }
    if (instant) {
      // Commit the new positions without animating, then re-enable transitions.
      void this.svg.getBoundingClientRect();
      this.pieceLayer.classList.remove('instant');
    }
  }
}
