import { type HandType, type Move, makeMove, moveSan } from './chess';
import {
  DEFAULT_SETTINGS,
  PLAYERS,
  PLAYER_NAMES,
  type Player,
  type State,
  boardMoves,
  boardsOf,
  colorOf,
  liveBoards,
  moverOn,
  newGame,
  opponentOn,
  resign,
  resolveTick,
  standings,
} from './game';
import { ELO_MAX, ELO_MIN, eloLabel } from '../throne/ai';
import { BoardWidget } from './board';
import { pieceMarkup } from '../ui/pieces';
import { modeSwitcher } from '../ui/modes';

type Controller = 'human' | 'bot';

interface Prefs {
  controllers: Controller[];
  elos: number[];
  moveLimit: number;
}

const PREFS_KEY = 'tress.triangle.prefs';
const DEFAULT_PREFS: Prefs = { controllers: ['human', 'bot', 'bot'], elos: [800, 600, 600], moveLimit: DEFAULT_SETTINGS.moveLimit };

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return structuredClone(DEFAULT_PREFS);
}

/** Mount Triangle mode. Returns a cleanup function. */
export function mountTriangle(root: HTMLElement): () => void {
  const prefs = loadPrefs();
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  const isHuman = (p: Player) => prefs.controllers[p] === 'human';

  const app = {
    history: [newGame({ moveLimit: prefs.moveLimit })] as State[],
    pending: [null, null, null] as (Move | null)[],
    selected: null as { board: number; sq: number } | null,
    hand: null as { board: number; type: HandType } | null,
    promotion: null as { board: number; moves: Move[] } | null,
    paused: false,
    token: 0,
    resolveTimer: 0,
    botTimers: [0, 0, 0],
    /** Boards whose bot has already been asked for this turn's move. */
    requested: [false, false, false],
    bannerClosed: false,
  };
  const current = () => app.history[app.history.length - 1];

  const workers = [0, 1, 2].map(() => new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' }));

  root.innerHTML = `
  <main class="layout tri-layout">
    <section class="tri-stage">
      <div class="tri-row top"></div>
      <div class="tri-row bottom"></div>
      <div class="banner" hidden></div>
      <div class="promo" hidden><div class="promo-card"><p>Promote to</p><div class="promo-choices"></div></div></div>
    </section>
    <aside class="panel">
      <header>
        <h1>Tress</h1>
        ${modeSwitcher('triangle')}
        <p class="tagline">Two games at once. Captures jump to your other board.</p>
      </header>
      <div class="status" aria-live="polite"></div>
      <ol class="players"></ol>
      <div class="controls">
        <button data-act="new">New game</button>
        <button data-act="undo">Undo</button>
        <button data-act="pause" class="toggle">Pause bots</button>
        <label class="limit">Moves
          <select data-opt="limit">${[40, 60, 80].map((n) => `<option value="${n}"${n === prefs.moveLimit ? ' selected' : ''}>${n}</option>`).join('')}</select>
        </label>
      </div>
      <section class="log-wrap"><h2>Moves</h2><ol class="log tri-log"></ol></section>
      <details class="rules" open>
        <summary>How Triangle works</summary>
        <ul>
          <li>You play <b>two normal chess games at once</b>, one against each opponent. You're white on one board and black on the other.</li>
          <li>Every turn, all three boards move at the same time. You get one move per turn, and it alternates between your two games (the glowing board).</li>
          <li><b>Capture a piece and it jumps to your other board.</b> It goes into your hand there. Instead of moving, you can drop it onto any empty square: click it in your hand, then click a square.</li>
          <li>Pawns can't be dropped on the first or last rank. A promoted piece turns back into a pawn when captured.</li>
          <li><b>The first checkmate on any board wins the whole game.</b></li>
          <li>If nobody is mated by the move limit, the most points wins (pawn 1, knight 3, bishop 3, rook 5, queen 9).</li>
        </ul>
      </details>
    </aside>
  </main>`;

  const q = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const statusEl = q<HTMLDivElement>('.status');
  const playersEl = q<HTMLOListElement>('.players');
  const logEl = q<HTMLOListElement>('.log');
  const bannerEl = q<HTMLDivElement>('.banner');
  const promoEl = q<HTMLDivElement>('.promo');
  const pauseBtn = q<HTMLButtonElement>('[data-act=pause]');
  const widgets = [0, 1, 2].map((b) => new BoardWidget(b, onSquare, onHand));

  /** The player whose two boards sit at the bottom: the first human, else Ivory. */
  const focus = (): Player => PLAYERS.find(isHuman) ?? 0;
  let placedFor: Player | null = null;
  function placeBoards() {
    const f = focus();
    if (placedFor === f) return;
    const [asWhite, asBlack] = boardsOf(f);
    const top = [0, 1, 2].find((b) => b !== asWhite && b !== asBlack)!;
    q('.tri-row.top').replaceChildren(widgets[top].root);
    q('.tri-row.bottom').replaceChildren(widgets[asBlack].root, widgets[asWhite].root);
    widgets[top].root.classList.add('small');
    widgets[asWhite].root.classList.remove('small');
    widgets[asBlack].root.classList.remove('small');
    placedFor = f;
  }

  /* ---------- tick flow ---------- */

  function clearTimers() {
    window.clearTimeout(app.resolveTimer);
    for (const t of app.botTimers) window.clearTimeout(t);
  }

  function resetTick() {
    app.token++;
    clearTimers();
    app.pending = [null, null, null];
    app.requested = [false, false, false];
    app.selected = null;
    app.hand = null;
    app.promotion = null;
    app.bannerClosed = false;
  }

  function startTick() {
    const s = current();
    if (s.result) return;
    const token = app.token;
    const humans = PLAYERS.some(isHuman);
    for (const b of liveBoards(s)) {
      const mover = moverOn(s, b)!;
      if (isHuman(mover) || app.pending[b] || app.requested[b] || app.paused) continue;
      app.requested[b] = true;
      const started = Date.now();
      app.botTimers[b] = window.setTimeout(
        () => {
          if (token !== app.token) return;
          workers[b].postMessage({ token, pos: s.boards[b].pos, elo: prefs.elos[mover] });
        },
        Math.max(0, (humans ? 350 : 120) - (Date.now() - started)),
      );
    }
    maybeResolve();
  }

  workers.forEach((w, b) => {
    w.onmessage = (ev: MessageEvent<{ token: number; move: Move | null }>) => {
      if (ev.data.token !== app.token) return;
      app.pending[b] = ev.data.move;
      update(false);
      maybeResolve();
    };
  });

  function maybeResolve() {
    const s = current();
    if (s.result) return;
    const live = liveBoards(s);
    if (!live.every((b) => app.pending[b])) return;
    const token = app.token;
    window.clearTimeout(app.resolveTimer);
    // Let the last move animate before hands update.
    app.resolveTimer = window.setTimeout(() => {
      if (token !== app.token) return;
      const next = resolveTick(current(), app.pending);
      app.history.push(next);
      resetTick();
      update();
    }, 260);
  }

  function submit(board: number, m: Move) {
    app.pending[board] = m;
    app.selected = null;
    app.hand = null;
    app.promotion = null;
    update(false);
    maybeResolve();
  }

  /* ---------- input ---------- */

  const humanBoard = (b: number) => {
    const s = current();
    const mover = moverOn(s, b);
    return mover !== null && isHuman(mover) && !app.pending[b] ? mover : null;
  };

  function onSquare(board: number, sq: number) {
    if (humanBoard(board) === null || app.promotion) return;
    const s = current();
    const moves = boardMoves(s, board);
    if (app.hand?.board === board) {
      const drop = moves.find((m) => m.drop && m.piece === app.hand!.type && m.to === sq);
      if (drop) return submit(board, drop);
      app.hand = null;
    }
    if (app.selected?.board === board) {
      const options = moves.filter((m) => !m.drop && m.from === app.selected!.sq && m.to === sq);
      if (options.length > 1 && options.every((m) => m.promotion)) {
        app.promotion = { board, moves: options };
        return update(false);
      }
      if (options.length) return submit(board, options[0]);
    }
    const p = s.boards[board].pos.sq[sq];
    const own = p && p.color === s.boards[board].pos.turn;
    app.selected = own && !(app.selected?.board === board && app.selected.sq === sq) ? { board, sq } : null;
    update(false);
  }

  function onHand(board: number, type: HandType) {
    if (humanBoard(board) === null) return;
    app.selected = null;
    app.hand = app.hand?.board === board && app.hand.type === type ? null : { board, type };
    update(false);
  }

  root.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'new':
        resetTick();
        app.history = [newGame({ moveLimit: prefs.moveLimit })];
        break;
      case 'undo':
        resetTick();
        if (app.history.length > 1) app.history.pop();
        while (app.history.length > 1 && !liveBoards(current()).some((b) => isHuman(moverOn(current(), b)!))) app.history.pop();
        break;
      case 'pause':
        app.paused = !app.paused;
        if (app.paused) {
          app.token++;
          clearTimers();
          app.requested = [false, false, false];
        }
        break;
      case 'dismiss':
        app.bannerClosed = true;
        return update(false);
      case 'resign': {
        const p = Number(btn.dataset.player) as Player;
        resetTick();
        app.history.push(resign(current(), p));
        break;
      }
      default:
        return;
    }
    update();
  });

  root.addEventListener('change', (ev) => {
    const t = ev.target as HTMLSelectElement;
    if (t.dataset.opt === 'limit') {
      prefs.moveLimit = Number(t.value);
      const s = current();
      if (!s.result) app.history[app.history.length - 1] = { ...s, settings: { ...s.settings, moveLimit: prefs.moveLimit } };
      savePrefs();
      return update(false);
    } else if (t.dataset.player !== undefined) {
      prefs.controllers[Number(t.dataset.player)] = t.value as Controller;
      // Restart this turn's thinking with the new line-up, keeping human moves already made.
      const keep = app.pending.map((m, b) => {
        const mover = moverOn(current(), b);
        return mover !== null && isHuman(mover) ? m : null;
      });
      resetTick();
      app.pending = keep;
    } else return;
    savePrefs();
    update();
  });

  root.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.dataset.elo === undefined) return;
    const p = Number(t.dataset.elo);
    prefs.elos[p] = Number(t.value);
    const label = root.querySelector(`[data-elo-label="${p}"]`);
    if (label) label.textContent = `${t.value} · ${eloLabel(Number(t.value))}`;
    savePrefs();
  });

  promoEl.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-promo]');
    if (btn && app.promotion) {
      const m = app.promotion.moves.find((x) => x.promotion === btn.dataset.promo);
      if (m) submit(app.promotion.board, m);
    } else if (ev.target === promoEl) {
      app.promotion = null;
      update(false);
    }
  });

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      app.selected = null;
      app.hand = null;
      app.promotion = null;
      update(false);
    }
  };
  document.addEventListener('keydown', onKey);

  /* ---------- rendering ---------- */

  const swatch = (p: Player) => `<span class="swatch owner-${p}"></span>`;

  function renderBoards(s: State) {
    placeBoards();
    const f = focus();
    for (let b = 0; b < 3; b++) {
      const board = s.boards[b];
      const pending = app.pending[b];
      const pos = pending ? makeMove(board.pos, pending) : board.pos;
      const mover = moverOn(s, b);
      const human = humanBoard(b);
      const humanColor = human !== null ? board.pos.turn : null;
      const involved = b === boardsOf(f)[0] || b === boardsOf(f)[1];
      const bottom = involved ? colorOf(b, f) : 'w';
      let targets: Move[] = [];
      if (human !== null) {
        const moves = boardMoves(s, b);
        if (app.selected?.board === b) targets = moves.filter((m) => !m.drop && m.from === app.selected!.sq);
        else if (app.hand?.board === b) targets = moves.filter((m) => m.drop && m.piece === app.hand!.type);
      }
      let status = '';
      let kind: 'move' | 'wait' | 'think' | 'done' | 'over' = 'wait';
      if (board.status === 'mate') {
        status = 'Checkmate';
        kind = 'over';
      } else if (board.status === 'stalemate') {
        status = 'Stalemate';
        kind = 'over';
      } else if (s.result) {
        status = '';
        kind = 'over';
      } else if (mover !== null) {
        if (pending) {
          status = isHuman(mover) ? 'Move locked in' : `${PLAYER_NAMES[mover]} moved`;
          kind = 'done';
        } else if (isHuman(mover)) {
          status = `${PLAYER_NAMES[mover]} to move`;
          kind = 'move';
        } else {
          status = app.paused ? `${PLAYER_NAMES[mover]} (paused)` : `${PLAYER_NAMES[mover]} thinking…`;
          kind = 'think';
        }
      }
      const overlay = board.status === 'mate' ? `Checkmate: ${PLAYER_NAMES[opponentOn(b, moverOnBoardLoser(s, b))]} wins` : board.status === 'stalemate' ? 'Stalemate: board frozen' : null;
      widgets[b].render({
        pos,
        bottom,
        selected: app.selected?.board === b ? app.selected.sq : null,
        handSelected: app.hand?.board === b ? app.hand.type : null,
        targets,
        last: pending ?? board.last,
        active: humanColor,
        status,
        statusKind: kind,
        overlay,
      });
    }
  }

  /** On a mated board, the side to move is the loser. */
  const moverOnBoardLoser = (s: State, b: number): Player => {
    const t = s.boards[b].pos.turn;
    return (t === 'w' ? b : (b + 1) % 3) as Player;
  };

  function renderStatus(s: State) {
    if (s.result) {
      const r = s.result;
      const names = r.winners.map((w) => PLAYER_NAMES[w]).join(' & ');
      let text: string;
      if (r.kind === 'mate') text = `${r.winners.map(swatch).join('')} <strong>${names} wins by checkmate!</strong>`;
      else if (r.kind === 'resign') text = `${PLAYER_NAMES[r.loser]} resigned. ${r.winners.map(swatch).join('')} <strong>${names} wins</strong>`;
      else text = `${r.winners.map(swatch).join('')} <strong>${names} ${r.winners.length > 1 ? 'tie' : 'wins'} on points</strong>`;
      const podium = standings(s)
        .map((p, i) => `<li>${['🥇', '🥈', '🥉'][i]} ${swatch(p)} ${PLAYER_NAMES[p]} <span>${s.scores[p]} pts</span></li>`)
        .join('');
      statusEl.innerHTML = text;
      statusEl.className = 'status over';
      bannerEl.hidden = app.bannerClosed;
      bannerEl.classList.add('dim');
      bannerEl.innerHTML = `<div class="banner-card column"><div>${text}</div><ol class="podium">${podium}</ol><button data-act="new">Play again</button><button data-act="dismiss" class="ghost">See the boards</button></div>`;
      return;
    }
    bannerEl.hidden = true;
    const move = Math.floor(s.tick / 2) + 1;
    const waiting = liveBoards(s).filter((b) => humanBoard(b) !== null);
    let line: string;
    if (waiting.length) {
      line = waiting
        .map((b) => {
          const p = moverOn(s, b)!;
          return `${swatch(p)} <strong>${PLAYER_NAMES[p]}</strong>: your move vs ${PLAYER_NAMES[opponentOn(b, p)]}`;
        })
        .join('<br>');
    } else line = app.paused ? 'Bots paused' : 'Bots are moving…';
    statusEl.innerHTML = `<span class="round">Move ${move} / ${s.settings.moveLimit}</span><span>${line}</span>`;
    statusEl.className = 'status';
  }

  function renderPlayers(s: State) {
    playersEl.innerHTML = PLAYERS.map((p) => {
      const bot = prefs.controllers[p] === 'bot';
      return `<li class="player">
        <div class="row">
          ${swatch(p)}<span class="name">${PLAYER_NAMES[p]}</span>
          <span class="points">${s.scores[p]} pts</span>
          <select data-player="${p}" aria-label="${PLAYER_NAMES[p]} is played by">
            <option value="human"${!bot ? ' selected' : ''}>Human</option>
            <option value="bot"${bot ? ' selected' : ''}>Bot</option>
          </select>
        </div>
        ${
          bot
            ? `<div class="row elo"><input type="range" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${prefs.elos[p]}" data-elo="${p}" aria-label="${PLAYER_NAMES[p]} bot rating"><span data-elo-label="${p}">${prefs.elos[p]} · ${eloLabel(prefs.elos[p])}</span></div>`
            : !s.result
              ? `<div class="row sub"><span></span><button class="mini" data-act="resign" data-player="${p}">Resign</button></div>`
              : ''
        }
      </li>`;
    }).join('');
  }

  function renderLog(s: State) {
    logEl.innerHTML = s.log
      .map((e) => {
        const parts = e.moves
          .map((m, b) => {
            if (!m) return '';
            const mover = (e.tick % 2 === 0 ? b : (b + 1) % 3) as Player;
            return `<span class="tri-mv">${swatch(mover)}${moveSan(m)}</span>`;
          })
          .join('');
        const notes = e.transfers
          .map(
            (t) =>
              `<span class="note">${PLAYER_NAMES[t.player]}'s <svg viewBox="-50 -52 100 100" class="loot owner-${t.player}">${pieceMarkup(t.piece)}</svg> → board vs ${PLAYER_NAMES[opponentOn(t.toBoard, t.player)]}</span>`,
          )
          .join('');
        return `<li>${parts}${notes}</li>`;
      })
      .join('');
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderPromotion() {
    promoEl.hidden = !app.promotion;
    if (!app.promotion) return;
    const s = current();
    const mover = moverOn(s, app.promotion.board)!;
    q('.promo-choices').innerHTML = (['Q', 'R', 'B', 'N'] as const)
      .map((t) => `<button data-promo="${t}" aria-label="Promote to ${t}"><svg viewBox="-50 -52 100 100" class="owner-${mover}">${pieceMarkup(t)}</svg></button>`)
      .join('');
  }

  /** Redraw; `restart` also (re)starts the bots for the current tick. */
  function update(restart = true) {
    const s = current();
    renderBoards(s);
    renderStatus(s);
    if (!(document.activeElement as HTMLElement | null)?.dataset?.elo) renderPlayers(s);
    renderLog(s);
    renderPromotion();
    pauseBtn.classList.toggle('on', app.paused);
    pauseBtn.textContent = app.paused ? 'Resume bots' : 'Pause bots';
    q<HTMLButtonElement>('[data-act=undo]').disabled = app.history.length <= 1;
    if (restart) startTick();
  }

  update();

  return () => {
    app.token++;
    clearTimers();
    workers.forEach((w) => w.terminate());
    document.removeEventListener('keydown', onKey);
  };
}
