import type { Move } from './chess';
import { type MoveRequest, type Player, type State, clockAt, moverOn } from './game';

/**
 * Runs the bots for whichever seats this browser is responsible for. Each
 * board gets its own worker, so a bot plays both of its boards at once, and
 * every move takes a human-ish amount of time based on the bot's clock.
 */
export class BotRunner {
  private workers: (Worker | null)[] = [null, null, null];
  private thinking: ({ key: string; token: number; timer?: number } | null)[] = [null, null, null];
  private token = 0;
  private bots = new Map<Player, number>();
  private paused = false;
  private last: State | null = null;

  constructor(
    private submit: (board: number, move: MoveRequest) => void,
    private now: () => number,
  ) {}

  setBots(bots: Map<Player, number>) {
    this.bots = bots;
    this.cancelAll();
    if (this.last) this.update(this.last);
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.cancelAll();
    if (!paused && this.last) this.update(this.last);
  }

  update(s: State) {
    this.last = s;
    if (this.paused) return;
    for (let board = 0; board < 3; board++) {
      const b = s.boards[board];
      const mover = moverOn(s, board);
      const elo = this.bots.get(mover);
      if (s.result || b.status !== 'live' || elo === undefined) {
        this.cancel(board);
        continue;
      }
      const key = `${s.startAt}:${board}:${b.pos.ply}`;
      if (this.thinking[board]?.key === key) continue;
      this.cancel(board);
      this.think(s, board, elo, key);
    }
  }

  private think(s: State, board: number, elo: number, key: string) {
    const token = ++this.token;
    const job: { key: string; token: number; timer?: number } = { key, token };
    this.thinking[board] = job;
    const wait = s.startAt - this.now();
    if (wait > 0) {
      job.timer = window.setTimeout(() => {
        if (this.thinking[board] === job && this.last) {
          this.thinking[board] = null;
          this.update(this.last);
        }
      }, wait + 20);
      return;
    }
    const b = s.boards[board];
    const left = clockAt(s, board, this.now())[b.pos.turn];
    const delay = thinkTime(left, s.settings.incMs, b.pos.ply);
    const started = performance.now();
    const worker = this.worker(board);
    worker.onmessage = (ev: MessageEvent<{ token: number; move: Move | null }>) => {
      if (ev.data.token !== token || this.thinking[board] !== job) return;
      const move = ev.data.move;
      if (!move) return;
      const rest = Math.max(0, delay - (performance.now() - started));
      job.timer = window.setTimeout(() => {
        if (this.thinking[board] !== job) return;
        this.submit(board, { from: move.from, to: move.to, drop: move.drop, piece: move.piece, promotion: move.promotion });
      }, rest);
    };
    worker.postMessage({ token, pos: b.pos, elo, maxMs: Math.max(150, delay * 0.8) });
  }

  private worker(board: number): Worker {
    let w = this.workers[board];
    if (!w) {
      w = new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' });
      this.workers[board] = w;
    }
    return w;
  }

  private cancel(board: number) {
    const job = this.thinking[board];
    if (job?.timer) clearTimeout(job.timer);
    this.thinking[board] = null;
  }

  private cancelAll() {
    for (let b = 0; b < 3; b++) this.cancel(b);
  }

  dispose() {
    this.cancelAll();
    for (const w of this.workers) w?.terminate();
    this.workers = [null, null, null];
  }
}

/** How long a bot takes over a move, in ms, given its remaining time. */
export function thinkTime(leftMs: number, incMs: number, ply: number): number {
  if (leftMs < 12_000) return 250 + Math.random() * 400;
  const base = Math.min(5000, Math.max(600, leftMs / 70 + incMs * 0.5));
  const opening = ply < 6 ? 0.45 : 1;
  return base * opening * (0.55 + Math.random() * 0.9);
}
