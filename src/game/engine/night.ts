import { isHunted } from '../roles';
import { resolveVote, startVoting } from '../voting';
import type {
  GameConfig,
  NightAction,
  NightOutcome,
  NightState,
  PlayerId,
  RoundState,
  Team,
  VoteOutcome,
} from '../types';
import { createRng, seedFromNumber, type Seed, shuffle } from './rng';

/**
 * Pure Nightfall night-phase logic.
 *
 * Key rules (enforced strictly here, shared by offline and online server):
 * - Nightfall uses ONLY: civilian, imposter, healer, detective, jester.
 * - Every living Imposter independently submits ONE elimination target per night.
 *   - When `impostersSeeTeammates` is true: teammates cannot be targeted (nor self).
 *   - When `impostersSeeTeammates` is false: EVERY other living player is eligible,
 *     including another Imposter (friendly fire allowed!).
 * - All submitted actions resolve simultaneously:
 *   - A targeted actor does NOT lose their already-submitted action.
 *   - Multiple Imposters picking the same target eliminate them only once.
 *   - Multiple Imposters picking different targets eliminate multiple players.
 *   - Healer protection blocks ALL attacks against the protected player that night.
 * - Healer self-protect is limited to at most once per round, and the Healer cannot
 *   protect the exact same player on consecutive nights.
 * - Detective learns only whether the target is an Imposter (`isHunted`).
 * - A night elimination of the Jester NEVER triggers a Jester daytime-vote victory.
 */

export function createNightState(
  alive: readonly PlayerId[],
  cycle: number,
  seed: Seed,
  prev?: NightState | null,
): NightState {
  return {
    cycle,
    order: shuffle(createRng(seed), alive),
    turnIndex: 0,
    actions: {},
    healerSelfUsed: prev?.healerSelfUsed ?? false,
    lastHealedId: prev?.lastHealedId ?? null,
    detectiveResults: prev ? { ...prev.detectiveResults } : {},
    lastOutcome: null,
  };
}

/** Living players that `actorId` may legally target during the current night. */
export function eligibleNightTargets(
  round: RoundState,
  config: Pick<GameConfig, 'impostersSeeTeammates'>,
  actorId: PlayerId,
): PlayerId[] {
  if (!round.alive.includes(actorId)) return [];
  const role = round.setup.roles[actorId];
  if (!role) return [];
  const night = round.night;

  switch (role) {
    case 'imposter': {
      return round.alive.filter((id) => {
        if (id === actorId) return false;
        if (config.impostersSeeTeammates && round.setup.roles[id] === 'imposter') return false;
        return true;
      });
    }
    case 'healer': {
      const restricted = round.alive.filter((id) => {
        if (night?.lastHealedId === id) return false;
        if (id === actorId && night?.healerSelfUsed) return false;
        return true;
      });
      // Safety valve: if restrictions ever emptied the list, allow any living player except self.
      return restricted.length > 0 ? restricted : round.alive.filter((id) => id !== actorId);
    }
    case 'detective': {
      return round.alive.filter((id) => id !== actorId);
    }
    default:
      return [];
  }
}

export function isValidNightAction(
  round: RoundState,
  config: Pick<GameConfig, 'impostersSeeTeammates'> & { allowAbstain?: boolean },
  actorId: PlayerId,
  action: NightAction,
): boolean {
  const night = round.night;
  if (!night) return false;
  if (!round.alive.includes(actorId)) return false;
  if (night.actions[actorId] !== undefined) return false;
  const role = round.setup.roles[actorId];
  if (!role) return false;

  // Validate optional unified voteTargetId when provided (undefined = legacy vote-free callers).
  if (action.voteTargetId !== undefined) {
    if (action.voteTargetId === null) {
      if (!config.allowAbstain) return false;
    } else if (!round.alive.includes(action.voteTargetId) || action.voteTargetId === actorId) {
      return false;
    }
  }

  if (role === 'imposter') {
    return action.kind === 'eliminate' && eligibleNightTargets(round, config, actorId).includes(action.targetId);
  }
  if (role === 'healer') {
    return action.kind === 'protect' && eligibleNightTargets(round, config, actorId).includes(action.targetId);
  }
  if (role === 'detective') {
    return action.kind === 'investigate' && eligibleNightTargets(round, config, actorId).includes(action.targetId);
  }
  return action.kind === 'watch';
}

export function submitNightAction(
  round: RoundState,
  config: Pick<GameConfig, 'impostersSeeTeammates'> & { allowAbstain?: boolean },
  actorId: PlayerId,
  action: NightAction,
  advanceTurn = true,
): RoundState {
  const night = round.night;
  if (!night || !isValidNightAction(round, config, actorId, action)) return round;
  return {
    ...round,
    night: {
      ...night,
      actions: { ...night.actions, [actorId]: action },
      turnIndex: advanceTurn ? night.turnIndex + 1 : night.turnIndex,
    },
  };
}

export function allNightActionsIn(night: NightState, alive: readonly PlayerId[]): boolean {
  return alive.every((id) => night.actions[id] !== undefined);
}

/**
 * Resolves all submitted night actions simultaneously.
 * Preserves the rule that an actor targeted by another attack still executes their
 * already-submitted action during this same night.
 */
export function resolveNight(
  round: RoundState,
  config: Pick<GameConfig, 'impostersSeeTeammates'> & { tieRule?: GameConfig['tieRule']; allowAbstain?: boolean },
  seed?: Seed,
): RoundState {
  const night = round.night;
  if (!night) return round;

  const roles = round.setup.roles;
  const aliveSet = new Set(round.alive);

  // 0. Collect unified round votes (if any actor included voteTargetId).
  const hasVotes = Object.values(night.actions).some((a) => a.voteTargetId !== undefined);
  let voteOutcome: VoteOutcome | null = null;
  let votedOut: PlayerId[] = [];
  if (hasVotes) {
    const voting = startVoting(round.alive, undefined, config.allowAbstain ?? false, 1);
    const votes: Record<PlayerId, PlayerId[]> = {};
    for (const actorId of round.alive) {
      const a = night.actions[actorId];
      if (!a || a.voteTargetId === undefined || a.voteTargetId === null) votes[actorId] = [];
      else votes[actorId] = [a.voteTargetId];
    }
    voteOutcome = resolveVote(
      { ...voting, votes, voterIndex: voting.voters.length },
      config.tieRule ?? 'revote',
      seed ?? seedFromNumber(night.cycle * 997 + round.alive.length),
    );
    if (!voteOutcome.needsRevote && !voteOutcome.nobodyOut) {
      votedOut = voteOutcome.eliminated.filter((id) => aliveSet.has(id));
    }
  }
  const votedOutSet = new Set(votedOut);
  const voteReport = votedOut.map((playerId) => ({ playerId, role: roles[playerId] ?? 'civilian' }));

  // 1. Collect Healer protection from any living healer.
  let protectedId: PlayerId | null = null;
  let healerSelfUsed = night.healerSelfUsed;
  for (const [actorId, action] of Object.entries(night.actions)) {
    if (!aliveSet.has(actorId) || roles[actorId] !== 'healer' || action.kind !== 'protect') continue;
    if (!eligibleNightTargets(round, config, actorId).includes(action.targetId)) continue;
    protectedId = action.targetId;
    if (action.targetId === actorId) healerSelfUsed = true;
  }

  // 2. Collect ALL valid elimination targets from ALL living imposters simultaneously.
  const targeted = new Set<PlayerId>();
  let blockedCount = 0;
  for (const [actorId, action] of Object.entries(night.actions)) {
    if (!aliveSet.has(actorId) || roles[actorId] !== 'imposter' || action.kind !== 'eliminate') continue;
    if (!eligibleNightTargets(round, config, actorId).includes(action.targetId)) continue;
    if (action.targetId === protectedId) {
      blockedCount += 1;
    } else if (!votedOutSet.has(action.targetId)) {
      // If the same player is both voted out and killed, vote takes precedence (preserves Jester rule).
      targeted.add(action.targetId);
    }
  }

  // Keep elimination order deterministic (by `round.alive` seating order, not submission order).
  const eliminated = round.alive.filter((id) => targeted.has(id));
  const reports = eliminated.map((playerId) => ({ playerId, role: roles[playerId] ?? 'civilian' }));

  // 3. Record Detective private investigations (simultaneous — still learns result even if attacked).
  const detectiveResults: Record<PlayerId, { targetId: PlayerId; isImposter: boolean }[]> = {
    ...night.detectiveResults,
  };
  for (const [actorId, action] of Object.entries(night.actions)) {
    if (!aliveSet.has(actorId) || roles[actorId] !== 'detective' || action.kind !== 'investigate') continue;
    if (!aliveSet.has(action.targetId) || action.targetId === actorId) continue;
    const prev = detectiveResults[actorId] ?? [];
    detectiveResults[actorId] = [
      ...prev,
      { targetId: action.targetId, isImposter: isHunted(roles[action.targetId] ?? 'civilian') },
    ];
  }

  const nextVoteNum = round.eliminations.reduce((n, e) => Math.max(n, e.vote + 1), 0);
  const voteEliminations = voteReport.map((r) => ({
    playerId: r.playerId,
    role: r.role,
    votes: voteOutcome?.votes ?? {},
    tieBrokenRandomly: voteOutcome?.tieBrokenRandomly ?? false,
    vote: nextVoteNum,
    outLoud: false,
    night: false,
  }));
  const killEliminations = reports.map((r) => ({
    playerId: r.playerId,
    role: r.role,
    votes: {},
    tieBrokenRandomly: false,
    vote: nextVoteNum,
    outLoud: false,
    night: true,
  }));

  const removed = new Set([...votedOut, ...eliminated]);
  // If a tied vote candidate was also killed by an Imposter tonight, drop them from the revote pool.
  if (voteOutcome?.needsRevote) {
    const livingTied = voteOutcome.tied.filter((id) => !removed.has(id));
    if (livingTied.length <= 1) {
      voteOutcome = { ...voteOutcome, tied: [], needsRevote: false, nobodyOut: true };
    } else if (livingTied.length !== voteOutcome.tied.length) {
      voteOutcome = { ...voteOutcome, tied: livingTied };
    }
  }
  const outcome: NightOutcome = {
    cycle: night.cycle,
    eliminated,
    blockedCount,
    reports,
    vote: voteOutcome,
    voteReport,
  };

  return {
    ...round,
    alive: round.alive.filter((id) => !removed.has(id)),
    eliminations: [...round.eliminations, ...voteEliminations, ...killEliminations],
    lastVote: voteOutcome ?? round.lastVote,
    night: {
      ...night,
      actions: {},
      healerSelfUsed,
      lastHealedId: protectedId,
      detectiveResults,
      lastOutcome: outcome,
    },
  };
}

/**
 * Evaluates Nightfall victory conditions:
 * - Daytime vote-out of Jester → Jester + Imposters win.
 * - All Imposters eliminated → Civilians win.
 * - Surviving Imposters >= remaining opposing players → Imposters win (parity).
 * - Night elimination of Jester does NOT trigger a Jester victory.
 */
export function evaluateNightfallWin(
  round: RoundState,
):
  | { kind: 'result'; winners: Team[]; reason: 'allCaught' | 'imposterParity' | 'jesterVotedOut' }
  | { kind: 'continue' } {
  const last = round.eliminations[round.eliminations.length - 1];
  if (last) {
    const batch = round.eliminations.filter((e) => e.vote === last.vote);
    if (batch.some((e) => e.role === 'jester' && !e.night)) {
      return { kind: 'result', winners: ['jester', 'imposters'], reason: 'jesterVotedOut' };
    }
  }
  const huntedAlive = round.alive.filter((id) => isHunted(round.setup.roles[id] ?? 'civilian')).length;
  const othersAlive = round.alive.length - huntedAlive;
  if (huntedAlive === 0) return { kind: 'result', winners: ['civilians'], reason: 'allCaught' };
  if (huntedAlive >= othersAlive) return { kind: 'result', winners: ['imposters'], reason: 'imposterParity' };
  return { kind: 'continue' };
}
