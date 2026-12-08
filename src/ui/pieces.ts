import type { PieceType } from '../engine/game';

/**
 * Original piece silhouettes, drawn in a 100x100 box with the base near y=90.
 * Shapes use class "b" (body: filled with the owner's colour) and "d"
 * (details: drawn in the owner's line colour).
 */
const BASE = '<path class="b" d="M22 91 H78 L74 80 H26 Z"/>';

const SHAPES: Record<PieceType, string> = {
  P: `<circle class="b" cx="50" cy="31" r="13"/>
      <path class="b" d="M35 80 C37 62 41 52 44 46 H56 C59 52 63 62 65 80 Z"/>${BASE}`,
  R: `<path class="b" d="M33 80 L36 44 H64 L67 80 Z"/>
      <path class="b" d="M28 44 V20 H38 V28 H45 V20 H55 V28 H62 V20 H72 V44 Z"/>
      <path class="d" d="M38 56 H62"/>${BASE}`,
  N: `<path class="b" d="M32 80 C33 70 37 64 41 58 L29 57 C22 56 19 49 24 44 L37 31 L40 15 L49 25 C63 24 73 35 72 52 C71 63 68 72 68 80 Z"/>
      <circle class="d dot" cx="41" cy="36" r="2.6"/>
      <path class="d" d="M52 30 C60 34 64 42 64 52"/>${BASE}`,
  B: `<circle class="b" cx="50" cy="12" r="4.5"/>
      <path class="b" d="M50 17 C66 30 67 48 59 60 H41 C33 48 34 30 50 17 Z"/>
      <path class="d" d="M54 30 L45 43"/>
      <path class="b" d="M37 60 H63 L61 67 H39 Z"/>
      <path class="b" d="M39 67 H61 L66 80 H34 Z"/>${BASE}`,
  Q: `<path class="b" d="M29 80 L21 36 L35 56 L37 28 L46 54 L50 22 L54 54 L63 28 L65 56 L79 36 L71 80 Z"/>
      <circle class="b" cx="21" cy="33" r="4.5"/><circle class="b" cx="37" cy="25" r="4.5"/>
      <circle class="b" cx="50" cy="18" r="4.5"/><circle class="b" cx="63" cy="25" r="4.5"/>
      <circle class="b" cx="79" cy="33" r="4.5"/>
      <path class="d" d="M31 68 H69"/>${BASE}`,
  K: `<path class="b" d="M46 6 H54 V14 H62 V22 H54 V32 H46 V22 H38 V14 H46 Z"/>
      <path class="b" d="M30 80 L25 46 C33 34 67 34 75 46 L70 80 Z"/>
      <path class="d" d="M30 58 C42 54 58 54 70 58"/>
      <path class="d" d="M31 68 H69"/>${BASE}`,
};

export function pieceMarkup(type: PieceType): string {
  return `<g class="piece-art" transform="translate(-50 -52)">${SHAPES[type]}</g>`;
}
