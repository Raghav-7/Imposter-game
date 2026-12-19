# Online Multiplayer Architecture

> **Status:** Authoritative core (`src/online/roomEngine.ts`), protocol (`src/online/protocol.ts`), client (`src/online/client.ts`), screens (`src/app/online/*`, `src/components/ChatSheet.tsx`), Cloudflare Worker (`server/src/worker.ts`), and local dev server (`server/local-server.ts`) implemented. **Not yet deployed to paid cloud infrastructure.**

## Single Shared Engine

Both offline pass-the-phone and online multiplayer run the **exact same pure TypeScript rules** inside `src/game/`:
- `src/online/roomEngine.ts` wraps `createRoundSetup`, `gameReducer`, `resolveVote`, `submitNightAction`, `resolveNight`, and `getSecretView`.
- Zero rule duplication between server and client.

## Backend Options Evaluated

| Option | Fit | Estimated Cost (verify current vendor pricing) | Decision |
| --- | --- | --- | --- |
| **Cloudflare Workers + SQLite Durable Objects (WS Hibernation)** | 1 DO = 1 room, single-threaded serialization, runs `src/game/` directly, global edge | Free tier: 100k req/day, 13k GB-s/day, 5 GB SQLite (hard stop on overage). Paid: **\$5/mo** baseline (20:1 incoming WS billing, free outgoing, zero idle duration billing with Hibernation API) | **Implemented (`server/src/worker.ts`)** |
| **Node.js + Socket.IO on VPS/Fly/Railway** | Good code reuse, more ops | ~\$5–\$15/mo + container/TLS/Redis maintenance | Alternative fallback |
| **Supabase / Firebase RTDB** | Poor standalone fit for hidden-role deduction | Variable usage billing | Rejected |

## Local Development Server

For zero-cost local/emulator testing, `server/local-server.ts` implements HTTP + RFC 6455 WebSocket using Node built-ins only (`node:http`, `node:crypto`), wrapping the exact same `RoomEngine`:

```bash
node --experimental-strip-types server/local-server.ts
```

Android emulator reaches host localhost at `http://10.0.2.2:8787`.

## Room & Synchronization Lifecycle

1. **Create Room:** `POST /api/rooms` → returns `{ roomCode (6-char Crockford Base32), playerId, sessionToken (256-bit hex) }`.
2. **Join Room:** `POST /api/rooms/:code/join` → validates room code, lobby status, player cap (20), duplicate name.
3. **WebSocket:** `GET /ws?room=CODE` → first frame `AUTH { sessionToken }` binds socket to seat and pushes player-specific `ClientView`.
4. **Simultaneous Voting:** Uses unordered `onlineVotes: Record<PlayerId, PlayerId[]>` (NOT sequential offline `voterIndex`). Resolves with CSPRNG seed once all living voters lock in.
5. **Simultaneous Nightfall Actions:** Living players submit night actions in any order; `resolveNight()` runs simultaneously once all living actors lock in.
6. **Reconnection & Host Transfer:** `expo-secure-store` stores `{ roomCode, sessionToken, playerId, serverUrl }`. Reconnecting restores exact seat/role. If host disconnects beyond `HOST_DISCONNECT_GRACE_MS` (45 s) or leaves, host automatically transfers to the longest-connected active member.
7. **Room Expiry:** Idle rooms expire after `ROOM_TTL_MS` (2 hours).

## Real-Time Text Chat Scopes

- `lobby` — visible only in `LOBBY` to all members.
- `meeting` — living players only during an active round.
- `imposters` — **living Imposters ONLY when `impostersSeeTeammates === true` and mode is NOT unaware (`lost`/`questions`)**. Strictly blocked on server otherwise.
- `ghost` — eliminated players only (cannot read `imposters` or post to `meeting`).

## Voice Chat Feasibility Evaluation (Deferred)

Voice chat is intentionally **deferred** (no fake mic buttons added):
- Requires native WebRTC / LiveKit / Agora SDKs (cannot ship via OTA).
- Requires Android `RECORD_AUDIO` + foreground service permissions.
- Managed SFU bandwidth costs ~\$0.0005–\$0.004/participant-minute beyond small free tiers.
- The room/member model stays clean so an optional voice plugin can be added in a future native release if demand warrants it.
