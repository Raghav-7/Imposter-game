/**
 * Cloudflare Workers + SQLite-backed Durable Object wrapper around the shared
 * pure `RoomEngine` (`src/online/roomEngine.ts`).
 *
 * Uses the WebSocket Hibernation API so idle rooms accrue zero duration billing.
 * Deploy only when explicitly authorized via `npx wrangler deploy`.
 */
import { BUILT_IN_CATEGORIES, WORD_BANK } from '../../src/data/words';
import type { WordSource } from '../../src/game/types';
import {
  type ClientCommand,
  isValidRoomCode,
  type ServerMessage,
} from '../../src/online/protocol';
import { defaultCryptoProvider, generateRoomCode, RoomEngine } from '../../src/online/roomEngine';

interface Env {
  GAME_ROOMS: DurableObjectNamespace;
}

const WORD_SOURCE: WordSource = {
  categories: BUILT_IN_CATEGORIES.map((c) => ({
    id: c.id,
    name: c.id,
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
  private socketPlayer = new WeakMap<WebSocket, string>();
  private state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  private getEngine(code: string): RoomEngine {
    if (!this.engine) this.engine = new RoomEngine(code, WORD_SOURCE, defaultCryptoProvider());
    return this.engine;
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
      const playerId = this.socketPlayer.get(ws);
      if (!playerId) continue;
      const view = engine.projectClientView(playerId);
      if (view) this.send(ws, { type: 'STATE', view });
    }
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

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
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
      this.socketPlayer.set(ws, playerId);
      const view = engine.projectClientView(playerId);
      if (view) this.send(ws, { type: 'STATE', view });
      this.broadcastViews(engine);
      return;
    }

    const playerId = this.socketPlayer.get(ws);
    if (!playerId) {
      this.send(ws, { type: 'ERROR', code: 'UNAUTHENTICATED', message: 'Authenticate first.' });
      return;
    }

    const res = engine.handleCommand(playerId, data as unknown as ClientCommand);
    if (!res.ok) {
      this.send(ws, { type: 'ERROR', code: res.code, message: res.message });
      return;
    }
    if (res.chatMessage) {
      const recipients = new Set(engine.getChatRecipients(res.chatMessage.scope));
      for (const peer of this.state.getWebSockets()) {
        const pid = this.socketPlayer.get(peer);
        if (pid && recipients.has(pid)) this.send(peer, { type: 'CHAT', message: res.chatMessage });
      }
    }
    if (res.broadcast) this.broadcastViews(engine);
  }

  webSocketClose(ws: WebSocket) {
    const playerId = this.socketPlayer.get(ws);
    if (!playerId || !this.engine) return;
    this.engine.markDisconnected(playerId);
    this.broadcastViews(this.engine);
  }
}
