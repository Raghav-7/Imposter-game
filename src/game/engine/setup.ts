import { MODES, MODIFIERS, MODIFIER_IDS } from '../modes';
import { isCivilianTeam, isHunted } from '../roles';
import type {
  Direction,
  GameConfig,
  Intel,
  ModifierId,
  Player,
  PlayerId,
  RoleId,
  RoundSetup,
  WordSource,
} from '../types';
import { createRng, pick, type Rng, type Seed, shuffle } from './rng';
import { maxRoleCount, resolvedRoleCount, type SetupIssue, validateSetup } from './validation';
import { pickQuestion } from './questions';
import { type PickWordError, pickWord, resolveCategoryPool } from './words';

export type RoundSetupError = SetupIssue | PickWordError;

export type RoundSetupResult = { ok: true; setup: RoundSetup } | { ok: false; errors: RoundSetupError[] };

/**
 * Builds a complete, random round: word, roles, special intel, modifiers and
 * clue order. Pure given the seed.
 */
export function createRoundSetup(
  players: readonly Player[],
  config: GameConfig,
  source: WordSource,
  seed: Seed,
  recentKeys: readonly string[] = [],
): RoundSetupResult {
  const issues = validateSetup(players, config, source);
  if (issues.length > 0) return { ok: false, errors: issues };

  const rng = createRng(seed);
  const mode = MODES[config.mode];
  const nightfall = !!mode.hasNightPhase;
  const questions = mode.oddContent === 'question';
  const pool = questions ? null : resolveCategoryPool(config.categoryId, source, config);
  const altPossible = pool !== null && (pool.hasRelated || pool.words.length >= 2);

  const modifiers = mode.usesModifiers ? rollModifiers(rng, players.length, config, altPossible) : [];

  const picked = questions
    ? pickQuestion(rng, recentKeys)
    : pickWord(config, source, rng, {
        needsAltWord:
          mode.oddContent === 'related' || mode.oddContent === 'otherTopic' || modifiers.includes('twoWords'),
        altFrom: mode.oddContent === 'otherTopic' ? 'otherTopic' : 'related',
        recentKeys,
      });
  if (!picked.ok) return { ok: false, errors: [picked.error] };
  const { secret: pickedSecret, altWord: pickedAlt, guessChoices: pickedChoices } = picked.value;

  const roles = assignRoles(rng, players, config, modifiers);
  // In Nightfall, Detective investigates each night instead of receiving passive start-of-round intel.
  const intel = nightfall ? {} : buildIntel(rng, roles);

  const ids = players.map((p) => p.id);
  const direction: Direction = rng.int(2) === 0 ? 'clockwise' : 'anticlockwise';
  const clueOrder = modifiers.includes('randomOrder')
    ? shuffle(rng, ids)
    : orderFrom(ids, rng.int(ids.length), direction);

  return {
    ok: true,
    setup: {
      word: pickedSecret,
      altWord: pickedAlt,
      roles,
      intel,
      modifiers,
      clueOrder,
      direction,
      guessChoices: pickedChoices,
    },
  };
}

/** Speaking order starting at `start`, going round the (clockwise) seating order either way. */
export function orderFrom<T>(seating: readonly T[], start: number, direction: Direction): T[] {
  const rotated = [...seating.slice(start), ...seating.slice(0, start)];
  return direction === 'clockwise' ? rotated : [rotated[0]!, ...rotated.slice(1).reverse()];
}

/** Can the "two words" chaos modifier fit? It adds one extra hunted undercover. */
export function twoWordsFits(playerCount: number, config: GameConfig): boolean {
  const jester = config.roles.jester ? 1 : 0;
  const hunted = config.imposterCount + 1;
  return playerCount - jester - hunted >= hunted + 1;
}

export function rollModifiers(rng: Rng, playerCount: number, config: GameConfig, altPossible: boolean): ModifierId[] {
  const eligible = MODIFIER_IDS.filter((id) => {
    if (id === 'secretAgent') return false; // Retired from new Chaos games; kept in types for old saves.
    if (id === 'twoWords') return altPossible && twoWordsFits(playerCount, config);
    if (id === 'imposterCategory') return config.imposterHint;
    return true;
  });
  const chosen: ModifierId[] = [];
  let remaining = eligible.slice();
  const wanted = Math.max(1, Math.min(2, config.chaosModifierCount));
  while (chosen.length < wanted && remaining.length > 0) {
    const total = remaining.reduce((sum, id) => sum + MODIFIERS[id].weight, 0);
    let roll = rng.next() * total;
    let selected = remaining[remaining.length - 1]!;
    for (const id of remaining) {
      roll -= MODIFIERS[id].weight;
      if (roll < 0) {
        selected = id;
        break;
      }
    }
    chosen.push(selected);
    remaining = remaining.filter(
      (id) =>
        id !== selected && !MODIFIERS[selected].conflicts.includes(id) && !MODIFIERS[id].conflicts.includes(selected),
    );
  }
  return chosen;
}

/**
 * Every player gets exactly one role. Hunted players are drawn first from a
 * uniformly shuffled list, so every subset of players is equally likely.
 */
export function assignRoles(
  rng: Rng,
  players: readonly Player[],
  config: GameConfig,
  modifiers: readonly ModifierId[],
): Record<PlayerId, RoleId> {
  const mode = MODES[config.mode];
  const order = shuffle(
    rng,
    players.map((p) => p.id),
  );
  const roles: Record<PlayerId, RoleId> = {};
  let cursor = 0;
  const take = (role: RoleId) => {
    const id = order[cursor++];
    if (id !== undefined) roles[id] = role;
  };

  for (let i = 0; i < config.imposterCount; i++) take(mode.huntedRole);
  if (config.mode === 'undercover' && config.undercoverWithImposter && players.length >= 4) {
    take('imposter');
  }
  const safeCount = (role: 'healer' | 'jester' | 'detective') =>
    Math.min(resolvedRoleCount(config, role), maxRoleCount(players.length, config, role));

  if (mode.hasNightPhase) {
    // Nightfall roster is strictly: civilian, imposter, healer, detective, jester.
    const healers = safeCount('healer');
    const jesters = safeCount('jester');
    const detectives = safeCount('detective');
    for (let i = 0; i < healers; i++) take('healer');
    for (let i = 0; i < jesters; i++) take('jester');
    for (let i = 0; i < detectives; i++) take('detective');
    while (cursor < order.length) take('civilian');
    return roles;
  }
  if (modifiers.includes('twoWords')) take('undercover');
  const jesters = safeCount('jester');
  const detectives = safeCount('detective');
  for (let i = 0; i < jesters; i++) take('jester');
  for (let i = 0; i < detectives; i++) take('detective');
  while (cursor < order.length) take('civilian');
  return roles;
}

function buildIntel(rng: Rng, roles: Record<PlayerId, RoleId>): Record<PlayerId, Intel> {
  const intel: Record<PlayerId, Intel> = {};
  const ids = Object.keys(roles);
  const hunted = ids.filter((id) => isHunted(roles[id]!));
  for (const id of ids) {
    const role = roles[id]!;
    if (role === 'detective') {
      const innocent = pick(
        rng,
        ids.filter((other) => other !== id && !isHunted(roles[other]!)),
      );
      if (innocent) intel[id] = { kind: 'innocent', playerId: innocent };
    } else if (role === 'agent') {
      const suspect = pick(rng, hunted);
      const decoy = pick(
        rng,
        ids.filter((other) => other !== id && isCivilianTeam(roles[other]!)),
      );
      if (suspect && decoy) {
        const pair = shuffle(rng, [suspect, decoy]) as [PlayerId, PlayerId];
        intel[id] = { kind: 'suspects', playerIds: pair };
      }
    }
  }
  return intel;
}
