# Imposter Party — Upgrade Discovery & Audit Report

> **Audit date:** 2026-12-19 · **Scope:** Read-only audit of `imposter-party/` at commit `79d4e2abbf3e68d254d229f253b8ae8a4838cac6` (`release-1.4.0`)
> **Constraint:** No source code, dependencies, configs, or Git history were modified. No credential files (`.jks`, `signing.properties`) were opened or read. No Mr. White role is proposed.

---

## Executive Summary

**Imposter Party** is an unusually clean, well-architected Expo / React Native app built around a **pure, deterministic TypeScript game engine** (`src/game/`) wrapped by thin Expo Router screens (`src/app/`, `src/screens/game/`). That design makes it an ideal base for both the **Among Us-inspired social deduction mode** and **server-authoritative online multiplayer** without rebuilding from scratch.

Key audit findings:
1. **Why you see 4 modes instead of 5:** In HEAD (`79d4e2a`, **v1.4.0**), all **5 modes** (`classic`, `undercover`, `lost`, `questions`, `chaos`) are registered in `src/game/modes/index.ts` and rendered in `src/app/setup/config.tsx`. Every commit prior to `79d4e2a` (`5e319b7` through `0544912`) had **4 modes** (`classic`, `undercover`, `blind`, `chaos`), corroborated by the stale screenshot `qa-shots/simple/04-config.png` (dated Oct 4, 2026). Because the app has **no OTA updates** and `dist/` does not currently contain a built APK, the most likely explanation is that the phone is still running a **pre-1.4.0 APK** (with `Classic`, `Undercover`, `Blind`, `Chaos`).
2. **OTA updates are NOT possible on the current APK:** `expo-updates` is not installed, `eas.json` does not exist, `app.json` has no `runtimeVersion`/`updates.url`, `AndroidManifest.xml` has `expo.modules.updates.ENABLED=false`, and `plugins/withOfflineRelease.js` **removes `android.permission.INTERNET`** from release builds. A new native Android build is mandatory before either OTA updates or online multiplayer can work.
3. **Strong engine & security baseline for offline play:** Pure reducer, CSPRNG-seeded sfc32 PRNG, `FLAG_SECURE`, background auto-hide, anti-double-tap arming delays, redacted logger, zero network calls in `src/`, and `allowBackup: false`.
4. **Tests could not be executed locally:** `node_modules/` is not installed inside `imposter-party/`, so `typecheck`, `lint`, `format:check`, and `jest` were **not run** during this read-only audit (static inspection only).
5. **Real gaps found:** 13 missing Hindi translation keys (v1.4.0 `Lost` / `Questions` strings silently fall back to English), a couple of misleading/inactive config toggles (`impostersSeeTeammates` shown in unaware modes), minor `validateGameState` validation gaps in `persist.ts`, and an a11y role mismatch on the multi-pick `Abstain` button.

---

## 1. Actual Project Architecture

### Framework & Toolchain Versions (Verified in `package.json` & `tsconfig.json`)

| Component | Exact Version / Setting |
| --- | --- |
| App version | `1.4.0` (`android.versionCode: 4`, `ios.buildNumber: "4"`) |
| Package ID / Bundle ID | `com.imposterparty.game` (URL scheme: `imposterparty`) |
| Expo SDK | `~57.0.26` |
| React Native | `0.86.3` (New Architecture enabled) |
| React / React DOM | `19.2.3` |
| Navigation | `expo-router ~57.0.24` (`main: "expo-router/entry"`, `experiments.typedRoutes: false`) |
| TypeScript | `~6.0.3` (`strict: true`, `noUncheckedIndexedAccess: true`, `noFallthroughCasesInSwitch: true`) |
| Testing | `jest ^29.7.0`, `jest-expo ^57.0.5`, `@testing-library/react-native ^14.0.1`, `fast-check ^4.10.2` |
| Lint / Format | `eslint ^9.39.5` + `eslint-config-expo ^57.0.2`, `prettier ^3.9.9` |
| Node (local env) | `v24.11.0`, `npm 11.12.1` |

### Key Dependencies & Native Modules (`package.json`)

- **UI / layout:** `@expo/vector-icons ^15.0.2`, `expo-font ~57.0.4` (bundled `Bricolage-ExtraBold.ttf` & `Bricolage-SemiBold.ttf`), `expo-linear-gradient ~57.0.2`, `expo-navigation-bar ~57.0.3`, `expo-splash-screen ~57.0.9`, `expo-status-bar ~57.0.1`, `expo-system-ui ~57.0.4`, `react-native-safe-area-context ~5.7.0`, `react-native-screens ~4.26.0`, `react-native-web ^0.21.2`
- **Platform APIs:** `@react-native-async-storage/async-storage 2.2.0`, `expo-asset ~57.0.18`, `expo-audio ~57.0.5` (mic/recording explicitly disabled), `expo-clipboard ~57.0.2`, `expo-constants ~57.0.20`, `expo-crypto ~57.0.3`, `expo-haptics ~57.0.3`, `expo-keep-awake ~57.0.2`, `expo-linking ~57.0.11`, `expo-localization ~57.0.2`, `expo-screen-capture ~57.0.3`
- **Build tooling:** `expo-build-properties ~57.0.22` (release minify + resource shrink on; ABIs `arm64-v8a`, `armeabi-v7a`, `x86_64`)
- **Missing for planned upgrades:** `expo-updates` (OTA), WebSocket client (RN ships built-in `WebSocket`, no native module needed for raw WS), optional `expo-secure-store` (for online session tokens — currently absent).

### Entry Points, Navigation, State & Persistence

- **Root entry:** `src/app/_layout.tsx` hydrates all 6 persistent stores (`settingsStore`, `rosterStore`, `configStore`, `customCategoriesStore`, `statsStore`, `recentWordsStore`), loads Bricolage fonts, registers `AppState` listener (`APP_BACKGROUNDED` + `setAppActive` + `dismissOverlays`), attaches storage-failure toast listener, hides splash screen, and renders `<Stack>` + `<OverlayHost />`.
- **Routes (`src/app/`):**
  - `/` (`index.tsx`) — Home screen (`PLAY`, `Quick Play`, `Imposter hint` toggle, Resume banner, 4 nav tiles: Rules, Categories, Stats, Settings)
  - `/onboarding` — 4-slide tutorial
  - `/setup/players` — Roster editor (3–20 players, reorder, shuffle, quick-add)
  - `/setup/config` — Game settings (mode picker, imposter count, category summary, difficulty, timers, voting switch + collapsible options, special roles, collapsible advanced/scoring)
  - `/setup/category` — Multi-topic checkbox picker (`random` / `mixed` + presets + custom categories)
  - `/game` — **Single route** hosting the entire in-game state machine (`src/screens/game/*`); phases are not URLs, preventing history-based secret peeking
  - `/categories` & `/categories/[id]` — Custom category manager & editor, import/export
  - `/rules`, `/stats`, `/settings`, `+not-found.tsx`
- **State management:** Lightweight, zero-dependency external stores using React's `useSyncExternalStore`:
  - `src/state/gameStore.ts` — Holds active `GameState`, generates CSPRNG seeds (`src/game/engine/seed.ts`), calls pure `gameReducer`, triggers `rememberWord` and idempotent `recordRound`, persists active game via serialized `saveChain`.
  - `src/state/persistentStore.ts` / `appData.ts` / `settings.ts` / `stats.ts` — Persisted in `AsyncStorage` (`src/storage/storage.ts`) with field-by-field sanitizers.
- **Storage keys (`src/storage/storage.ts`):** `ip.settings.v1`, `ip.roster.v1`, `ip.config.v1`, `ip.customCategories.v1`, `ip.stats.v1`, `ip.recentWords.v1`, `ip.activeGame.v1` (XOR-masked + base64), `ip.saveKey.v1`.
- **Word & question databases:** **1,978 words** across **28 built-in categories** in `src/data/words/categories/*.ts` + **114 question pairs** across 7 kinds in `src/data/questions.ts` (both verified statically and match README).
- **Android build config:** `scripts/build-android.js` runs `expo prebuild --platform android --clean --no-install`, configures `local.properties` (auto-detects `../.tools/cmake` on Windows to avoid Ninja long-path issues), loads signing vars from git-ignored `credentials/signing.properties` via `plugins/withReleaseSigning.js`, strips `INTERNET` permission in release builds via `plugins/withOfflineRelease.js`, runs Gradle release build, and verifies APK versionCode/versionName + signer SHA-256.
- **Environment variables & backend integrations:** **None.** No `.env*` files exist in `imposter-party/`, no backend code, no analytics, no ads, and zero network calls (`fetch`/`XMLHttpRequest`/`WebSocket`/`axios`) anywhere in `src/`.

### Plain-Language Architecture Summary

Everything that decides *what happens in a game* lives inside `src/game/` with **zero React, zero AsyncStorage, zero `Math.random()`**. UI screens only read state and dispatch actions like `CAST_VOTE` or `START_GUESS`. Every action that needs randomness receives a 128-bit `Seed` from `gameStore.ts`. **This separation is a major strategic advantage:** the exact same `src/game/` package can run locally in offline mode *and* inside an authoritative multiplayer server.

---

## 2. Game Mode Inventory & Documentation / UI Discrepancy

### Complete Comparison Matrix

| Mode | In HEAD Source (`src/game/modes/index.ts`) | Selectable in HEAD UI (`setup/config.tsx`) | Documented in README (v1.4.0) | In Pre-1.4.0 Commits (`5e319b7`–`0544912`) & `qa-shots/simple/04-config.png` | Status |
| --- | :---: | :---: | :---: | :---: | --- |
| `classic` | Yes | Yes | Yes | Yes | Active |
| `undercover` | Yes | Yes | Yes | Yes | Active |
| `lost` | Yes | Yes | Yes | **No** | Added in v1.4.0 (`79d4e2a`) |
| `questions` | Yes | Yes | Yes | **No** | Added in v1.4.0 (`79d4e2a`) |
| `chaos` | Yes | Yes | Yes | Yes | Active |
| `blind` | Migrated only (`sanitizeConfig`) | **No** | Removed in 1.4.0 | Yes | Removed in v1.4.0 (`79d4e2a`) |

### Exact Explanation of the 4-Mode vs. 5-Mode Mismatch

- **Verified in source:** `MODE_ORDER` in `src/game/modes/index.ts` (line 70) is `['classic', 'undercover', 'lost', 'questions', 'chaos']` — **5 modes**. `src/app/setup/config.tsx` (lines 125–158) renders every item in `MODE_ORDER` in a 2-column wrapping grid (`flexBasis: '47%', flexGrow: 1`), so v1.4.0 renders 2 cards on row 1, 2 on row 2, and 1 full-width card (`Chaos`) on row 3.
- **Verified in Git history:** Across `5e319b7`, `95bce23`, `b7f08a5`, `52ae62d`, and `0544912`, `MODE_ORDER` was `['classic', 'undercover', 'blind', 'chaos']` — **4 modes**.
- **Verified in local artifacts:** `qa-shots/simple/04-config.png` (captured Oct 4, 2026) shows exactly those 4 modes (`Classic`, `Undercover`, `Blind`, `Chaos`). `qa-shots/simple/02-home.png` also predates commit `b7f08a5` (no home-screen Imposter hint toggle). `imposter-party/dist/` does not currently exist locally.
- **Conclusion (fact vs. inference):** We cannot inspect the APK installed on your phone directly, so we cannot prove with 100% certainty which commit built it. However, because `79d4e2a` (v1.4.0) was built locally without OTA delivery, your installed phone app is **almost certainly a pre-1.4.0 build (4 modes: Classic, Undercover, Blind, Chaos)**. Blind should **not** be reintroduced; `Classic` with `imposterHint: false` (now the default) is functionally identical, and `sanitizeConfig()` already migrates saved `'blind'` configs cleanly.

### Per-Mode Rules, Representation & Compatibility

| Mode | `huntedRole` | `oddContent` | `imposterSeesCategory` | `usesModifiers` | Voting & Scoring Compatible? | Dedicated Tests |
| --- | --- | --- | --- | --- | --- | --- |
| **Classic** | `imposter` | `none` | Yes (if `imposterHint` on) | No | Yes | Well tested (`flow.test.ts`, `setup.test.ts`, `properties.test.ts`, `app.test.tsx`) |
| **Undercover** | `undercover` | `related` | No | No | Yes | Tested (`flow.test.ts`, `setup.test.ts`, `properties.test.ts`) |
| **Lost** | `imposter` | `otherTopic` | No (always unaware card) | No | Yes | Tested (`modes.test.ts`, `ui/modes.test.tsx`, `properties.test.ts`) |
| **Questions** | `imposter` | `question` | No (always unaware card) | No | Yes (final guess forced to `choice`) | Tested (`modes.test.ts`, `ui/modes.test.tsx`, `properties.test.ts`) |
| **Chaos** | `imposter` | `none` (+ optional `twoWords` undercover) | Only if `imposterCategory` rolls AND `imposterHint` on | Yes (1–2 twists) | Yes | Tested in `setup.test.ts` & `properties.test.ts`; **no dedicated UI end-to-end Chaos round test** |

All 5 modes share the same `RoundSetup` / `RoundState` schema and flow cleanly through both `simple` (Words only) and `full` play styles, with `voting` independently toggleable.

---

## 3. Existing Roles & Gameplay Mechanics

Defined in `src/game/roles/index.ts`, assigned in `src/game/engine/setup.ts`, displayed via `src/game/engine/secrets.ts` + `src/screens/game/RoleCard.tsx`:

| Role | Team | Word Received | `hunted` | Intel / Special Mechanics |
| --- | --- | --- | :---: | --- |
| `civilian` | `civilians` | Main word/question | No | Baseline role |
| `detective` | `civilians` | Main word/question | No | Sees 1 random non-hunted player (`!isHunted`, **can include Jester**) |
| `agent` | `civilians` | Main word/question | No | Chaos `secretAgent` modifier only; sees a shuffled pair of `[1 hunted, 1 other civilian-team player]` (excludes Jester) |
| `jester` | `jester` | Main word/question | No | Wins (together with remaining imposters) if voted out; reserves 1 non-hunted slot (`MIN_PLAYERS_FOR_JESTER = 4`) |
| `imposter` | `imposters` | `none` (or `altWord` in `lost`/`questions`) | Yes | Optional category hint (Classic/Chaos + `imposterHint`); sees fellow `imposter`s if `impostersSeeTeammates` and aware |
| `undercover` | `imposters` | `altWord` | Yes | Unaware by default (`shownRole: 'civilian'`); in `undercover` mode with `undercoverAware: true`, sees role & fellow undercovers |

### Interaction Details & Edge Cases Identified

1. **Detective vs. Agent inconsistency on Jester:** `buildIntel()` (`setup.ts:161`) lets the Detective be told the **Jester** is "innocent" (`!isHunted`), whereas the Secret Agent decoy (`setup.ts:168`) strictly checks `isCivilianTeam` (excludes Jester). Not a crash, since Jester is not hunted, but players may find it surprising if a Detective vouches for a Jester who wants to be voted out.
2. **Chaos `twoWords` + `impostersSeeTeammates`:** When `twoWords` adds an `undercover` alongside an `imposter`, `getSecretView()` (`secrets.ts:41`) only matches exact same role (`setup.roles[id] === 'imposter'`). The imposter does not see the undercover decoy, and the undercover is always unaware. Intentional, but worth keeping explicit as more roles are added.
3. **Lost / Questions multi-imposter:** `imposterIsUnaware(mode)` (`secrets.ts:29`) suppresses both role title and `teammateNames` — even if `impostersSeeTeammates` is enabled. Both Lost imposters receive the same `altWord` (`modes.test.ts:86`).
4. **Imposter count limit (`validation.ts:25`):** `maxImposters(n) = max(0, min(3, floor((n - jester - 1) / 2)))`. Guarantees civilians (+ specials) strictly outnumber hunted players.
5. **Victory conditions (`outcome.ts`):** Checked after elimination/all-abstain batch: (a) Jester in batch → `['jester', 'imposters']`; (b) caught hunted player with `finalGuess: true` gets chained guess (correct → `['imposters']`); (c) `huntedRemaining === 0` → `['civilians']`; (d) `eliminationsLeft < huntedRemaining` → `['imposters']`; (e) else continue hunt.
6. **Scoring (`scoring/index.ts`):** Applied once in `FINISH_ROUND`, disabled when `playStyle === 'simple'` (`keepsScore` in `config.ts:40`). Note: `stats.ts` **still records wins/losses** for Words-only games that have `voting: true` (points delta 0), keyed by `normalizeKey(player.name)` — fine for offline pass-the-phone, unsuitable as an identity key for online multiplayer.
7. **Scoring nuance:** `correctVote` awards points to civilian-team voters for every pick targeting a hunted player in `elimination.votes`, even if the vote eliminated a civilian or Jester instead. Deduplicated per `elimination.vote` batch.

---

## 4. Voting System Audit

Inspected across `src/game/voting/index.ts`, `src/game/engine/reducer.ts`, `src/game/engine/outcome.ts`, `src/screens/game/VotingPhase.tsx`, `VoteResultPhase.tsx`, `VoteStart.tsx`, and `EliminationPhase.tsx`.

### What Is Solid
- **Voting on/off** works independently in both `simple` and `full` play styles; `REVEAL_ANSWER` is blocked when voting is on, and `START_VOTING` / `VOTE_OUT_LOUD` are blocked when voting is off.
- **No early results:** `lastVote` stays `null` until `REVEAL_VOTES` succeeds with `allVotesIn === true`. UI shows only progress dots.
- **Anti-tamper guards:** Reducer rejects out-of-turn voters, self-votes, duplicate ballots, wrong pick counts, duplicate targets within one ballot, and double `REVEAL_VOTES`. Rejected actions return the identical state reference.
- **Secret ballot privacy:** `VotingPhase` uses `PassPhoneGate` (900 ms arm delay), unmounts ballot on turn change, clears selection and closes ballot on `AppState` background or hardware back (`usePrivateScreen`), and enables `FLAG_SECURE`.
- **Multi-pick & boundary ties:** Clear winners move into `alreadyOut`; only tied players enter the revote for `revotePicks` remaining slots. Because `tied.length > open` strictly whenever a revote triggers, every candidate still has `>= open` eligible targets even if voting for themselves is forbidden.
- **Guaranteed termination:** A tie during a revote is always resolved randomly among the tied candidates only (never by seating order).
- **All-abstain handling:** Sets `nobodyOut: true` and increments `skippedVotes`, consuming that vote (or unfilled revote places).

### Bugs, Edge Cases & UX Gaps Found

| Severity | Location | Finding |
| --- | --- | --- |
| **Low–Med** | `src/game/engine/persist.ts:171` | When migrating a corrupted 1.0 save, `o.tied = o.needsRevote && isRecord(o.tally) ? (o.tally.leaders as unknown) : []` does not verify `Array.isArray(o.tally.leaders)` — can produce non-array `tied` and crash `VoteResultPhase`. |
| **Low–Med** | `src/game/engine/persist.ts:140–196` | `validateGameState` does not verify uniqueness of `round.alive`, shape of `round.eliminations` items (silently skips non-records on line 177), finite numbers in `scores`, or `history` entry shapes. |
| **Low** | `src/screens/game/VotingPhase.tsx:264–297` | When `allowAbstain` is `true` and `picks > 1`, a voter can only abstain from the **entire** ballot (`[]`), not partially (e.g., pick 1 suspect and abstain on the 2nd). Also the `Abstain` button uses `accessibilityRole="radio"` alongside `checkbox` candidate rows. |
| **Low** | `src/screens/game/VoteResultPhase.tsx:41–43` | Vote counts display bars only for candidates with `> 0` votes and group `0`-vote players into one text line (good for compactness), and ties preserve seating order visually via stable sort — make sure future online mode explicitly clarifies "random tiebreak" vs seating order so it never looks biased. |
| **Low** | `src/game/engine/reducer.ts:251` | Pass-the-phone enforces sequential `voterIndex`. **Online multiplayer must NOT reuse sequential turn-based `voterIndex`** — it needs simultaneous unordered ballot submission with server-side deadline & disconnect handling. |
| **Info** | `src/screens/game/VoteStart.tsx:20` | `useVoteSize(round)` initializes `size` to `max` (all remaining hidden players), which is convenient for groups, though in a 3-imposter game a new player might accidentally overlook that everyone must pick 3 names. |
| **Info** | `src/state/gameStore.ts` + `VotingPhase.tsx` | Local in-progress ballot selections are **not** persisted (intentional privacy measure); if killed mid-vote, votes already locked in survive, and the current voter restarts at their gate. |

---

## 5. Bugs, Risks & Missing Tests

### Test Suite Audit (Static Inspection Only)

- **Could tests be run?** **No.** `imposter-party/node_modules/` does not exist in this workspace, and this is a read-only audit (no `npm install` was run). Therefore `typecheck`, `lint`, `format:check`, and `jest` results are **unverified** — only the static suite structure was audited.
- **README count vs. actual files:** README claims "261 tests across 14 suites". Static inspection confirms **14 test suites**:
  - `tests/data/wordBank.test.ts` (7 `it()` calls)
  - `tests/engine/flow.test.ts` (32)
  - `tests/engine/modes.test.ts` (13, incl. 1 loop over `MODE_ORDER` = +4 dynamic tests)
  - `tests/engine/persistAndText.test.ts` (9)
  - `tests/engine/properties.test.ts` (9, incl. fast-check 400/300 runs, **1,500 random full-game simulations**, 2,000-round χ² test, 70,000-sample RNG test)
  - `tests/engine/setup.test.ts` (37, incl. 1 `it.each` of 7 rows = +6)
  - `tests/engine/voting.test.ts` (38)
  - `tests/state/gameStore.test.ts` (6)
  - `tests/state/state.test.ts` (14)
  - `tests/ui/app.test.tsx` (14)
  - `tests/ui/hooks.test.tsx` (7)
  - `tests/ui/modes.test.tsx` (4)
  - `tests/ui/secretWord.test.tsx` (10, incl. 1 `it.each` of 27 rows = +26)
  - `tests/ui/voting.test.tsx` (13)
  - Base single `it()`/`test()` declarations = **213**; with the `it.each` and `for...of MODE_ORDER` expansions = **~253+** (exact Jest count of 261 requires running Jest after `npm install`, likely another small expansion inside `setup.test.ts` or `persistAndText.test.ts` we didn't expand line-by-line).
- **Reproducibility:** Very good! All engine tests and `properties.test.ts` pass explicit deterministic `seedFromNumber(...)` seeds (`fc.sample(..., { numRuns: 1500, seed: 42 })`).
- **Missing test coverage:**
  1. No **UI end-to-end test** for **Chaos mode** twists (or `twoWords` + `secretAgent` rendered on `RoleCard`/`TwistBanner`).
  2. No **UI test** for **Hindi (`hi`) locale** — would have immediately caught the 13 missing translation keys.
  3. No **test** for **Jester + Imposter** interaction in `Detective` intel or **all-abstain on revote with `alreadyOut`** inside the reducer (tested only at unit level on `resolveVote`).
  4. No **property/fuzz test** for **corrupted/mutated saves** in `validateGameState` (specifically non-array `tally.leaders`, duplicate `alive`, non-object `eliminations`).
  5. No **test** for `config.tsx` hiding/disabling `impostersSeeTeammates` in unaware modes (`lost`, `questions`).

### Missing Hindi Localization Keys (Verified via Script)

`src/localization/en.ts` has **577** keys; `src/localization/hi.ts` has **564** keys. **13 keys are missing in Hindi** (silently falling back to English via `src/localization/index.ts:27`):
- `app.name`
- `clue.answerQuestion`
- `guess.questionQuestions`, `guess.theQuestionWas`
- `win.reason.allCaught.questions`, `win.reason.imposterGuessed.questions`
- `win.imposterWord`, `win.question`, `win.imposterQuestion`
- `rules.lost.title`, `rules.lost.body`, `rules.questions.title`, `rules.questions.body`

---

## 6. UI / UX Findings

> **Note:** Live runtime UI testing was not executed because `node_modules/` is absent and no emulator/device was launched during this read-only audit. Findings are based on source inspection plus the existing `qa-shots/` images (pre-1.4.0).

What works well already:
- Strong cohesive "midnight masquerade" dark & light palettes, crisp Bricolage Grotesque typography, 48 dp touch targets, `maxFontSizeMultiplier` caps, `Screen` keyboard handling for Android 15 edge-to-edge, reduced motion support, and identical-looking role cards across all roles.
- Single topic picker (`setup/category.tsx`) with presets, single `/game` route, and pinned primary footers on small screens.

Genuine UX improvements to consider (without redesigning the visual identity):
1. **Confusing inactive toggles (`src/app/setup/config.tsx:372–376`):** `Imposters know each other` is visible in `Lost` and `Questions` modes, where it has **no effect**. Hide it when `imposterIsUnaware(config.mode)`.
2. **Home-screen `Imposter hint` toggle scope (`src/app/index.tsx:214–223`):** Works cleanly for Quick Play/Classic/Chaos, but gives no hint that it does nothing in `Undercover`, `Lost`, or `Questions`. Consider subtle clarifying text or scoping it clearly.
3. **5-mode grid symmetry (`src/app/setup/config.tsx:449`):** With 5 modes, `Chaos` spans the full width of row 3 (which will naturally become a balanced **3×2 grid of 6 modes** once the new Among Us-inspired mode is added!).
4. **Online multiplayer entry point on Home (`src/app/index.tsx`):** Add a clean secondary button or split `PLAY` / `Online Multiplayer` alongside `Quick Play` so offline pass-the-phone remains zero-friction and unmistakable.
5. **Fallback version string (`src/app/settings.tsx:49`):** `Constants.expoConfig?.version ?? '1.0.0'` should fallback to `'1.4.0'` (or import from config).
6. **Hindi parity:** Translate the 13 missing `Lost` / `Questions` keys before adding strings for the new mode and online lobby.

---

## 7. Online Multiplayer Architecture Recommendation

### Hard Requirement Check
- **Server-authoritative:** Clients never run `createRoundSetup`, never receive `RoundSetup`, never see other players' roles/words/votes/actions before reveal. Each player receives a **per-player projection (`ClientView`)** containing only public state + their own `SecretView` + their own private action state.
- **Offline preserved:** The offline pass-the-phone path remains 100% local, zero network calls, zero login required.
- **Room model:** 3–20 players, short-lived rooms (no accounts required for MVP — anonymous per-device session token + display name), full reconnect + host transfer + all 5 existing modes + new mode.

### Comparison of Realistic Backend Options

| Option | Architecture & Fit with `src/game/` | Hosting & Ops | Cost / Free Tier (verify before provisioning) | Scaling & Reliability | Security & Private Projection | Maintenance |
| --- | --- | --- | --- | --- | --- | --- |
| **A. Cloudflare Workers + Durable Objects (WebSocket Hibernation)** *(Recommended)* | **Best fit.** 1 Durable Object = 1 game room, running the **existing pure TS `src/game/` engine** directly inside the DO. Built-in RN `WebSocket`. | Managed serverless edge; SQLite-backed DO storage persists room state across hibernation/restarts. | Free tier: **100k req/day**, **13k GB-s/day**, **5 GB** SQLite storage (hard stop until 00:00 UTC on overage). Paid: **\$5/mo** baseline (1M req/mo, 400k GB-s/mo, 20:1 incoming WS msg billing, free outgoing msgs; Hibernation API avoids idle duration billing). | Excellent global edge latency (great for India + diaspora). Single-threaded per-room DO eliminates race conditions naturally. | Strong: per-socket attachment + room token; DO never broadcasts raw `RoundSetup`, only per-connection views. | **Low** — zero servers, zero OS patching, zero Redis needed. |
| **B. Self-hosted Node.js + Socket.IO (or `ws`) on Fly.io / Railway / VPS** | Great code reuse (runs `src/game/` directly in Node). Socket.IO adds auto-reconnect & rooms out of the box (extra client dep). | Requires managing a container/VPS, TLS, deploys, health checks, restarts, and Redis if scaling >1 instance. | No reliable permanent free tier. Expect **~\$5–\$15/mo** for a small single-region VM/container + monitoring. | Good up to hundreds of concurrent rooms on 1 instance; multi-region/horizontal scaling needs Redis adapter + sticky sessions. | Full control over auth, rate limits, room lifecycle. | **Medium–High** — server ops, upgrades, DDoS/TLS hygiene. |
| **C. Supabase Realtime / Firebase RTDB** | **Poor fit alone** for hidden-information social deduction. Client-driven DB rules cannot safely run secret role assignment, tiebreak RNG, or simultaneous secret night actions without pairing with Edge Functions / Cloud Functions anyway. | Managed BaaS. | Free tiers exist with project-pausing / connection / bandwidth caps; pay-as-you-go quickly grows for chatty real-time games. | High, but cold starts on Edge/Cloud Functions hurt snappy phase transitions. | Risky if misconfigured — RLS/security rules are much easier to leak secrets through than a single authoritative actor. | Medium — split logic between DB rules and functions. |
| **D. PartyKit (Cloudflare-backed)** | Built on top of Durable Objects; nice DX for rooms. | Managed by PartyKit/Cloudflare. | Similar underlying DO model; verify current PartyKit independent pricing vs deploying DO directly via Wrangler. | Same as DO. | Same as DO. | Low, though adds a wrapper dependency vs direct Cloudflare DO. |

### Recommendation
**Use Option A: Cloudflare Workers + SQLite-backed Durable Objects with the WebSocket Hibernation API** (with a clean transport interface in the app so you can swap to a self-hosted Node `ws` server later if ever needed).
- Reuses `src/game/` directly on the server as a shared workspace package (or shared `packages/engine`).
- **One room = one single-threaded Durable Object** → simultaneous votes and night actions (kill + heal + vote) are serialized deterministically with zero database lock contention or race conditions.
- **No permanent free-tier assumption:** Plan for the **\$5/mo Workers Paid plan** once active beyond hobby testing (and monitor daily quota during free-tier prototyping).
- **Do NOT provision, purchase, or deploy anything** until you approve the blueprint.

### Key Online Protocol Design (Summary)
- **Join / Room code:** 6-character unambiguous Crockford Base32 code (`ABCDEFGHJKMNPQRSTVWXYZ23456789` — excludes `0/O/1/I/L`, ~1 billion combinations), backed by a **server-side room-creation rate limit** and **per-IP failed-join throttling + exponential backoff**.
- **Reconnect & Session token:** Server issues a CSPRNG **256-bit `sessionToken`** per player seat (stored locally on the client, ideally via `expo-secure-store` in a future native build). Reconnecting with `{ roomCode, sessionToken }` restores the exact seat and re-sends that player's private `ClientView`.
- **Host disconnect / departure:** Mark seat `disconnected` with a grace period (e.g., 45–60 s). If the host does not reconnect or explicitly leaves, **automatically transfer host role** to the longest-connected active player.
- **No client trust:** Server accepts only typed intent commands (`JOIN`, `SET_READY`, `UPDATE_CONFIG`, `START_ROUND`, `CAST_VOTE`, `NIGHT_ACTION`, `SUBMIT_GUESS`, `CHAT_MSG`, `LEAVE`) with monotonic `actionId` / `phaseVersion` for idempotency.

---

## 8. Among Us-Inspired Game Mode Design (Original IP)

> **Naming / IP rule:** Do not use copyrighted names, artwork, sounds, or assets from *Among Us* (avoid "Crewmate", "Emergency Meeting", "MedBay", "Eject", etc.). Recommended original working name: **"Nightfall"** (or **"Blackout"** / **"Shadow Hunt"** — see Open Questions).

### Core Concept (Distinct from Classic)
A **multi-cycle social deduction mode** alternating between a **Covert Night phase** (secret targeted actions) and a **Day phase** (morning report → discussion → vote → role reveal → win check). Unlike Classic/Undercover/Lost/Questions, there is **no secret word to guess** (or optional mode variant — see Open Questions); gameplay revolves around **hidden actions, protection, deduction, and survival**.

### Roles & Player-Count Limits

- **Recommended player count:** **5–15 players** (can extend to 20; 3–4 is too small for Kill + Healer + Vote to be balanced).
- **Suggested default role distributions:**
  | Players | Imposters | Healer | Optional Detective | Optional Jester | Civilians |
  | :---: | :---: | :---: | :---: | :---: | :---: |
  | 5–6 | 1 | 1 | 0–1 (recommended off at 5) | 0–1 (at 6+) | 3–4 |
  | 7–9 | 2 | 1 | 1 | 0–1 | 3–5 |
  | 10–12 | 2–3 | 1 | 1 | 1 | 5–7 |
  | 13–15 | 3 | 1–2 (start with 1) | 1 | 1 | 8–10 |
- **No Mr. White** (strictly excluded).
- **New role added to `RoleId`:** `healer` (`team: 'civilians'`, `hunted: false`, `receives: 'none'` or `'main'`, emoji e.g. `🛡️`).

### Night & Day Phase Rules (Deterministic Resolution)

1. **`NIGHT_PHASE` (or `NIGHT_TURN` in offline pass-the-phone):**
   - **Imposters:** Choose 1 living non-imposter player to **eliminate**. **Cannot target themselves** or (when `impostersSeeTeammates` is on) a fellow imposter.
     - *Multiple imposters rule:*
       - **Online:** If imposters disagree on target, resolve deterministically: majority pick wins; tie broken uniformly by CSPRNG seed (server-side) among the chosen targets (or last agreed leader if preferred — recommend majority → seeded random tiebreak). Optional `impostersSeeTeammates: false` lets each act blind (cannot target self; if they accidentally target another imposter, either no-op or friendly-fire blocked — recommend **block self-target only; in blind mode, targeting a teammate fails to eliminate? Or clearly show rule** — see Open Questions).
       - **Offline pass-the-phone:** Either imposters wake individually and submit votes (same deterministic resolution), or one shared turn when `impostersSeeTeammates` is on.
   - **Healer:** Choose 1 living player to **protect** for this cycle.
     - *Self-protect rule:* Recommend allowing self-protect **max once per game** (or not consecutive nights — classic social deduction balance so Healer can't loop-heal themselves forever).
   - **Detective (optional):** Existing mechanic works seamlessly — either keeps passive start-of-round intel (1 innocent player) **OR** upgrades in Nightfall to investigate 1 living player per night (learns `hunted` vs `not hunted`, with Jester appearing `not hunted`). Keep default simple and compatible with existing Detective!
   - **Jester (optional):** Existing mechanic preserved — **wins ONLY if voted out during Day voting**, NOT if eliminated at night by Imposters.
   - **Civilians (and Jester):** In offline pass-the-phone, give them a dummy harmless screen (e.g., "Tap to stay alert") so turn duration/screen taps don't leak who has an active night role!
2. **Deterministic Night Resolution (`resolveNight` pure function):**
   - Collect all valid living-actor actions (discard any action from dead/disconnected players).
   - Compute `imposterTarget` (majority, seeded tiebreak if split).
   - Compute `healedTargets` (Healer's valid target, if Healer is alive).
   - If `imposterTarget` is `null` or `imposterTarget ∈ healedTargets` → **attack blocked** (Morning report: *"Everyone survived the night"* — do **not** reveal who was targeted or who the Healer is!).
   - Otherwise → `imposterTarget` is **eliminated** (Morning report announces who fell; configurable whether their role is revealed immediately or kept hidden until end of round — recommend **role revealed on elimination** to match existing game feel, optional toggle).
   - **Check win condition immediately after night elimination** (if imposters now reach parity `hunted >= nonHunted`, imposters win immediately before discussion!).
3. **`DISCUSSION` → `DAY_VOTING` → `VOTE_RESULT` → `ELIMINATION`:**
   - Reuses the **existing voting system** (`picks = 1`, abstaining allowed/optional to skip voting, revote on tie).
   - **Eliminated players** are strictly excluded from `alive`, `voters`, `clueOrder`, night actions, and (online) live game chat.
   - **Final word guess:** Disabled in Nightfall unless a word variant is enabled (since pure Nightfall has no secret word).
4. **Victory Conditions for Nightfall:**
   - **Jester voted out** (Day vote only) → `['jester', 'imposters']` (preserves existing Jester rule — or solo `['jester']`, confirm in Open Questions!).
   - **All imposters eliminated** → `['civilians']` (`allCaught`).
   - **Imposter parity:** `huntedAlive >= (alive - huntedAlive)` → `['imposters']` (`imposterParity` / `imposterSurvived`).
   - **Never deadlocks:** Dead players can never act; max cycle safety cap or guaranteed win check after every night & day elimination.

---

## 9. Text Chat & Voice Chat Recommendations

### Text Chat (Recommended for Online v1)
- **Scope:** In-room chat inside the lobby and during `DISCUSSION` / `VOTING` (optional mute during `NIGHT_PHASE` so players can't coordinate outside secret channels, plus optional separate **imposter-only night channel** when `impostersSeeTeammates` is on — and a **dead-player spectator ghost chat** so eliminated players can't spoil alive players!).
- **Validation & Safety:**
  - Server-enforced max length (e.g., 200 chars), trim/collapse whitespace, reject control characters.
  - Per-player token-bucket rate limit (e.g., max 5 msgs / 5 s, 1 msg / 700 ms burst guard) + duplicate-spam suppression.
  - Basic client-side + server-side **mute player** toggle, **host kick/ban**, and **hide/report** hook.
  - Messages are **ephemeral in-room only** (not logged persistently, wiped when the room closes).

### Voice Chat (Defer to Phase 6 / Post-v1)
- **Why NOT in Online v1:**
  - Requires **new native WebRTC / LiveKit / Agora SDKs** (cannot be added via OTA), Android `RECORD_AUDIO` + foreground service permissions (directly reversing the app's zero-permission privacy model!), Bluetooth/audio-focus/echo-cancellation edge cases, and iOS/Android background handling.
  - **Cost & bandwidth:** Audio relay via SFU (e.g., LiveKit Cloud, Agora, Cloudflare Realtime SFU) incurs per-participant-minute bandwidth costs (typically free tier up to small monthly minutes, then ~\$0.0005–\$0.004/participant-min). P2P mesh breaks down beyond ~4–5 players in a 10–20 player room.
- **Honest recommendation:** Ship **synchronized online gameplay + text chat first**. Most friend groups playing online already sit on Discord/WhatsApp/FaceTime anyway — do **not** add fake or non-functional voice buttons. Design the room/player state cleanly so a real voice plugin (e.g., LiveKit) can be added as an optional, separate permissioned module in a later release.

---

## 10. OTA Updates Feasibility & Configuration Requirements

### Current State (Verified)

| Check | Current Value | OTA-Ready? |
| --- | --- | :---: |
| `expo-updates` package | **Not installed** in `package.json` | No |
| `eas.json` | **Does not exist** | No |
| `app.json` `runtimeVersion` | **Not configured** | No |
| `app.json` `updates.url` / `extra.eas.projectId` | **Not configured** | No |
| `android/app/src/main/AndroidManifest.xml` | `expo.modules.updates.ENABLED = "false"` | No |
| `plugins/withOfflineRelease.js` | **Strips `android.permission.INTERNET`** in release builds | **Blocker** |

### Can the Currently Installed APK Receive OTA Updates?
**No.** It lacks both the `expo-updates` native module and the Android `INTERNET` permission.

### What Changes Require a New Native Android Build vs. OTA?
- **Can ship via OTA (JS/TS/assets only, once `expo-updates` is installed):** Game rules, word/question banks, UI tweaks, translations, bug fixes, new JS-only screens/modes, online protocol tweaks (without new native APIs).
- **Always require a NEW native APK/AAB build (bump `versionCode` + `runtimeVersion`):** Installing `expo-updates`, adding/removing `INTERNET` permission, `expo-secure-store`, WebRTC/voice SDKs, Expo SDK/RN upgrades, icons/splash/app name/signing changes, AndroidManifest or Gradle plugin edits.

### Requirements, Free-Tier Limits & Privacy Trade-off
- **Accounts & setup:** Free Expo account (`eas init`), `eas.json` with `development`, `preview`, `production` channels, `expo-updates` plugin, `runtimeVersion: { policy: "appVersion" }` (or `"fingerprint"` — `"appVersion"` is simpler and predictable for manual APK builds), and keeping the **exact same release keystore** (`credentials/imposter-release.jks`).
- **Offline safety:** Configure `checkAutomatically: "ON_LOAD"` with `fallbackToCacheTimeout: 0` so offline players **never** hang or fail to launch — the app boots immediately from the embedded bundle and only downloads updates in the background when internet is available.
- **EAS Update pricing/limits (verify current vendor pricing before launch):**
  - **Free tier:** \$0/mo, **1,000 MAUs** (unique installs that download ≥1 OTA update that month; normal offline opens without updates don't count), 100 GiB bandwidth, 20 GiB storage. No automatic overage billing — updates simply stop serving past quota until reset.
  - **Starter:** \$19/mo + usage (3,000 MAUs included).
  - **Production:** \$199/mo + usage (50,000 MAUs included).
- **Self-hosted option:** `expo-updates` supports the open Expo Updates protocol (you can serve signed updates from Cloudflare R2/Workers later if you outgrow 1,000 MAUs without paying \$19–\$199/mo).

---

## 11. Security & Privacy Review

| Area | Current Offline Status | Risk / Action for Upgrade |
| --- | --- | --- |
| **Permissions** | Zero risky permissions in release (`blockedPermissions` strips mic, storage, media, notifications, overlay, foreground service). | Keep `RECORD_AUDIO` etc. blocked until real voice chat exists. **Note:** Adding `INTERNET` for Online/OTA changes the "100% offline / no INTERNET permission" claim — update Play Store data safety, privacy copy, and Settings wording transparently! |
| **Network in offline mode** | Zero network calls in `src/`. | Gate all network clients strictly behind Online Multiplayer / optional update check. Offline games must never contact any server. |
| **Secret words & roles (offline)** | Computed on demand via `getSecretView`, never logged, `FLAG_SECURE` enabled, hidden on background/back. | Preserve unchanged. Ensure new `NIGHT_PHASE` screens are included in `SENSITIVE_PHASES` and wrapped with `usePrivateScreen` + `PassPhoneGate`. |
| **Secret leakage (online)** | N/A yet. | **Critical:** Never serialize `RoundSetup` or full `RoundState` to clients. Send per-socket `ClientView` projections only. Never send Night targets/heals/votes/other roles before reveal. |
| **Logging** | `src/utils/logger.ts` scrubs `/word|role|secret|setup|guess|intel|alt|state|round/i`. | Extend scrub regex to include `token|session|password|key|target|heal|kill|chat|code` before online mode. |
| **Local storage** | `ip.activeGame.v1` XOR-masked with `ip.saveKey.v1` in same `AsyncStorage` (anti-peek obfuscation, not crypto). | Fine for offline party game; **do not** store online `sessionToken` there — use `expo-secure-store` (or Android Keystore) for tokens. |
| **Dependencies** | Clean, minimal Expo 57 set. Audit skipped (`node_modules/` absent). | Run `npm audit` and `npx expo-doctor` immediately after installing dependencies in the feature branch. |
| **Room-code enumeration** | N/A yet. | Use 6-char Crockford Base32 (~10⁹ space) + rate limit join attempts per IP/connection + short room TTL (e.g., 2 h idle expiry). |
| **Replay / duplicate / spoofed actions** | Offline reducer rejects invalid phase/voter/index actions. | Server must authenticate every socket message with `sessionToken`, verify `playerId` ownership, validate `roundId`/`phase`/`cycle`/`actionId` idempotency, and reject dead-player actions. |
| **Chat abuse** | N/A yet. | Max length, whitespace/control-char sanitization, token-bucket rate limit, mute/kick, ephemeral memory-only storage, separate ghost chat for dead players. |
| **CSPRNG quality** | `seed.ts` uses `ExpoCrypto.getRandomValues` XOR `Math.random()` / `Date.now()`. | Good for game RNG; for online room codes and `sessionToken`s, use **pure CSPRNG** (`crypto.getRandomValues` / `node:crypto`) with no `Math.random()` fallback. |

---

## 12. Git Recovery & Rollback Strategy

### Verified Current State (No Changes Made)
- **Repository root:** `d:\ImposterGame\imposter-party`
- **Remote:** `origin` → `https://github.com/Raghav-7/Imposter-game.git`
- **Current branch:** `release-1.4.0` (up to date with `origin/release-1.4.0`)
- **HEAD commit:** `79d4e2abbf3e68d254d229f253b8ae8a4838cac6` (`main`, `origin/main`, `origin/release-1.4.0`, `origin/HEAD` all point here)
- **Working tree:** Clean (`nothing to commit, working tree clean`)
- **Tags:** None exist yet.
- **Secrets tracking check:** `credentials/` is git-ignored (`git ls-files credentials` returned empty). `android/` is git-ignored (`git ls-files android` returned empty).

### Recommended Safe Setup (Before Phase 1 Edits)
1. **Create a permanent backup tag at current HEAD:**
   ```bash
   git tag -a backup-v1.4.0-pre-upgrade 79d4e2a -m "Stable v1.4.0 before major upgrade"
   git push origin backup-v1.4.0-pre-upgrade
   ```
2. **Work on an isolated feature branch:**
   ```bash
   git checkout -b feat/upgrade-v2
   ```
   Keep `main` and `release-1.4.0` untouched until each phase passes verification.
3. **Verify backup of signing keystore outside the repo:** Ensure `credentials/imposter-release.jks` and `signing.properties` are backed up safely offline — losing this key permanently blocks updating existing Android installs.
4. **Rollback plan:**
   - Code rollback: `git checkout release-1.4.0` (or `backup-v1.4.0-pre-upgrade`).
   - Storage rollback: Keep `sanitizeConfig` and `validateGameState` backwards-compatible so v1.4.0 saves load cleanly, and never break existing AsyncStorage key schemas (`ip.*.v1`).
   - APK rollback: Android only installs updates with higher `versionCode`, so keep a signed copy of `ImposterParty-1.4.0.apk` archived before releasing v2.0.

---

## 13. Genuine Questions Requiring Your Decision

1. **Android INTERNET permission & privacy positioning:**
   Adding Online Multiplayer and/or OTA updates **requires** allowing `android.permission.INTERNET` in release builds (modifying/removing `plugins/withOfflineRelease.js`).
   - **Option A (Recommended):** Enable `INTERNET` in release builds, keep offline mode 100% network-free with zero login/ads/tracking, and update the privacy note to *"Offline games never use the internet; internet is only used for Online rooms & optional updates."*
   - **Option B:** Keep two separate build flavors (`offline` with zero `INTERNET`, `online` with `INTERNET`). More build/release overhead.
2. **Name & word-list variant for the Among Us-inspired mode:**
   - **Recommended default:** Working name **"Nightfall"** (original IP), **pure deduction (no secret word)** so it feels genuinely distinct from Classic, 5–15 players, role reveal on elimination.
   - Alternative: Include an optional secret-word variant, or choose another title (e.g., *"Blackout"*, *"Shadow Hunt"*).
3. **Jester victory rule in Nightfall:**
   - **Option A (Recommended, matches existing game):** Voted out during Day → `['jester', 'imposters']` win (not triggered by a night kill).
   - **Option B:** Voted out during Day → solo Jester win `['jester']`.
4. **Multi-imposter behavior in Nightfall when `impostersSeeTeammates` is OFF:**
   - **Option A (Recommended):** Keep `impostersSeeTeammates: true` as default for Nightfall so imposters coordinate their kill target cleanly; if turned OFF, each submits a target blindly (majority → seeded random tiebreak) and self/teammate kills are blocked (no-op).
   - **Option B:** Require `impostersSeeTeammates` to always be ON in Nightfall.
5. **Healer self-protection rule in Nightfall:**
   - **Option A (Recommended):** Healer may protect themselves **at most once per round** (prevents stalemate loops).
   - **Option B:** No self-protection allowed.
   - **Option C:** Unrestricted self-protection.
6. **Detective behavior in Nightfall:**
   - **Option A (Recommended):** Keep existing Detective rule (1 guaranteed innocent player at start) for v1 to reuse existing code cleanly, OR upgrade to **1 investigation per night** (richer Nightfall feel, slightly more code). Recommend **1 per night in Nightfall** while keeping existing passive Detective unchanged in all other modes.
7. **Backend hosting preference for Online Multiplayer:**
   - **Option A (Recommended):** **Cloudflare Workers + Durable Objects** (low ops, free dev tier, \$5/mo paid plan when growing, runs `src/game/` natively).
   - **Option B:** Self-hosted Node.js + WebSocket/Socket.IO on your own VPS/Fly.io/Railway (full control, ~\$5–\$15/mo + ops).
8. **Current installed APK confirmation:**
   - Confirm whether your phone currently shows `Blind` among the 4 modes (which confirms it is pre-1.4.0). If you want v1.4.0 (`Lost` + `Questions`) on your phone right away, you'll need to rebuild from `79d4e2a` (`npm run build:android`).

---

*See [UPGRADE_IMPLEMENTATION_PLAN.md](./UPGRADE_IMPLEMENTATION_PLAN.md) for complexity estimates, dependencies, file-by-file architecture, and the phased execution roadmap.*
