import { BoardView } from './boardview';
import { startPosition } from './chess';
import { type OnlineRoom, newRoomId } from './controllers';
import { type Player, SEAT_NAMES, TIME_CONTROLS, blackOf, whiteOf } from './game';
import { icon } from './icons';
import { avatar, currentTheme, eloLabel, escapeHtml, logoMark } from './view';
import { unlockAudio } from './sound';

export interface Prefs {
  name: string;
  tc: string;
  elos: [number, number];
}

export function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem('tress.prefs') ?? '{}');
    return {
      name: typeof p.name === 'string' ? p.name : '',
      tc: TIME_CONTROLS.some((t) => t.id === p.tc) ? p.tc : '10+5',
      elos: Array.isArray(p.elos) && p.elos.length === 2 ? p.elos : [600, 600],
    };
  } catch {
    return { name: '', tc: '10+5', elos: [600, 600] };
  }
}
export const savePrefs = (p: Prefs) => localStorage.setItem('tress.prefs', JSON.stringify(p));

export function topBar(): string {
  return `<nav class="topbar">
    <a class="brand" href="/" data-link>${logoMark()}<span>Tress</span></a>
    <div class="topbar-links">
      <a href="/" data-link>Play</a>
      <a href="#rules" data-rules>How to play</a>
    </div>
  </nav>`;
}

export function rulesHtml(): string {
  return `
    <div class="rules-grid">
      <div class="rule">${miniTriangle()}<h3>Three boards</h3><p>Three players, three normal chess games: one for each pair. You play two at once, white on one and black on the other.</p></div>
      <div class="rule"><div class="rule-ic">${icon('zap')}</div><h3>No waiting</h3><p>Each board has its own clock. Move on whichever board is ready. If one opponent is slow, keep playing the other.</p></div>
      <div class="rule"><div class="rule-ic">${icon('swords')}</div><h3>Captures jump</h3><p>Take a piece and it lands in your hand on your other board. Drop it on any empty square instead of moving.</p></div>
      <div class="rule"><div class="rule-ic">${icon('trophy')}</div><h3>First mate wins</h3><p>The first checkmate on any board ends the game. Run out of time and you lose. Pawns can't be dropped on the first or last rank.</p></div>
    </div>`;
}

function miniTriangle(): string {
  return `<div class="rule-ic tri-ic">${logoMark()}</div>`;
}

export function mountHome(
  host: HTMLElement,
  go: { local(p: Prefs): void; room(id: string): void },
): () => void {
  const prefs = loadPrefs();
  let mode: 'bots' | 'friends' = (localStorage.getItem('tress.homeTab') as 'bots' | 'friends') || 'bots';
  host.innerHTML = `
    ${topBar()}
    <div class="home theme-${currentTheme()}">
      <section class="hero">
        <div class="hero-boards"></div>
        <div class="play-card panel">
          <h1>Play Tress</h1>
          <p class="lede">Chess for three. Two games at once, captures jump boards, first checkmate wins.</p>
          <label class="field"><span>Your name</span><input class="name-in" maxlength="20" placeholder="Guest" value="${escapeHtml(prefs.name)}"></label>
          <div class="field"><span>Time control (per board)</span><div class="tc-grid"></div></div>
          <div class="seg"><button data-mode="bots">${icon('bot')}vs Bots</button><button data-mode="friends">${icon('users')}With friends</button></div>
          <div class="mode-body"></div>
        </div>
      </section>
      <section class="rules-sec" id="rules"><h2>How it works</h2>${rulesHtml()}</section>
      <footer class="foot">Pieces: cburnett set (BSD licence). Icons: Lucide. <a href="/#throne">Older experiments</a></footer>
    </div>`;
  const $ = <T extends HTMLElement>(s: string) => host.querySelector<T>(s)!;

  // Decorative boards.
  const hero = $('.hero-boards');
  const views: BoardView[] = [];
  for (const o of ['w', 'b'] as const) {
    const v = new BoardView({ move() {}, premove() {} });
    v.render({ pos: startPosition(o === 'w' ? 0 : 500), orientation: o, mine: null, live: false, last: null, premove: null });
    const wrap = document.createElement('div');
    wrap.className = `hero-board hb-${o}`;
    wrap.append(v.el);
    hero.append(wrap);
    views.push(v);
  }

  function renderTc() {
    $('.tc-grid').innerHTML = TIME_CONTROLS.map(
      (t) => `<button class="tc ${t.id === prefs.tc ? 'on' : ''}" data-tc="${t.id}">${icon(t.kind === 'Blitz' ? 'zap' : 'timer')}<b>${t.label}</b><small>${t.kind}</small></button>`,
    ).join('');
  }

  function renderMode() {
    host.querySelectorAll<HTMLElement>('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
    const body = $('.mode-body');
    if (mode === 'bots') {
      body.innerHTML = `
        ${[0, 1].map((i) => `
          <div class="bot-row">
            ${avatar(i + 1, { kind: 'bot', name: '', connected: true, you: false })}
            <div class="bot-info"><b>${SEAT_NAMES[i + 1]} bot</b><small class="elo-l" data-i="${i}">${prefs.elos[i]} · ${eloLabel(prefs.elos[i])}</small></div>
            <input type="range" min="100" max="2000" step="50" value="${prefs.elos[i]}" data-elo="${i}">
          </div>`).join('')}
        <button class="btn primary big" data-go="local">${icon('play')}Play</button>`;
    } else {
      body.innerHTML = `
        <p class="hint">Create a room, send the link to two friends, or fill empty seats with bots.</p>
        <button class="btn primary big" data-go="create">${icon('link')}Create a room</button>
        <div class="join-row"><input class="code-in" maxlength="12" placeholder="Room code"><button class="btn" data-go="join">Join</button></div>`;
    }
  }

  const save = () => {
    prefs.name = $<HTMLInputElement>('.name-in').value.trim().slice(0, 20);
    savePrefs(prefs);
  };

  host.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.elo !== undefined) {
      const i = Number(t.dataset.elo);
      prefs.elos[i] = Number(t.value);
      host.querySelector(`.elo-l[data-i="${i}"]`)!.textContent = `${t.value} · ${eloLabel(Number(t.value))}`;
    }
    save();
  });

  host.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const el = t.closest<HTMLElement>('[data-tc],[data-mode],[data-go],[data-rules]');
    if (!el) return;
    unlockAudio();
    if (el.dataset.rules !== undefined) {
      e.preventDefault();
      $('#rules').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (el.dataset.tc) {
      prefs.tc = el.dataset.tc;
      save();
      renderTc();
    } else if (el.dataset.mode) {
      mode = el.dataset.mode as typeof mode;
      localStorage.setItem('tress.homeTab', mode);
      renderMode();
    } else if (el.dataset.go === 'local') {
      save();
      go.local(prefs);
    } else if (el.dataset.go === 'create') {
      save();
      sessionStorage.setItem('tress.createTc', prefs.tc);
      go.room(newRoomId());
    } else if (el.dataset.go === 'join') {
      const code = $<HTMLInputElement>('.code-in').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const fromLink = code.match(/R\/([A-Z0-9]{4,12})$/);
      if (code.length >= 4) {
        save();
        go.room(fromLink ? fromLink[1] : code);
      }
    }
  });
  host.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).classList.contains('code-in') && e.key === 'Enter') host.querySelector<HTMLElement>('[data-go="join"]')?.click();
  });

  renderTc();
  renderMode();
  return () => {};
}

/* ---------------- room lobby ---------------- */

export function mountLobby(host: HTMLElement, room: OnlineRoom, nav: { home(): void }): () => void {
  host.innerHTML = `${topBar()}<div class="lobby"><div class="lobby-card panel"></div></div>`;
  const card = host.querySelector<HTMLElement>('.lobby-card')!;
  const link = `${location.origin}/r/${room.id}`;
  let copied = 0;
  let botElo = 800;
  // The room creator brings their chosen time control along.
  const wantTc = sessionStorage.getItem('tress.createTc');

  function render() {
    const v = room.view;
    if (!v) {
      card.innerHTML = `<div class="lobby-loading">${room.status === 'closed' ? 'Reconnecting…' : 'Connecting…'}</div>`;
      return;
    }
    if (wantTc && v.you.host && v.tc !== wantTc && !v.game) {
      sessionStorage.removeItem('tress.createTc');
      room.send({ t: 'tc', tc: wantTc });
    }
    const full = v.seats.every((s) => s.kind !== 'open');
    const seats = v.seats
      .map((s, i) => {
        const p = i as Player;
        const role = `White vs ${SEAT_NAMES[blackOf(p)]} · Black vs ${SEAT_NAMES[whiteOf((p + 2) % 3)]}`;
        let body = '';
        if (s.kind === 'open') {
          body = `<div class="seat-name muted">Open seat</div>
            <div class="seat-btns">${v.you.seat === null ? `<button class="btn primary" data-sit="${i}">Sit here</button>` : ''}
            ${v.you.host ? `<button class="btn" data-bot="${i}">${icon('bot')}Add bot</button>` : ''}</div>`;
        } else if (s.kind === 'bot') {
          body = `<div class="seat-name">${escapeHtml(s.name)} <small>${eloLabel(s.elo ?? 800)}</small></div>
            <div class="seat-btns">${v.you.host ? `<button class="btn" data-open="${i}">Remove</button>` : ''}</div>`;
        } else {
          body = `<div class="seat-name">${escapeHtml(s.name)} ${s.you ? '<span class="you">You</span>' : ''}
            <span class="dot ${s.connected ? 'on' : ''}" title="${s.connected ? 'Online' : 'Offline'}"></span></div>
            <div class="seat-btns">${s.you ? `<button class="btn" data-stand>Stand up</button>` : ''}</div>`;
        }
        return `<div class="seat ${s.kind}">${avatar(i, s.kind === 'open' ? undefined : s, 'lg')}
          <div class="seat-label">${SEAT_NAMES[i]}</div><div class="seat-role">${role}</div>${body}</div>`;
      })
      .join('');
    const tcs = TIME_CONTROLS.map(
      (t) =>
        `<button class="tc ${t.id === v.tc ? 'on' : ''}" data-tc="${t.id}" ${v.you.host ? '' : 'disabled'}>${icon(t.kind === 'Blitz' ? 'zap' : 'timer')}<b>${t.label}</b><small>${t.kind}</small></button>`,
    ).join('');
    card.innerHTML = `
      <div class="lobby-head"><button class="icon-btn" data-home title="Home">${icon('back')}</button>
        <div><h1>Room ${escapeHtml(v.id)}</h1><p class="lede">Send this link to your friends. Empty seats can be bots.</p></div></div>
      <div class="invite"><input readonly value="${link}"><button class="btn" data-copy>${icon(copied > Date.now() ? 'check' : 'copy')}${copied > Date.now() ? 'Copied' : 'Copy link'}</button></div>
      <div class="seats">${seats}</div>
      ${v.you.host ? `<div class="bot-elo"><span>New bots play at</span><input type="range" min="100" max="2000" step="50" value="${botElo}" data-botelo><b class="bot-elo-l">${botElo} · ${eloLabel(botElo)}</b></div>` : ''}
      <div class="field"><span>Time control (per board)</span><div class="tc-grid">${tcs}</div></div>
      ${room.error ? `<div class="err">${escapeHtml(room.error)}</div>` : ''}
      ${
        v.you.host
          ? `<button class="btn primary big" data-start ${full ? '' : 'disabled'}>${icon('play')}${full ? 'Start game' : 'Fill every seat to start'}</button>`
          : `<div class="wait">${v.you.seat === null ? 'Pick a seat.' : `Waiting for ${escapeHtml(v.hostName)} to start…`}</div>`
      }`;
  }

  card.addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('button');
    if (!t) return;
    unlockAudio();
    const d = t.dataset;
    if (d.home !== undefined) nav.home();
    else if (d.copy !== undefined) {
      void navigator.clipboard?.writeText(link);
      copied = Date.now() + 1500;
      render();
      setTimeout(render, 1600);
    } else if (d.sit) room.send({ t: 'sit', seat: Number(d.sit) as Player });
    else if (d.stand !== undefined) room.send({ t: 'stand' });
    else if (d.bot) room.send({ t: 'seat', seat: Number(d.bot) as Player, kind: 'bot', elo: botElo });
    else if (d.open) room.send({ t: 'seat', seat: Number(d.open) as Player, kind: 'open' });
    else if (d.tc) room.send({ t: 'tc', tc: d.tc });
    else if (d.start !== undefined) room.send({ t: 'start' });
  });
  card.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.botelo !== undefined) {
      botElo = Number(t.value);
      card.querySelector('.bot-elo-l')!.textContent = `${botElo} · ${eloLabel(botElo)}`;
    }
  });

  render();
  return room.subscribe(render);
}

export function mountNamePrompt(host: HTMLElement, id: string, done: (name: string) => void): () => void {
  host.innerHTML = `${topBar()}<div class="lobby"><div class="lobby-card panel narrow">
    <h1>Join room ${escapeHtml(id)}</h1><p class="lede">Pick a name your friends will see.</p>
    <label class="field"><span>Your name</span><input class="name-in" maxlength="20" placeholder="Guest" autofocus></label>
    <button class="btn primary big" data-join>${icon('play')}Join</button></div></div>`;
  const input = host.querySelector<HTMLInputElement>('.name-in')!;
  const go = () => {
    const name = input.value.trim().slice(0, 20) || 'Guest';
    const p = loadPrefs();
    p.name = name;
    savePrefs(p);
    done(name);
  };
  host.querySelector('[data-join]')!.addEventListener('click', go);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  input.focus();
  return () => {};
}
