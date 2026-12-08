export type Mode = 'triangle' | 'throne' | 'classic';

export const MODES: { id: Mode; name: string }[] = [
  { id: 'triangle', name: 'Triangle' },
  { id: 'throne', name: 'Throne' },
  { id: 'classic', name: 'Classic' },
];

/** Segmented control for switching game modes; the shell handles clicks on [data-mode]. */
export function modeSwitcher(current: Mode): string {
  return `<nav class="modes" aria-label="Game mode">${MODES.map(
    (m) => `<button data-mode="${m.id}" class="${m.id === current ? 'on' : ''}" aria-pressed="${m.id === current}">${m.name}</button>`,
  ).join('')}</nav>`;
}
