import {
  type MoveRequest,
  type Player,
  type State,
  applyMove,
  checkFlags,
  moverOn,
  newGame,
  resign,
  settingsFor,
  TIME_CONTROLS,
} from './game';

/**
 * Online rooms: who sits where, the time control, and the game. Pure logic,
 * shared by the server (one Durable Object per room) and the tests.
 * Players are known by a private random token; tokens never leave the server.
 */

export type SeatKind = 'open' | 'human' | 'bot';

export interface Seat {
  kind: SeatKind;
  name?: string;
  token?: string;
  elo?: number;
}

export interface RoomData {
  id: string;
  hostToken: string | null;
  seats: [Seat, Seat, Seat];
  tc: string;
  game: State | null;
  names: Record<string, string>;
}

export type ClientMsg =
  | { t: 'hello'; name: string }
  | { t: 'sit'; seat: Player }
  | { t: 'stand' }
  | { t: 'seat'; seat: Player; kind: 'open' | 'bot'; elo?: number }
  | { t: 'tc'; tc: string }
  | { t: 'start' }
  | { t: 'move'; board: number; req: MoveRequest }
  | { t: 'resign' }
  | { t: 'lobby' }
  | { t: 'flag' };

export interface SeatView {
  kind: SeatKind;
  name: string;
  elo?: number;
  connected: boolean;
  you: boolean;
}

export interface RoomView {
  id: string;
  seats: SeatView[];
  tc: string;
  game: State | null;
  you: { seat: Player | null; host: boolean; name: string };
  hostName: string;
}

export const ROOM_ID = /^[A-Z0-9]{4,12}$/;
export const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export const cleanName = (n: unknown): string =>
  String(n ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 20) || 'Guest';

const clampElo = (e: unknown) => Math.max(100, Math.min(2000, Math.round(Number(e) / 50) * 50 || 800));

export function newRoom(id: string): RoomData {
  return { id, hostToken: null, seats: [{ kind: 'open' }, { kind: 'open' }, { kind: 'open' }], tc: '10+5', game: null, names: {} };
}

export const seatOf = (r: RoomData, token: string): Player | null => {
  const i = r.seats.findIndex((s) => s.kind === 'human' && s.token === token);
  return i < 0 ? null : (i as Player);
};

const playing = (r: RoomData) => !!r.game && !r.game.result;

export interface Outcome {
  room: RoomData;
  changed: boolean;
  error?: string;
}

export function handle(room: RoomData, token: string, msg: ClientMsg, now: number): Outcome {
  let r = room;
  const isHost = r.hostToken === token;
  const fail = (error: string): Outcome => ({ room, changed: false, error });
  const ok = (next: RoomData): Outcome => ({ room: next, changed: true });

  // Let any pending flag fall before acting on the message.
  if (r.game) {
    const g = checkFlags(r.game, now);
    if (g !== r.game) r = { ...r, game: g };
  }
  const flagged = r !== room;

  switch (msg.t) {
    case 'hello': {
      const name = cleanName(msg.name);
      const next: RoomData = { ...r, names: { ...r.names, [token]: name } };
      if (!next.hostToken) next.hostToken = token;
      next.seats = next.seats.map((s) => (s.kind === 'human' && s.token === token ? { ...s, name } : s)) as RoomData['seats'];
      return ok(next);
    }
    case 'sit': {
      if (playing(r)) return fail('The game is running.');
      if (![0, 1, 2].includes(msg.seat) || r.seats[msg.seat].kind !== 'open') return fail('That seat is taken.');
      const seats = r.seats.map((s) => (s.kind === 'human' && s.token === token ? { kind: 'open' } : s)) as RoomData['seats'];
      seats[msg.seat] = { kind: 'human', token, name: r.names[token] ?? 'Guest' };
      return ok({ ...r, seats });
    }
    case 'stand': {
      if (playing(r)) return fail('The game is running.');
      const seats = r.seats.map((s) => (s.kind === 'human' && s.token === token ? { kind: 'open' } : s)) as RoomData['seats'];
      return ok({ ...r, seats });
    }
    case 'seat': {
      if (!isHost) return fail('Only the host can change seats.');
      if (playing(r)) return fail('The game is running.');
      if (![0, 1, 2].includes(msg.seat)) return fail('No such seat.');
      const cur = r.seats[msg.seat];
      if (cur.kind === 'human' && cur.token !== token && msg.kind === 'bot') return fail('Someone is sitting there.');
      const seats = r.seats.slice() as RoomData['seats'];
      seats[msg.seat] = msg.kind === 'bot' ? { kind: 'bot', elo: clampElo(msg.elo) } : { kind: 'open' };
      return ok({ ...r, seats });
    }
    case 'tc': {
      if (!isHost) return fail('Only the host can change the time control.');
      if (playing(r)) return fail('The game is running.');
      if (!TIME_CONTROLS.some((t) => t.id === msg.tc)) return fail('Unknown time control.');
      return ok({ ...r, tc: msg.tc });
    }
    case 'start': {
      if (!isHost) return fail('Only the host can start.');
      if (playing(r)) return fail('The game is running.');
      if (r.seats.some((s) => s.kind === 'open')) return fail('Fill every seat first.');
      if (!r.seats.some((s) => s.kind === 'human')) return fail('Someone has to play.');
      return ok({ ...r, game: newGame(settingsFor(r.tc), now) });
    }
    case 'move': {
      if (!r.game) return fail('No game.');
      const b = Number(msg.board);
      if (![0, 1, 2].includes(b)) return fail('No such board.');
      const mover = moverOn(r.game, b);
      const seat = r.seats[mover];
      const allowed = (seat.kind === 'human' && seat.token === token) || (seat.kind === 'bot' && isHost);
      if (!allowed) return flagged ? ok(r) : fail('Not your move.');
      const req = msg.req ?? ({} as MoveRequest);
      const clean: MoveRequest = {
        from: Number(req.from),
        to: Number(req.to),
        drop: !!req.drop,
        piece: req.piece,
        promotion: req.promotion,
      };
      const g = applyMove(r.game, b, clean, now);
      if (!g) return flagged ? ok(r) : fail('Illegal move.');
      return ok({ ...r, game: g });
    }
    case 'resign': {
      const seat = seatOf(r, token);
      if (!playing(r) || seat === null) return flagged ? ok(r) : fail('Nothing to resign.');
      return ok({ ...r, game: resign(r.game!, seat, now) });
    }
    case 'flag':
      return flagged ? ok(r) : { room, changed: false };
    case 'lobby': {
      if (!isHost) return fail('Only the host can do that.');
      if (playing(r)) return fail('The game is running.');
      return ok({ ...r, game: null });
    }
  }
  return fail('Unknown message.');
}

/** What one client gets to see: no tokens. */
export function viewFor(r: RoomData, token: string, connected: Set<string>): RoomView {
  return {
    id: r.id,
    tc: r.tc,
    game: r.game,
    seats: r.seats.map((s) => ({
      kind: s.kind,
      name: s.kind === 'bot' ? `Bot ${s.elo}` : s.kind === 'human' ? s.name ?? 'Guest' : 'Open seat',
      elo: s.elo,
      connected: s.kind === 'bot' ? connected.has(r.hostToken ?? '') : s.kind === 'human' && connected.has(s.token!),
      you: s.kind === 'human' && s.token === token,
    })),
    you: { seat: seatOf(r, token), host: r.hostToken === token, name: r.names[token] ?? 'Guest' },
    hostName: r.names[r.hostToken ?? ''] ?? 'Host',
  };
}
