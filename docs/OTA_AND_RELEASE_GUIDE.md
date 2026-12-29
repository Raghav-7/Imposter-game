# OTA Updates & Android Release Guide

## Current Configuration (v2.3.0 / versionCode 8)

- **`expo-updates`** installed and configured in `app.json` plugins.
- **`expo-secure-store`** installed for online session token storage.
- **`eas.json`** defines `development`, `preview` (APK), and `production` (AAB) channels.
- **`app.json`:**
  - `version: "2.3.0"`, `android.versionCode: 8`, `ios.buildNumber: "8"`
  - `runtimeVersion: { "policy": "appVersion" }`
  - `updates: { "enabled": true, "checkAutomatically": "ON_LOAD", "fallbackToCacheTimeout": 0 }`
  - `plugins/withOfflineRelease` removed from `app.json` so release builds permit `android.permission.INTERNET` for Online Multiplayer and best-effort OTA checks.
- **Offline safety:** `fallbackToCacheTimeout: 0` ensures offline users boot **immediately** from the embedded JS bundle with zero blocking or error dialogs.

## Linking Status (Linked & Ready!)

- **EAS Owner:** `raghav_07`
- **Project ID:** `8dc06dc3-eba9-47e5-8858-642397830920`
- **Update URL:** `https://u.expo.dev/8dc06dc3-eba9-47e5-8858-642397830920`
- **Channel header:** `expo-channel-name: production` (configured in `app.json` and `AndroidManifest.xml`).
- **Live Online Server URL:** `https://imposter-party-online.imposter-raghav.workers.dev` (default in `src/online/client.ts`).

## Publishing OTA Updates (JS / Assets / Words / UI Only)

- Staging test first: `npx eas-cli update --branch preview --message "Test update"`
- Production (only when verified): `npx eas-cli update --branch production --message "Release note"`
- **Changes requiring a new native APK/AAB (bump `version` + `versionCode`):** adding/removing native modules, changing permissions, upgrading Expo SDK/RN, changing icons/splash/signing.

## Free-Tier Limits & Cost Notes

- **EAS Update Free Tier** (verify current pricing before launch): \$0/mo, **1,000 MAUs** (unique installs downloading ≥1 OTA update that month; normal offline launches without updates do not count), 100 GiB bandwidth, 20 GiB storage. No surprise overage billing — updates pause once quota is hit until reset.
- Paid Starter: \$19/mo (3,000 MAUs). Open protocol also allows self-hosting updates on Cloudflare R2/Workers later.

## Building the Signed Local Release APK

```bash
npm run build:android
  ```

- Uses `credentials/signing.properties` (never committed, same SHA-256 keystore identity `ad40f8a8...`).
- Output: `dist/ImposterParty-2.3.0.apk` (distinct filename — never overwrites v1.4.0).
- Verifies package name `com.imposterparty.game`, `versionName`, `versionCode`, and signer SHA-256 before copying.
- **Check the signer before sharing an APK.** It must be `ad40f8a8...` (`CN=Imposter Party`). An APK signed `CN=Android Debug` can't update an existing install and must not be released.
- Published APKs are on the [GitHub releases page](https://github.com/Raghav-7/Imposter-game/releases).
- **Gradle memory note (Windows / R8 + expo-updates):** If Gradle hits `java.lang.OutOfMemoryError: Metaspace` with the default `512m` limit, bump `android/gradle.properties` (git-ignored) to:
  ```
  org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+HeapDumpOnOutOfMemoryError
  ```
  then run `android\gradlew.bat --stop` before re-running `npm run build:android -- --no-prebuild`.
