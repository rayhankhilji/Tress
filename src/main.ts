import '@fontsource-variable/inter';
import { LocalGame, OnlineRoom } from './triangle/controllers';
import { loadPrefs, mountHome, mountLobby, mountNamePrompt, type Prefs } from './triangle/home';
import { mountGame } from './triangle/view';

/**
 * Routes:
 *   /          home: play bots or create a room
 *   /play      you against two bots (settings from the home page)
 *   /r/CODE    an online room
 *   /#throne, /#classic   the older experimental variants
 */

const root = document.querySelector<HTMLDivElement>('#app')!;
const OLD = ['throne', 'classic'];

let dispose: (() => void) | null = null;
let controller: { dispose(): void } | null = null;

function clear() {
  dispose?.();
  dispose = null;
  controller?.dispose();
  controller = null;
  root.replaceChildren();
}

function host(): HTMLElement {
  const h = document.createElement('div');
  h.className = 'page';
  root.append(h);
  return h;
}

function navigate(path: string) {
  if (location.pathname !== path || location.hash) history.pushState(null, '', path);
  route();
}

function showHome() {
  clear();
  document.title = 'Tress: chess for three';
  dispose = mountHome(host(), { local: () => navigate('/play'), room: (id) => navigate(`/r/${id}`) });
}

function showLocal(p: Prefs) {
  clear();
  document.title = 'Tress vs bots';
  const game = new LocalGame({ tc: p.tc, elos: p.elos, name: p.name || 'You' });
  controller = game;
  dispose = mountGame(host(), game, { home: () => navigate('/'), newGame: () => navigate('/') });
}

function showRoom(id: string) {
  clear();
  document.title = `Tress room ${id}`;
  const prefs = loadPrefs();
  if (!prefs.name) {
    dispose = mountNamePrompt(host(), id, () => showRoom(id));
    return;
  }
  const room = new OnlineRoom(id, prefs.name);
  controller = room;
  const h = host();
  let mounted: 'lobby' | 'game' | null = null;
  let inner: (() => void) | null = null;
  const nav = {
    home: () => navigate('/'),
    newGame: () => navigate('/'),
    lobby: () => room.send({ t: 'lobby' }),
  };
  const sync = () => {
    const want = room.view?.game ? 'game' : 'lobby';
    if (want === mounted) return;
    inner?.();
    h.replaceChildren();
    mounted = want;
    inner = want === 'game' ? mountGame(h, room, nav) : mountLobby(h, room, nav);
  };
  const unsub = room.subscribe(sync);
  sync();
  dispose = () => {
    unsub();
    inner?.();
  };
}

async function showOld(mode: string) {
  clear();
  await import('./style.css');
  const h = host();
  h.classList.add('old');
  const back = document.createElement('a');
  back.href = '/';
  back.className = 'old-back';
  back.textContent = '← Back to Tress';
  h.append(back);
  const inner = document.createElement('div');
  h.append(inner);
  const mount = mode === 'throne' ? (await import('./throne/app')).mountThrone : (await import('./classic/app')).mountClassic;
  dispose = mount(inner);
}

function route() {
  const hash = location.hash.slice(1);
  document.body.classList.toggle('old-mode', OLD.includes(hash));
  if (OLD.includes(hash)) return void showOld(hash);
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9]{4,12})\/?$/);
  if (m) return showRoom(m[1].toUpperCase());
  if (location.pathname === '/play') return showLocal(loadPrefs());
  if (location.pathname !== '/') history.replaceState(null, '', '/');
  showHome();
}

document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-link]');
  if (a && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    navigate(a.getAttribute('href')!);
    return;
  }
  // The older variants have their own mode switcher.
  const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-mode]');
  if (btn && document.body.classList.contains('old-mode')) {
    const mode = btn.dataset.mode!;
    if (mode === 'triangle') location.href = '/';
    else location.hash = mode;
  }
});
window.addEventListener('popstate', route);
window.addEventListener('hashchange', () => {
  // Old variants carry their own global styles, so switch with a reload.
  if (OLD.includes(location.hash.slice(1)) || document.body.classList.contains('old-mode')) location.reload();
});

if (OLD.includes(location.hash.slice(1))) route();
else import('./triangle/tress.css').then(() => route());
