import { BotRunner } from './bots';
import {
  type MoveRequest,
  type Player,
  type State,
  applyMove,
  checkFlags,
  newGame,
  nextFlagAt,
  resign,
  settingsFor,
  shiftTime,
} from './game';
import type { ClientMsg, RoomView, SeatView } from './room';

/** What the game screen needs from a game, local or online. */
export interface GameController {
  readonly state: State | null;
  readonly seat: Player | null;
  readonly seats: SeatView[];
  readonly tc: string;
  readonly canPause: boolean;
  readonly paused: boolean;
  /** Shared clock (server time online). */
  now(): number;
  move(board: number, req: MoveRequest): boolean;
  resign(): void;
  setPaused(p: boolean): void;
  /** Start another game with the same seats. */
  rematch(): void;
  readonly canRematch: boolean;
  subscribe(fn: () => void): () => void;
  dispose(): void;
}

class Emitter {
  private fns = new Set<() => void>();
  subscribe(fn: () => void) {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
  emit() {
    for (const f of this.fns) f();
  }
}

/* ---------------- local: you against two bots ---------------- */

export interface LocalOptions {
  tc: string;
  elos: [number, number];
  name: string;
}

export class LocalGame extends Emitter implements GameController {
  state: State | null = null;
  readonly seat: Player = 0;
  seats: SeatView[];
  readonly canPause = true;
  readonly canRematch = true;
  paused = false;
  private pausedAt = 0;
  private flagTimer = 0;
  private bots: BotRunner;

  constructor(private opts: LocalOptions) {
    super();
    this.seats = [
      { kind: 'human', name: opts.name, connected: true, you: true },
      { kind: 'bot', name: `Bot ${opts.elos[0]}`, elo: opts.elos[0], connected: true, you: false },
      { kind: 'bot', name: `Bot ${opts.elos[1]}`, elo: opts.elos[1], connected: true, you: false },
    ];
    this.bots = new BotRunner((b, req) => this.move(b, req, true), () => this.now());
    this.bots.setBots(new Map<Player, number>([[1, opts.elos[0]], [2, opts.elos[1]]]));
    this.rematch();
  }

  get tc() {
    return this.opts.tc;
  }

  now() {
    return this.paused ? this.pausedAt : Date.now();
  }

  private set(s: State) {
    this.state = s;
    this.bots.update(s);
    clearTimeout(this.flagTimer);
    const at = nextFlagAt(s);
    if (at !== null && !this.paused) {
      this.flagTimer = window.setTimeout(() => this.state && this.set(checkFlags(this.state, this.now())), Math.max(0, at - this.now()) + 10);
    }
    this.emit();
  }

  move(board: number, req: MoveRequest, byBot = false): boolean {
    if (!this.state || this.paused) return false;
    if (!byBot && this.state.boards[board] && this.mover(board) !== this.seat) return false;
    const next = applyMove(this.state, board, req, this.now());
    if (!next) return false;
    this.set(next);
    return true;
  }

  private mover(board: number): Player {
    const s = this.state!;
    const b = s.boards[board];
    return (b.pos.turn === 'w' ? board : (board + 1) % 3) as Player;
  }

  resign() {
    if (this.state && !this.state.result) this.set(resign(this.state, this.seat, this.now()));
  }

  setPaused(p: boolean) {
    if (!this.state || this.state.result || p === this.paused) return;
    if (p) {
      this.pausedAt = Date.now();
      this.paused = true;
    } else {
      const dt = Date.now() - this.pausedAt;
      this.paused = false;
      this.state = shiftTime(this.state, dt);
    }
    this.bots.setPaused(p);
    this.set(this.state);
  }

  rematch() {
    this.paused = false;
    this.bots.setPaused(false);
    this.set(newGame(settingsFor(this.opts.tc), Date.now()));
  }

  dispose() {
    clearTimeout(this.flagTimer);
    this.bots.dispose();
  }
}

/* ---------------- online: a room on the server ---------------- */

export function playerToken(): string {
  let t = localStorage.getItem('tress.token');
  if (!t || t.length < 16) {
    const a = new Uint8Array(18);
    crypto.getRandomValues(a);
    t = Array.from(a, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 24);
    localStorage.setItem('tress.token', t);
  }
  return t;
}

export function newRoomId(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => abc[x % abc.length]).join('');
}

export type ConnStatus = 'connecting' | 'open' | 'closed';

export class OnlineRoom extends Emitter implements GameController {
  view: RoomView | null = null;
  state: State | null = null;
  status: ConnStatus = 'connecting';
  error = '';
  readonly canPause = false;
  readonly paused = false;
  private ws: WebSocket | null = null;
  private offset = 0;
  private bestRtt = Infinity;
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private flagTimer = 0;
  private closed = false;
  private pending: { board: number; ply: number; req: MoveRequest; at: number }[] = [];
  private bots: BotRunner;

  constructor(
    readonly id: string,
    private name: string,
  ) {
    super();
    this.bots = new BotRunner((b, req) => this.move(b, req, true), () => this.now());
    this.connect();
  }

  get seat() {
    return this.view?.you.seat ?? null;
  }
  get seats() {
    return this.view?.seats ?? [];
  }
  get tc() {
    return this.view?.tc ?? '10+5';
  }
  get host() {
    return !!this.view?.you.host;
  }
  get canRematch() {
    return this.host;
  }

  now() {
    return Date.now() + this.offset;
  }

  private connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/api/room/${this.id}/ws?token=${playerToken()}&name=${encodeURIComponent(this.name)}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    this.status = 'connecting';
    ws.onopen = () => {
      this.status = 'open';
      this.retry = 0;
      this.ping();
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.ping(), 10_000);
      this.emit();
    };
    ws.onmessage = (ev) => this.onMessage(ev.data);
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.status = 'closed';
      this.emit();
      if (this.closed) return;
      const wait = Math.min(8000, 500 * 2 ** this.retry++);
      this.retryTimer = window.setTimeout(() => this.connect(), wait);
    };
  }

  private ping() {
    this.ws?.send(JSON.stringify({ t: 'ping', c: Date.now() }));
  }

  private onMessage(raw: string) {
    let msg: { t: string; [k: string]: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.t === 'pong') {
      const c = Number(msg.c);
      const rtt = Date.now() - c;
      if (rtt <= this.bestRtt * 1.5 || rtt < 150) {
        this.bestRtt = Math.min(this.bestRtt, rtt);
        this.offset = Number(msg.now) + rtt / 2 - Date.now();
      }
      return;
    }
    if (msg.t === 'error') {
      this.error = String(msg.message ?? '');
      this.emit();
      return;
    }
    if (msg.t === 'room') {
      const view = msg.room as RoomView;
      if (this.bestRtt === Infinity) this.offset = Number(msg.now) - Date.now();
      this.view = view;
      this.state = this.withPending(view.game);
      this.error = '';
      this.afterState();
    }
  }

  /** Re-apply our own moves the server hasn't confirmed yet, so nothing flickers. */
  private withPending(game: State | null): State | null {
    if (!game) {
      this.pending = [];
      return game;
    }
    const now = Date.now();
    this.pending = this.pending.filter((p) => game.boards[p.board].pos.ply === p.ply && now - p.at < 4000);
    let g = game;
    for (const p of this.pending) g = applyMove(g, p.board, p.req, this.now()) ?? g;
    return g;
  }

  private afterState() {
    const v = this.view;
    if (v && v.you.host && this.state) {
      const bots = new Map<Player, number>();
      v.seats.forEach((s, i) => s.kind === 'bot' && bots.set(i as Player, s.elo ?? 800));
      if (!sameBots(bots, this.botSet)) {
        this.botSet = bots;
        this.bots.setBots(bots);
      }
      this.bots.update(this.state);
    } else if (this.botSet.size) {
      this.botSet = new Map();
      this.bots.setBots(this.botSet);
    }
    // Nudge the server when a flag is due, in case nobody moves.
    clearTimeout(this.flagTimer);
    const at = this.state ? nextFlagAt(this.state) : null;
    if (at !== null) {
      this.flagTimer = window.setTimeout(() => {
        if (this.state) {
          const s = checkFlags(this.state, this.now());
          if (s !== this.state) {
            this.state = s;
            this.send({ t: 'flag' });
            this.emit();
          }
        }
      }, Math.max(0, at - this.now()) + 300);
    }
    this.emit();
  }
  private botSet = new Map<Player, number>();

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  move(board: number, req: MoveRequest, _byBot = false): boolean {
    if (!this.state) return false;
    const next = applyMove(this.state, board, req, this.now());
    if (!next) return false;
    this.pending.push({ board, ply: this.state.boards[board].pos.ply, req, at: Date.now() });
    this.state = next;
    this.send({ t: 'move', board, req });
    this.afterState();
    return true;
  }

  resign() {
    this.send({ t: 'resign' });
  }
  setPaused() {}
  rematch() {
    this.send({ t: 'start' });
  }

  dispose() {
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.flagTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.bots.dispose();
  }
}

function sameBots(a: Map<Player, number>, b: Map<Player, number>) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
