# Online Multiplayer Security & Privacy Model

## Zero-Leak Per-Player Projection (`projectClientView`)

The server **never** broadcasts `RoundSetup`, full `RoundState`, raw `roles`, `altWord`, unrevealed votes, night targets, or healer picks. Every WebSocket message sends a strictly allowlisted `ClientView` generated individually for that socket's authenticated `playerId`:

- **Classic / Chaos:** Imposters receive `word: null`, Civilians never see `"imposter"` identities.
- **Lost / Questions / unaware Undercover:** `self.role` is forced to `secret.shownRole` (`'civilian'`), `canUseImposterChat` is forced to `false` (caught and fixed by automated leak test in `tests/online/roomEngine.test.ts`!).
- **Voting:** `voteStatus.lastVote` is `null` until all living voters submit; even after reveal, individual `votes` ballots are cleared (`votes: {}`) so ballots stay secret.
- **Nightfall:** Private `night.actions` are never serialized to clients. `lastOutcome` is revealed only in `NIGHT_REPORT`, omitting target/healer identity when an attack is blocked.
- **Final Guess:** `guessStatus.choices` is sent **only** to `pendingGuesserId`.

## Authentication, Tokens & Anti-Abuse

- **Room codes:** 6-char Crockford Base32 (`ABCDEFGHJKMNPQRSTVWXYZ23456789`, ~10⁹ combinations, no ambiguous `0/O/1/I/L`), generated strictly from CSPRNG (`crypto.getRandomValues`, **no `Math.random()` fallback**).
- **Session tokens:** 256-bit (32-byte) CSPRNG hex token bound to one player seat, persisted via `expo-secure-store` on native devices.
- **Replay / duplicate protection:** `actionId` deduplication (bounded 500-entry set per room), duplicate vote rejection, duplicate night-action rejection, dead-player rejection.
- **Host authorization:** `UPDATE_CONFIG`, `START_GAME`, `KICK_PLAYER`, `MUTE_PLAYER`, `TRANSFER_HOST`, phase advances all check `playerId === this.hostId` on the server.
- **Chat safety:** Max 200 chars, ASCII control characters stripped, token-bucket rate limit (**5 messages / 5 s**), rapid duplicate suppression (2 s), host mute, local mute, strict channel isolation (`ghost`, `imposters`, `meeting`, `lobby`).
- **Logger redaction (`src/utils/logger.ts`):** Redacts `/word|role|secret|setup|guess|intel|alt|state|round|token|session|password|key|target|heal|kill|chat|code/i`.

## Offline Privacy Preservation

- Offline games make **zero** network calls to the game server, analytics, ads, or chat.
- `android.blockedPermissions` continues to strip `RECORD_AUDIO`, storage, media, notifications, overlay, and foreground services.
- `INTERNET` permission is enabled in v2.0.0 release builds **solely** for Online Multiplayer and optional best-effort OTA update checks (`ON_LOAD`, `fallbackToCacheTimeout: 0`). Privacy copy in `Settings` and `en.ts`/`hi.ts` discloses this transparently.
