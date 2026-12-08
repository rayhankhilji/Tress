import { BoardView } from './boardview';
import { type Color, HAND_TYPES, type HandType, type Position } from './chess';
import type { GameController } from './controllers';
import {
  type LogEntry,
  type MoveRequest,
  type Player,
  type Result,
  type State,
  TIME_CONTROLS,
  blackOf,
  boardWithout,
  boardsOf,
  clockAt,
  colorOf,
  losersOf,
  materialOn,
  playerOn,
  standings,
  whiteOf,
  winnersOf,
} from './game';
import { icon } from './icons';
import { PIECE_IMG } from './pieceset';
import type { SeatView } from './room';
import { isMuted, play, setMuted, unlockAudio } from './sound';

/**
 * The game screen. When you're seated you see only your two boards (you at
 * the bottom of both); the third game shows up as a one-line summary.
 * Spectators see all three boards.
 */

export const SEAT_COLORS = ['#efe9dc', '#4a4d57', '#e2703a'];

export function eloLabel(elo: number): string {
  return elo < 500 ? 'Beginner' : elo < 900 ? 'Casual' : elo < 1300 ? 'Club' : elo < 1700 ? 'Strong' : 'Expert';
}

export function avatar(seat: number, s: SeatView | undefined, size = ''): string {
  const inner = s?.kind === 'bot' ? icon('bot') : escapeHtml((s?.name ?? '?').slice(0, 1).toUpperCase());
  return `<div class="av ${size} seat-${seat}" style="--seat:${SEAT_COLORS[seat]}">${inner}</div>`;
}

export const escapeHtml = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function formatClock(ms: number): string {
  const t = Math.max(0, ms);
  if (t < 20_000) {
    const s = Math.floor(t / 1000);
    return `0:${String(s).padStart(2, '0')}.${Math.floor((t % 1000) / 100)}`;
  }
  const s = Math.ceil(t / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const THEMES = ['green', 'brown', 'blue', 'slate'] as const;
type Theme = (typeof THEMES)[number];
export function currentTheme(): Theme {
  const t = localStorage.getItem('tress.theme') as Theme;
  return THEMES.includes(t) ? t : 'green';
}

interface Plate {
  el: HTMLElement;
  name: HTMLElement;
  pocket: HTMLElement;
  clock: HTMLElement;
  clockText: HTMLElement;
  player: Player;
  color: Color;
  counts: string;
}

interface Card {
  board: number;
  el: HTMLElement;
  view: BoardView;
  top: Plate;
  bottom: Plate;
  premove: MoveRequest | null;
  lowWarned: boolean;
}

export function mountGame(
  host: HTMLElement,
  ctl: GameController,
  nav: { home(): void; newGame(): void; lobby?(): void },
): () => void {
  host.innerHTML = `
  <div class="gs theme-${currentTheme()}">
    <main class="gs-main">
      <div class="gs-boards"></div>
      <div class="countdown" hidden></div>
    </main>
    <aside class="gs-side panel">
      <header class="side-head">
        <button class="icon-btn" data-act="home" title="Home">${icon('back')}</button>
        <div class="side-title"><span class="logo-mark">${logoMark()}</span>Tress</div>
        <div class="tc-chip"></div>
      </header>
      <div class="status"></div>
      <div class="other" hidden></div>
      <div class="tabs"></div>
      <div class="moves"></div>
      <div class="side-actions"></div>
    </aside>
    <div class="modal" hidden></div>
  </div>`;
  const $ = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel)!;
  const root = $('.gs');
  const boardsEl = $('.gs-boards');
  const countdownEl = $('.countdown');
  const statusEl = $('.status');
  const otherEl = $('.other');
  const tabsEl = $('.tabs');
  const movesEl = $('.moves');
  const actionsEl = $('.side-actions');
  const modalEl = $('.modal');

  let cards: Card[] = [];
  let layoutKey = '';
  let tab = -1;
  let logLen = -1;
  let gameKey = -1;
  let ended = false;
  let started = false;
  let modalClosed = false;
  let confirmResign = 0;
  let raf = 0;
  let lastCountdown = '';

  const seat = () => ctl.seat;
  const seatInfo = (p: Player) => ctl.seats[p];

  function shownBoards(): number[] {
    const p = seat();
    return p === null ? [0, 1, 2] : boardsOf(p);
  }

  /* ---------- layout ---------- */

  function buildPlate(board: number, color: Color): Plate {
    const player = playerOn(board, color);
    const el = document.createElement('div');
    el.className = 'plate';
    el.innerHTML = `
      ${avatar(player, seatInfo(player))}
      <div class="who"><div class="nm"></div><div class="pocket"></div></div>
      <div class="clk"><span class="clk-ic">${icon('timer')}</span><span class="clk-t">0:00</span></div>`;
    return {
      el,
      name: el.querySelector('.nm')!,
      pocket: el.querySelector('.pocket')!,
      clock: el.querySelector('.clk')!,
      clockText: el.querySelector('.clk-t')!,
      player,
      color,
      counts: '',
    };
  }

  function buildLayout() {
    const boards = shownBoards();
    const key = `${seat()}:${boards.join()}`;
    if (key === layoutKey) return;
    layoutKey = key;
    cards = [];
    boardsEl.replaceChildren();
    root.classList.toggle('spectating', seat() === null);
    for (const board of boards) {
      const me = seat();
      const mine: Color | null = me === null ? null : colorOf(board, me);
      const bottomColor: Color = mine ?? 'w';
      const card: Partial<Card> = { board, premove: null, lowWarned: false };
      const view = new BoardView({
        move: (req) => {
          unlockAudio();
          if (!ctl.move(board, req)) play('illegal');
        },
        premove: (req) => {
          card.premove = req;
          render();
        },
        illegal: () => play('illegal'),
      });
      const el = document.createElement('section');
      el.className = 'card';
      const top = buildPlate(board, bottomColor === 'w' ? 'b' : 'w');
      const bottom = buildPlate(board, bottomColor);
      const wrap = document.createElement('div');
      wrap.className = 'cb-wrap';
      wrap.append(view.el);
      const tag = document.createElement('div');
      tag.className = 'board-tag';
      wrap.append(tag);
      el.append(top.el, wrap, bottom.el);
      boardsEl.append(el);
      Object.assign(card, { el, view, top, bottom });
      bottom.pocket.addEventListener('pointerdown', (e) => {
        const b = (e.target as Element).closest<HTMLElement>('.pk');
        if (!b || mine === null) return;
        unlockAudio();
        view.beginDrop(e, b.dataset.t as HandType);
      });
      cards.push(card as Card);
    }
    if (!shownBoards().includes(tab)) tab = -1;
  }

  /* ---------- rendering ---------- */

  function renderPocket(plate: Plate, pos: Position, interactive: boolean) {
    const hand = pos.hands[plate.color];
    const counts = HAND_TYPES.map((t) => hand[t]).join();
    if (counts === plate.counts) return;
    const before = plate.counts ? plate.counts.split(',').map(Number) : null;
    plate.counts = counts;
    const owned = HAND_TYPES.filter((t) => hand[t] > 0);
    plate.pocket.classList.toggle('mine', interactive);
    plate.pocket.innerHTML = owned.length
      ? owned
          .map((t) => {
            const grew = before && hand[t] > before[HAND_TYPES.indexOf(t)];
            return `<button class="pk${grew ? ' pop' : ''}" data-t="${t}" title="Drop ${t}" ${interactive ? '' : 'tabindex="-1"'}>
              <span class="pk-img" style="background-image:url('${PIECE_IMG[plate.color + t]}')"></span>
              ${hand[t] > 1 ? `<span class="pk-n">${hand[t]}</span>` : ''}</button>`;
          })
          .join('')
      : `<span class="pk-empty">${interactive ? 'Captures from your other game land here' : ''}</span>`;
  }

  function plateName(plate: Plate) {
    const s = seatInfo(plate.player);
    const you = s?.you ? ' <span class="you">You</span>' : '';
    const sub = s?.kind === 'bot' ? `<span class="rt">${eloLabel(s.elo ?? 800)}</span>` : '';
    const off = s && !s.connected && s.kind === 'human' ? ' <span class="off">offline</span>' : '';
    const html = `${escapeHtml(s?.name ?? '')}${sub}${you}${off}`;
    if (plate.name.innerHTML !== html) plate.name.innerHTML = html;
  }

  function render() {
    const s = ctl.state;
    if (!s) return;
    buildLayout();
    const now = ctl.now();
    if (s.startAt !== gameKey) {
      gameKey = s.startAt;
      logLen = s.log.length;
      ended = !!s.result;
      started = now >= s.startAt;
      modalClosed = false;
      for (const c of cards) {
        c.premove = null;
        c.lowWarned = false;
      }
    }
    sounds(s);
    const me = seat();
    for (const c of cards) {
      const b = s.boards[c.board];
      const mine = me === null ? null : colorOf(c.board, me);
      // Fire a premove as soon as it's our turn.
      if (c.premove && mine && b.pos.turn === mine && b.status === 'live' && !s.result && now >= s.startAt) {
        const req = c.premove;
        c.premove = null;
        if (ctl.move(c.board, req)) return; // the controller re-renders
      }
      const live = !s.result && b.status === 'live' && !ctl.paused;
      c.view.render({
        pos: b.pos,
        orientation: mine ?? 'w',
        mine: live ? mine : null,
        live,
        last: b.last,
        premove: c.premove,
      });
      renderPocket(c.top, b.pos, false);
      renderPocket(c.bottom, b.pos, !!mine && live);
      plateName(c.top);
      plateName(c.bottom);
      const myTurn = !!mine && live && b.pos.turn === mine && now >= s.startAt;
      c.el.classList.toggle('turn', myTurn);
      c.el.classList.toggle('done', b.status !== 'live');
      const tag = c.el.querySelector<HTMLElement>('.board-tag')!;
      const tagText =
        b.status === 'mate' ? 'Checkmate' : b.status === 'stalemate' ? 'Stalemate' : b.status === 'flag' ? 'Out of time' : '';
      tag.textContent = tagText;
      tag.hidden = !tagText;
    }
    renderSide(s);
    renderModal(s);
    tick();
  }

  function sounds(s: State) {
    const mine = new Set(shownBoards());
    if (s.log.length > logLen && logLen >= 0) {
      const fresh = s.log.slice(logLen);
      const visible = fresh.filter((e) => mine.has(e.board));
      const e = visible[visible.length - 1];
      if (e) play(sfxFor(e));
      const me = seat();
      if (me !== null && fresh.some((x) => x.gift && x.player === me && x.board !== undefined)) {
        // Our capture lands on our other board: a little chime after the click.
        setTimeout(() => play('gift'), 120);
      }
    }
    logLen = s.log.length;
    if (s.result && !ended) {
      ended = true;
      setTimeout(() => play('end'), 150);
    }
  }

  function statusText(s: State): string {
    const me = seat();
    const now = ctl.now();
    if (s.result) return resultLine(s.result, me);
    if (ctl.paused) return `<b>Paused</b><span>The clocks are stopped.</span>`;
    if (now < s.startAt) return `<b>Get ready</b><span>All three games start together.</span>`;
    if (me === null) return `<b>Watching</b><span>Three games, first checkmate wins.</span>`;
    const waiting = boardsOf(me).filter((b) => s.boards[b].status === 'live' && playerOn(b, s.boards[b].pos.turn) === me);
    if (waiting.length === 2) return `<b>Your move on both boards</b><span>Play either one first.</span>`;
    if (waiting.length === 1) {
      const opp = whiteOf(waiting[0]) === me ? blackOf(waiting[0]) : whiteOf(waiting[0]);
      return `<b>Your move vs ${escapeHtml(seatInfo(opp)?.name ?? '')}</b><span>Premove on the other board if you like.</span>`;
    }
    return `<b>Opponents thinking…</b><span>Right-click a board to clear a premove.</span>`;
  }

  function renderSide(s: State) {
    const tc = TIME_CONTROLS.find((t) => t.id === ctl.tc);
    $('.tc-chip').innerHTML = tc ? `${icon(tc.kind === 'Blitz' ? 'zap' : 'timer')}${tc.label}` : '';
    const st = statusText(s);
    if (statusEl.innerHTML !== st) statusEl.innerHTML = st;
    statusEl.className = `status ${s.result ? 'over' : ''}`;

    // The game you're not in, as a single line.
    const me = seat();
    if (me !== null) {
      const ob = boardWithout(me);
      const b = s.boards[ob];
      const w = whiteOf(ob);
      const bl = blackOf(ob);
      const mat = materialOn(b.pos);
      const lead = mat === 0 ? 'Even' : `${escapeHtml(seatInfo(mat > 0 ? w : bl)?.name ?? '')} +${Math.abs(mat)}`;
      const html = `<div class="other-title">Other game</div>
        <div class="other-row">${avatar(w, seatInfo(w), 'xs')}<span>${escapeHtml(seatInfo(w)?.name ?? '')}</span>
        <span class="vs">vs</span>${avatar(bl, seatInfo(bl), 'xs')}<span>${escapeHtml(seatInfo(bl)?.name ?? '')}</span></div>
        <div class="other-meta">Move ${Math.floor(b.pos.ply / 2) + 1} · ${lead}${b.status !== 'live' ? ' · finished' : ''}</div>`;
      if (otherEl.innerHTML !== html) otherEl.innerHTML = html;
      otherEl.hidden = false;
    } else otherEl.hidden = true;

    // Move list, one tab per board.
    const boards = shownBoards();
    if (tab === -1) tab = boards[0];
    const tabsHtml = boards
      .map((b) => {
        const label =
          me === null
            ? `${escapeHtml(seatInfo(whiteOf(b))?.name ?? '')} – ${escapeHtml(seatInfo(blackOf(b))?.name ?? '')}`
            : `vs ${escapeHtml(seatInfo(whiteOf(b) === me ? blackOf(b) : whiteOf(b))?.name ?? '')}`;
        return `<button class="tab ${b === tab ? 'on' : ''}" data-tab="${b}">${label}</button>`;
      })
      .join('');
    if (tabsEl.innerHTML !== tabsHtml) tabsEl.innerHTML = tabsHtml;
    const entries = s.log.filter((e) => e.board === tab);
    const movesHtml = moveTable(entries);
    if (movesEl.dataset.key !== `${tab}:${entries.length}`) {
      movesEl.dataset.key = `${tab}:${entries.length}`;
      movesEl.innerHTML = movesHtml;
      movesEl.scrollTop = movesEl.scrollHeight;
    }

    // Actions.
    const parts: string[] = [];
    if (!s.result && me !== null) {
      parts.push(
        `<button class="btn ${confirmResign > Date.now() ? 'danger' : ''}" data-act="resign">${icon('flag')}${confirmResign > Date.now() ? 'Confirm resign' : 'Resign'}</button>`,
      );
    }
    if (ctl.canPause && !s.result) {
      parts.push(`<button class="btn" data-act="pause">${icon(ctl.paused ? 'play' : 'pause')}${ctl.paused ? 'Resume' : 'Pause'}</button>`);
    }
    if (s.result) {
      if (ctl.canRematch) parts.push(`<button class="btn primary" data-act="rematch">${icon('rematch')}Rematch</button>`);
      parts.push(`<button class="btn" data-act="new">${icon('swords')}New game</button>`);
    }
    parts.push(
      `<div class="tool-row"><button class="icon-btn" data-act="sound" title="Sound">${icon(isMuted() ? 'muted' : 'sound')}</button>
       <button class="icon-btn" data-act="theme" title="Board colours">${icon('palette')}</button></div>`,
    );
    const actions = parts.join('');
    if (actionsEl.innerHTML !== actions) actionsEl.innerHTML = actions;
  }

  function renderModal(s: State) {
    if (!s.result || modalClosed) {
      modalEl.hidden = true;
      return;
    }
    const me = seat();
    const r = s.result;
    const win = winnersOf(r);
    const title = resultTitle(r, me);
    const order = standings(s);
    const medals = ['1st', '2nd', '3rd'];
    const podium = order
      .map((p, i) => {
        const place = win.includes(p) ? 0 : losersOf(r).includes(p) ? 2 : i === 0 ? 0 : 1;
        return `<div class="pod pod-${place}">${avatar(p, seatInfo(p), 'lg')}<div class="pod-name">${escapeHtml(seatInfo(p)?.name ?? '')}</div>
          <div class="pod-meta">${medals[place]} · ${s.scores[p]} pts</div></div>`;
      })
      .join('');
    const html = `<div class="modal-card ${me !== null && win.includes(me) ? 'won' : ''}">
      <button class="icon-btn modal-x" data-act="close" title="Close">${icon('x')}</button>
      <div class="modal-head">${icon('trophy', 'trophy')}<div><div class="modal-title">${title}</div>
      <div class="modal-sub">${resultReason(r)}</div></div></div>
      <div class="podium">${podium}</div>
      ${ctl.canRematch ? `<button class="btn primary big" data-act="rematch">${icon('rematch')}Rematch</button>` : `<div class="modal-wait">Waiting for the host to start another game…</div>`}
      <div class="modal-row"><button class="btn" data-act="new">${icon('swords')}New game</button>
      ${nav.lobby && ctl.canRematch ? `<button class="btn" data-act="lobby">${icon('users')}Change seats</button>` : ''}
      <button class="btn" data-act="home">${icon('home')}Home</button></div>
    </div>`;
    if (modalEl.dataset.key !== html) {
      modalEl.dataset.key = html;
      modalEl.innerHTML = html;
    }
    modalEl.hidden = false;
  }

  function names(ps: Player[]) {
    return ps.map((p) => escapeHtml(seatInfo(p)?.name ?? '')).join(' & ');
  }

  function resultReason(r: Result): string {
    const n = (p: Player) => escapeHtml(seatInfo(p)?.name ?? '');
    switch (r.kind) {
      case 'mate':
        return `${n(r.winner)} checkmated ${n(r.loser)}`;
      case 'time':
        return `${n(r.loser)} ran out of time against ${n(r.winner)}`;
      case 'resign':
        return `${n(r.loser)} resigned`;
      case 'points':
        return 'Every board was stalemated, so it went to points';
    }
  }

  function resultTitle(r: Result, me: Player | null): string {
    const w = winnersOf(r);
    if (me !== null && w.includes(me)) return w.length > 1 ? 'Shared win!' : 'You won!';
    if (me !== null && losersOf(r).includes(me)) return 'You lost';
    return `${names(w)} won`;
  }

  function resultLine(r: Result, me: Player | null): string {
    return `<b>${resultTitle(r, me)}</b><span>${resultReason(r)}</span>`;
  }

  /* ---------- clocks (animated) ---------- */

  function tick() {
    const s = ctl.state;
    if (!s) return;
    const now = ctl.now();
    for (const c of cards) {
      const clock = clockAt(s, c.board, now);
      const b = s.boards[c.board];
      for (const plate of [c.top, c.bottom]) {
        const ms = clock[plate.color];
        const txt = formatClock(ms);
        if (plate.clockText.textContent !== txt) plate.clockText.textContent = txt;
        const running = !s.result && b.status === 'live' && b.pos.turn === plate.color && now >= s.startAt && !ctl.paused;
        plate.clock.classList.toggle('run', running);
        plate.clock.classList.toggle('low', ms < 20_000 && (running || ms <= 0));
        plate.el.classList.toggle('to-move', running);
      }
      const me = seat();
      if (me !== null && !c.lowWarned && !s.result) {
        const mine = colorOf(c.board, me);
        if (clock[mine] < 10_000 && b.pos.turn === mine && b.status === 'live') {
          c.lowWarned = true;
          play('low');
        }
      }
    }
    // Countdown before the start.
    let cd = '';
    if (!s.result && now < s.startAt && !ctl.paused) cd = String(Math.ceil((s.startAt - now) / 1000));
    else if (!s.result && now - s.startAt < 700 && now >= s.startAt) cd = 'Go!';
    if (cd !== lastCountdown) {
      lastCountdown = cd;
      countdownEl.hidden = !cd;
      countdownEl.innerHTML = cd ? `<span class="${cd === 'Go!' ? 'go' : ''}" key="${cd}">${cd}</span>` : '';
      if (cd === 'Go!' && !started) {
        started = true;
        play('start');
        render();
      }
    }
  }

  function loop() {
    tick();
    raf = requestAnimationFrame(loop);
  }

  /* ---------- events ---------- */

  host.addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('[data-act],[data-tab]');
    if (!t) return;
    unlockAudio();
    if (t.dataset.tab) {
      tab = Number(t.dataset.tab);
      render();
      return;
    }
    switch (t.dataset.act) {
      case 'home':
        return nav.home();
      case 'new':
        return nav.newGame();
      case 'lobby':
        return nav.lobby?.();
      case 'close':
        modalClosed = true;
        return render();
      case 'rematch':
        return ctl.rematch();
      case 'resign':
        if (confirmResign > Date.now()) {
          confirmResign = 0;
          ctl.resign();
        } else {
          confirmResign = Date.now() + 3000;
          setTimeout(render, 3050);
        }
        return render();
      case 'pause':
        return ctl.setPaused(!ctl.paused);
      case 'sound':
        setMuted(!isMuted());
        return render();
      case 'theme': {
        const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
        localStorage.setItem('tress.theme', next);
        THEMES.forEach((x) => root.classList.toggle(`theme-${x}`, x === next));
        return;
      }
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      for (const c of cards) c.premove = null;
      render();
    }
  };
  window.addEventListener('keydown', onKey);
  const unsub = ctl.subscribe(render);
  render();
  loop();

  return () => {
    unsub();
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey);
  };
}

function sfxFor(e: LogEntry) {
  if (e.san.endsWith('#') || e.check) return 'check' as const;
  if (e.san.startsWith('O-O')) return 'castle' as const;
  if (e.san.includes('@')) return 'drop' as const;
  if (e.gift) return 'capture' as const;
  return 'move' as const;
}

function moveTable(entries: LogEntry[]): string {
  if (!entries.length) return `<div class="moves-empty">No moves yet</div>`;
  let html = '<div class="mt">';
  for (let i = 0; i < entries.length; i += 2) {
    const last = (j: number) => (j === entries.length - 1 ? ' last' : '');
    html += `<div class="mt-n">${i / 2 + 1}.</div><div class="mt-m${last(i)}">${fmtSan(entries[i])}</div><div class="mt-m${last(i + 1)}">${entries[i + 1] ? fmtSan(entries[i + 1]) : ''}</div>`;
  }
  return html + '</div>';
}

function fmtSan(e: LogEntry): string {
  return escapeHtml(e.san);
}

export function logoMark(): string {
  // Three small squares in a triangle: one board per pair of players.
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="2" width="8" height="8" rx="1.6" fill="#7fb34a"/><rect x="2.5" y="13" width="8" height="8" rx="1.6" fill="#efe9dc"/><rect x="13.5" y="13" width="8" height="8" rx="1.6" fill="#e2703a"/></svg>`;
}
