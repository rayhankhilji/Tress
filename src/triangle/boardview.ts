import {
  type Color,
  type HandType,
  type Move,
  type PieceType,
  type Position,
  fileOf,
  inCheck,
  kingSquare,
  legalMoves,
  pseudoMoves,
  rankOf,
} from './chess';
import type { MoveRequest } from './game';
import { PIECE_IMG } from './pieceset';

/**
 * A chessboard you can drag pieces on. Pieces are absolutely positioned
 * layers (moved with transforms, so slides are smooth), and drops from the
 * pockets beside the board come in through `beginDrop`.
 */

export interface BoardModel {
  pos: Position;
  /** Colour shown at the bottom. */
  orientation: Color;
  /** The colour the viewer plays here, or null when just watching. */
  mine: Color | null;
  /** True while the game is running and this board is still live. */
  live: boolean;
  last: Move | null;
  premove: MoveRequest | null;
}

export interface BoardEvents {
  move(req: MoveRequest): void;
  premove(req: MoveRequest | null): void;
  illegal?(): void;
}

type Pick = { kind: 'square'; from: number } | { kind: 'drop'; piece: HandType };

const img = (c: Color, t: PieceType) => PIECE_IMG[c + t];

export class BoardView {
  readonly el: HTMLElement;
  private squares: HTMLElement;
  private piecesLayer: HTMLElement;
  private hintsLayer: HTMLElement;
  private promoLayer: HTMLElement;
  private pieceEls = new Map<number, HTMLElement>();
  private model: BoardModel | null = null;
  private pick: Pick | null = null;
  private targets: Move[] = [];
  private drag: { ghost: HTMLElement; startX: number; startY: number; moved: boolean; source?: HTMLElement } | null =
    null;
  private hover = -1;
  private noAnimId = -1;

  constructor(private events: BoardEvents) {
    this.el = document.createElement('div');
    this.el.className = 'cb';
    this.el.innerHTML = `<div class="cb-squares"></div><div class="cb-hints"></div><div class="cb-pieces"></div><div class="cb-promo" hidden></div>`;
    this.squares = this.el.querySelector('.cb-squares')!;
    this.hintsLayer = this.el.querySelector('.cb-hints')!;
    this.piecesLayer = this.el.querySelector('.cb-pieces')!;
    this.promoLayer = this.el.querySelector('.cb-promo')!;
    this.el.addEventListener('pointerdown', (e) => this.onDown(e));
    this.el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.clearPick();
      this.events.premove(null);
    });
  }

  /* ---------- geometry ---------- */

  private xy(s: number): [number, number] {
    const f = fileOf(s);
    const r = rankOf(s);
    return this.model?.orientation === 'b' ? [7 - f, r] : [f, 7 - r];
  }

  private squareAt(clientX: number, clientY: number): number {
    const rect = this.el.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return -1;
    return this.model?.orientation === 'b' ? y * 8 + (7 - x) : (7 - y) * 8 + x;
  }

  private place(el: HTMLElement, s: number) {
    const [x, y] = this.xy(s);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  /* ---------- rendering ---------- */

  render(model: BoardModel) {
    const flipped = this.model?.orientation !== model.orientation;
    this.model = model;
    if (this.pick && !this.canPickNow()) this.clearPick(false);
    if (this.pick) this.computeTargets();
    if (flipped) this.renderCoords();
    this.renderPieces(flipped);
    this.renderHints();
  }

  private renderCoords() {
    const o = this.model!.orientation;
    let html = '';
    for (let i = 0; i < 8; i++) {
      const rank = o === 'w' ? 8 - i : i + 1;
      const file = 'abcdefgh'[o === 'w' ? i : 7 - i];
      // Rank numbers sit in the left column, file letters along the bottom row.
      const leftLight = (i + 0) % 2 === 0;
      const bottomLight = (7 + i) % 2 === 0;
      html += `<span class="coord rank ${leftLight ? 'on-light' : 'on-dark'}" style="top:${i * 12.5}%">${rank}</span>`;
      html += `<span class="coord file ${bottomLight ? 'on-light' : 'on-dark'}" style="left:${i * 12.5}%">${file}</span>`;
    }
    this.squares.innerHTML = html;
  }

  private renderPieces(instant: boolean) {
    const pos = this.model!.pos;
    const seen = new Set<number>();
    pos.sq.forEach((p, s) => {
      if (!p) return;
      seen.add(p.id);
      let el = this.pieceEls.get(p.id);
      const fresh = !el;
      if (!el) {
        el = document.createElement('div');
        el.className = 'pc';
        this.piecesLayer.append(el);
        this.pieceEls.set(p.id, el);
      }
      const src = img(p.color, p.type);
      if (el.dataset.src !== src) {
        el.style.backgroundImage = `url("${src}")`;
        el.dataset.src = src;
      }
      el.dataset.sq = String(s);
      el.classList.toggle('dragging-src', this.drag?.source === el && this.drag.moved);
      if (fresh || instant || p.id === this.noAnimId) {
        el.classList.add('no-anim');
        this.place(el, s);
        void el.offsetWidth;
        el.classList.remove('no-anim');
        if (fresh && !instant && this.model!.pos.ply > 0) {
          el.classList.add('pop-in');
          el.addEventListener('animationend', () => el!.classList.remove('pop-in'), { once: true });
        }
      } else this.place(el, s);
    });
    this.noAnimId = -1;
    for (const [id, el] of this.pieceEls) {
      if (seen.has(id)) continue;
      this.pieceEls.delete(id);
      el.classList.add('fade-out');
      setTimeout(() => el.remove(), 160);
    }
  }

  private renderHints() {
    const m = this.model!;
    const parts: string[] = [];
    const sq = (s: number, cls: string) => {
      const [x, y] = this.xy(s);
      parts.push(`<div class="hl ${cls}" style="transform:translate(${x * 100}%,${y * 100}%)"></div>`);
    };
    if (m.last) {
      if (m.last.from >= 0) sq(m.last.from, 'last');
      sq(m.last.to, 'last');
    }
    if (m.premove) {
      if (m.premove.from >= 0) sq(m.premove.from, 'pre');
      sq(m.premove.to, 'pre');
    }
    if (this.pick?.kind === 'square') sq(this.pick.from, 'sel');
    if (inCheck(m.pos)) {
      const k = kingSquare(m.pos, m.pos.turn);
      if (k >= 0) sq(k, 'check');
    }
    const seen = new Set<number>();
    for (const t of this.targets) {
      if (seen.has(t.to)) continue;
      seen.add(t.to);
      sq(t.to, m.pos.sq[t.to] ? 'cap' : 'dot');
    }
    if (this.hover >= 0 && this.drag?.moved) sq(this.hover, 'hover');
    this.hintsLayer.innerHTML = parts.join('');
  }

  /* ---------- picking and moving ---------- */

  private myTurn(): boolean {
    const m = this.model;
    return !!m && m.live && m.mine === m.pos.turn;
  }

  private canPickNow(): boolean {
    const m = this.model;
    return !!m && m.live && m.mine !== null;
  }

  /** Moves for the current pick: real legal moves on our turn, rough premove targets otherwise. */
  private computeTargets() {
    const m = this.model!;
    const pick = this.pick!;
    let moves: Move[];
    if (this.myTurn()) {
      moves = legalMoves(m.pos, pick.kind === 'square' ? { noDrops: true } : {});
    } else {
      const pos = { ...m.pos, turn: m.mine!, ep: -1 };
      moves = pseudoMoves(pos, pick.kind === 'square' ? { noDrops: true } : {});
      if (pick.kind === 'square') {
        // Premoves may also recapture on a square a piece of ours stands on now.
        const p = m.pos.sq[pick.from];
        if (p) moves = moves.concat(premoveRecaptures(pos, pick.from, p.type));
      }
    }
    this.targets = moves.filter((x) =>
      pick.kind === 'square' ? x.from === pick.from : x.drop && x.piece === pick.piece,
    );
  }

  private select(pick: Pick) {
    this.pick = pick;
    this.computeTargets();
    this.renderHints();
  }

  private clearPick(redraw = true) {
    this.pick = null;
    this.targets = [];
    if (redraw && this.model) this.renderHints();
  }

  /** Try to play pick → square. Returns true if a move or premove was made. */
  private tryTo(s: number): boolean {
    const pick = this.pick;
    if (!pick || s < 0) return false;
    const cands = this.targets.filter((t) => t.to === s);
    if (!cands.length) return false;
    const base: MoveRequest =
      pick.kind === 'drop'
        ? { from: -1, to: s, drop: true, piece: pick.piece }
        : { from: pick.from, to: s, piece: cands[0].piece };
    const promo = cands.some((c) => c.promotion);
    const send = (req: MoveRequest) => {
      if (this.myTurn()) this.events.move(req);
      else this.events.premove(req);
    };
    this.clearPick();
    if (promo) this.askPromotion(s, (t) => send({ ...base, promotion: t }));
    else send(base);
    return true;
  }

  private askPromotion(s: number, done: (t: PieceType) => void) {
    const m = this.model!;
    const c = m.mine!;
    const [x, y] = this.xy(s);
    const down = y === 0;
    const types: PieceType[] = ['Q', 'N', 'R', 'B'];
    this.promoLayer.hidden = false;
    this.promoLayer.innerHTML =
      `<div class="promo-scrim"></div>` +
      types
        .map((t, i) => {
          const yy = down ? y + i : y - i;
          return `<button class="promo-pc" data-t="${t}" style="transform:translate(${x * 100}%,${yy * 100}%);background-image:url('${img(c, t)}')"></button>`;
        })
        .join('');
    const close = () => {
      this.promoLayer.hidden = true;
      this.promoLayer.innerHTML = '';
    };
    this.promoLayer.onpointerdown = (e) => {
      e.stopPropagation();
      const b = (e.target as Element).closest<HTMLElement>('.promo-pc');
      close();
      if (b) done(b.dataset.t as PieceType);
    };
  }

  private onDown(e: PointerEvent) {
    if (e.button !== 0 || !this.model) return;
    const s = this.squareAt(e.clientX, e.clientY);
    if (s < 0) return;
    e.preventDefault();
    if (this.model.premove) this.events.premove(null);
    const p = this.model.pos.sq[s];
    const mine = p && p.color === this.model.mine && this.canPickNow();
    if (this.pick && !(mine && this.pick.kind === 'square' && this.pick.from !== s)) {
      if (this.pick.kind === 'square' && this.pick.from === s) {
        // Second press on the same piece: allow a drag, deselect on a click.
        this.startDrag(e, this.pieceEls.get(p!.id)!, p!.color, p!.type, true);
        return;
      }
      if (this.tryTo(s)) return;
      if (!mine) {
        if (this.pick) this.events.illegal?.();
        this.clearPick();
        return;
      }
    }
    if (!mine) return;
    this.select({ kind: 'square', from: s });
    this.startDrag(e, this.pieceEls.get(p!.id)!, p!.color, p!.type, false);
  }

  /** Start dragging a piece out of a pocket. */
  beginDrop(e: PointerEvent, piece: HandType) {
    const m = this.model;
    if (!m || !this.canPickNow() || !m.mine) return;
    e.preventDefault();
    if (m.premove) this.events.premove(null);
    if (this.pick?.kind === 'drop' && this.pick.piece === piece) {
      this.clearPick();
      return;
    }
    this.select({ kind: 'drop', piece });
    this.startDrag(e, null, m.mine, piece, false);
  }

  private startDrag(e: PointerEvent, source: HTMLElement | null, c: Color, t: PieceType, again: boolean) {
    const size = this.el.getBoundingClientRect().width / 8;
    const ghost = document.createElement('div');
    ghost.className = 'pc-ghost';
    ghost.style.width = ghost.style.height = `${size}px`;
    ghost.style.backgroundImage = `url("${img(c, t)}")`;
    ghost.hidden = true;
    document.body.append(ghost);
    this.drag = { ghost, startX: e.clientX, startY: e.clientY, moved: false, source: source ?? undefined };
    if (!source) this.moveGhost(e.clientX, e.clientY, true);

    const move = (ev: PointerEvent) => this.moveGhost(ev.clientX, ev.clientY);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const d = this.drag;
      this.drag = null;
      ghost.remove();
      source?.classList.remove('dragging-src');
      this.hover = -1;
      if (!d) return;
      const s = this.squareAt(ev.clientX, ev.clientY);
      if (d.moved) {
        if (source) this.noAnimId = Number(this.pieceIdOf(source));
        if (!this.tryTo(s)) {
          if (s >= 0 && this.pick && s !== (this.pick.kind === 'square' ? this.pick.from : -2)) this.events.illegal?.();
          if (this.pick?.kind === 'drop') this.clearPick();
          else this.renderHints();
        }
      } else if (again) this.clearPick();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  private pieceIdOf(el: HTMLElement): number {
    for (const [id, x] of this.pieceEls) if (x === el) return id;
    return -1;
  }

  private moveGhost(x: number, y: number, force = false) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && !force && Math.hypot(x - d.startX, y - d.startY) < 4) return;
    if (!d.moved) {
      d.moved = true;
      d.ghost.hidden = false;
      d.source?.classList.add('dragging-src');
    }
    const w = d.ghost.offsetWidth;
    d.ghost.style.transform = `translate(${x - w / 2}px, ${y - w / 2}px)`;
    const s = this.squareAt(x, y);
    if (s !== this.hover) {
      this.hover = s;
      this.renderHints();
    }
  }
}

/** Squares a piece could take on if an enemy piece arrived there (for premoves onto our own pieces). */
function premoveRecaptures(pos: Position, from: number, type: PieceType): Move[] {
  const out: Move[] = [];
  const me = pos.turn;
  pos.sq.forEach((p, s) => {
    if (!p || p.color !== me || s === from) return;
    // Pretend the square is an enemy piece and see if we could take it.
    const sq = pos.sq.slice();
    sq[s] = { ...p, color: me === 'w' ? 'b' : 'w', type: p.type === 'K' ? 'P' : p.type };
    const probe = { ...pos, sq };
    for (const m of pseudoMoves(probe, { noDrops: true })) if (m.from === from && m.to === s) out.push({ ...m, piece: type });
  });
  return out;
}
