import { chooseMove } from './ai';
import type { State } from './game';

/** Runs the Throne bot off the main thread so the page stays responsive. */
self.onmessage = (ev: MessageEvent<{ token: number; state: State; elo: number }>) => {
  const { token, state, elo } = ev.data;
  const move = chooseMove(state, elo);
  (self as unknown as Worker).postMessage({ token, move });
};
