import { MAX_IMPOSTERS, MAX_PLAYERS, MIN_PLAYERS, MODES, NIGHTFALL_MAX_PLAYERS, NIGHTFALL_MIN_PLAYERS } from '../modes';
import type { GameConfig, GameModeId, Player, WordSource } from '../types';
import { charLength, cleanText, MAX_NAME_LENGTH, normalizeKey } from './text';
import { resolveCategoryPool } from './words';

export type SetupIssue =
  | 'tooFewPlayers'
  | 'tooManyPlayers'
  | 'blankName'
  | 'nameTooLong'
  | 'duplicateName'
  | 'duplicateId'
  | 'tooFewImposters'
  | 'tooManyImposters'
  | 'categoryMissing'
  | 'categoryEmpty'
  | 'needsTwoWords'
  | 'noCategoriesEnabled';

export const MAX_SPECIAL_ROLE_COUNT = 3;

/** Resolved count of a special role (0 when disabled, otherwise 1..MAX_SPECIAL_ROLE_COUNT). */
export function resolvedRoleCount(
  config: {
    roles: { detective?: boolean; jester: boolean; healer?: boolean };
    roleCounts?: { detective?: number; jester?: number; healer?: number };
  },
  role: 'detective' | 'jester' | 'healer',
): number {
  const on = role === 'healer' ? (config.roles.healer ?? true) : (config.roles[role] ?? false);
  if (!on) return 0;
  const raw = config.roleCounts?.[role] ?? 1;
  return Math.max(1, Math.min(MAX_SPECIAL_ROLE_COUNT, raw));
}

/** Max allowed count for a special role so all hunted players + at least 1 Civilian still fit. */
export function maxRoleCount(
  playerCount: number,
  config: {
    mode?: GameModeId;
    imposterCount: number;
    undercoverWithImposter?: boolean;
    roles: { detective: boolean; jester: boolean; healer?: boolean };
    roleCounts?: { detective?: number; jester?: number; healer?: number };
  },
  role: 'detective' | 'jester' | 'healer',
): number {
  const extraImp = config.mode === 'undercover' && config.undercoverWithImposter && playerCount >= 4 ? 1 : 0;
  const hunted = config.imposterCount + extraImp;
  const otherRoles = (['detective', 'jester', 'healer'] as const)
    .filter((r) => r !== role && (r !== 'healer' || config.mode === 'nightfall'))
    .reduce((sum, r) => sum + resolvedRoleCount(config, r), 0);
  const available = playerCount - hunted - otherRoles - 1;
  return Math.max(0, Math.min(MAX_SPECIAL_ROLE_COUNT, available));
}

/**
 * Largest number of imposters for `playerCount` players. The non-imposter side
 * (excluding a Jester) must strictly outnumber the imposters, capped at 3.
 *   Classic/others: 3 → 1, 4 → 1, 5 → 2, 6 → 2, 7+ → 3 (one less slot if Jester is on)
 *   Nightfall: 5–6 → 1, 7–9 → 2, 10+ → 3 (prevents instant Night 1 parity wins)
 */
export function maxImposters(
  playerCount: number,
  config: {
    mode?: GameModeId;
    undercoverWithImposter?: boolean;
    roles: { jester: boolean; detective?: boolean; healer?: boolean };
    roleCounts?: { detective?: number; jester?: number; healer?: number };
  },
): number {
  const jester = resolvedRoleCount(config, 'jester');
  const extraImp = config.mode === 'undercover' && config.undercoverWithImposter && playerCount >= 4 ? 1 : 0;
  const byRatio = Math.floor((playerCount - jester - 1) / 2) - extraImp;
  if (config.mode === 'nightfall') {
    const nightCap = playerCount >= 10 ? 3 : playerCount >= 7 ? 2 : 1;
    return Math.max(0, Math.min(MAX_IMPOSTERS, nightCap, byRatio));
  }
  return Math.max(0, Math.min(MAX_IMPOSTERS, byRatio));
}

/** Smallest player count allowing the Jester alongside one imposter. */
export const MIN_PLAYERS_FOR_JESTER = 4;

export function validatePlayers(players: readonly Player[]): SetupIssue[] {
  const issues = new Set<SetupIssue>();
  if (players.length < MIN_PLAYERS) issues.add('tooFewPlayers');
  if (players.length > MAX_PLAYERS) issues.add('tooManyPlayers');
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const p of players) {
    const name = cleanText(p.name ?? '');
    if (name.length === 0) issues.add('blankName');
    if (charLength(name) > MAX_NAME_LENGTH) issues.add('nameTooLong');
    const key = normalizeKey(name);
    if (key.length > 0) {
      if (names.has(key)) issues.add('duplicateName');
      names.add(key);
    }
    if (ids.has(p.id)) issues.add('duplicateId');
    ids.add(p.id);
  }
  return [...issues];
}

export function validateSetup(players: readonly Player[], config: GameConfig, source: WordSource): SetupIssue[] {
  const issues = validatePlayers(players);
  const mode = MODES[config.mode];
  if (mode.hasNightPhase) {
    if (players.length < NIGHTFALL_MIN_PLAYERS && !issues.includes('tooFewPlayers')) issues.push('tooFewPlayers');
    if (players.length > NIGHTFALL_MAX_PLAYERS && !issues.includes('tooManyPlayers')) issues.push('tooManyPlayers');
  }
  if (config.imposterCount < 1) issues.push('tooFewImposters');
  if (players.length >= MIN_PLAYERS && config.imposterCount > maxImposters(players.length, config)) {
    issues.push('tooManyImposters');
  }
  // Questions uses its own built-in question list.
  if (!mode.usesWords || mode.oddContent === 'question') return issues;
  const pool = resolveCategoryPool(config.categoryId, source, config);
  if (pool === null) issues.push('categoryMissing');
  else if (pool.words.length === 0) issues.push(pool.kind === 'single' ? 'categoryEmpty' : 'noCategoriesEnabled');
  else if (MODES[config.mode].oddContent === 'related' && !canProvideAltWord(pool.words.length, pool.hasRelated)) {
    issues.push('needsTwoWords');
  }
  return issues;
}

function canProvideAltWord(wordCount: number, hasRelated: boolean): boolean {
  return hasRelated || wordCount >= 2;
}
