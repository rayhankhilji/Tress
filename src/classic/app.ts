import { CELLS, PLAYERS, type Player } from '../engine/geometry';
import {
  type GameState,
  type Move,
  type PieceType,
  PIECE_VALUE,
  PLAYER_NAMES,
  checkers,
  legalMoves,
  moveText,
  newGame,
  play,
  resign,
} from '../engine/game';
import { chooseMove } from '../engine/ai';
import { BoardRenderer } from '../ui/board';
import { pieceMarkup } from '../ui/pieces';
import { modeSwitcher } from '../ui/modes';

type Controller = 'human' | 'bot';
type ViewMode = Player | 'follow';

/** Mount the Classic (hexagonal, last-player-standing) game. Returns a cleanup function. */
export function mountClassic(root: HTMLElement): () => void {
  const app = {
    history: [newGame()] as GameState[],
    controllers: ['human', 'bot', 'bot'] as Controller[],
    view: 'follow' as ViewMode,
    showCoords: false,
    paused: false,
    selected: null as number | null,
    promotion: null as Move[] | null,
    botTimer: 0,
  };

  const current = () => app.history[app.history.length - 1];
  const isHuman = (p: Player) => app.controllers[p] === 'human';

  function viewPlayer(): Player {
    if (app.view !== 'follow') return app.view;
    const s = current();
    // Follow the human whose turn it is; with bots to move, keep the last human's view.
    if (isHuman(s.turn)) return s.turn;
    for (let i = app.history.length - 1; i >= 0; i--) {
      const t = app.history[i].turn;
      if (isHuman(t)) return t;
    }
    return 0;
  }

  /* ---------- DOM ---------- */

  root.innerHTML = `
    <main class="layout">
      <section class="board-wrap">
        <div class="board-host"></div>
        <div class="promo" hidden>
          <div class="promo-card">
            <p>Promote to</p>
            <div class="promo-choices"></div>
          </div>
        </div>
      </section>
      <aside class="panel">
        <header>
          <h1>Tress</h1>
          ${modeSwitcher('classic')}
          <p class="tagline">Classic: last player standing on the hexagonal board</p>
        </header>
        <div class="status" aria-live="polite"></div>
        <ol class="players"></ol>
        <div class="controls">
          <button data-act="new">New game</button>
          <button data-act="undo">Undo</button>
          <button data-act="resign">Resign</button>
          <button data-act="pause" class="toggle">Pause bots</button>
        </div>
        <div class="options">
          <label>View
            <select data-opt="view">
              <option value="follow">Follow the player to move</option>
              ${PLAYERS.map((p) => `<option value="${p}">${PLAYER_NAMES[p]} at the bottom</option>`).join('')}
            </select>
          </label>
          <label class="check"><input type="checkbox" data-opt="coords"> Show coordinates</label>
        </div>
        <section class="log-wrap">
          <h2>Moves</h2>
          <ol class="log"></ol>
        </section>
        <details class="rules">
          <summary>How Tress works</summary>
          <ul>
            <li>Each player owns a segment of 8 files by 4 ranks. Turns go Ivory, Onyx, Ember.</li>
            <li>Your a–d files continue into the left neighbour's h–e files, and your e–h files into the right neighbour's d–a files.</li>
            <li>Six quadrants meet at the centre. A diagonal that passes exactly through the centre point may continue along either of two paths.</li>
            <li>Pawns march to the centre, cross into a neighbour's segment, and promote on any opponent's first rank.</li>
            <li>En passant stays available to both opponents until the pawn's owner moves again.</li>
            <li>You may never leave your own king attacked. If you have no legal move when your turn comes, you are out (checkmate or stalemate), and your army leaves the board.</li>
            <li>If someone else uncovers a king, the next player may capture it, which knocks that player out.</li>
            <li>The last player standing wins.</li>
          </ul>
        </details>
      </aside>
    </main>`;

  const q = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const board = new BoardRenderer(onCellClick);
  q('.board-host').append(board.svg);

  const statusEl = q<HTMLDivElement>('.status');
  const playersEl = q<HTMLOListElement>('.players');
  const logEl = q<HTMLOListElement>('.log');
  const promoEl = q<HTMLDivElement>('.promo');
  const pauseBtn = q<HTMLButtonElement>('[data-act=pause]');

  root.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'new':
        app.history = [newGame()];
        break;
      case 'undo':
        undo();
        break;
      case 'resign': {
        const s = current();
        if (!s.result && isHuman(s.turn)) commit(resign(s));
        return;
      }
      case 'pause':
        app.paused = !app.paused;
        break;
    }
    app.selected = null;
    app.promotion = null;
    update();
  });

  q<HTMLSelectElement>('[data-opt=view]').addEventListener('change', (ev) => {
    const v = (ev.target as HTMLSelectElement).value;
    app.view = v === 'follow' ? 'follow' : (Number(v) as Player);
    update();
  });
  q<HTMLInputElement>('[data-opt=coords]').addEventListener('change', (ev) => {
    app.showCoords = (ev.target as HTMLInputElement).checked;
    update();
  });
  playersEl.addEventListener('change', (ev) => {
    const sel = (ev.target as Element).closest<HTMLSelectElement>('select[data-player]');
    if (!sel) return;
    app.controllers[Number(sel.dataset.player)] = sel.value as Controller;
    app.selected = null;
    update();
  });
  promoEl.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-promo]');
    if (btn && app.promotion) {
      const m = app.promotion.find((x) => x.promotion === btn.dataset.promo);
      if (m) commit(play(current(), m));
      return;
    }
    if (ev.target === promoEl) {
      app.promotion = null;
      update();
    }
  });
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      app.selected = null;
      app.promotion = null;
      update();
    }
  };
  document.addEventListener('keydown', onKey);

  /* ---------- game flow ---------- */

  function commit(next: GameState) {
    app.history.push(next);
    app.selected = null;
    app.promotion = null;
    update();
  }

  function undo() {
    if (app.history.length <= 1) return;
    app.history.pop();
    // Step back to a position where a human is to move, if there is one.
    while (app.history.length > 1 && !isHuman(current().turn)) app.history.pop();
  }

  function onCellClick(cell: number) {
    const s = current();
    if (s.result || !isHuman(s.turn) || app.promotion) return;
    const pc = s.board[cell];
    if (app.selected !== null) {
      const moves = legalMoves(s).filter((m) => m.from === app.selected && m.to === cell);
      if (moves.length > 1 && moves.every((m) => m.promotion)) {
        app.promotion = moves;
        update();
        return;
      }
      if (moves.length) {
        commit(play(s, moves[0]));
        return;
      }
    }
    app.selected = pc && pc.owner === s.turn && cell !== app.selected ? cell : null;
    update();
  }

  function scheduleBot() {
    window.clearTimeout(app.botTimer);
    const s = current();
    if (s.result || isHuman(s.turn) || app.paused) return;
    const humans = PLAYERS.some(isHuman);
    app.botTimer = window.setTimeout(
      () => {
        if (current() !== s) return;
        commit(play(s, chooseMove(s)));
      },
      humans ? 550 : 260,
    );
  }

  /* ---------- rendering ---------- */

  const swatch = (p: Player) => `<span class="swatch owner-${p}"></span>`;

  function describeElimination(s: GameState, p: Player): string {
    const e = s.eliminations.find((x) => x.player === p);
    if (!e) return '';
    const by = e.by.map((b) => PLAYER_NAMES[b]).join(' & ');
    switch (e.reason) {
      case 'checkmate':
        return `Checkmated${by ? ` by ${by}` : ''}`;
      case 'stalemate':
        return 'Stalemated';
      case 'king-captured':
        return `King captured by ${by}`;
      case 'resigned':
        return 'Resigned';
    }
  }

  function renderStatus(s: GameState) {
    if (s.result) {
      statusEl.innerHTML =
        s.result.kind === 'win'
          ? `${swatch(s.result.winner)} <strong>${PLAYER_NAMES[s.result.winner]} wins</strong>`
          : `<strong>Draw:</strong> ${s.result.reason}`;
      statusEl.className = 'status over';
      return;
    }
    const check = checkers(s, s.turn);
    const who = isHuman(s.turn) ? 'to move' : 'is thinking…';
    statusEl.innerHTML = `${swatch(s.turn)} <strong>${PLAYER_NAMES[s.turn]}</strong> ${app.paused && !isHuman(s.turn) ? 'to move (paused)' : who}${
      check.length ? ` <span class="in-check">in check</span>` : ''
    }`;
    statusEl.className = 'status';
  }

  function renderPlayers(s: GameState) {
    playersEl.innerHTML = PLAYERS.map((p) => {
      const material = s.captures[p].reduce((t, pc) => t + PIECE_VALUE[pc.type], 0);
      const loot = s.captures[p]
        .slice()
        .sort((a, b) => PIECE_VALUE[b.type] - PIECE_VALUE[a.type])
        .map((pc) => `<svg viewBox="-50 -52 100 100" class="loot owner-${pc.owner}">${pieceMarkup(pc.type)}</svg>`)
        .join('');
      const out = !s.alive[p];
      const classes = ['player', out ? 'out' : '', !s.result && s.turn === p ? 'active' : ''].join(' ');
      return `<li class="${classes}">
        <div class="row">
          ${swatch(p)}<span class="name">${PLAYER_NAMES[p]}</span>
          <select data-player="${p}" aria-label="${PLAYER_NAMES[p]} is played by">
            <option value="human"${app.controllers[p] === 'human' ? ' selected' : ''}>Human</option>
            <option value="bot"${app.controllers[p] === 'bot' ? ' selected' : ''}>Bot</option>
          </select>
        </div>
        <div class="row sub">
          <span class="state">${out ? describeElimination(s, p) : checkers(s, p).length ? 'In check' : ''}</span>
          <span class="loot-row">${loot}${material ? `<span class="score">+${material}</span>` : ''}</span>
        </div>
      </li>`;
    }).join('');
  }

  const square = (cell: number) => `<span class="sq seg-${CELLS[cell].seg}" title="${PLAYER_NAMES[CELLS[cell].seg]}'s ${CELLS[cell].square}">${CELLS[cell].square}</span>`;

  function moveHtml(m: Move): string {
    if (m.castle) return moveText(m);
    const piece = m.piece === 'P' ? '' : m.piece;
    const promo = m.promotion ? `=${m.promotion}` : '';
    const ep = m.captured && m.captureAt !== m.to ? ' e.p.' : '';
    return `${piece}${square(m.from)}${m.captured ? '×' : '–'}${square(m.to)}${promo}${ep}`;
  }

  function renderLog(s: GameState) {
    logEl.innerHTML = s.log
      .map((l) => {
        const text = l.move ? moveHtml(l.move) + (l.checks.length ? '+' : '') : 'resigns';
        const notes = l.eliminations
          .filter((e) => e.reason !== 'resigned' || l.move)
          .map((e) => `<span class="note">${PLAYER_NAMES[e.player]} out: ${describeElimination(s, e.player).toLowerCase()}</span>`)
          .join('');
        return `<li>${swatch(l.player)}<span class="mv">${text}</span>${notes}</li>`;
      })
      .join('');
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderPromotion() {
    promoEl.hidden = !app.promotion;
    if (!app.promotion) return;
    const owner = current().turn;
    q('.promo-choices').innerHTML = (['Q', 'R', 'B', 'N'] as PieceType[])
      .map(
        (t) =>
          `<button data-promo="${t}" aria-label="Promote to ${t}"><svg viewBox="-50 -52 100 100" class="owner-${owner}">${pieceMarkup(t)}</svg></button>`,
      )
      .join('');
  }

  function update() {
    const s = current();
    const human = !s.result && isHuman(s.turn);
    const targets = human && app.selected !== null ? legalMoves(s).filter((m) => m.from === app.selected) : [];
    board.render({ state: s, view: viewPlayer(), selected: app.selected, targets, showCoords: app.showCoords, interactive: human });
    renderStatus(s);
    renderPlayers(s);
    renderLog(s);
    renderPromotion();
    pauseBtn.classList.toggle('on', app.paused);
    pauseBtn.textContent = app.paused ? 'Resume bots' : 'Pause bots';
    q<HTMLButtonElement>('[data-act=undo]').disabled = app.history.length <= 1;
    q<HTMLButtonElement>('[data-act=resign]').disabled = !human;
    scheduleBot();
  }

  update();

  return () => {
    window.clearTimeout(app.botTimer);
    app.botTimer = 0;
    app.paused = true;
    document.removeEventListener('keydown', onKey);
  };
}
