import { chooseMove } from './ai';
import type { Position } from './chess';

/** One worker per board, so all three boards' bots can think at once. */
self.onmessage = (ev: MessageEvent<{ token: number; pos: Position; elo: number }>) => {
  const { token, pos, elo } = ev.data;
  (self as unknown as Worker).postMessage({ token, move: chooseMove(pos, elo) });
};
