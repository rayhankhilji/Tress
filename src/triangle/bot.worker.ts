import { chooseMove } from './ai';
import type { Position } from './chess';

/** One worker per board, so every board's bot can think at once. */
self.onmessage = (ev: MessageEvent<{ token: number; pos: Position; elo: number; maxMs: number }>) => {
  const { token, pos, elo, maxMs } = ev.data;
  (self as unknown as Worker).postMessage({ token, move: chooseMove(pos, elo, Math.random, maxMs) });
};
