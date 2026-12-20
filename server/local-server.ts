/**
 * Zero-dependency local development HTTP + RFC 6455 WebSocket server
 * wrapping the exact same authoritative `RoomEngine` used by Cloudflare DO.
 *
 *   node --experimental-strip-types server/local-server.ts
 *
 * Note: For local development & automated emulator testing only.
 * For production internet hosting, deploy `server/src/worker.ts` with Wrangler.
 */
import crypto from 'node:crypto';
import http from 'node:http';
import type { Socket } from 'node:net';

import { BUILT_IN_CATEGORIES, WORD_BANK } from '../src/data/words';
import { en } from '../src/localization/en';
import type { WordSource } from '../src/game/types';
import {
  type ClientCommand,
  isValidRoomCode,
  type ServerMessage,
} from '../src/online/protocol';
import { defaultCryptoProvider, generateRoomCode, RoomEngine } from '../src/online/roomEngine';

const PORT = Number(process.env.PORT || 8787);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_FRAME = 64 * 1024;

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

const rooms = new Map<string, RoomEngine>();
const roomSockets = new Map<string, Map<Socket, string>>();

function encodeWsFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  if (len < 126) {
    const header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
    return Buffer.concat([header, payload]);
  }
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payload]);
}

function sendWs(sock: Socket, msg: ServerMessage) {
  if (sock.destroyed) return;
  try {
    sock.write(encodeWsFrame(JSON.stringify(msg)));
  } catch {
    // closed
  }
}

function broadcastRoom(code: string) {
  const engine = rooms.get(code);
  const sockets = roomSockets.get(code);
  if (!engine || !sockets) return;
  for (const [sock, pid] of sockets.entries()) {
    const view = engine.projectClientView(pid);
    if (view) sendWs(sock, { type: 'STATE', view });
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
      if (body.length > 65536) req.destroy();
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

function json(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    json(res, 204, {});
    return;
  }
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  if (url.pathname === '/api/health') {
    json(res, 200, { ok: true, service: 'imposter-party-local', rooms: rooms.size });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    const raw = await readBody(req);
    let displayName = '';
    try {
      displayName = String((JSON.parse(raw) as { displayName?: string }).displayName ?? '');
    } catch {
      // invalid json
    }
    const cryptoProv = defaultCryptoProvider();
    let code = generateRoomCode(cryptoProv);
    while (rooms.has(code)) code = generateRoomCode(cryptoProv);
    const engine = new RoomEngine(code, WORD_SOURCE, cryptoProv);
    const created = engine.createMember(displayName);
    if (!created.ok) {
      json(res, 400, created);
      return;
    }
    rooms.set(code, engine);
    roomSockets.set(code, new Map());
    json(res, 200, { ok: true, roomCode: code, playerId: created.playerId, sessionToken: created.sessionToken });
    return;
  }
  const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/join$/i);
  if (req.method === 'POST' && joinMatch) {
    const code = joinMatch[1]!.toUpperCase();
    const engine = rooms.get(code);
    if (!engine || !isValidRoomCode(code)) {
      json(res, 404, { ok: false, message: 'Room not found.' });
      return;
    }
    const raw = await readBody(req);
    let displayName = '';
    try {
      displayName = String((JSON.parse(raw) as { displayName?: string }).displayName ?? '');
    } catch {
      // invalid json
    }
    const joined = engine.createMember(displayName);
    if (!joined.ok) {
      json(res, 400, joined);
      return;
    }
    broadcastRoom(code);
    json(res, 200, { ok: true, roomCode: code, playerId: joined.playerId, sessionToken: joined.sessionToken });
    return;
  }
  json(res, 404, { ok: false, message: 'Not found' });
});

server.on('upgrade', (req, sock) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const code = (url.searchParams.get('room') ?? '').toUpperCase();
  const key = req.headers['sec-websocket-key'];
  if (!isValidRoomCode(code) || !rooms.has(code) || typeof key !== 'string') {
    sock.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  sock.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n'),
  );

  const sockets = roomSockets.get(code)!;
  const engine = rooms.get(code)!;
  let buffer = Buffer.alloc(0);

  const handleText = (text: string) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      sendWs(sock, { type: 'ERROR', code: 'BAD_JSON', message: 'Invalid JSON.' });
      return;
    }
    if (data.type === 'PING') {
      sendWs(sock, { type: 'PONG', ts: Date.now() });
      return;
    }
    if (data.type === 'AUTH') {
      const pid = engine.authenticateToken(String(data.sessionToken ?? ''));
      if (!pid) {
        sendWs(sock, { type: 'ERROR', code: 'UNAUTHORIZED', message: 'Invalid session token.' });
        sock.destroy();
        return;
      }
      sockets.set(sock, pid);
      broadcastRoom(code);
      return;
    }
    const pid = sockets.get(sock);
    if (!pid) {
      sendWs(sock, { type: 'ERROR', code: 'UNAUTHENTICATED', message: 'Authenticate first.' });
      return;
    }
    const result = engine.handleCommand(pid, data as unknown as ClientCommand);
    if (!result.ok) {
      sendWs(sock, { type: 'ERROR', code: result.code, message: result.message });
      return;
    }
    if (result.kickedPlayerId) {
      for (const [peer, peerId] of sockets.entries()) {
        if (peerId === result.kickedPlayerId) {
          sendWs(peer, { type: 'KICKED', reason: 'Removed by host.' });
          // Send RFC 6455 close frame with code 4002 (Kicked).
          const closeFrame = Buffer.from([0x88, 0x02, (4002 >> 8) & 0xff, 4002 & 0xff]);
          try {
            peer.write(closeFrame);
          } catch {
            // ignore
          }
          sockets.delete(peer);
          try {
            peer.end();
          } catch {
            // ignore
          }
        }
      }
    }
    if (result.chatMessage) {
      const recipients = new Set(engine.getChatRecipients(result.chatMessage.scope));
      for (const [peer, peerId] of sockets.entries()) {
        if (recipients.has(peerId)) sendWs(peer, { type: 'CHAT', message: result.chatMessage });
      }
    }
    if (result.broadcast) broadcastRoom(code);
  };

  sock.on('data', (chunk: Buffer) => {
    if (buffer.length + chunk.length > MAX_WS_FRAME * 2) {
      sock.destroy();
      return;
    }
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const opcode = buffer[0]! & 0x0f;
      const masked = (buffer[1]! & 0x80) !== 0;
      let len = buffer[1]! & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        len = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }
      if (len > MAX_WS_FRAME || !Number.isFinite(len)) {
        sock.destroy();
        return;
      }
      const frameLen = offset + (masked ? 4 : 0) + len;
      if (buffer.length < frameLen) return;
      const mask = masked ? buffer.subarray(offset, offset + 4) : null;
      const start = offset + (masked ? 4 : 0);
      const payload = Buffer.from(buffer.subarray(start, start + len));
      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!;
      }
      buffer = buffer.subarray(frameLen);
      if (opcode === 0x09) {
        const pong = Buffer.alloc(2);
        pong[0] = 0x8a;
        pong[1] = 0;
        sock.write(pong);
        continue;
      }
      if (opcode === 0x08) {
        sock.end();
        return;
      }
      if (opcode === 0x01) handleText(payload.toString('utf8'));
    }
  });

  const onClose = () => {
    const pid = sockets.get(sock);
    sockets.delete(sock);
    if (pid) {
      engine.markDisconnected(pid);
      broadcastRoom(code);
    }
  };
  sock.on('close', onClose);
  sock.on('error', onClose);
});

setInterval(() => {
  const now = Date.now();
  for (const [code, engine] of rooms.entries()) {
    if (engine.isExpired(now)) {
      const sockets = roomSockets.get(code);
      if (sockets) {
        for (const s of sockets.keys()) s.destroy();
      }
      rooms.delete(code);
      roomSockets.delete(code);
      continue;
    }
    if (engine.checkMaintenance(now)) broadcastRoom(code);
  }
}, 15_000).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Imposter Party local online server listening on http://localhost:${PORT}`);
});
