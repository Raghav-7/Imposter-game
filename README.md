# Imposter Party 🎭

**One phone. One secret. One liar.** An offline, pass-the-phone social-deduction party game for 3–20 friends in the same room.

**[⬇️ Download the latest Android APK](https://github.com/Raghav-7/Imposter-game/releases/latest)** · current version **2.3.0**

<p align="center">
  <img src="docs/screenshots/home-light.png" width="19%" alt="Home screen, light theme">
  <img src="docs/screenshots/home-dark.png" width="19%" alt="Home screen, dark theme">
  <img src="docs/screenshots/players.png" width="19%" alt="Player list with drag handles">
  <img src="docs/screenshots/modes.png" width="19%" alt="The six game modes">
  <img src="docs/screenshots/undercover.png" width="19%" alt="Undercover options and special roles">
</p>

Everyone secretly gets the same word — except the Imposter. Pass the phone, peek at your card, give one clue each, argue, vote, and unmask the liar. If the Imposter is caught they get one last chance to guess the word.

- Offline-first pass-the-phone play — no account, no ads, no tracking — plus optional **Online Multiplayer** with room codes & live text chat
- Android first (also runs on iOS and web via Expo), with over-the-air updates through **Expo EAS Update**
- 1,978 hand-checked words in 28 categories — big everyday topics (100+ words each) plus Indian, Tamil Nadu, Tamil Movies, Tamil Celebrities, Telugu and Malayalam cinema, Bollywood and Cricket — every word with Undercover pairs
- English + Hindi UI (100% key parity enforced by tests)

---

## What's new

**2.3.0**

- **Upload your own words** from an Excel, CSV or TXT file, then choose **Add** or **Replace all**
- **Topics with the same name join up:** a category called Food adds its words to the built-in Food topic
- **Built-in words switch:** play with only your own words on this phone
- **Export all words** to Excel, edit the list and upload it again
- **Backups are saved as a file** (Settings → Your data)

See the [2.3.0 release notes](docs/RELEASE_NOTES_2.3.0.md) and [Using your own words](#using-your-own-words).

**2.2.0**

- **Undercover + Imposter:** with 4 or more players, add an Imposter who gets no word alongside the Undercover player
- **Drag to reorder** players on the setup screen (the arrows still work)
- **More than one of each special role:** choose how many Detectives, Jesters and (in Nightfall) Healers to play with, up to 3 each depending on the number of players
- **Paper Party look** in light and dark, with a theme switch on the Home screen

**2.1.0**

- Import and export words as **Excel or TXT** files
- Voting follows the seating order

## Features

| Area | What you get |
| --- | --- |
| **Play styles** | **Words only** (default): the phone deals the secret words, says who starts and whether to go clockwise or anticlockwise, then you put it down — clues and discussion happen out loud — and press-and-hold to see who the Imposter was. **Full game** (Settings → How you play): clues, timers, secret voting, final guess and scores on the phone. |
| **Voting** | **Voting On/Off** in Game settings, in either play style (Words only starts Off, Full game starts On). On: pass-the-phone secret ballot with an intro, progress, change your pick, lock in, optional **abstain**, no early results, then every candidate's votes. Off: the group decides out loud and holds for the answer. Tie rule, abstaining and the final guess live under a collapsed **Voting options**. |
| **Several imposters** | Before a vote the group picks **how many to vote out at once** (default: all remaining, so one vote usually settles it); each ballot then asks for exactly that many names. **Caught someone out loud?** reveals players the group agreed on without a phone vote, and the rest go to the phone vote. Everyone caught in the same vote gets their own final guess. |
| **Modes** | **Classic** (the Imposter gets no word; with the **Imposter hint** on, which is off by default, they see the category) · **Undercover** (odd one out gets a similar word, Pizza vs Burger; optionally add an Imposter who gets no word) · **Lost** (the Imposter gets a word from another topic and doesn't know it) · **Questions** (everyone answers a question; the Imposter's is slightly different and they don't know it; 114 built-in question pairs) · **Chaos** (1–2 random twists per round) · **Nightfall** (word-free hidden-role mode for 5–15 players: Civilian, Imposter, Healer, Detective, Jester with independent simultaneous night kills & protection). Blind was removed in 1.4.0; Secret Agent was retired from new Chaos rounds in 2.0.0 (legacy saves remain readable). |
| **Online multiplayer** | Accessible directly from the Home screen. Supports all 6 modes, server-authoritative state with zero-leak per-player projections, Crockford Base32 room codes, session-token reconnect, host controls/transfer, simultaneous voting, Nightfall night sync, and scoped real-time text chat (`lobby`, `meeting`, aware `imposters`, `ghost`) with rate limiting and local mute. Voice chat is deferred (no fake buttons). |
| **Multiple imposters** | 1–3 in any mode, auto-limited by player count (5+ players → 2, 7+ → 3). Optional "imposters know each other" (in Nightfall, disabling it allows accidental friendly fire). |
| **Special roles** | Optional **Detective** (learns one innocent player in word modes; investigates one player per night in Nightfall), **Jester** (wins only if voted out during the day), and **Healer** (Nightfall only: blocks all night attacks on their target). Up to 3 of each, depending on player count. Chaos no longer assigns Secret Agent. |
| **Chaos twists** | Short clues · first clue one word · no repeating ideas · no physical descriptions · last player sound/gesture only · 10-second speed round · scrambled order · secret agent · imposter gets the category · two words in play |
| **Players** | Add / rename / remove / drag to reorder / shuffle / quick-add, duplicate & blank name validation, emoji & Unicode names, saved between games |
| **Words**              | 28 built-in categories in four groups + Random + Mixed, Easy/Medium/Hard, one topic picker (Game settings → Category, also linked from the Categories screen) with quick presets (All · Everyday · Tamil special · Movies & pop) for what each round draws from, recently-used words avoided, custom categories (create, rename, delete, paste many words at once), upload from Excel, CSV or TXT (add or replace all), Excel export, and a switch for the built-in words. See [Using your own words](#using-your-own-words)                                                                                                                                                                                                                                                                    |
| **Private reveal** | Pass-the-phone gate per player, tap *or* hold-to-reveal, identical-looking cards for every role, armed buttons so a double tap can't reveal the next card, screenshot/recents blocking, auto-hide when the app is backgrounded |
| **Round flow** | Clue phase (optional 15–60 s per clue, re-run laps) → discussion timer (30 s–2 min or unlimited, pause/resume/+30 s) → secret ballot (pass the phone, change pick, lock in, progress dots, no early results) → dramatic tally → role reveal → final guess (multiple choice or typed with typo tolerance + "close enough" override) → winner → scoreboard → next round |
| **Ties** | Revote between tied players (default) or random pick; with several places, the clear winners are out and only the players tied for the last place(s) revote for what is left. A tied revote is broken randomly (only among the tied), so games never loop. If everyone abstains, nobody is out and that vote is used up |
| **Secret word** | Shown in Title Case with a larger initial on every word ("Ice Cream"), fitted to the screen width so long words wrap instead of clipping; acronyms and deliberate casing ("KFC", "iPhone", "MS Dhoni") are kept; display only — the stored word never changes |
| **Scoring & stats** | Configurable points; per-player lifetime stats (games, wins, losses, win rate, imposter games/wins, times caught, successful guesses, streaks, points) — only real results, idempotent recording |
| **Resilience** | Auto-save after every step (obfuscated), resume/abandon prompt after a crash or kill, corrupted data falls back to defaults, back button never leaks secrets |
| **Feel** | "Paper Party" theme in light, dark or system, with a switch on Home, custom display font, animations that respect reduced motion, synthesized sound effects + optional music, haptics — all toggleable |
| **Typing** | Text fields stay above the on-screen keyboard (edge-to-edge Android 15 included): player names, category editor, import, typed final guess |
| **Accessibility** | 48 dp touch targets, screen-reader labels/roles, dynamic type with capped display sizes, colour never the only signal, reduced-motion support |

## Using your own words

Everything is on the **Categories** screen. You can type words in with **New category**, or upload a file.

**Upload a file**

1. Tap **Download Excel template** (or **TXT template**) if you are starting fresh. The template has sample words and short instructions.
2. Fill it in on a phone or computer. Put the topic under **Category** and the secret word under **Word**. Emoji, Difficulty (easy, medium or hard) and Similar Words are optional.
3. Tap **Upload Excel / TXT** and pick your `.xlsx`, `.csv` or `.txt` file. The app shows each topic and how many words it will bring in.
4. Choose what happens to your current words, then save:
   - **Add** keeps every word you have and adds the new ones.
   - **Replace all** deletes your own categories and switches the built-in words off, so games use only the words in the file. Deleted categories can't be brought back, so export them first if you might want them.

Good to know:

- You can type a category once and leave the cells below it blank, or merge them.
- A category named like a built-in topic, such as Food, joins that topic. Words already in it are not repeated.
- Every topic in the file is switched on, ready for the next game.
- Each word can be up to 40 characters. There is room for 100 categories of your own with up to 1,000 words each, and a limit on the total size. The app tells you if some words won't fit.

**Export words**

- **Export Excel** saves only your own categories.
- **Export all words** saves every word in play, including the built-in ones when they are switched on. Whoever opens the file will see the secret words. Edit it and upload it with **Replace all** to change the whole list.

On a phone, you can save a file in a folder or send it to another app.

**Built-in words switch**

Under **Topics in play**, turn **Built-in words** off to play with only your own words, and back on at any time. You need at least one word of your own first. **Online rooms always use the built-in words**, whatever you upload or switch off.

## Quick start

```bash
npm install
npm start            # Expo dev server (press a for Android, w for web)
npm run web          # run in a browser
```

Requirements: Node 20+ (tested with Node 24), and for native builds JDK 17+ and the Android SDK.

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Expo dev server |
| `npm run android` | Debug build + install on a connected device/emulator (`expo run:android`) |
| `npm test` | All Jest suites (engine, property-based, simulations, state, UI) |
| `npm run validate:words` | Word-bank validator only (duplicates, empties, bad metadata, missing Undercover pairs) |
| `npm run typecheck` | TypeScript (strict, `noUncheckedIndexedAccess`) |
| `npm run lint` | ESLint (expo config incl. React Compiler rules) |
| `npm run format` / `format:check` | Prettier |
| `npm run verify` | typecheck + lint + format check + tests |
| `npm run build:android` | **Signed release APK** → `dist/ImposterParty-<version>.apk` |
| `npm run build:android -- --aab` | Also an `.aab` for Google Play |
| `npm run build:web` | Static web export to `dist/` |

### Release build (exact command)

```bash
npm run build:android
```

On Windows the script uses CMake from `CMAKE_DIR`, or from a `.tools/cmake` folder next to the project if that exists (e.g. `D:/ImposterGame/.tools/cmake` for `D:/ImposterGame/imposter-party`).

`scripts/build-android.js` runs `expo prebuild --platform android --clean`, writes `android/local.properties`, loads signing values from `credentials/signing.properties`, and runs `gradlew assembleRelease` (R8 minify + resource shrinking on, ABIs arm64-v8a / armeabi-v7a / x86_64).

**Windows note:** the Android SDK's CMake 3.22 ships a Ninja that is not long-path aware, and React Native's New Architecture codegen produces object paths > 260 characters. Point `CMAKE_DIR` at CMake ≥ 3.31 with Ninja ≥ 1.12 (official zips from Kitware / ninja-build) and enable Windows long paths. Not needed on macOS/Linux.

### Versioning and updates

Before every release raise `expo.version` and `expo.android.versionCode` (and `ios.buildNumber`) in `app.json`. Android installs a new APK over an existing one — keeping players, settings, stats and custom categories — only when the package name (`com.imposterparty.game`) and signing key are the same and the versionCode is higher. `npm run build:android` checks the built APK's real version against `app.json`, refuses a stale `android/` folder with `--no-prebuild`, and prints the signer's SHA-256 (the release key's is `ad40f8a81803feeb1fdc663de8f1773a6361c5bcaf14e05e8fd7a4e36fc95c8e`).

Distribution is by APK (plus an AAB for a Play listing). Expo EAS Update is configured in `app.json` and `eas.json` (`fallbackToCacheTimeout: 0` keeps offline startup instant), and release builds include `android.permission.INTERNET` for Online Multiplayer and best-effort OTA checks. See [docs/OTA_AND_RELEASE_GUIDE.md](docs/OTA_AND_RELEASE_GUIDE.md).

### Release signing

Release builds are signed by `plugins/withReleaseSigning.js` using these variables (Gradle properties or environment):

```
IMPOSTER_STORE_FILE=credentials/imposter-release.jks   # relative to the project, or an absolute path
IMPOSTER_STORE_PASSWORD=…
IMPOSTER_KEY_ALIAS=imposter
IMPOSTER_KEY_PASSWORD=…
```

`npm run build:android` reads them from `credentials/signing.properties` (git-ignored). **Back up the keystore** — Play Store updates must be signed with the same key. Without it the build falls back to the debug key and prints a warning.

## Testing

```bash
npm test          # all Jest suites
npm run verify    # typecheck + lint + format check + tests
```

| Layer | How it is tested |
| --- | --- |
| Word bank | `tests/data` — validator over all 1,978 words |
| Game engine | `tests/engine` — unit tests for every rule, end-to-end rounds (3p/1i, imposter survives, caught + correct/incorrect guess, 10p/2i, 15p/3i, undercover, tie, revote, custom category, jester), fast-check property tests, **1,500 random full-game simulations**, 2,000-round randomness/χ² checks |
| State & persistence | `tests/state` — stats correctness and idempotency, corrupted-data recovery, storage failures, kill-and-resume, backup import/export, log redaction |
| UI | `tests/ui` — the real Expo Router app rendered with Testing Library: full game by button presses, background/back-button secret hiding, timer behaviour, validation, custom categories |

QA drivers (dev tools, see headers for usage): `scripts/qa/web-walkthrough.js` (headless Chrome, any viewport, reports console errors and off-screen elements) and `scripts/qa/device-e2e.js` (adb + UIAutomator against an installed APK).

Device testing: the release APK was installed on an Android 15 (API 35) emulator and driven with adb + UIAutomator (fresh install → onboarding → quick play → reveal → background → kill → resume → back button → clues → discussion → secret ballot → reveal → final guess → results → scoreboard → next round → leave → stats), plus large-font, light-theme and airplane-mode passes. Visual QA of every screen was done in a headless browser at 360×640, 393×852 and 430×932 in dark and light themes, including a 20-player Chaos game and Unicode/emoji/very long names.

## Project structure

```
app.json                 Expo config (name, package id, icons, splash, blocked permissions, plugins)
plugins/                 Config plugins (release signing)
scripts/                 build-android.js, generate-sounds.js (synth SFX), icon/make-icons.js, qa/ (web + device E2E drivers)
assets/                  icon set, splash, fonts (Bricolage Grotesque, OFL), sounds (generated)
src/
  app/                   Expo Router routes (screens): index (home), onboarding, setup/*, game, rules,
                         stats, settings, categories/*
  screens/game/          In-game phase views (reveal, clues, discussion, voting, results…)
  components/            Design-system components (Button, Screen, controls, dialogs/toasts, animations)
  game/                  Pure TypeScript game engine — no React, no I/O
    engine/              reducer + state machine, setup (roles/words), secrets, outcome, persist, rng, text
    roles/               role registry
    modes/               mode + chaos-modifier registry, limits
    voting/              ballots, tallies, ties
    scoring/             points
  data/words/            word bank (one file per category), category metadata, validator
  state/                 stores: settings, roster/config/custom categories, stats, active game, backup
  storage/               AsyncStorage wrapper with failure handling
  audio/ haptics/        optional feedback, failure tolerant
  theme/                 palettes (dark/light), fonts, spacing, reduced motion
  localization/          en (source of truth) + hi, `useT()`
  hooks/ utils/          countdown timer, guarded taps, sanitized logger, messages
tests/                   engine, properties/simulations, state, ui (Jest)
docs/ARCHITECTURE.md     Developer documentation
```

## Game rules (short)

By default the app runs in **Words only** style: it deals the words, picks the first speaker and direction, and reveals the answer at the end; everything in between happens out loud. The steps below describe the **Full game** style.

1. Everyone privately views their card. Civilians see the secret word; the Imposter sees "YOU'RE THE IMPOSTER" (plus the category in Classic).
2. In clue order, each player says one clue about the word.
3. Discuss, then vote secretly. The player with the most votes is out and their role is revealed.
4. Civilians get **one vote per hidden player** and must eliminate every imposter/undercover. If the remaining votes can't catch them all, the hidden team wins.
5. A caught imposter may guess the word: correct → imposters win.
6. Voting out the Jester ends the round: the Jester and the still-hidden imposters win.

Full rules with examples are on the in-app **Rules** screen.

## Adding words

Edit `src/data/words/categories/<category>.ts`:

```ts
{ word: 'Pizza', difficulty: 'easy', related: ['Burger', 'Pasta'] },
```

`related` words power Undercover mode and the final-guess decoys. Then run `npm run validate:words` — it fails on duplicates (across all categories, case-insensitive), empty/untrimmed words, bad difficulty, missing/self/duplicate related words, and categories smaller than 40 words or 8 per difficulty.

## Adding a category

1. Create `src/data/words/categories/my_category.ts` exporting `words: WordSeed[]`.
2. Add the id to `BuiltInCategoryId` (`src/data/words/types.ts`), to `BUILT_IN_CATEGORIES` (`categories.ts`, with an emoji and a group: everyday / india / cinema / pop), and import it in `src/data/words/index.ts`.
3. Add `category.my_category` to `src/localization/en.ts` (and `hi.ts`).
4. `npm run check:words` (fast) or `npm run validate:words` (Jest).

Players choose which topics each round draws from in the topic picker (**Game settings → Category**, also reachable from **Categories → Choose topics**), stored as `categoryId` / `excludedCategories` / `customInRandom` in the game config. There is deliberately only one topic selector.

Players can also add categories in the app, by typing or by uploading a file: see [Using your own words](#using-your-own-words).

## Adding a game mode

1. Add the id to `GameModeId` (`src/game/types.ts`) and a `ModeDefinition` in `src/game/modes/index.ts` (hunted role, whether imposters see the category, what the odd one out gets instead (`oddContent`: nothing, a related word, a word from another topic, or a question), whether chaos modifiers roll).
2. If it needs new behaviour, extend `createRoundSetup` (`src/game/engine/setup.ts`) and/or `getSecretView` (`engine/secrets.ts`) — driven by the mode flags.
3. Add `mode.<id>.name/desc` strings and a Rules section; add it to `MODE_ORDER`.
4. Add engine tests (the property tests in `tests/engine/properties.test.ts` automatically cover every mode in `MODE_ORDER`).

## Adding a role

See `src/game/roles/index.ts` and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#adding-a-new-role).

## Privacy

- No accounts, analytics, ads or tracking. Offline pass-the-phone play makes zero game-server calls. Internet access is used only when entering **Online Multiplayer** or for best-effort **Expo Updates** checks. `android.blockedPermissions` strips unused permissions (microphone, storage, notifications…).
- Secrets are computed only at the moment a card is shown, never logged (the logger redacts secret-looking keys and is silent in production), and saved games are XOR-masked with a per-install key (anti-peek obfuscation, not cryptography).
- `FLAG_SECURE` is set while secrets can be on screen (no screenshots, blank recents thumbnail). Android Auto Backup is disabled.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `Filename longer than 260 characters` during `buildCMake…` on Windows | Use CMake ≥ 3.31 + Ninja ≥ 1.12 via `CMAKE_DIR`, and keep the project in a short path (e.g. `D:\ImposterGame\imposter-party`). |
| `'gradlew.bat' is not recognized` | Run through `npm run build:android` (it calls the wrapper with an absolute path). |
| Release APK signed with debug key | `credentials/signing.properties` missing — see *Release signing*. |
| "Resume game?" keeps appearing | Choose **Abandon game** — the save is deleted. |
| No sound | Sound effects/music are toggles in Settings; iOS respects the silent switch. |
| Text looks clipped with huge system fonts | Display text is capped deliberately; body text scales fully. Report the screen if anything overlaps. |

## License & credits

Code: MIT (see `LICENSE`). Font: Bricolage Grotesque, SIL Open Font License 1.1. Sounds and icon: generated from scratch by the scripts in `scripts/`. Word lists: written for this project.
