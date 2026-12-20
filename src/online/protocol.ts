import type {
  GameConfig,
  GameModeId,
  ModifierId,
  NightAction,
  NightOutcome,
  Phase,
  Player,
  PlayerId,
  ResultReason,
  RoleId,
  RoundSummary,
  SecretView,
  Team,
  VoteOutcome,
} from '../game/types';

export const PROTOCOL_VERSION = 1;
export const MAX_CHAT_LENGTH = 200;
export const CHAT_RATE_MAX = 5;
export const CHAT_RATE_WINDOW_MS = 5_000;
export const ROOM_TTL_MS = 2 * 60 * 60 * 1_000;
export const HOST_DISCONNECT_GRACE_MS = 45_000;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

export type ChatScope = 'lobby' | 'meeting' | 'imposters' | 'ghost';

export interface ChatMessage {
  id: string;
  scope: ChatScope;
  senderId: PlayerId;
  senderName: string;
  text: string;
  sentAt: number;
}

export interface RoomMemberView {
  id: PlayerId;
  name: string;
  connected: boolean;
  ready: boolean;
  isHost: boolean;
  muted: boolean;
  alive: boolean;
}

export interface RevealedEliminationView {
  playerId: PlayerId;
  role: RoleId;
  night: boolean;
}

export interface OnlineResultView {
  winners: Team[];
  reason: ResultReason;
  word: string | null;
  altWord: string | null;
  categoryName: string;
  roles: Record<PlayerId, RoleId>;
  scoreDeltas: Record<PlayerId, number>;
}

/**
 * Strictly allowlisted per-player projection sent by the authoritative server.
 * NEVER contains full `RoundSetup`, other players' roles/words, unrevealed votes,
 * night targets, healer choices, or unauthorized chat channels.
 */
export interface ClientView {
  protocolVersion: number;
  roomCode: string;
  roomStatus: 'lobby' | 'in_game';
  hostId: PlayerId;
  config: GameConfig;
  mode: GameModeId;
  phase: Phase;
  roundNumber: number;
  members: RoomMemberView[];
  scores: Record<PlayerId, number>;
  roundsPlayed: number;
  history: RoundSummary[];
  /** Present when in game. */
  clueOrder: PlayerId[];
  direction: 'clockwise' | 'anticlockwise';
  /** Active Chaos mode twists (visible to all players). */
  modifiers: ModifierId[];
  /** Server-evaluated next valid step so clients never render invalid buttons. */
  nextStep: 'guess' | 'result' | 'continue' | 'wait';
  nextGuesserId: PlayerId | null;
  /** Number of players eliminated in the most recent vote/night batch. */
  lastBatchCount: number;
  /** Current player's private data only. */
  self: {
    playerId: PlayerId;
    isHost: boolean;
    alive: boolean;
    role: RoleId | null;
    secret: SecretView | null;
    hasSubmittedVote: boolean;
    hasSubmittedNightAction: boolean;
    eligibleTargets: PlayerId[];
    detectiveResults: { targetId: PlayerId; isImposter: boolean }[];
    canUseImposterChat: boolean;
  };
  /** Voting status without disclosing unrevealed ballots. */
  voteStatus: {
    active: boolean;
    isRevote: boolean;
    picks: number;
    allowAbstain: boolean;
    candidates: PlayerId[];
    submittedCount: number;
    totalVoters: number;
    lastVote: VoteOutcome | null;
  };
  /** Nightfall status without disclosing private actions. */
  nightStatus: {
    cycle: number;
    active: boolean;
    submittedCount: number;
    totalActors: number;
    lastOutcome: NightOutcome | null;
  };
  /** Final guess state — choices sent ONLY to the active guesser. */
  guessStatus: {
    pendingGuesserId: PlayerId | null;
    choices: string[];
    guessStyle: 'choice' | 'type';
    lastGuess: { playerId: PlayerId; guess: string; correct: boolean } | null;
  };
  eliminations: RevealedEliminationView[];
  /** Populated ONLY when the round has ended (ROUND_RESULT / SCOREBOARD / ANSWER). */
  result: OnlineResultView | null;
  /** Filtered strictly to scopes this player is allowed to see right now. */
  chat: ChatMessage[];
  expiresAt: number;
}

export type ClientCommand =
  | { type: 'SET_READY'; ready: boolean; actionId?: string }
  | { type: 'UPDATE_CONFIG'; patch: Partial<GameConfig>; actionId?: string }
  | { type: 'START_GAME'; actionId?: string }
  | { type: 'KICK_PLAYER'; targetId: PlayerId; actionId?: string }
  | { type: 'MUTE_PLAYER'; targetId: PlayerId; muted: boolean; actionId?: string }
  | { type: 'TRANSFER_HOST'; targetId: PlayerId; actionId?: string }
  | { type: 'LEAVE_ROOM'; actionId?: string }
  | { type: 'START_CLUES'; actionId?: string }
  | { type: 'START_DISCUSSION'; actionId?: string }
  | { type: 'START_NIGHT'; actionId?: string }
  | { type: 'SUBMIT_NIGHT_ACTION'; action: NightAction; actionId?: string }
  | { type: 'START_VOTING'; picks?: number; actionId?: string }
  | { type: 'CAST_VOTE'; targetIds: PlayerId[]; actionId?: string }
  | { type: 'REVEAL_VOTES'; actionId?: string }
  | { type: 'START_REVOTE'; actionId?: string }
  | { type: 'CONFIRM_ELIMINATION'; actionId?: string }
  | { type: 'ACK_NIGHT_REPORT'; actionId?: string }
  | { type: 'START_GUESS'; actionId?: string }
  | { type: 'SUBMIT_GUESS'; guess: string; actionId?: string }
  | { type: 'ACCEPT_GUESS'; playerId: PlayerId; actionId?: string }
  | { type: 'CONTINUE_HUNT'; actionId?: string }
  | { type: 'FINISH_ROUND'; actionId?: string }
  | { type: 'SHOW_SCOREBOARD'; actionId?: string }
  | { type: 'NEXT_ROUND'; actionId?: string }
  | { type: 'RETURN_TO_LOBBY'; actionId?: string }
  | { type: 'REVEAL_ANSWER'; actionId?: string }
  | { type: 'SEND_CHAT'; scope: ChatScope; text: string; actionId?: string };

export type ServerMessage =
  | { type: 'STATE'; view: ClientView }
  | { type: 'CHAT'; message: ChatMessage }
  | { type: 'ERROR'; code: string; message: string }
  | { type: 'KICKED'; reason: string }
  | { type: 'PONG'; ts: number };

export function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Strip ASCII control characters except standard space.
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0 || cleaned.length > MAX_CHAT_LENGTH) return null;
  return cleaned;
}

export function isValidRoomCode(code: unknown): code is string {
  return (
    typeof code === 'string' && code.length === ROOM_CODE_LENGTH && /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{6}$/.test(code)
  );
}

export type { Player };
