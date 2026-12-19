# Imposter Party — Phased Upgrade Implementation Plan

> Companion to [UPGRADE_DISCOVERY_REPORT.md](./UPGRADE_DISCOVERY_REPORT.md) · **Baseline:** commit `79d4e2abbf3e68d254d229f253b8ae8a4838cac6` (`release-1.4.0`)
> **Guiding rule:** Upgrade incrementally on an isolated branch. Do **not** rebuild from scratch. Do **not** add Mr. White. Do **not** reintroduce Blind. Keep offline pass-the-phone 100% playable without internet.

---

## 1. Estimated Implementation Complexity & Dependencies

| Workstream | Complexity | Relative Effort | New Dependencies / Native Changes | Requires New APK? |
| --- | :---: | :---: | --- | :---: |
| **Phase 0: Baseline, Git safety & quality fixes** | Low | Small | None (run `npm install` + `npm run verify`, fix 13 Hindi keys, hide inactive toggles, harden `persist.ts`) | No (OTA-eligible once Phase 1 ships) |
| **Phase 1: OTA foundation + native build baseline** | Low–Med | Small–Med | `expo-updates`, `eas.json`, `app.json` (`runtimeVersion`, `updates`), update `plugins/withOfflineRelease.js` | **Yes (mandatory)** |
| **Phase 2: New mode ("Nightfall") + Healer role (offline)** | Medium | Medium | None — pure TS in `src/game/` + RN screens in `src/screens/game/` | No (can ship via OTA after Phase 1) |
| **Phase 3: Online backend & shared engine contract** | High | Large | Separate `server/` package (Cloudflare Workers + SQLite Durable Objects + WS Hibernation); share `src/game/` | No (server only) |
| **Phase 4: Online multiplayer client UI & reconnect** | High | Large | `expo-secure-store` (for session tokens; optional native build). Built-in RN `WebSocket` (no Socket.IO required). | Yes (if adding `expo-secure-store`) |
| **Phase 5: Online in-room text chat & moderation** | Low–Med | Small–Med | None (rides same WebSocket channel) | No |
| **Phase 6: (Deferred) Voice chat** | Very High | Very Large | WebRTC / LiveKit SDK, `RECORD_AUDIO` + foreground service, paid SFU | **Yes** |

**Recommended critical path:** `Phase 0 → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5` (defer Phase 6 until Online v1 is proven).

---

## 2. Phased Implementation Sequence

### Phase 0 — Baseline Verification, Git Safety & Small Quality Fixes
**Goal:** Establish a verified, green baseline before adding features.

1. **Git safety** (requires user go-ahead to modify branch/tags):
   - Create tag `backup-v1.4.0-pre-upgrade` at `79d4e2a`.
   - Branch `feat/upgrade-v2` off `release-1.4.0`.
   - Confirm offline backup of `credentials/imposter-release.jks` + `credentials/signing.properties`.
2. **Environment & baseline check:**
   - Install dependencies (`npm ci`), run `npm run verify` (`typecheck`, `lint`, `format:check`, `test:ci`), `npx expo-doctor`, and `npm audit`.
   - Record real pass/fail output and exact Jest test count (verify README's 261 claim).
   - Build & optionally sideload current v1.4.0 APK if you want immediate access to `Lost` + `Questions`.
3. **Small audit fixes (low risk, high value):**
   - `src/localization/hi.ts`: Add the **13 missing Hindi keys** for `Lost` and `Questions`, plus add a unit test asserting `Object.keys(hi)` covers all `Object.keys(en)`.
   - `src/app/setup/config.tsx`: Hide `impostersSeeTeammates` when `imposterIsUnaware(config.mode)` (`lost`, `questions`); clarify scope of the home-screen `Imposter hint` toggle.
   - `src/game/engine/persist.ts`: Fix `o.tied` validation (`Array.isArray`), validate uniqueness of `round.alive`, validate `round.eliminations` element shapes, finite `scores` values, and add fuzz tests.
   - `src/screens/game/VotingPhase.tsx`: Align `Abstain` button `accessibilityRole` in multi-pick mode (use `'checkbox'` or separate `'button'`, not `'radio'` next to checkboxes).
   - `src/app/settings.tsx`: Update fallback version string from `'1.0.0'` to current version.
   - `src/utils/logger.ts`: Expand `SECRET_KEYS` regex to include `token|session|password|key|target|heal|kill|chat|code`.

**Exit gate:** `npm run verify` green, `hi.ts` parity test passing, clean diff.

---

### Phase 1 — OTA Updates & Release Connectivity Foundation
**Goal:** Ship a new signed native Android build that can receive future JS/asset OTA updates and open WebSockets for online play.

1. **Decide `INTERNET` permission** (Open Question #1):
   - Recommended: Allow `android.permission.INTERNET` in release builds (remove or gate `plugins/withOfflineRelease.js`), while keeping all other `blockedPermissions` (`RECORD_AUDIO`, storage, media, notifications, overlay, foreground service).
   - Update privacy notice in `src/localization/en.ts` / `hi.ts`, `settings.tsx`, and `README.md` honestly.
2. **Install & configure `expo-updates`:**
   - `npx expo install expo-updates`
   - Create `eas.json` with `development`, `preview`, and `production` channels (note: local APK builds can still use `scripts/build-android.js`!).
   - Update `app.json`:
     - `runtimeVersion: { "policy": "appVersion" }`
     - `updates: { "url": "https://u.expo.dev/<projectId>", "checkAutomatically": "ON_LOAD", "fallbackToCacheTimeout": 0 }`
     - Bump `expo.version` to `1.5.0` (or `2.0.0`), `android.versionCode` to `5`, `ios.buildNumber` to `"5"`.
   - Keep `checkAutomatically: "ON_LOAD"` with `fallbackToCacheTimeout: 0` so **offline launches never block or fail**.
3. **Add `expo-secure-store`** (optional now, recommended in the same native build to avoid another APK rebuild before Phase 4):
   - Only stores online `sessionToken`s when user creates/joins an online room.
4. **Build & verify native APK:**
   - Run `npm run build:android` (same release keystore SHA-256 `ad40f8a8...`).
   - Test on device/emulator:
     - Fresh install + upgrade-over-v1.4.0 preserves players, stats, settings, custom categories.
     - Airplane-mode launch succeeds immediately with zero error dialogs.
     - Test OTA update on `preview` channel only (never publish directly to `production` without staging check).

**Exit gate:** Installed APK receives a harmless `preview`-channel OTA update and launches cleanly in airplane mode.

---

### Phase 2 — New Mode: "Nightfall" (Among Us-Inspired, Offline First)
**Goal:** Add the distinct multi-cycle mode with **Imposter Night Elimination + Healer Protection** (plus optional Detective & Jester), built cleanly inside the existing pure engine so Phase 3 reuses it immediately.

#### Files to Extend / Add
- **`src/game/types.ts`:**
  - Add `'nightfall'` to `GameModeId`.
  - Add `'healer'` to `RoleId` (`team: 'civilians'`, `hunted: false`, `receives: 'none'`).
  - Add `Phase` values: `'NIGHT_INTRO'`, `'NIGHT_TURN'`, `'NIGHT_REPORT'` (all added to `IN_GAME_PHASES`; `NIGHT_TURN` added to `SENSITIVE_PHASES`).
  - Add `NightState` to `RoundState` (nullable, `null` for all existing modes):
    - `cycle: number`
    - `order: PlayerId[]`, `turnIndex: number` (offline pass-the-phone)
    - `imposterTargets: Record<PlayerId, PlayerId>` (imposter → target)
    - `healerTarget: PlayerId | null`
    - `healerSelfUsed: boolean`
    - `detectiveChecks: Record<PlayerId, { targetId: PlayerId; isHunted: boolean }[]>` (if per-night Detective chosen)
    - `lastReport: { cycle: number; eliminated: PlayerId | null; blocked: boolean; role: RoleId | null } | null`
  - Add `healer: boolean` to `config.roles` (default `true` in Nightfall, ignored/disabled in word modes).
  - Add `Nightfall` `ResultReason`: `'imposterParity'` (or reuse `'imposterSurvived'`).
- **`src/game/modes/index.ts`:**
  - Register `nightfall` in `MODES` (`emoji: '🌙'`, `usesModifiers: false`, flag e.g. `hasNightPhase: true`, `usesWords: false`, `minPlayers: 5`).
  - Add `'nightfall'` to `MODE_ORDER` (giving a balanced **3×2 grid** of 6 mode cards in `setup/config.tsx`!).
- **`src/game/roles/index.ts`:**
  - Register `healer` (`team: 'civilians'`, `receives: 'none'`, `hunted: false`, `emoji: '🛡️'`).
- **`src/game/engine/night.ts` (new pure module):**
  - `validateNightAction(round, actorId, targetId)` — rejects dead actors, dead targets, self-kill, teammate-kill (when aware), repeat self-heal, wrong role.
  - `resolveNight(round, config, seed)` — deterministic majority + seeded random tiebreak for multiple imposters; blocks kill if `imposterTarget === healerTarget`; returns `{ eliminated, blocked }`; never leaks who was targeted or healed when blocked.
  - `evaluateNightfallWin(round)` — checks `jesterVotedOut` (Day vote only), `allCaught` (`huntedAlive === 0`), and `imposterParity` (`huntedAlive >= alive - huntedAlive`).
- **`src/game/engine/setup.ts`, `validation.ts`, `stateMachine.ts`, `reducer.ts`, `persist.ts`, `config.ts`, `secrets.ts`:**
  - Assign `healer` in `nightfall` (respect `minPlayers: 5` and `maxImposters` parity rule!).
  - Skip word picking when `!MODES[mode].usesWords` (no category/difficulty required in Nightfall setup UI).
  - Wire actions: `START_NIGHT`, `SUBMIT_NIGHT_ACTION`, `RESOLVE_NIGHT`, `ACK_NIGHT_REPORT`.
  - Keep **all 5 existing modes** completely unchanged (zero regression risk).
  - Update `persist.ts` `sanitizeConfig` and `validateGameState` with safe defaults (`night: null` for older saves).
- **UI screens (`src/screens/game/` + `src/app/`):**
  - `NightPhase.tsx` — Pass-the-phone gate → identical-timing action screen per player (Imposter picks target, Healer picks player to protect, Detective checks suspect if upgraded, Civilian/Jester sees simple "Keep watch" tap so turn timing never leaks roles!).
  - `NightReportPhase.tsx` — Dramatic morning reveal ("X was eliminated" or "Everyone survived the night").
  - `src/app/setup/config.tsx` — Hide category/difficulty/imposter-hint/final-guess for Nightfall; show Nightfall min-players notice when `< 5`; keep 3×2 mode grid clean.
  - `src/app/rules.tsx`, `src/localization/en.ts` & `hi.ts` — Complete rules & bilingual strings.
- **Tests (`tests/engine/nightfall.test.ts` & `tests/ui/nightfall.test.tsx`):**
  - Kill target validation (no self-kill, no dead target, no dead actor).
  - Multi-imposter agreement, disagreement, and seeded random tiebreak (no seating bias).
  - Healer protection blocks kill without leaking target/healer; self-heal once-per-game enforcement; dead healer cannot protect.
  - Jester voted out (wins) vs. killed at night (does **not** trigger Jester win).
  - Parity win immediately after night elimination vs. after day vote.
  - Dead player excluded from `voters`, `NIGHT_TURN`, and `alive`.
  - Fast-check simulation (e.g., 1,000 random Nightfall games) verifying termination, no deadlocks, no secret leakage.
  - Property regression test confirming all 5 existing modes still pass.

**Exit gate:** All Nightfall + existing mode tests pass; playable end-to-end offline in `npm run web` and on device.

---

### Phase 3 — Authoritative Online Multiplayer Backend (`server/`)
**Goal:** Build the minimal, secure, server-authoritative room backend reusing `src/game/`.

1. **Workspace layout (keep existing app root intact):**
   - Extract or symlink/alias `src/game/` (zero React/I/O) and `src/data/` word/question banks so both the Expo app and `server/` import the **exact same TypeScript modules** (no duplicated rules!).
   - `server/` — Cloudflare Worker + SQLite-backed Durable Object (`GameRoomDO`) using the **WebSocket Hibernation API**.
   - Define a clean transport protocol module `src/online/protocol.ts` (typed Zod or runtime-validated JSON messages, versioned `protocolVersion: 1`).
2. **Core room engine (`GameRoomDO`):**
   - `POST /api/rooms` — Create room (rate-limited per IP); returns `{ roomCode, sessionToken, playerId }`.
   - `GET /ws?room=CODE` — Upgrade to WebSocket; authenticate via first `AUTH { sessionToken }` or `JOIN { displayName }`.
   - **Room lifecycle:** `LOBBY` → `IN_GAME` (any of the 6 modes!) → `ROUND_RESULT` / `SCOREBOARD` → next round or back to `LOBBY` → auto-expire after 2 h idle.
   - **Host controls:** Update `GameConfig`, kick player, start/end round, transfer host; **automatic host transfer** if host disconnects past grace timer (e.g., 45 s) or leaves.
   - **Simultaneous online phases:**
     - Secret role reveal: Every player sees only their own `SecretView` simultaneously (no pass-the-phone wait!).
     - Online `VOTING`: All alive players submit ballots simultaneously before deadline (auto-abstain on timeout if allowed, or server-side disconnect handling so 1 dropped phone never freezes the room!).
     - Online `NIGHT_PHASE`: All alive night-role actors submit secretly in parallel; resolves the moment all living actors submit or timer expires.
   - **Per-player projection (`projectClientView(state, playerId)`):**
     - **Never** transmits `RoundSetup`, other players' `roles`, `altWord`, unrevealed votes, night targets, or healer picks.
     - Automated security test suite asserting serialized payloads for every role at every phase contain **zero** forbidden strings/fields from other players.
   - **Idempotency & anti-abuse:** Track monotonic `actionSeq` / `actionId`, validate every message schema strictly, reject dead players, rate-limit joins/actions/pings.

**Exit gate:** Automated server tests covering room creation, join, code collision, reconnect with token, host transfer, simultaneous votes, night resolution, **zero-leak projection tests across all 6 modes**, and rate limits. Deploy only with explicit user approval.

---

### Phase 4 — Online Multiplayer Client UI & Sync
**Goal:** Add Online Multiplayer cleanly alongside offline play without disturbing the offline experience.

1. **New routes (`src/app/online/`):**
   - `/online` — Create Room / Join Room (6-char room code input + invite link deep link `imposterparty://online/join?code=XXXXXX`).
   - `/online/lobby` — Room code share button, player list with connection/ready badges, host-only config drawer (reuses existing mode/role/topic controls!), Start button.
   - `/online/game` — Reuses existing `RoleCard`, `SecretWord`, `WordsCard`, `VoteResultPhase` tally bars, `NightReportPhase`, etc. driven by server-pushed `ClientView` snapshots instead of local `gameStore`.
2. **Home screen (`src/app/index.tsx`):**
   - Add **Online Multiplayer** button cleanly alongside **Play (Pass the phone)** and **Quick Play**. Label offline vs. online unambiguously.
3. **Resilience (`src/online/client.ts`):**
   - Auto-reconnect with exponential backoff + jitter on flaky mobile networks.
   - Store `{ roomCode, sessionToken, displayName }` in `expo-secure-store` (or memory fallback on web) so backgrounding or brief app kills rejoin seamlessly.
   - Clear UI banners for "Reconnecting…", "Player disconnected", and "Host changed".
   - If the device is offline when tapping Online Multiplayer, show a friendly offline message without affecting offline play.
4. **Tests:** Mock WebSocket transport tests verifying reconnect, host transfer UI, simultaneous ballot lock-in, and zero interference with offline `gameStore`.

**Exit gate:** End-to-end multi-client test playing all 6 modes online (including mid-round disconnect/reconnect and host departure) plus full airplane-mode offline regression pass.

---

### Phase 5 — In-Room Text Chat & Moderation
**Goal:** Lightweight, safe, ephemeral text chat inside online rooms.

1. **Server (`GameRoomDO`):**
   - Channels: `lobby` / `public` (alive players in discussion/voting), optional `imposters` (night coordination when `impostersSeeTeammates` is on), and `ghost` (eliminated players only — never visible to alive players!).
   - Validation: max 200 chars, strip control chars, trim, rate limit (5 msgs / 5 s per player), dedupe rapid repeats.
   - Moderation: Host kick; server does not persist chat after room closes.
2. **Client:**
   - Collapsible chat drawer/sheet with unread badge (keeps gameplay UI uncluttered on small screens).
   - Client-side **Mute player** toggle.
   - Zero fake voice buttons or placeholders.

**Exit gate:** Chat rate-limit, channel isolation (ghost/imposter never leak to civilians), and length/sanitization tests passing.

---

### Phase 6 — (Future / Optional) Voice Chat
- Only revisit **after** Phases 1–5 are stable and real demand exists.
- Evaluate LiveKit Cloud / Cloudflare Realtime SFU costs & free tiers at that time.
- Ship as a new native build with explicit opt-in microphone permission (`RECORD_AUDIO`) and clear privacy notice.

---

## 3. Verification & Release Checklist (Per Phase)

Before merging any phase into `release-*` / `main`:
- [ ] `npm run typecheck` passes (strict + `noUncheckedIndexedAccess`)
- [ ] `npm run lint` passes (0 errors)
- [ ] `npm run format:check` passes
- [ ] `npm run test:ci` passes (all existing + new suites)
- [ ] `npm run validate:words` passes
- [ ] Manual airplane-mode offline smoke test (Quick Play + Full Game + Nightfall)
- [ ] No secrets, tokens, or `RoundSetup` logged or exposed in diffs / client payloads
- [ ] For native builds: bump `version`, `versionCode`, `buildNumber`, confirm same release keystore SHA-256
- [ ] For OTA updates: test on `preview` channel before `production`

---

## 4. Key Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | :---: | --- |
| Online secret leakage via state broadcasts | Critical | Dedicated `projectClientView(state, playerId)` allowlist function + automated leak tests per mode & role |
| Removing `withOfflineRelease.js` violates user trust | High | Transparent privacy messaging; offline mode strictly zero-network; never add tracking/ads |
| Free-tier quota hit on Cloudflare DO or EAS Update | Medium | Hard quota alerts; self-hosted Expo Updates / Node WS fallback kept viable via clean abstractions |
| Regression in existing 5 modes or voting | High | Pure engine tests + 1,500 random simulations stay green at every phase; `night: null` on all existing modes |
| Stale APK confusion on user phones | Medium | Phase 1 adds OTA + Settings displays build/channel info (`v1.5.0 · channel`) |
| Disconnected player freezes online round | High | Server-side phase deadlines + auto-abstain / auto-skip + automatic host transfer |
