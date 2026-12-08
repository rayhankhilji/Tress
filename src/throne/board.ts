import { FILES, NUM_CELLS, PLAYERS, RINGS, THRONE, type Player, cells } from './geometry';
import { type Move, type State, PLAYER_NAMES, kingCell, kingThreats } from './game';
import { pieceMarkup } from '../ui/pieces';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 1000;
const C = SIZE / 2;
const R_OUT = 410;
/** Ring growth factor: chosen so cells stay roughly square from edge to centre. */
const Q = 1.21;
const RADII = Array.from({ length: RINGS + 1 }, (_, k) => R_OUT / Q ** (RINGS - k));
const STEP = 360 / FILES;

type Pt = [number, number];
const polar = (r: number, deg: number): Pt => {
  const a = (deg * Math.PI) / 180;
  return [C + r * Math.cos(a), C - r * Math.sin(a)];
};
const fmt = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;

/** Angle of a file's centre, with `view`'s army at the bottom. */
const fileAngle = (view: Player, f: number) => 270 + (f - (10 * view + 3.5)) * STEP;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

interface Geo {
  path: string;
  center: Pt;
  size: number;
}

function geometry(view: Player): Geo[] {
  const out: Geo[] = cells.map((c) => {
    const rin = RADII[c.ring];
    const rout = RADII[c.ring + 1];
    const mid = fileAngle(view, c.file);
    const a1 = mid - STEP / 2;
    const a2 = mid + STEP / 2;
    const path = `M${fmt(polar(rin, a1))} L${fmt(polar(rout, a1))} A${rout.toFixed(1)} ${rout.toFixed(1)} 0 0 0 ${fmt(polar(rout, a2))} L${fmt(polar(rin, a2))} A${rin.toFixed(1)} ${rin.toFixed(1)} 0 0 1 ${fmt(polar(rin, a1))} Z`;
    const rm = (rin + rout) / 2;
    return { path, center: polar(rm, mid), size: Math.min(rout - rin, (rm * STEP * Math.PI) / 180) };
  });
  const tr = RADII[0] - 6;
  out[THRONE] = { path: '', center: [C, C], size: tr * 0.95 };
  return out;
}

export interface BoardView {
  state: State;
  view: Player;
  selected: number | null;
  targets: Move[];
  showCoords: boolean;
  interactive: boolean;
}

export class ThroneBoard {
  readonly svg: SVGSVGElement;
  private frame = el('g', { class: 'frame' });
  private cellLayer = el('g', { class: 'cells' });
  private marks = el('g', { class: 'marks' });
  private pieceLayer = el('g', { class: 'pieces' });
  private hints = el('g', { class: 'hints' });
  private pieceEls = new Map<number, SVGGElement>();
  private geo: Geo[] = [];
  private throneEl!: SVGCircleElement;
  private built: string | null = null;

  constructor(onClick: (cell: number) => void) {
    this.svg = el('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, class: 'board round', role: 'img', 'aria-label': 'Round Throne board' });
    this.svg.append(this.frame, this.cellLayer, this.marks, this.pieceLayer, this.hints);
    this.svg.addEventListener('click', (ev) => {
      const t = (ev.target as Element).closest('[data-cell]');
      if (t) onClick(Number(t.getAttribute('data-cell')));
    });
  }

  private build(view: Player, coords: boolean) {
    this.geo = geometry(view);
    this.frame.replaceChildren();
    this.cellLayer.replaceChildren();

    // Dark rim: every cell drawn with a thick outline underneath the board.
    for (let i = 0; i < THRONE; i++) this.frame.append(el('path', { d: this.geo[i].path, class: 'rim-cell' }));

    for (const p of PLAYERS) {
      const a1 = fileAngle(view, 10 * p) - STEP / 2;
      const a2 = fileAngle(view, 10 * p + 7) + STEP / 2;
      const r = R_OUT + 13;
      this.frame.append(
        el('path', {
          d: `M${fmt(polar(r, a1 + 0.6))} A${r} ${r} 0 0 0 ${fmt(polar(r, a2 - 0.6))}`,
          class: `band owner-${p}`,
        }),
      );
      const mid = (a1 + a2) / 2;
      const [lx, ly] = polar(R_OUT + 52, mid);
      let rot = 270 - mid;
      while (rot > 90) rot -= 180;
      while (rot <= -90) rot += 180;
      const label = el('text', { x: lx, y: ly, class: 'seat-label', transform: `rotate(${rot.toFixed(1)} ${lx.toFixed(1)} ${ly.toFixed(1)})` });
      label.textContent = PLAYER_NAMES[p];
      this.frame.append(label);
    }

    for (let i = 0; i < THRONE; i++) {
      const c = cells[i];
      this.cellLayer.append(el('path', { d: this.geo[i].path, class: `cell ${c.shade ? 'dark' : 'light'}${c.gap ? ' gap' : ''}`, 'data-cell': i }));
      if (coords) {
        const g = this.geo[i];
        const t = el('text', { x: g.center[0], y: g.center[1] + g.size * 0.33, class: 'coord', 'font-size': (g.size * 0.26).toFixed(1) });
        t.textContent = c.square;
        this.cellLayer.append(t);
      }
    }

    this.throneEl = el('circle', { cx: C, cy: C, r: RADII[0] - 5, class: 'throne', 'data-cell': THRONE });
    this.cellLayer.append(this.throneEl);
    const crown = el('path', {
      d: 'M-34 14 L-40 -18 L-18 0 L0 -26 L18 0 L40 -18 L34 14 Z',
      class: 'throne-crown',
      transform: `translate(${C} ${C}) scale(${(RADII[0] / 110).toFixed(2)})`,
    });
    this.cellLayer.append(crown);
    this.built = `${view}:${coords}`;
  }

  render(v: BoardView) {
    const key = `${v.view}:${v.showCoords}`;
    const rebuilt = key !== this.built;
    if (rebuilt) this.build(v.view, v.showCoords);
    this.svg.classList.toggle('interactive', v.interactive);

    const holder = v.state.board[THRONE];
    this.throneEl.setAttribute('class', `throne${holder?.type === 'K' ? ` held owner-${holder.owner}` : ''}`);

    const marks: SVGElement[] = [];
    const mark = (cell: number, cls: string) => {
      if (cell === THRONE) marks.push(el('circle', { cx: C, cy: C, r: RADII[0] - 5, class: `mark ${cls}` }));
      else marks.push(el('path', { d: this.geo[cell].path, class: `mark ${cls}` }));
    };
    const last = [...v.state.log].reverse().find((l) => l.move)?.move;
    if (last) {
      mark(last.from, 'last');
      mark(last.to, 'last');
    }
    if (v.selected !== null) mark(v.selected, 'selected');
    for (const p of PLAYERS) {
      if (v.state.shield[p]) continue;
      const k = kingCell(v.state.board, p);
      if (k >= 0 && kingThreats(v.state, p).length) mark(k, 'check');
    }
    this.marks.replaceChildren(...marks);

    const hints: SVGElement[] = [];
    const seen = new Set<number>();
    for (const m of v.targets) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      const g = this.geo[m.to];
      const r = m.to === THRONE ? (m.captured ? RADII[0] - 12 : 22) : (m.captured ? 0.46 : 0.17) * g.size;
      hints.push(el('circle', { cx: g.center[0], cy: g.center[1], r, class: m.captured ? 'hint capture' : 'hint', 'data-cell': m.to }));
    }
    this.hints.replaceChildren(...hints);

    this.renderPieces(v, rebuilt);
  }

  private renderPieces(v: BoardView, instant: boolean) {
    const present = new Set<number>();
    this.pieceLayer.classList.toggle('instant', instant);
    for (let cell = 0; cell < NUM_CELLS; cell++) {
      const pc = v.state.board[cell];
      if (!pc) continue;
      present.add(pc.id);
      let g = this.pieceEls.get(pc.id);
      if (!g) {
        g = el('g', { class: 'piece' });
        this.pieceEls.set(pc.id, g);
        this.pieceLayer.append(g);
      }
      if (g.dataset.type !== pc.type) {
        g.innerHTML = pieceMarkup(pc.type) + '<circle class="shield-ring" r="56" cx="0" cy="0"/>';
        g.dataset.type = pc.type;
      }
      const shielded = pc.type === 'K' && v.state.shield[pc.owner];
      g.setAttribute('class', `piece owner-${pc.owner}${cell === v.selected ? ' lifted' : ''}${shielded ? ' shielded' : ''}`);
      const geo = this.geo[cell];
      const scale = (geo.size * (cell === THRONE ? 0.7 : 0.95)) / 100;
      g.style.transform = `translate(${geo.center[0].toFixed(1)}px, ${geo.center[1].toFixed(1)}px) scale(${scale.toFixed(3)})`;
    }
    for (const [id, g] of this.pieceEls) {
      if (!present.has(id)) {
        g.remove();
        this.pieceEls.delete(id);
      }
    }
    if (instant) {
      void this.svg.getBoundingClientRect();
      this.pieceLayer.classList.remove('instant');
    }
  }
}
