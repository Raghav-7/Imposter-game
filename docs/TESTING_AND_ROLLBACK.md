# Testing & Rollback Guide

## Git Safety & Recovery Points

- **Baseline commit (v1.4.0):** `79d4e2abbf3e68d254d229f253b8ae8a4838cac6`
- **Backup tag (pushed to `origin`):** `backup-v1.4.0-pre-upgrade` → `79d4e2a`
- **Feature branch (pushed to `origin`):** `feat/imposter-party-v2`
- **Current release:** `main`, tag `v2.2.0`. `release-1.4.0` stays at v1.4.0 as the rollback point.

### How to Roll Back

- **Code rollback:** `git checkout release-1.4.0` (or `git checkout backup-v1.4.0-pre-upgrade`)
- **Single-phase revert:** `git revert <commit-sha>` on `feat/imposter-party-v2`
- **Local storage compatibility:** All AsyncStorage keys (`ip.*.v1`) are preserved; `sanitizeConfig` and `validateGameState` safely read v1.4.0 saves, legacy `'blind'` mode configs (migrated to `classic` + hint off), and legacy `'agent'` role saves.
- **Android APK rollback:** Always archive the previously signed APK (`ImposterParty-1.4.0.apk`) externally. Note Android only installs downgrades after uninstalling the newer `versionCode`.

## Automated Test Suites

Run full suite:

```bash
npm run verify
```

Includes:
- `tests/data/wordBank.test.ts` — 1,978 words, 28 categories
- `tests/engine/flow.test.ts`, `setup.test.ts`, `voting.test.ts`, `modes.test.ts`, `persistAndText.test.ts`, `properties.test.ts` (incl. 1,500 random full-game simulations)
- `tests/engine/nightfall.test.ts` — setup, 5-role roster, awareness ON/OFF, friendly fire, multi-target, dedupe, Healer multi-attack block & self/consecutive limits, Jester day vs night, parity win, save round-trip, **200 seeded full Nightfall simulations**
- `tests/online/roomEngine.test.ts` — room codes, chat sanitization, zero-leak projections across all 6 modes, simultaneous unordered voting, Nightfall online + chat isolation + rate limit + ghost restrictions, reconnect & host transfer, idempotent `actionId`
- `tests/state/localization.test.ts` — 100% English → Hindi key parity & non-empty check
- `tests/state/gameStore.test.ts`, `state.test.ts`
- `tests/ui/app.test.tsx`, `modes.test.tsx`, `voting.test.tsx`, `roleCard.test.tsx`, `secretWord.test.tsx`, `hooks.test.tsx`

## Automated Test Results (v2.2.0)

Typecheck and format are clean and **310 tests across 20 suites** pass. Known issue: `lint` reports 2 `react-hooks/refs` errors in `src/app/setup/players.tsx` (drag to reorder), so `npm run verify` stops at lint until they are fixed.

## Automated Test Results (v2.0.0)

`npm run verify` passed:
- `typecheck` (`tsc --noEmit`): 0 errors
- `lint` (`expo lint`): 0 errors
- `format:check` (`prettier`): clean
- `test:ci` (`jest --ci --silent`): **18/18 suites, 291/291 tests passed**

Live 5-client WebSocket E2E (`scripts/qa/online-ws-e2e.js` against `server/dist/server/local-server.js` on `http://localhost:8787`):
- Passed: room create/join, lobby chat sync, private role delivery, zero wire leaks (`setup`/`actions`), Nightfall simultaneous resolution, Healer save, Detective check, civilian blocked from Imposter chat, session-token reconnect.

## Emulator QA

Target AVD: `ip35` (Android 15 / API 35, `emulator-5554`, `D:\ImposterGame\.avd\ip35.avd`, `-gpu swiftshader_indirect`).
**Never target a physical phone during automated emulator tests.**
Screenshots saved to `qa-shots/device/upgrade-v2/` (22 PNGs):
- Verified onboarding, fixed Home layout (`21-home-fixed.png` — footer clear of Android 3-button nav bar), 5-player setup, 3×2 mode grid (6 modes incl. Nightfall), Nightfall RoleCards (`CIVILIAN`, `IMPOSTER`, `HEALER`), Night 1 → Morning Report (`Everyone survived the night!`), Classic RoleCards, background auto-hide, `FLAG_SECURE` blacking out secret card screencaps, Online Entry screen, and airplane-mode cold start.
- Zero `ReactNativeJS:E` or `AndroidRuntime:E` crashes during `scripts/qa/upgrade-v2-emulator.js`.
- **Known release-APK limitation for local dev servers:** Android 15 release builds block cleartext `http://` by default (good security posture for production HTTPS/WSS Cloudflare Workers). `emulator-5554` verified TCP reachability to `10.0.2.2:8787` (`TCP_OK`), and `22-online-cleartext-blocked.png` records the expected cleartext block. Use a deployed `https://` Worker URL, a TLS tunnel, or a debug build (`expo run:android`) for live emulator-to-local-server testing.

## Wi-Fi Demo Phone Status

Authorized demo phone `192.168.1.13:5555` (Redmi Note 5, MIUI) returned `Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]` on install attempts. Unlock the phone, enable **Developer options → Install via USB** (or tap **Allow** on the MIUI prompt), and run:

```powershell
adb -s 192.168.1.13:5555 install -r dist/ImposterParty-2.0.0.apk
```
