import { MODES } from '../modes';
import { isHunted } from '../roles';
import { scoreRound } from '../scoring';
import type { GameConfig, GameState, NightAction, Phase, Player, PlayerId, RoundSetup, RoundState } from '../types';
import { ABSTAIN, allVotesIn, castVote, resolveVote, startVoting } from '../voting';
import { DEFAULT_GAME_CONFIG, keepsScore } from './config';
import { allNightActionsIn, createNightState, resolveNight, submitNightAction } from './night';
import { getNextStep, maxVoteOut } from './outcome';
import type { Seed } from './rng';
import { canTransition, safeRestorePhase } from './stateMachine';
import { cleanText, isGuessCorrect } from './text';
import { validatePlayers } from './validation';

export type GameAction =
  | { type: 'ENTER_SETUP' }
  | { type: 'ENTER_CONFIG' }
  | { type: 'BACK_TO_PLAYERS' }
  | {
      type: 'START_GAME';
      players: Player[];
      config: GameConfig;
      setup: RoundSetup;
      roundId: string;
      sessionId: string;
    }
  | { type: 'BEGIN_REVEAL' }
  | { type: 'SHOW_SECRET'; index: number }
  | { type: 'HIDE_SECRET' }
  | { type: 'SECRET_SEEN'; index: number }
  | { type: 'START_CLUES' }
  | { type: 'START_NIGHT'; seed: Seed }
  | { type: 'BEGIN_NIGHT_TURNS' }
  | { type: 'SUBMIT_NIGHT_ACTION'; actorId: PlayerId; action: NightAction }
  | { type: 'RESOLVE_NIGHT' }
  | { type: 'ACK_NIGHT_REPORT' }
  | { type: 'REVEAL_ANSWER' }
  | { type: 'NEXT_CLUE'; index: number }
  | { type: 'ANOTHER_CLUE_ROUND' }
  | { type: 'START_DISCUSSION' }
  /** `picks`: how many players this vote puts out (each voter names that many). Default 1. */
  | { type: 'START_VOTING'; picks?: number }
  /** One pick (`targetId`, ABSTAIN to abstain) or several (`targetIds`, [] to abstain). */
  | { type: 'CAST_VOTE'; voterId: PlayerId; targetId?: PlayerId; targetIds?: PlayerId[] }
  /** The group agreed out loud: these players are out without a phone vote. */
  | { type: 'VOTE_OUT_LOUD'; playerIds: PlayerId[] }
  | { type: 'REVEAL_VOTES'; seed: Seed }
  | { type: 'START_REVOTE' }
  | { type: 'CONFIRM_ELIMINATION' }
  | { type: 'START_GUESS' }
  | { type: 'SUBMIT_GUESS'; playerId: PlayerId; guess: string }
  | { type: 'ACCEPT_GUESS'; playerId: PlayerId }
  | { type: 'CONTINUE_HUNT'; to: 'clues' | 'discussion' }
  | { type: 'FINISH_ROUND' }
  | { type: 'SHOW_SCOREBOARD' }
  | { type: 'NEXT_ROUND'; setup: RoundSetup; roundId: string }
  | { type: 'END_GAME' }
  | { type: 'EXIT_GAME' }
  | { type: 'RESTORE'; state: GameState }
  | { type: 'APP_BACKGROUNDED' }
  | { type: 'RECORD_PEEK'; playerId: PlayerId };

export const HISTORY_LIMIT = 30;

export function createInitialState(config: GameConfig = DEFAULT_GAME_CONFIG): GameState {
  return {
    phase: 'IDLE',
    sessionId: '',
    players: [],
    config,
    round: null,
    scores: {},
    roundsPlayed: 0,
    history: [],
  };
}

/** Moves to `to` if the state machine allows it; otherwise returns the state unchanged. */
function go(state: GameState, to: Phase, patch: Partial<GameState> = {}): GameState {
  if (!canTransition(state.phase, to)) return state;
  return { ...state, ...patch, phase: to };
}

function withRound(state: GameState, to: Phase, patch: Partial<RoundState>): GameState {
  if (!state.round) return state;
  return go(state, to, { round: { ...state.round, ...patch } });
}

export function createRoundState(
  id: string,
  number: number,
  players: readonly Player[],
  setup: RoundSetup,
  nightfall = false,
): RoundState {
  const hunted = players.filter((p) => isHunted(setup.roles[p.id] ?? 'civilian')).length;
  return {
    id,
    number,
    setup,
    revealIndex: 0,
    clueOrder: setup.clueOrder.slice(),
    clueIndex: 0,
    clueRound: 1,
    alive: players.map((p) => p.id),
    eliminations: [],
    eliminationsAllowed: nightfall ? players.length : hunted,
    skippedVotes: 0,
    voting: null,
    lastVote: null,
    guesses: [],
    pendingGuesser: null,
    result: null,
    peeks: [],
    night: null,
  };
}

/** Full game talks on DISCUSSION, Words only on REVEAL_COMPLETE; Nightfall always votes from DISCUSSION. */
function readyToVote(state: GameState): boolean {
  if (MODES[state.config.mode].hasNightPhase) return state.phase === 'DISCUSSION';
  return (
    state.config.voting &&
    ((state.phase === 'DISCUSSION' && state.config.playStyle === 'full') ||
      (state.phase === 'REVEAL_COMPLETE' && state.config.playStyle === 'simple'))
  );
}

/** A vote may put out 1 … one per hidden player still at large. */
function validVoteSize(round: RoundState, n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= maxVoteOut(round);
}

function nextVoteNumber(round: RoundState): number {
  return round.eliminations.reduce((n, e) => Math.max(n, e.vote + 1), 0);
}

function setupMatchesPlayers(setup: RoundSetup, players: readonly Player[], config: GameConfig): boolean {
  const ids = players.map((p) => p.id);
  const roleIds = Object.keys(setup.roles);
  const needsWord = MODES[config.mode].usesWords;
  return (
    roleIds.length === ids.length &&
    ids.every((id) => setup.roles[id] !== undefined) &&
    setup.clueOrder.length === ids.length &&
    ids.every((id) => setup.clueOrder.includes(id)) &&
    (!needsWord || setup.word.word.trim().length > 0)
  );
}

export function gameReducer(state: GameState, action: GameAction): GameState {
  const round = state.round;
  switch (action.type) {
    case 'ENTER_SETUP':
      return go(state, 'PLAYER_SETUP');
    case 'ENTER_CONFIG':
      return go(state, 'CONFIGURATION');
    case 'BACK_TO_PLAYERS':
      return go(state, 'PLAYER_SETUP');

    case 'START_GAME': {
      if (!['IDLE', 'PLAYER_SETUP', 'CONFIGURATION', 'GAME_COMPLETE'].includes(state.phase)) return state;
      if (validatePlayers(action.players).length > 0) return state;
      if (!setupMatchesPlayers(action.setup, action.players, action.config)) return state;
      const players = action.players.map((p) => ({ id: p.id, name: cleanText(p.name) }));
      const scores: Record<PlayerId, number> = {};
      for (const p of players) scores[p.id] = 0;
      const nightfall = !!MODES[action.config.mode].hasNightPhase;
      return go(state, 'WORD_GENERATED', {
        sessionId: action.sessionId,
        players,
        config: action.config,
        round: createRoundState(action.roundId, 1, players, action.setup, nightfall),
        scores,
        roundsPlayed: 0,
        history: [],
      });
    }

    case 'BEGIN_REVEAL':
      if (!round) return state;
      return withRound(state, 'ROLE_REVEAL_INTRO', { revealIndex: 0 });

    case 'SHOW_SECRET':
      if (!round || state.phase !== 'ROLE_REVEAL_INTRO' || action.index !== round.revealIndex) return state;
      return go(state, 'ROLE_REVEAL');

    case 'HIDE_SECRET':
    case 'APP_BACKGROUNDED':
      if (state.phase !== 'ROLE_REVEAL') return state;
      return go(state, 'ROLE_REVEAL_INTRO');

    case 'SECRET_SEEN': {
      if (!round || state.phase !== 'ROLE_REVEAL' || action.index !== round.revealIndex) return state;
      const next = round.revealIndex + 1;
      if (next >= state.players.length) return withRound(state, 'REVEAL_COMPLETE', { revealIndex: next });
      return withRound(state, 'ROLE_REVEAL_INTRO', { revealIndex: next });
    }

    case 'START_CLUES':
      if (state.phase !== 'REVEAL_COMPLETE' || !round || state.config.playStyle !== 'full') return state;
      if (MODES[state.config.mode].hasNightPhase) return state;
      return withRound(state, 'CLUE_PHASE', { clueIndex: 0, clueRound: 1 });

    case 'START_NIGHT': {
      if (!round || !MODES[state.config.mode].hasNightPhase) return state;
      if (
        state.phase !== 'REVEAL_COMPLETE' &&
        state.phase !== 'ELIMINATION' &&
        state.phase !== 'VOTE_RESULT' &&
        state.phase !== 'NIGHT_REPORT'
      ) {
        return state;
      }
      if (state.phase !== 'REVEAL_COMPLETE' && getNextStep(state).kind !== 'continue') return state;
      const nextCycle = (round.night?.cycle ?? 0) + 1;
      return withRound(state, 'NIGHT_INTRO', {
        night: createNightState(round.alive, nextCycle, action.seed, round.night),
        clueOrder: round.clueOrder.filter((id) => round.alive.includes(id)),
        lastVote: null,
        voting: null,
      });
    }

    case 'BEGIN_NIGHT_TURNS':
      if (state.phase !== 'NIGHT_INTRO' || !round?.night) return state;
      return go(state, 'NIGHT_TURN');

    case 'SUBMIT_NIGHT_ACTION': {
      if (state.phase !== 'NIGHT_TURN' || !round?.night) return state;
      if (round.night.order[round.night.turnIndex] !== action.actorId) return state;
      const nextRound = submitNightAction(round, state.config, action.actorId, action.action, true);
      if (nextRound === round) return state;
      return go(state, 'NIGHT_TURN', { round: nextRound });
    }

    case 'RESOLVE_NIGHT': {
      if (state.phase !== 'NIGHT_TURN' || !round?.night) return state;
      if (!allNightActionsIn(round.night, round.alive)) return state;
      const resolved = resolveNight(round, state.config);
      return go(state, 'NIGHT_REPORT', { round: resolved });
    }

    case 'ACK_NIGHT_REPORT': {
      if (state.phase !== 'NIGHT_REPORT' || !round) return state;
      if (getNextStep(state).kind !== 'continue') return state;
      return go(state, 'DISCUSSION');
    }

    case 'REVEAL_ANSWER': {
      // Voting off: the group has talked and voted out loud; show who was who. Words only answers
      // after the reveal, the Full game after the discussion.
      const talked =
        (state.phase === 'REVEAL_COMPLETE' && state.config.playStyle === 'simple') ||
        (state.phase === 'DISCUSSION' && state.config.playStyle === 'full');
      if (!round || !talked || state.config.voting) return state;
      return go(state, 'ANSWER', { roundsPlayed: state.roundsPlayed + 1 });
    }

    case 'NEXT_CLUE':
      if (state.phase !== 'CLUE_PHASE' || !round || action.index !== round.clueIndex) return state;
      if (round.clueIndex >= round.clueOrder.length) return state;
      return withRound(state, 'CLUE_PHASE', { clueIndex: round.clueIndex + 1 });

    case 'ANOTHER_CLUE_ROUND':
      if (state.phase !== 'CLUE_PHASE' || !round || round.clueIndex < round.clueOrder.length) return state;
      return withRound(state, 'CLUE_PHASE', { clueIndex: 0, clueRound: round.clueRound + 1 });

    case 'START_DISCUSSION':
      if (state.phase !== 'CLUE_PHASE' || !round) return state;
      return go(state, 'DISCUSSION');

    case 'START_VOTING': {
      // Full game votes after the discussion; Words only after talking with the phone down.
      // Nightfall always votes 1 player out per day vote.
      const nightfall = !!MODES[state.config.mode].hasNightPhase;
      const picks = nightfall ? 1 : (action.picks ?? 1);
      if (!round || !readyToVote(state) || (!nightfall && !validVoteSize(round, picks))) return state;
      return withRound(state, 'VOTING', {
        voting: startVoting(round.alive, undefined, state.config.allowAbstain, picks),
        lastVote: null,
      });
    }

    case 'VOTE_OUT_LOUD': {
      if (!round || !readyToVote(state) || MODES[state.config.mode].hasNightPhase) return state;
      const ids = action.playerIds;
      const valid =
        validVoteSize(round, ids.length) &&
        new Set(ids).size === ids.length &&
        ids.every((id) => round.alive.includes(id));
      if (!valid) return state;
      const vote = nextVoteNumber(round);
      return withRound(state, 'ELIMINATION', {
        alive: round.alive.filter((id) => !ids.includes(id)),
        eliminations: [
          ...round.eliminations,
          ...ids.map((playerId) => ({
            playerId,
            role: round.setup.roles[playerId] ?? 'civilian',
            votes: {},
            tieBrokenRandomly: false,
            vote,
            outLoud: true,
          })),
        ],
        voting: null,
        lastVote: null,
      });
    }

    case 'CAST_VOTE': {
      if (state.phase !== 'VOTING' || !round?.voting) return state;
      const one = action.targetId;
      const targets = action.targetIds ?? (one === undefined ? null : one === ABSTAIN ? [] : [one]);
      if (!targets) return state;
      const voting = castVote(round.voting, action.voterId, targets);
      if (voting === round.voting) return state;
      return withRound(state, 'VOTING', { voting });
    }

    case 'REVEAL_VOTES': {
      if (state.phase !== 'VOTING' || !round?.voting || !allVotesIn(round.voting)) return state;
      const outcome = resolveVote(round.voting, state.config.tieRule, action.seed);
      // Places nobody got a vote for are used up now; with nobody out there is nothing to confirm.
      return withRound(state, 'VOTE_RESULT', {
        lastVote: outcome,
        skippedVotes: round.skippedVotes + outcome.unfilled,
        ...(outcome.nobodyOut ? { voting: null } : {}),
      });
    }

    case 'START_REVOTE': {
      if ((state.phase !== 'VOTE_RESULT' && state.phase !== 'NIGHT_REPORT') || !round?.lastVote?.needsRevote) {
        return state;
      }
      // Only the tied players still alive, for the places still open; anyone already out stays out.
      const { tied, revotePicks, alreadyOut } = round.lastVote;
      const livingTied = tied.filter((id) => round.alive.includes(id));
      if (livingTied.length < 2) return state;
      const voting = startVoting(round.alive, livingTied, state.config.allowAbstain, revotePicks, alreadyOut);
      return withRound(state, 'VOTING', { voting: { ...voting, isRevote: true }, lastVote: null });
    }

    case 'CONFIRM_ELIMINATION': {
      const outcome = round?.lastVote;
      if (state.phase !== 'VOTE_RESULT' || !round || !outcome || outcome.eliminated.length === 0) return state;
      const out = outcome.eliminated;
      if (!out.every((id) => round.alive.includes(id))) return state;
      const vote = nextVoteNumber(round);
      return withRound(state, 'ELIMINATION', {
        alive: round.alive.filter((id) => !out.includes(id)),
        eliminations: [
          ...round.eliminations,
          ...out.map((playerId) => ({
            playerId,
            role: round.setup.roles[playerId] ?? 'civilian',
            votes: outcome.votes,
            tieBrokenRandomly: outcome.tieBrokenRandomly,
            vote,
            outLoud: false,
          })),
        ],
        voting: null,
      });
    }

    case 'START_GUESS': {
      // After a wrong guess, the next imposter caught in the same vote gets their turn.
      const step = getNextStep(state);
      if ((state.phase !== 'ELIMINATION' && state.phase !== 'IMPOSTER_GUESS') || step.kind !== 'guess') return state;
      return withRound(state, 'IMPOSTER_GUESS', { pendingGuesser: step.playerId });
    }

    case 'SUBMIT_GUESS': {
      if (state.phase !== 'IMPOSTER_GUESS' || !round || round.pendingGuesser !== action.playerId) return state;
      if (round.guesses.some((g) => g.playerId === action.playerId)) return state;
      const guess = cleanText(action.guess);
      if (guess.length === 0) return state;
      const correct = isGuessCorrect(guess, round.setup.word.word);
      return withRound(state, 'IMPOSTER_GUESS', {
        guesses: [...round.guesses, { playerId: action.playerId, guess, correct, acceptedByGroup: false }],
      });
    }

    case 'ACCEPT_GUESS': {
      if (state.phase !== 'IMPOSTER_GUESS' || !round) return state;
      const existing = round.guesses.find((g) => g.playerId === action.playerId);
      if (!existing || existing.correct) return state;
      return withRound(state, 'IMPOSTER_GUESS', {
        guesses: round.guesses.map((g) =>
          g.playerId === action.playerId ? { ...g, correct: true, acceptedByGroup: true } : g,
        ),
      });
    }

    case 'CONTINUE_HUNT': {
      if (!round || getNextStep(state).kind !== 'continue') return state;
      const clueOrder = round.clueOrder.filter((id) => round.alive.includes(id));
      const patch: Partial<RoundState> = { pendingGuesser: null, lastVote: null, voting: null, clueOrder };
      // Words only has no clue or discussion screens: back to talking out loud.
      if (MODES[state.config.mode].hasNightPhase) return state; // Nightfall uses START_NIGHT with a seed.
      if (state.config.playStyle === 'simple') {
        return withRound(state, 'REVEAL_COMPLETE', patch);
      }
      if (action.to === 'clues') {
        return withRound(state, 'CLUE_PHASE', { ...patch, clueIndex: 0, clueRound: round.clueRound + 1 });
      }
      return withRound(state, 'DISCUSSION', patch);
    }

    case 'FINISH_ROUND': {
      const step = getNextStep(state);
      if (!round || step.kind !== 'result') return state;
      const scoring = keepsScore(state.config) ? state.config.scoring : { ...state.config.scoring, enabled: false };
      const { deltas, breakdown } = scoreRound(round, scoring, step.winners, step.reason);
      const scores = { ...state.scores };
      for (const [id, pts] of Object.entries(deltas)) scores[id] = (scores[id] ?? 0) + pts;
      const summary = {
        number: round.number,
        word: round.setup.word.word,
        altWord: round.setup.altWord,
        categoryName: round.setup.word.categoryName,
        winners: step.winners,
        reason: step.reason,
      };
      return go(state, 'ROUND_RESULT', {
        round: {
          ...round,
          pendingGuesser: null,
          result: { winners: step.winners, reason: step.reason, scoreDeltas: deltas, breakdown },
        },
        scores,
        roundsPlayed: state.roundsPlayed + 1,
        history: [...state.history, summary].slice(-HISTORY_LIMIT),
      });
    }

    case 'SHOW_SCOREBOARD':
      if (!round?.result) return state;
      return go(state, 'SCOREBOARD');

    case 'NEXT_ROUND': {
      const finished =
        state.phase === 'SCOREBOARD' ||
        state.phase === 'ANSWER' ||
        (state.phase === 'ROUND_RESULT' &&
          state.config.playStyle === 'simple' &&
          !MODES[state.config.mode].hasNightPhase);
      if (!finished || !round) return state;
      if (!setupMatchesPlayers(action.setup, state.players, state.config)) return state;
      const nightfall = !!MODES[state.config.mode].hasNightPhase;
      return go(state, 'WORD_GENERATED', {
        round: createRoundState(action.roundId, round.number + 1, state.players, action.setup, nightfall),
      });
    }

    case 'END_GAME':
      if (state.phase !== 'SCOREBOARD') return state;
      // Drop the finished round's secrets; only the public summary stays.
      return go(state, 'GAME_COMPLETE', { round: null });

    case 'EXIT_GAME':
      return { ...createInitialState(state.config) };

    case 'RESTORE':
      if (state.phase !== 'IDLE') return state;
      return { ...action.state, phase: safeRestorePhase(action.state.phase) };

    case 'RECORD_PEEK': {
      const canPeek =
        state.phase === 'CLUE_PHASE' ||
        state.phase === 'DISCUSSION' ||
        (state.phase === 'REVEAL_COMPLETE' && state.config.playStyle === 'simple');
      if (!round || !canPeek) return state;
      if (!round.alive.includes(action.playerId)) return state;
      return { ...state, round: { ...round, peeks: [...round.peeks, action.playerId] } };
    }

    default:
      return state;
  }
}
