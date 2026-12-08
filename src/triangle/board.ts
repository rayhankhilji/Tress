import { type Color, HAND_TYPES, type HandType, type Move, type Position, fileOf, inCheck, kingSquare, rankOf } from './chess';
import { PLAYER_NAMES, type Player, playerOn } from './game';
import { pieceMarkup } from '../ui/pieces';

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

export interface BoardRender {
  pos: Position;
  /** Colour shown at the bottom. */
  bottom: Color;
  selected: number | null;
  handSelected: HandType | null;
  targets: Move[];
  last: Move | null;
  /** Colour whose pieces/hand the local human may use right now, if any. */
  active: Color | null;
  status: string;
  statusKind: 'move' | 'wait' | 'think' | 'done' | 'over';
  overlay: string | null;
}

export class BoardWidget {
  readonly root: HTMLDivElement;
  private svg: SVGSVGElement;
  private marks = svgEl('g');
  private pieces = svgEl('g', { class: 'pieces' });
  private hints = svgEl('g');
  private labels = svgEl('g', { class: 'labels' });
  private head: HTMLDivElement;
  private handTop: HTMLDivElement;
  private handBottom: HTMLDivElement;
  private overlayEl: HTMLDivElement;
  private pieceEls = new Map<number, SVGGElement>();
  private bottom: Color | null = null;
  private lastHands = '';
  private prevHands: Position['hands'] | null = null;

  constructor(
    readonly board: number,
    onSquare: (board: number, sq: number) => void,
    onHand: (board: number, type: HandType) => void,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'tri-board';
    this.root.innerHTML = `<div class="tri-head"></div><div class="hand top"></div><div class="tri-svg-wrap"><div class="tri-overlay" hidden></div></div><div class="hand bottom"></div>`;
    this.head = this.root.querySelector('.tri-head')!;
    this.handTop = this.root.querySelector('.hand.top')!;
    this.handBottom = this.root.querySelector('.hand.bottom')!;
    this.overlayEl = this.root.querySelector('.tri-overlay')!;
    this.svg = svgEl('svg', { viewBox: '0 0 800 800', class: 'chessboard' });
    const squares = svgEl('g');
    for (let s = 0; s < 64; s++) {
      squares.append(svgEl('rect', { width: 100, height: 100, class: `sq ${(fileOf(s) + rankOf(s)) % 2 ? 'light' : 'dark'}`, 'data-sq': s }));
    }
    this.svg.append(squares, this.labels, this.marks, this.pieces, this.hints);
    this.root.querySelector('.tri-svg-wrap')!.prepend(this.svg);
    this.svg.addEventListener('click', (ev) => {
      const t = (ev.target as Element).closest('[data-sq]');
      if (t) onSquare(board, Number(t.getAttribute('data-sq')));
    });
    this.root.addEventListener('click', (ev) => {
      const t = (ev.target as Element).closest<HTMLButtonElement>('button[data-hand]');
      if (t && !t.disabled) onHand(board, t.dataset.hand as HandType);
    });
  }

  private xy(s: number): [number, number] {
    const f = fileOf(s);
    const r = rankOf(s);
    return this.bottom === 'w' ? [f * 100, (7 - r) * 100] : [(7 - f) * 100, r * 100];
  }

  private layout(bottom: Color) {
    this.bottom = bottom;
    this.svg.querySelectorAll<SVGRectElement>('rect.sq').forEach((rect) => {
      const [x, y] = this.xy(Number(rect.dataset.sq));
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
    });
    this.labels.replaceChildren();
    const shade = (f: number, r: number) => ((f + r) % 2 ? 'on-light' : 'on-dark');
    const bottomRank = bottom === 'w' ? 0 : 7;
    const leftFile = bottom === 'w' ? 0 : 7;
    for (let i = 0; i < 8; i++) {
      const file = bottom === 'w' ? i : 7 - i;
      const rank = bottom === 'w' ? 7 - i : i;
      const f = svgEl('text', { x: i * 100 + 92, y: 792, class: `lbl ${shade(file, bottomRank)}`, 'text-anchor': 'end' });
      f.textContent = 'abcdefgh'[file];
      const r = svgEl('text', { x: 6, y: i * 100 + 22, class: `lbl ${shade(leftFile, rank)}` });
      r.textContent = String(rank + 1);
      this.labels.append(f, r);
    }
  }

  render(v: BoardRender) {
    const owner = (c: Color): Player => playerOn(this.board, c);
    if (this.bottom !== v.bottom) {
      this.layout(v.bottom);
      this.pieces.classList.add('instant');
    }
    const top: Color = v.bottom === 'w' ? 'b' : 'w';
    this.root.classList.toggle('active', !!v.active);

    this.head.innerHTML = `
      <span class="who"><span class="swatch owner-${owner(top)}"></span>${PLAYER_NAMES[owner(top)]}
      <span class="vs">vs</span><span class="swatch owner-${owner(v.bottom)}"></span>${PLAYER_NAMES[owner(v.bottom)]}</span>
      <span class="tri-status ${v.statusKind}">${v.status}</span>`;

    const handsKey = JSON.stringify(v.pos.hands) + (v.active ?? '') + (v.handSelected ?? '');
    if (handsKey !== this.lastHands) {
      this.renderHand(this.handTop, v.pos, top, owner(top), v, this.prevHands);
      this.renderHand(this.handBottom, v.pos, v.bottom, owner(v.bottom), v, this.prevHands);
      this.lastHands = handsKey;
      this.prevHands = v.pos.hands;
    }

    // Marks
    const marks: SVGElement[] = [];
    const mark = (s: number, cls: string) => {
      const [x, y] = this.xy(s);
      marks.push(svgEl('rect', { x, y, width: 100, height: 100, class: `mark ${cls}` }));
    };
    if (v.last) {
      if (!v.last.drop) mark(v.last.from, 'last');
      mark(v.last.to, 'last');
    }
    if (v.selected !== null) mark(v.selected, 'selected');
    if (inCheck(v.pos)) {
      const k = kingSquare(v.pos, v.pos.turn);
      if (k >= 0) mark(k, 'check');
    }
    this.marks.replaceChildren(...marks);

    // Hints
    const hints: SVGElement[] = [];
    const seen = new Set<number>();
    for (const m of v.targets) {
      if (seen.has(m.to)) continue;
      seen.add(m.to);
      const [x, y] = this.xy(m.to);
      hints.push(svgEl('circle', { cx: x + 50, cy: y + 50, r: m.captured ? 44 : 15, class: m.captured ? 'hint capture' : 'hint', 'data-sq': m.to }));
    }
    this.hints.replaceChildren(...hints);
    this.svg.classList.toggle('interactive', !!v.active);

    // Pieces
    const present = new Set<number>();
    for (let s = 0; s < 64; s++) {
      const p = v.pos.sq[s];
      if (!p) continue;
      present.add(p.id);
      let g = this.pieceEls.get(p.id);
      if (!g) {
        g = svgEl('g');
        this.pieceEls.set(p.id, g);
        this.pieces.append(g);
        g.classList.add('drop-in');
      }
      if (g.dataset.type !== p.type) {
        g.innerHTML = pieceMarkup(p.type);
        g.dataset.type = p.type;
      }
      g.setAttribute('class', `piece owner-${owner(p.color)}${s === v.selected ? ' lifted' : ''}`);
      const [x, y] = this.xy(s);
      g.style.transform = `translate(${x + 50}px, ${y + 52}px) scale(0.9)`;
    }
    for (const [id, g] of this.pieceEls) {
      if (!present.has(id)) {
        g.remove();
        this.pieceEls.delete(id);
      }
    }
    if (this.pieces.classList.contains('instant')) {
      void this.svg.getBoundingClientRect();
      this.pieces.classList.remove('instant');
    }

    this.overlayEl.hidden = !v.overlay;
    this.overlayEl.textContent = v.overlay ?? '';
  }

  private renderHand(el: HTMLDivElement, pos: Position, c: Color, player: Player, v: BoardRender, prev: Position['hands'] | null) {
    const hand = pos.hands[c];
    const usable = v.active === c;
    const items = HAND_TYPES.filter((t) => hand[t] > 0).map((t) => {
      const grew = prev && hand[t] > prev[c][t];
      return `<button class="hand-piece${v.handSelected === t && usable ? ' on' : ''}${grew ? ' pop' : ''}" data-hand="${t}" ${usable ? '' : 'disabled'} aria-label="Drop ${t}">
        <svg viewBox="-50 -52 100 100" class="owner-${player}">${pieceMarkup(t)}</svg>${hand[t] > 1 ? `<span class="count">${hand[t]}</span>` : ''}</button>`;
    });
    el.innerHTML = items.length ? items.join('') : `<span class="hand-empty">${usable ? 'Captures from your other board land here' : ''}</span>`;
  }
}
