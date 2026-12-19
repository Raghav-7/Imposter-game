# Testing & Rollback Guide

## Git Safety & Recovery Points

- **Baseline commit (v1.4.0):** `79d4e2abbf3e68d254d229f253b8ae8a4838cac6`
- **Backup tag (pushed to `origin`):** `backup-v1.4.0-pre-upgrade` → `79d4e2a`
- **Feature branch (pushed to `origin`):** `feat/imposter-party-v2`
- `main` and `release-1.4.0` remain **completely untouched**.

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

## Emulator QA

Target AVD: `ip35` (Android 15 / API 35, `D:\ImposterGame\.avd\ip35.avd`).
**Never target a physical phone during automated emulator tests.**
Screenshots saved to `qa-shots/device/upgrade-v2/`.
