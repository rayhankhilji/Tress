import './style.css';
import { mountClassic } from './classic/app';
import { mountThrone } from './throne/app';
import { mountTriangle } from './triangle/app';
import { MODES, type Mode } from './ui/modes';

const root = document.querySelector<HTMLDivElement>('#app')!;
let dispose: (() => void) | null = null;
const mounts: Record<Mode, (host: HTMLElement) => () => void> = {
  triangle: mountTriangle,
  throne: mountThrone,
  classic: mountClassic,
};

function show(mode: Mode) {
  dispose?.();
  root.replaceChildren();
  const host = document.createElement('div');
  root.append(host);
  dispose = mounts[mode](host);
  history.replaceState(null, '', mode === 'triangle' ? location.pathname : `#${mode}`);
}

document.addEventListener('click', (ev) => {
  const btn = (ev.target as Element).closest<HTMLButtonElement>('button[data-mode]');
  if (btn && !btn.classList.contains('on')) show(btn.dataset.mode as Mode);
});

const fromHash = location.hash.slice(1) as Mode;
show(MODES.some((m) => m.id === fromHash) ? fromHash : 'triangle');
