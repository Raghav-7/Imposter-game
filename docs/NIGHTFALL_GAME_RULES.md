# Nightfall — Official Game Rules

> **Status:** Implemented in `src/game/engine/night.ts`, `src/game/engine/reducer.ts`, and `src/screens/game/NightPhase.tsx` (offline + online).

Nightfall is a **word-based social deduction mode** for **5–15 players** (original IP; no copyrighted names, sounds, or assets from other games). Every non-imposter shares the round's secret word so Day 1 always has real clues — Imposters get no word (with optional **Imposter hint** showing the category name) and must blend in while hunting at night.

## Allowed Role Roster (Strictly 5 Roles)

1. **Civilian** (`civilian`) — No special night action. Discuss and vote out the Imposters during the day.
2. **Imposter** (`imposter`) — Secretly selects **one independent elimination target** each night.
3. **Healer** (`healer`) — Protects **one player** each night against all attacks.
4. **Detective** (`detective`) — Investigates **one player** each night and privately learns whether they are an Imposter (`isImposter: true/false`).
5. **Jester** (`jester`) — Wins (together with remaining Imposters) **only if voted out during the day**. Night eliminations do **not** trigger a Jester victory.

Explicitly excluded from Nightfall: **Mr. White**, **Secret Agent** (also retired from new Chaos games), and **Undercover** (remains in Undercover mode only).

## Recommended Player Counts

- **5–6 players:** 1 Imposter, 1 Healer, optional Detective/Jester
- **7–9 players:** up to 2 Imposters, 1 Healer, optional Detective/Jester
- **10–15 players:** up to 3 Imposters, 1 Healer, optional Detective/Jester

`maxImposters(n, { mode: 'nightfall', roles })` caps Imposters at `1` (5–6p), `2` (7–9p), and `3` (10+p), further bounded by `floor((n - jester - 1) / 2)`, guaranteeing Night 1 cannot end instantly by parity.

## Game Flow (Unified Vote + Role Actions)

1. **Private Role Reveal:** Everyone secretly sees their role and word (Civilians, Healer, Detective, and Jester receive the secret word; Imposters do not, with optional category hint).
2. **Speaking Order:** Before each cycle, the app shows who starts and which direction (`clockwise` / `anticlockwise`) plus numbered chips for living players so everyone shares one connecting clue word out loud.
3. **One Unified Private Turn Per Living Player (`NIGHT_TURN`):** No dummy "stay alert" screens — every living player gets explicit action buttons right beside each player's name:
   - **Civilian / Jester:** **`Vote`** (or Abstain when enabled).
   - **Imposter:** **`Vote`** AND **`Kill`** (eligible targets respect `Imposters know each other`).
   - **Healer:** **`Vote`** AND **`Save`** (self-save once per round, no consecutive repeats).
   - **Detective:** **`Vote`** AND **`Check`** (previous check results are shown above the list).
   - Online, all living players submit simultaneously over WebSocket without sequential turn order.
4. **Combined Resolution & Reveal (`NIGHT_REPORT`):**
   - **Vote counts** appear immediately (with individual ballots kept secret online!).
   - A **5-second auto-reveal countdown** runs (with a **`Reveal now`** skip button).
   - Full outcome then appears: voted-out player + role (or Tie → vote-only **`Revote`**), killed player(s) + role, or *"A player was saved by the Healer!"* without revealing who was attacked or protected.
   - If the same player is **both** voted out and killed in the same cycle, the **vote takes precedence** (so a voted-out Jester still wins!).
   - If a **tied vote candidate** is also killed during the same cycle, they are dropped from the revote pool (and if ≤ 1 tied player survives, the vote resolves cleanly to *nobody out* instead of revoting a dead player).

## Independent Imposter Night Actions

Every living Imposter submits **one independent target** per night (Imposters are **never** forced to agree on a single shared kill):

- **`Imposters know each other` = ON (default):**
  - Living Imposters privately see their active teammates' names.
  - Teammates (and self) cannot be targeted.
- **`Imposters know each other` = OFF:**
  - Imposters do **not** receive teammate identities anywhere (UI, logs, API, or chat).
  - **Every other living player is eligible — including another Imposter (friendly fire allowed!).**
  - The private Imposter chat channel is **strictly disabled** when awareness is OFF.

## Simultaneous Resolution Rules (`resolveNight`)

All submitted night actions execute simultaneously:
1. If two Imposters select **different targets**, **both** players are eliminated (unless protected).
2. If multiple Imposters select the **same target**, that player is eliminated **only once**.
3. An actor who is attacked during the night **still executes their already-submitted action** (e.g., Imposter A targets Imposter B while B targets Civilian C → both B and C fall; two blind Imposters targeting each other both fall).
4. **Healer protection** blocks **all** attacks against the protected player that night, even if multiple Imposters attack them.
   - Self-protection is allowed **at most once per round** (`healerSelfUsed`).
   - Protecting the same player on **two consecutive nights** is forbidden (`lastHealedId`).
   - A dead Healer cannot protect anyone.
5. **Combined Report (`NIGHT_REPORT`)** shows vote counts, then reveals voted-out/killed players (and their roles) or *"A player was saved by the Healer!"* — it never reveals who was attacked or protected.
6. Dead players are permanently removed from `alive`, `voters`, `clueOrder`, turns, and living-player chat.

## Victory Conditions & Tie Revotes

- If the unified vote ends in a **tie** (and the game hasn't ended from night kills), tapping **`Revote`** opens a quick **vote-only revote** among the living tied candidates — kills/saves from that cycle do **not** fire a second time.
- **No final word guess** in Nightfall.
- **Victory checks** (after every cycle resolution and every revote elimination):
  1. **Vote-out of Jester** (`!e.night`) → `['jester', 'imposters']` (`jesterVotedOut`).
  2. **All Imposters eliminated** (`huntedAlive === 0`) → `['civilians']` (`allCaught`).
  3. **Imposter parity** (`huntedAlive >= alive - huntedAlive`) → `['imposters']` (`imposterParity`).
  4. Otherwise → start next cycle (showing updated speaking order for living players).
