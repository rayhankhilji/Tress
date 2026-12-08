import { PLAYERS, THRONE, type Player, cells } from './geometry';
import {
  DEFAULT_SETTINGS,
  type Move,
  type PieceType,
  PLAYER_NAMES,
  POINTS,
  type State,
  kingThreats,
  legalMoves,
  newGame,
  pass,
  play,
  round,
} from './game';
import { ELO_MAX, ELO_MIN, eloLabel } from './ai';
import { ThroneBoard } from './board';
import { pieceMarkup } from '../ui/pieces';
import { modeSwitcher } from '../ui/modes';

type Controller = 'human' | 'bot';
type ViewMode = Player | 'follow';

interface Prefs {
  controllers: Controller[];
  elos: number[];
  roundLimit: number;
  view: ViewMode;
  showCoords: boolean;
}

const PREFS_KEY = 'tress.throne.prefs';
const DEFAULT_PREFS: Prefs = {
  controllers: ['human', 'bot', 'bot'],
  elos: [800, 600, 600],
  roundLimit: DEFAULT_SETTINGS.roundLimit,
  view: 'follow',
  showCoords: false,
};

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return structuredClone(DEFAULT_PREFS);
}

/** Mount the Throne mode. Returns a cleanup function. */
export function mountThrone(root: HTMLElement): () => void {
  const prefs = loadPrefs();
  const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  const app = {
    history: [newGame({ roundLimit: prefs.roundLimit })] as State[],
    selected: null as number | null,
    promotion: null as Move[] | null,
    paused: false,
    token: 0,
    timer: 0,
    thinking: false,
  };
  const current = () => app.history[app.history.length - 1];
  const isHuman = (p: Player) => prefs.controllers[p] === 'human';

  const worker = new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' });

  root.innerHTML = `
  <main class="layout">
    <section class="board-wrap">
      <div class="board-host"></div>
      <div class="banner" hidden></div>
      <div class="promo" hidden>
        <div class="promo-card"><p>Promote to</p><div class="promo-choices"></div></div>
      </div>
    </section>
    <aside class="panel">
      <header>
        <h1>Tress</h1>
        ${modeSwitcher('throne')}
        <p class="tagline">Get your king onto the Throne and hold it for a full round.</p>
      </header>
      <div class="status" aria-live="polite"></div>
      <ol class="players"></ol>
      <div class="controls">
        <button data-act="new">New game</button>
        <button data-act="undo">Undo</button>
        <button data-act="pause" class="toggle">Pause bots</button>
        <label class="limit">Rounds
          <select data-opt="limit">${[20, 30, 40].map((n) => `<option value="${n}"${n === prefs.roundLimit ? ' selected' : ''}>${n}</option>`).join('')}</select>
        </label>
      </div>
      <div class="options">
        <label>View
          <select data-opt="view">
            <option value="follow">Follow the player to move</option>
            ${PLAYERS.map((p) => `<option value="${p}"${prefs.view === p ? ' selected' : ''}>${PLAYER_NAMES[p]} at the bottom</option>`).join('')}
          </select>
        </label>
        <label class="check"><input type="checkbox" data-opt="coords"${prefs.showCoords ? ' checked' : ''}> Show coordinates</label>
      </div>
      <section class="log-wrap"><h2>Moves</h2><ol class="log"></ol></section>
      <details class="rules" open>
        <summary>How Throne works</summary>
        <ul>
          <li><b>Win:</b> move your king onto the Throne (the gold circle). If it's still there when your next turn starts, you win.</li>
          <li>Only a <b>king</b> can step onto the Throne, and only from the inner ring. So the only way to knock a king off is with your own king.</li>
          <li>There's no check or checkmate. Kings can be captured like any other piece.</li>
          <li><b>Captured king:</b> the capturer scores 15 points. The king reappears at home with a shield (gold ring) and can't be captured again until its owner has moved.</li>
          <li><b>Points:</b> pawn 1, knight 3, bishop 3, rook 5, queen 9, king 15. If nobody takes the Throne before the round limit, the most points wins.</li>
          <li>Pieces move like chess. "Forward" means toward the middle, "sideways" means around the circle. Straight lines go right across the middle.</li>
          <li>Pawns march to the middle, cross over to the far side, and promote on the far edge.</li>
        </ul>
      </details>
    </aside>
  </main>`;

  const q = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const board = new ThroneBoard(onCellClick);
  q('.board-host').append(board.svg);
  const statusEl = q<HTMLDivElement>('.status');
  const playersEl = q<HTMLOListElement>('.players');
  const logEl = q<HTMLOListElement>('.log');
  const promoEl = q<HTMLDivElement>('.promo');
  const bannerEl = q<HTMLDivElement>('.banner');
  const pauseBtn = q<HTMLButtonElement>('[data-act=pause]');

  function viewPlayer(): Player {
    if (prefs.view !== 'follow') return prefs.view;
    const s = current();
    if (isHuman(s.turn)) return s.turn;
    for (let i = app.history.length - 1; i >= 0; i--) if (isHuman(app.history[i].turn)) return app.history[i].turn;
    return 0;
  }

  function cancelBot() {
    app.token++;
    app.thinking = false;
    window.clearTimeout(app.timer);
  }

  function commit(next: State) {
    cancelBot();
    app.history.push(next);
    app.selected = null;
    app.promotion = null;
    update();
  }

  function newGameNow() {
    cancelBot();
    app.history = [newGame({ roundLimit: prefs.roundLimit })];
    app.selected = null;
    app.promotion = null;
  }

  function undo() {
    cancelBot();
    if (app.history.length <= 1) return;
    app.history.pop();
    while (app.history.length > 1 && !isHuman(current().turn)) app.history.pop();
  }

  function onCellClick(cell: number) {
    const s = current();
    if (s.result || !isHuman(s.turn) || app.promotion) return;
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
    const pc = s.board[cell];
    app.selected = pc && pc.owner === s.turn && cell !== app.selected ? cell : null;
    update();
  }

  worker.onmessage = (ev: MessageEvent<{ token: number; move: Move | null }>) => {
    if (ev.data.token !== app.token) return;
    app.thinking = false;
    const s = current();
    commit(ev.data.move ? play(s, ev.data.move) : pass(s));
  };

  function scheduleBot() {
    const s = current();
    if (s.result || app.paused || app.thinking) return;
    if (isHuman(s.turn)) {
      // A human with no legal moves at all passes automatically.
      if (!legalMoves(s).length) app.timer = window.setTimeout(() => commit(pass(s)), 600);
      return;
    }
    app.thinking = true;
    const token = ++app.token;
    const started = Date.now();
    const minDelay = PLAYERS.some(isHuman) ? 450 : 150;
    app.timer = window.setTimeout(() => {
      if (token !== app.token) return;
      worker.postMessage({ token, state: s, elo: prefs.elos[s.turn] });
    }, Math.max(0, minDelay - (Date.now() - started)));
  }

  /* ---------- events ---------- */

  root.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'new':
        newGameNow();
        break;
      case 'undo':
        undo();
        break;
      case 'pause':
        app.paused = !app.paused;
        if (app.paused) cancelBot();
        break;
    }
    app.selected = null;
    update();
  });

  root.addEventListener('change', (ev) => {
    const t = ev.target as HTMLInputElement | HTMLSelectElement;
    if (t.dataset.opt === 'view') prefs.view = t.value === 'follow' ? 'follow' : (Number(t.value) as Player);
    else if (t.dataset.opt === 'coords') prefs.showCoords = (t as HTMLInputElement).checked;
    else if (t.dataset.opt === 'limit') {
      prefs.roundLimit = Number(t.value);
      const s = current();
      // Applies straight away while the game is still going.
      if (!s.result) app.history[app.history.length - 1] = { ...s, settings: { ...s.settings, roundLimit: prefs.roundLimit } };
    } else if (t.dataset.player !== undefined) {
      const p = Number(t.dataset.player) as Player;
      prefs.controllers[p] = t.value as Controller;
      cancelBot();
      app.selected = null;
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
      const m = app.promotion.find((x) => x.promotion === btn.dataset.promo);
      if (m) commit(play(current(), m));
    } else if (ev.target === promoEl) {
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

  /* ---------- rendering ---------- */

  const swatch = (p: Player) => `<span class="swatch owner-${p}"></span>`;
  const square = (cell: number) =>
    cell === THRONE
      ? `<span class="sq throne-sq">Throne</span>`
      : `<span class="sq seg-${cells[cell].sector}" title="${PLAYER_NAMES[cells[cell].sector]}'s ${cells[cell].square}">${cells[cell].square}</span>`;
  const moveHtml = (m: Move) =>
    `${m.piece === 'P' ? '' : m.piece}${square(m.from)}${m.captured ? '×' : '–'}${square(m.to)}${m.promotion ? `=${m.promotion}` : ''}`;

  function renderStatus(s: State) {
    if (s.result) {
      const text =
        s.result.kind === 'throne'
          ? `${swatch(s.result.winner)} <strong>${PLAYER_NAMES[s.result.winner]} takes the Throne!</strong>`
          : s.result.winners.length === 1
            ? `${swatch(s.result.winners[0])} <strong>${PLAYER_NAMES[s.result.winners[0]]} wins on points</strong>`
            : `<strong>Tie on points:</strong> ${s.result.winners.map((w) => PLAYER_NAMES[w]).join(' & ')}`;
      statusEl.innerHTML = text;
      statusEl.className = 'status over';
      bannerEl.hidden = false;
      bannerEl.innerHTML = `<div class="banner-card">${text}<button data-act="new">Play again</button></div>`;
      return;
    }
    bannerEl.hidden = true;
    const holder = s.board[THRONE];
    const who = isHuman(s.turn) ? 'to move' : app.paused ? 'to move (paused)' : 'is thinking…';
    let extra = '';
    if (holder?.type === 'K' && holder.owner !== s.turn) {
      extra = `<span class="alert">${PLAYER_NAMES[holder.owner]} holds the Throne and wins unless knocked off!</span>`;
    } else if (!s.shield[s.turn] && kingThreats(s, s.turn).length) {
      extra = `<span class="in-check">Your king is under attack</span>`;
    }
    statusEl.innerHTML = `<span class="round">Round ${round(s)} / ${s.settings.roundLimit}</span>${swatch(s.turn)} <strong>${PLAYER_NAMES[s.turn]}</strong> ${who} ${extra}`;
    statusEl.className = 'status';
  }

  function renderPlayers(s: State) {
    playersEl.innerHTML = PLAYERS.map((p) => {
      const loot = s.captures[p]
        .slice()
        .sort((a, b) => POINTS[b.type] - POINTS[a.type])
        .map((pc) => `<svg viewBox="-50 -52 100 100" class="loot owner-${pc.owner}">${pieceMarkup(pc.type)}</svg>`)
        .join('');
      const bot = prefs.controllers[p] === 'bot';
      return `<li class="player${!s.result && s.turn === p ? ' active' : ''}">
        <div class="row">
          ${swatch(p)}<span class="name">${PLAYER_NAMES[p]}</span>
          <span class="points" title="Points">${s.scores[p]} pts</span>
          <select data-player="${p}" aria-label="${PLAYER_NAMES[p]} is played by">
            <option value="human"${!bot ? ' selected' : ''}>Human</option>
            <option value="bot"${bot ? ' selected' : ''}>Bot</option>
          </select>
        </div>
        ${
          bot
            ? `<div class="row elo"><input type="range" min="${ELO_MIN}" max="${ELO_MAX}" step="50" value="${prefs.elos[p]}" data-elo="${p}" aria-label="${PLAYER_NAMES[p]} bot rating"><span data-elo-label="${p}">${prefs.elos[p]} · ${eloLabel(prefs.elos[p])}</span></div>`
            : ''
        }
        <div class="row sub">
          <span class="state">${s.kingsTaken[p] ? `👑×${s.kingsTaken[p]}` : ''}${s.shield[p] ? ' shielded' : ''}</span>
          <span class="loot-row">${loot}</span>
        </div>
      </li>`;
    }).join('');
  }

  function renderLog(s: State) {
    logEl.innerHTML = s.log
      .map((l) => {
        const text = l.move ? moveHtml(l.move) : 'passes';
        const note = l.kingTaken !== undefined ? `<span class="note">took ${PLAYER_NAMES[l.kingTaken]}'s king (+15)</span>` : '';
        return `<li>${swatch(l.player)}<span class="mv">${text}</span>${note}</li>`;
      })
      .join('');
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderPromotion() {
    promoEl.hidden = !app.promotion;
    if (!app.promotion) return;
    const owner = current().turn;
    q('.promo-choices').innerHTML = (['Q', 'R', 'B', 'N'] as PieceType[])
      .map((t) => `<button data-promo="${t}" aria-label="Promote to ${t}"><svg viewBox="-50 -52 100 100" class="owner-${owner}">${pieceMarkup(t)}</svg></button>`)
      .join('');
  }

  function update() {
    const s = current();
    const human = !s.result && isHuman(s.turn);
    const targets = human && app.selected !== null ? legalMoves(s).filter((m) => m.from === app.selected) : [];
    board.render({ state: s, view: viewPlayer(), selected: app.selected, targets, showCoords: prefs.showCoords, interactive: human });
    renderStatus(s);
    // Avoid rebuilding the player cards while someone drags an Elo slider.
    if (!(document.activeElement as HTMLElement | null)?.dataset?.elo) renderPlayers(s);
    renderLog(s);
    renderPromotion();
    pauseBtn.classList.toggle('on', app.paused);
    pauseBtn.textContent = app.paused ? 'Resume bots' : 'Pause bots';
    q<HTMLButtonElement>('[data-act=undo]').disabled = app.history.length <= 1;
    scheduleBot();
  }

  update();

  return () => {
    cancelBot();
    worker.terminate();
    document.removeEventListener('keydown', onKey);
  };
}
