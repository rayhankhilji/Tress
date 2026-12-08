import './style.css';
import { mountClassic } from './classic/app';
import { mountThrone } from './throne/app';
import type { Mode } from './ui/modes';

const root = document.querySelector<HTMLDivElement>('#app')!;
let dispose: (() => void) | null = null;

function show(mode: Mode) {
  dispose?.();
  root.replaceChildren();
  const host = document.createElement('div');
  root.append(host);
  dispose = mode === 'classic' ? mountClassic(host) : mountThrone(host);
  history.replaceState(null, '', mode === 'classic' ? '#classic' : '#throne');
}

document.addEventListener('click', (ev) => {
  const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-mode]');
  if (btn && !btn.classList.contains('on')) show(btn.dataset.mode as Mode);
});

show(location.hash === '#classic' ? 'classic' : 'throne');
