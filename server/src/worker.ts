/**
 * Cloudflare Workers + SQLite-backed Durable Object wrapper around the shared
 * pure `RoomEngine` (`src/online/roomEngine.ts`).
 *
 * Uses the WebSocket Hibernation API so idle rooms accrue zero duration billing.
 * Deploy only when explicitly authorized via `npx wrangler deploy`.
 */
import { BUILT_IN_CATEGORIES, WORD_BANK } from '../../src/data/words';
import { en } from '../../src/localization/en';
import type { WordSource } from '../../src/game/types';
import {
  type ClientCommand,
  HOST_DISCONNECT_GRACE_MS,
  isValidRoomCode,
  type ServerMessage,
} from '../../src/online/protocol';
import { defaultCryptoProvider, generateRoomCode, RoomEngine, type SerializedRoom } from '../../src/online/roomEngine';

interface Env {
  GAME_ROOMS: DurableObjectNamespace;
}

const ROOM_STORAGE_KEY = 'room_snapshot';

const categoryLabel = (id: string): string =>
  (en as Record<string, string>)[`category.${id}`] ??
  id.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());

const WORD_SOURCE: WordSource = {
  categories: BUILT_IN_CATEGORIES.map((c) => ({
    id: c.id,
    name: categoryLabel(c.id),
    custom: false,
    words: WORD_BANK[c.id] ?? [],
  })),
};

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: JSON_HEADERS });
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, service: 'imposter-party-online' }), { headers: JSON_HEADERS });
    }

    if (request.method === 'POST' && url.pathname === '/api/rooms') {
      const code = generateRoomCode(defaultCryptoProvider());
      const id = env.GAME_ROOMS.idFromName(code);
      const stub = env.GAME_ROOMS.get(id);
      return stub.fetch(new Request(`https://room.internal/create?code=${code}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: request.body,
      }));
    }

    const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/join$/i);
    if (request.method === 'POST' && joinMatch) {
      const code = joinMatch[1]!.toUpperCase();
      if (!isValidRoomCode(code)) {
        return new Response(JSON.stringify({ ok: false, message: 'Invalid room code.' }), {
          status: 400,
          headers: JSON_HEADERS,
        });
      }
      const id = env.GAME_ROOMS.idFromName(code);
      return env.GAME_ROOMS.get(id).fetch(
        new Request(`https://room.internal/join?code=${code}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: request.body,
        }),
      );
    }

    if (url.pathname === '/ws') {
      const code = (url.searchParams.get('room') ?? '').toUpperCase();
      if (!isValidRoomCode(code)) return new Response('Invalid room code', { status: 400 });
      const id = env.GAME_ROOMS.idFromName(code);
      return env.GAME_ROOMS.get(id).fetch(request);
    }

    return new Response('Not found', { status: 404 });
  },
};

export class GameRoomDO {
  private engine: RoomEngine | null = null;
  private state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
    // Restore persisted room snapshot after hibernation wake-up.
    this.state.blockConcurrencyWhile(async () => {
      const saved = await this.state.storage.get<SerializedRoom>(ROOM_STORAGE_KEY);
      if (saved) {
        this.engine = RoomEngine.fromSerialized(saved, WORD_SOURCE, defaultCryptoProvider());
      }
    });
  }

  private async persist(engine: RoomEngine) {
    const snap = engine.serialize();
    await this.state.storage.put(ROOM_STORAGE_KEY, snap);
    // Only schedule a short alarm when the host is disconnected; otherwise wake at room expiry.
    const host = snap.members.find((m) => m.id === snap.hostId);
    const nextAlarm =
      host && !host.connected && host.disconnectedAt !== null
        ? Math.min(snap.expiresAt, host.disconnectedAt + HOST_DISCONNECT_GRACE_MS + 1_000)
        : snap.expiresAt;
    await this.state.storage.setAlarm(nextAlarm);
  }

  private getEngine(code: string): RoomEngine {
    if (!this.engine) this.engine = new RoomEngine(code, WORD_SOURCE, defaultCryptoProvider());
    return this.engine;
  }

  private getPlayerId(ws: WebSocket): string | null {
    const att = ws.deserializeAttachment() as { playerId?: string } | null;
    return typeof att?.playerId === 'string' ? att.playerId : null;
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Closed socket
    }
  }

  private broadcastViews(engine: RoomEngine) {
    for (const ws of this.state.getWebSockets()) {
      const playerId = this.getPlayerId(ws);
      if (!playerId) continue;
      const view = engine.projectClientView(playerId);
      if (view) this.send(ws, { type: 'STATE', view });
    }
  }

  async alarm() {
    if (!this.engine) return;
    if (this.engine.isExpired()) {
      for (const ws of this.state.getWebSockets()) {
        try {
          ws.close(1000, 'Room expired');
        } catch {
          // ignore
        }
      }
      await this.state.storage.deleteAll();
      this.engine = null;
      return;
    }
    if (this.engine.checkMaintenance()) {
      this.broadcastViews(this.engine);
    }
    await this.persist(this.engine);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const code = (url.searchParams.get('code') ?? url.searchParams.get('room') ?? '').toUpperCase();

    if (url.pathname === '/create' || url.pathname === '/join') {
      const body = (await request.json().catch(() => ({}))) as { displayName?: string };
      const engine = this.getEngine(code);
      const res = engine.createMember(String(body.displayName ?? ''));
      if (!res.ok) {
        return new Response(JSON.stringify(res), { status: 400, headers: JSON_HEADERS });
      }
      await this.persist(engine);
      this.broadcastViews(engine);
      return new Response(
        JSON.stringify({ ok: true, roomCode: code, playerId: res.playerId, sessionToken: res.sessionToken }),
        { headers: JSON_HEADERS },
      );
    }

    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server, [code]);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const tags = this.state.getTags(ws);
    const code = tags[0] ?? '';
    const engine = this.getEngine(code);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message)) as Record<
        string,
        unknown
      >;
    } catch {
      this.send(ws, { type: 'ERROR', code: 'BAD_JSON', message: 'Invalid JSON.' });
      return;
    }

    if (data.type === 'PING') {
      this.send(ws, { type: 'PONG', ts: Date.now() });
      return;
    }

    if (data.type === 'AUTH') {
      const playerId = engine.authenticateToken(String(data.sessionToken ?? ''));
      if (!playerId) {
        this.send(ws, { type: 'ERROR', code: 'UNAUTHORIZED', message: 'Invalid session token.' });
        ws.close(4001, 'Unauthorized');
        return;
      }
      ws.serializeAttachment({ playerId });
      await this.persist(engine);
      this.broadcastViews(engine);
      return;
    }

    const playerId = this.getPlayerId(ws);
    if (!playerId) {
      this.send(ws, { type: 'ERROR', code: 'UNAUTHENTICATED', message: 'Authenticate first.' });
      return;
    }

    const res = engine.handleCommand(playerId, data as unknown as ClientCommand);
    if (!res.ok) {
      this.send(ws, { type: 'ERROR', code: res.code, message: res.message });
      return;
    }
    if (res.kickedPlayerId) {
      for (const peer of this.state.getWebSockets()) {
        if (this.getPlayerId(peer) === res.kickedPlayerId) {
          this.send(peer, { type: 'KICKED', reason: 'Removed by host.' });
          try {
            peer.close(4002, 'Kicked');
          } catch {
            // ignore
          }
        }
      }
    }
    if (res.chatMessage) {
      const recipients = new Set(engine.getChatRecipients(res.chatMessage.scope));
      for (const peer of this.state.getWebSockets()) {
        const pid = this.getPlayerId(peer);
        if (pid && recipients.has(pid)) this.send(peer, { type: 'CHAT', message: res.chatMessage });
      }
    }
    await this.persist(engine);
    if (res.broadcast) this.broadcastViews(engine);
  }

  async webSocketClose(ws: WebSocket) {
    const playerId = this.getPlayerId(ws);
    if (!playerId || !this.engine) return;
    this.engine.markDisconnected(playerId);
    await this.persist(this.engine);
    this.broadcastViews(this.engine);
  }
}
