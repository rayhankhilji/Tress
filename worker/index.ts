import { DurableObject } from 'cloudflare:workers';
import { nextFlagAt } from '../src/triangle/game';
import { type ClientMsg, type RoomData, ROOM_ID, TOKEN, handle, newRoom, viewFor } from '../src/triangle/room';

/**
 * Tress server. Static files are served by Workers Assets; only /api/* runs
 * this code. Each room is one Durable Object holding the authoritative game
 * and clocks, talking to its players over hibernatable WebSockets.
 */

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  ASSETS: Fetcher;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/api\/room\/([A-Za-z0-9]{4,12})\/ws$/);
    if (m) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const id = m[1].toUpperCase();
      return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

/** Rooms with nobody connected are forgotten after this long. */
const IDLE_MS = 6 * 60 * 60 * 1000;

export class Room extends DurableObject<Env> {
  private data: RoomData | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.data = (await ctx.storage.get<RoomData>('room')) ?? null;
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const id = url.pathname.split('/')[3]?.toUpperCase() ?? '';
    const token = url.searchParams.get('token') ?? '';
    if (!ROOM_ID.test(id) || !TOKEN.test(token)) return new Response('Bad request', { status: 400 });
    if (!this.data) this.data = newRoom(id);

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ token });
    await this.apply(token, { t: 'hello', name: url.searchParams.get('name') ?? '' }, true);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const { token } = ws.deserializeAttachment() as { token: string };
    let msg: (ClientMsg & { c?: number }) | { t: 'ping'; c?: number };
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: msg.c, now: Date.now() }));
      return;
    }
    const err = await this.apply(token, msg as ClientMsg);
    if (err) ws.send(JSON.stringify({ t: 'error', message: err }));
  }

  async webSocketClose(ws: WebSocket) {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
    this.broadcast(ws);
    await this.schedule();
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    if (!this.data) return;
    const open = this.sockets().length;
    const r = handle(this.data, '', { t: 'flag' }, Date.now());
    if (r.changed) {
      this.data = r.room;
      await this.ctx.storage.put('room', this.data);
      this.broadcast();
    }
    if (!open && !(this.data.game && !this.data.game.result)) {
      await this.ctx.storage.deleteAll();
      this.data = null;
      return;
    }
    await this.schedule();
  }

  private async apply(token: string, msg: ClientMsg, always = false): Promise<string | undefined> {
    if (!this.data) return 'No room.';
    const r = handle(this.data, token, msg, Date.now());
    if (r.changed) {
      this.data = r.room;
      await this.ctx.storage.put('room', this.data);
      this.broadcast();
      await this.schedule();
    } else if (always) this.broadcast();
    return r.error;
  }

  private sockets(except?: WebSocket) {
    return this.ctx.getWebSockets().filter((w) => w !== except && w.readyState === WebSocket.OPEN);
  }

  private broadcast(except?: WebSocket) {
    if (!this.data) return;
    const socks = this.sockets(except);
    const connected = new Set(socks.map((w) => (w.deserializeAttachment() as { token: string }).token));
    const now = Date.now();
    for (const w of socks) {
      const { token } = w.deserializeAttachment() as { token: string };
      try {
        w.send(JSON.stringify({ t: 'room', room: viewFor(this.data, token, connected), now }));
      } catch {
        /* the socket went away */
      }
    }
  }

  /** Wake for the next possible flag, or to clean up an empty room. */
  private async schedule() {
    if (!this.data) return;
    const flag = this.data.game ? nextFlagAt(this.data.game) : null;
    const at = flag !== null ? flag + 50 : Date.now() + IDLE_MS;
    await this.ctx.storage.setAlarm(at);
  }
}
