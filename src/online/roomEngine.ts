import { DEFAULT_GAME_CONFIG, sanitizeConfig } from '../game/engine/config';
import { allNightActionsIn, eligibleNightTargets, resolveNight, submitNightAction } from '../game/engine/night';
import { getNextStep, lastBatch, maxVoteOut } from '../game/engine/outcome';
import { createInitialState, type GameAction, gameReducer } from '../game/engine/reducer';
import type { Seed } from '../game/engine/rng';
import { getSecretView } from '../game/engine/secrets';
import { createRoundSetup } from '../game/engine/setup';
import { charLength, cleanText, MAX_NAME_LENGTH, normalizeKey } from '../game/engine/text';
import { MAX_PLAYERS, MODES, NIGHTFALL_MAX_PLAYERS, imposterIsUnaware } from '../game/modes';
import { resolveVote, startVoting } from '../game/voting';
import type { GameConfig, GameState, Player, PlayerId, WordSource } from '../game/types';
import {
  CHAT_RATE_MAX,
  CHAT_RATE_WINDOW_MS,
  type ChatMessage,
  type ChatScope,
  type ClientCommand,
  type ClientView,
  HOST_DISCONNECT_GRACE_MS,
  PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_TTL_MS,
  sanitizeChatText,
} from './protocol';

export interface CryptoProvider {
  randomBytes(length: number): Uint8Array;
  randomSeed(): Seed;
}

export function defaultCryptoProvider(): CryptoProvider {
  const fill = (buf: Uint8Array<ArrayBuffer>) => {
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(buf);
      return;
    }
    throw new Error('CSPRNG unavailable — refusing to generate insecure online tokens.');
  };
  return {
    randomBytes(length: number) {
      const buf = new Uint8Array(new ArrayBuffer(length));
      fill(buf);
      return buf;
    },
    randomSeed(): Seed {
      const b = new Uint8Array(new ArrayBuffer(16));
      fill(b);
      const v = new DataView(b.buffer);
      return [v.getUint32(0), v.getUint32(4), v.getUint32(8), v.getUint32(12)];
    },
  };
}

export function generateRoomCode(crypto: CryptoProvider): string {
  const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i]! % ROOM_CODE_ALPHABET.length]!;
  }
  return out;
}

export function generateSessionToken(crypto: CryptoProvider): string {
  const bytes = crypto.randomBytes(32);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, '0');
  return hex;
}

interface MemberRecord {
  id: PlayerId;
  name: string;
  token: string;
  ready: boolean;
  connected: boolean;
  muted: boolean;
  joinedAt: number;
  disconnectedAt: number | null;
  chatTimestamps: number[];
  lastChatText: string;
  lastChatAt: number;
}

export type CommandResult =
  | { ok: true; broadcast: boolean; chatMessage?: ChatMessage; kickedPlayerId?: PlayerId }
  | { ok: false; code: string; message: string };

export interface SerializedRoom {
  roomCode: string;
  hostId: PlayerId;
  members: MemberRecord[];
  config: GameConfig;
  status: 'lobby' | 'in_game';
  game: GameState;
  onlineVotes: Record<PlayerId, PlayerId[]>;
  chat: ChatMessage[];
  actionOrder: string[];
  recentWords: string[];
  expiresAt: number;
  seq: number;
}

const MAX_CHAT_HISTORY = 120;
const MAX_ACTION_IDS = 500;

/**
 * Pure, server-authoritative multiplayer room engine.
 * Reuses the exact existing `src/game/` reducer, setup, voting, and Nightfall rules.
 * Runs identically in Cloudflare Workers Durable Objects, Node.js WebSocket server, and Jest.
 */
export class RoomEngine {
  readonly roomCode: string;
  readonly wordSource: WordSource;
  readonly crypto: CryptoProvider;
  private hostId: PlayerId = '';
  private members = new Map<PlayerId, MemberRecord>();
  private tokenIndex = new Map<string, PlayerId>();
  private config: GameConfig = { ...DEFAULT_GAME_CONFIG, playStyle: 'full', voting: true };
  private status: 'lobby' | 'in_game' = 'lobby';
  private game: GameState = createInitialState(this.config);
  /** Simultaneous unordered ballots for online voting (NEVER uses sequential voterIndex). */
  private onlineVotes: Record<PlayerId, PlayerId[]> = {};
  private chat: ChatMessage[] = [];
  private seenActions = new Set<string>();
  private actionOrder: string[] = [];
  private recentWords: string[] = [];
  private expiresAt: number;
  private seq = 0;

  constructor(
    roomCode: string,
    wordSource: WordSource,
    crypto: CryptoProvider = defaultCryptoProvider(),
    now = Date.now(),
  ) {
    this.roomCode = roomCode;
    this.wordSource = wordSource;
    this.crypto = crypto;
    this.expiresAt = now + ROOM_TTL_MS;
  }

  private touch(now = Date.now()) {
    this.expiresAt = now + ROOM_TTL_MS;
  }

  isExpired(now = Date.now()): boolean {
    return now >= this.expiresAt;
  }

  getHostId(): PlayerId {
    return this.hostId;
  }

  getMemberIds(): PlayerId[] {
    return [...this.members.keys()];
  }

  private nextId(prefix: string): string {
    const b = this.crypto.randomBytes(6);
    let hex = '';
    for (let i = 0; i < b.length; i++) hex += b[i]!.toString(16).padStart(2, '0');
    return `${prefix}_${hex}_${++this.seq}`;
  }

  private recordAction(playerId: PlayerId, actionId?: string): boolean {
    if (!actionId) return true;
    const key = `${playerId}:${actionId}`;
    if (this.seenActions.has(key)) return false;
    this.seenActions.add(key);
    this.actionOrder.push(key);
    if (this.actionOrder.length > MAX_ACTION_IDS) {
      const oldest = this.actionOrder.shift()!;
      this.seenActions.delete(oldest);
    }
    return true;
  }

  /** Periodic hook for Worker alarms / Node interval: runs host disconnect transfer. */
  checkMaintenance(now = Date.now()): boolean {
    return this.maybeTransferHost(now);
  }

  private pruneActivePlayer(playerId: PlayerId) {
    const round = this.game.round;
    if (this.status !== 'in_game' || !round) return;
    const alive = round.alive.filter((id) => id !== playerId);
    const clueOrder = round.clueOrder.filter((id) => id !== playerId);
    let nextRound = { ...round, alive, clueOrder };

    // Remove departed player from voters, candidates, and already-cast ballots targeting them.
    if (this.game.phase === 'VOTING' && nextRound.voting) {
      const nextVotes: Record<PlayerId, PlayerId[]> = {};
      for (const [voter, targets] of Object.entries(this.onlineVotes)) {
        if (voter === playerId) continue;
        if (targets.length === 0) {
          nextVotes[voter] = [];
        } else if (!targets.includes(playerId)) {
          nextVotes[voter] = targets;
        }
        // If a voter had picked the departed player, leave them unset so they can re-vote.
      }
      this.onlineVotes = nextVotes;
      const voters = nextRound.voting.voters.filter((id) => id !== playerId);
      const candidates = nextRound.voting.candidates.filter((id) => id !== playerId);
      const voting = { ...nextRound.voting, voters, candidates };
      nextRound = { ...nextRound, voting };
      if (voters.length > 0 && voters.every((v) => this.onlineVotes[v] !== undefined)) {
        const finalized = { ...voting, votes: { ...this.onlineVotes }, voterIndex: voters.length };
        const outcome = resolveVote(finalized, this.game.config.tieRule, this.crypto.randomSeed());
        this.game = {
          ...this.game,
          phase: 'VOTE_RESULT',
          round: {
            ...nextRound,
            voting: outcome.nobodyOut ? null : finalized,
            lastVote: outcome,
            skippedVotes: nextRound.skippedVotes + outcome.unfilled,
          },
        };
        this.onlineVotes = {};
        return;
      }
    }

    if (this.game.phase === 'VOTE_RESULT' && nextRound.lastVote?.tied.includes(playerId)) {
      const tied = nextRound.lastVote.tied.filter((id) => id !== playerId);
      nextRound = {
        ...nextRound,
        lastVote: { ...nextRound.lastVote, tied, needsRevote: tied.length > 1 },
      };
    }

    // Remove departed actor from active Nightfall turn and auto-resolve if all remaining actors submitted.
    if (this.game.phase === 'NIGHT_TURN' && nextRound.night) {
      const order = nextRound.night.order.filter((id) => id !== playerId);
      const actions = { ...nextRound.night.actions };
      delete actions[playerId];
      nextRound = { ...nextRound, night: { ...nextRound.night, order, actions } };
      if (order.length > 0 && allNightActionsIn(nextRound.night!, alive)) {
        const resolved = resolveNight(nextRound, this.game.config, this.crypto.randomSeed());
        this.game = { ...this.game, phase: 'NIGHT_REPORT', round: resolved };
        return;
      }
    }

    this.game = { ...this.game, round: nextRound };
  }

  createMember(
    rawName: string,
    now = Date.now(),
  ): { ok: true; playerId: PlayerId; sessionToken: string } | { ok: false; code: string; message: string } {
    this.touch(now);
    if (this.status !== 'lobby') return { ok: false, code: 'GAME_IN_PROGRESS', message: 'Game already started.' };
    const maxAllowed = this.config.mode === 'nightfall' ? NIGHTFALL_MAX_PLAYERS : MAX_PLAYERS;
    if (this.members.size >= maxAllowed) return { ok: false, code: 'ROOM_FULL', message: 'Room is full.' };
    const name = cleanText(rawName);
    if (charLength(name) === 0 || charLength(name) > MAX_NAME_LENGTH) {
      return { ok: false, code: 'INVALID_NAME', message: 'Name must be 1–20 characters.' };
    }
    const key = normalizeKey(name);
    for (const m of this.members.values()) {
      if (normalizeKey(m.name) === key) {
        return { ok: false, code: 'NAME_TAKEN', message: 'That name is already taken in this room.' };
      }
    }
    const id = this.nextId('p');
    const token = generateSessionToken(this.crypto);
    const record: MemberRecord = {
      id,
      name,
      token,
      ready: false,
      connected: true,
      muted: false,
      joinedAt: now,
      disconnectedAt: null,
      chatTimestamps: [],
      lastChatText: '',
      lastChatAt: 0,
    };
    this.members.set(id, record);
    this.tokenIndex.set(token, id);
    if (!this.hostId) {
      this.hostId = id;
      record.ready = true;
    }
    return { ok: true, playerId: id, sessionToken: token };
  }

  authenticateToken(token: string, now = Date.now()): PlayerId | null {
    if (typeof token !== 'string' || token.length < 16) return null;
    const id = this.tokenIndex.get(token) ?? null;
    if (!id) return null;
    const m = this.members.get(id);
    if (!m) return null;
    m.connected = true;
    m.disconnectedAt = null;
    this.touch(now);
    return id;
  }

  markDisconnected(playerId: PlayerId, now = Date.now()) {
    const m = this.members.get(playerId);
    if (!m) return;
    m.connected = false;
    m.disconnectedAt = now;
  }

  /** Transfers host if the current host left or stayed disconnected past the grace period. */
  maybeTransferHost(now = Date.now()): boolean {
    const host = this.members.get(this.hostId);
    const expired =
      host && !host.connected && host.disconnectedAt !== null && now - host.disconnectedAt >= HOST_DISCONNECT_GRACE_MS;
    if (host && !expired) return false;
    const candidates = [...this.members.values()]
      .filter((m) => m.connected && m.id !== this.hostId)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    if (candidates.length === 0) return false;
    this.hostId = candidates[0]!.id;
    return true;
  }

  private playersList(): Player[] {
    return [...this.members.values()].map((m) => ({ id: m.id, name: m.name }));
  }

  private dispatchLocal(action: GameAction): boolean {
    const prev = this.game;
    const next = gameReducer(prev, action);
    if (next === prev) return false;
    this.game = next;
    return true;
  }

  private canUseImposterChat(playerId: PlayerId): boolean {
    if (this.status !== 'in_game' || !this.game.round) return false;
    if (!this.config.impostersSeeTeammates) return false;
    if (imposterIsUnaware(this.config.mode)) return false;
    if (!this.game.round.alive.includes(playerId)) return false;
    const role = this.game.round.setup.roles[playerId];
    return (
      role === 'imposter' || (this.config.mode === 'undercover' && this.config.undercoverAware && role === 'undercover')
    );
  }

  private visibleChatFor(playerId: PlayerId): ChatMessage[] {
    if (this.status === 'lobby') return this.chat.filter((c) => c.scope === 'lobby');
    const round = this.game.round;
    if (!round) return this.chat.filter((c) => c.scope === 'lobby');
    const alive = round.alive.includes(playerId);
    if (!alive) {
      // Eliminated players see ONLY ghost chat (cannot read living/imposter private channels).
      return this.chat.filter((c) => c.scope === 'ghost');
    }
    const impChat = this.canUseImposterChat(playerId);
    // During an active game, hide closed lobby chat so badge count matches visible messages.
    return this.chat.filter((c) => c.scope === 'meeting' || (c.scope === 'imposters' && impChat));
  }

  handleCommand(playerId: PlayerId, cmd: ClientCommand, now = Date.now()): CommandResult {
    this.touch(now);
    const member = this.members.get(playerId);
    if (!member) return { ok: false, code: 'UNAUTHORIZED', message: 'Not a member of this room.' };
    if (!this.recordAction(playerId, cmd.actionId)) return { ok: true, broadcast: false };

    const isHost = playerId === this.hostId;
    const err = (code: string, message: string): CommandResult => ({ ok: false, code, message });

    switch (cmd.type) {
      case 'SET_READY': {
        if (this.status !== 'lobby') return err('BAD_PHASE', 'Only in lobby.');
        member.ready = !!cmd.ready;
        return { ok: true, broadcast: true };
      }

      case 'UPDATE_CONFIG': {
        if (!isHost) return err('HOST_ONLY', 'Only the host can change game settings.');
        if (this.status !== 'lobby') return err('BAD_PHASE', 'Only in lobby.');
        // Online always enforces full phone voting so a modified client cannot soft-lock rounds.
        this.config = sanitizeConfig({ ...this.config, ...cmd.patch, playStyle: 'full', voting: true });
        return { ok: true, broadcast: true };
      }

      case 'KICK_PLAYER': {
        if (!isHost) return err('HOST_ONLY', 'Only the host can kick players.');
        if (cmd.targetId === playerId) return err('INVALID_TARGET', 'Cannot kick yourself.');
        const target = this.members.get(cmd.targetId);
        if (!target) return err('NOT_FOUND', 'Player not found.');
        this.members.delete(cmd.targetId);
        this.tokenIndex.delete(target.token);
        this.pruneActivePlayer(cmd.targetId);
        return { ok: true, broadcast: true, kickedPlayerId: cmd.targetId };
      }

      case 'MUTE_PLAYER': {
        if (!isHost) return err('HOST_ONLY', 'Only the host can mute players.');
        const target = this.members.get(cmd.targetId);
        if (!target) return err('NOT_FOUND', 'Player not found.');
        target.muted = !!cmd.muted;
        return { ok: true, broadcast: true };
      }

      case 'TRANSFER_HOST': {
        if (!isHost) return err('HOST_ONLY', 'Only the host can transfer host.');
        if (!this.members.has(cmd.targetId)) return err('NOT_FOUND', 'Player not found.');
        this.hostId = cmd.targetId;
        return { ok: true, broadcast: true };
      }

      case 'LEAVE_ROOM': {
        this.members.delete(playerId);
        this.tokenIndex.delete(member.token);
        this.pruneActivePlayer(playerId);
        if (playerId === this.hostId) {
          this.hostId = '';
          this.maybeTransferHost(now);
        }
        return { ok: true, broadcast: true };
      }

      case 'START_GAME': {
        if (!isHost) return err('HOST_ONLY', 'Only the host can start the game.');
        const players = this.playersList();
        const res = createRoundSetup(players, this.config, this.wordSource, this.crypto.randomSeed(), this.recentWords);
        if (!res.ok) return err('INVALID_SETUP', res.errors.join(','));
        const ok = this.dispatchLocal({
          type: 'START_GAME',
          players,
          config: this.config,
          setup: res.setup,
          roundId: this.nextId('r'),
          sessionId: this.nextId('s'),
        });
        if (!ok) return err('START_FAILED', 'Could not start game.');
        if (res.setup.word.word.length > 0) {
          this.recentWords = [...this.recentWords.filter((k) => k !== res.setup.word.key), res.setup.word.key].slice(
            -60,
          );
        }
        this.status = 'in_game';
        this.onlineVotes = {};
        // Advance straight to REVEAL_COMPLETE? No: online players view their own card simultaneously in REVEAL_COMPLETE!
        this.dispatchLocal({ type: 'BEGIN_REVEAL' });
        // Mark reveal phase directly as REVEAL_COMPLETE in online mode so everyone simultaneously sees their private card!
        this.game = { ...this.game, phase: 'REVEAL_COMPLETE' };
        return { ok: true, broadcast: true };
      }

      case 'START_CLUES': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        if (this.config.mode === 'nightfall') return err('BAD_PHASE', 'Nightfall has no clue phase.');
        return this.dispatchLocal({ type: 'START_CLUES' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot start clues.');
      }

      case 'START_DISCUSSION': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        if (this.game.phase === 'CLUE_PHASE') {
          return this.dispatchLocal({ type: 'START_DISCUSSION' })
            ? { ok: true, broadcast: true }
            : err('BAD_PHASE', 'Cannot start discussion.');
        }
        if (this.game.phase === 'REVEAL_COMPLETE' && this.config.mode !== 'nightfall') {
          this.game = { ...this.game, phase: 'DISCUSSION' };
          return { ok: true, broadcast: true };
        }
        return err('BAD_PHASE', 'Cannot start discussion.');
      }

      case 'START_NIGHT': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        if (!MODES[this.config.mode].hasNightPhase) return err('BAD_MODE', 'Only in Nightfall.');
        const ok1 = this.dispatchLocal({ type: 'START_NIGHT', seed: this.crypto.randomSeed() });
        if (!ok1) return err('BAD_PHASE', 'Cannot start night.');
        this.onlineVotes = {};
        this.dispatchLocal({ type: 'BEGIN_NIGHT_TURNS' });
        return { ok: true, broadcast: true };
      }

      case 'SUBMIT_NIGHT_ACTION': {
        const round = this.game.round;
        if (this.game.phase !== 'NIGHT_TURN' || !round?.night) return err('BAD_PHASE', 'Not in night phase.');
        // Simultaneous online submission (NOT restricted to sequential turnIndex!).
        const nextRound = submitNightAction(round, this.game.config, playerId, cmd.action, false);
        if (nextRound === round) return err('INVALID_ACTION', 'Invalid or duplicate night action.');
        this.game = { ...this.game, round: nextRound };
        if (allNightActionsIn(nextRound.night!, nextRound.alive)) {
          const resolved = resolveNight(nextRound, this.game.config, this.crypto.randomSeed());
          this.game = { ...this.game, phase: 'NIGHT_REPORT', round: resolved };
        }
        return { ok: true, broadcast: true };
      }

      case 'ACK_NIGHT_REPORT': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'ACK_NIGHT_REPORT' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot advance from morning report.');
      }

      case 'START_VOTING': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        const round = this.game.round;
        if (!round) return err('BAD_PHASE', 'No active round.');
        const nightfall = !!MODES[this.config.mode].hasNightPhase;
        const picks = nightfall ? 1 : (cmd.picks ?? 1);
        if (!this.dispatchLocal({ type: 'START_VOTING', picks })) return err('BAD_PHASE', 'Cannot start voting.');
        this.onlineVotes = {};
        return { ok: true, broadcast: true };
      }

      case 'CAST_VOTE': {
        const round = this.game.round;
        if (this.game.phase !== 'VOTING' || !round?.voting) return err('BAD_PHASE', 'Not in voting phase.');
        if (!round.alive.includes(playerId)) return err('DEAD_PLAYER', 'Eliminated players cannot vote.');
        if (this.onlineVotes[playerId] !== undefined) return err('DUPLICATE_VOTE', 'You already voted.');
        const voting = round.voting;
        const targets = cmd.targetIds;
        if (!Array.isArray(targets)) return err('INVALID_VOTE', 'Invalid ballot.');
        if (targets.length === 0) {
          if (!voting.allowAbstain) return err('ABSTAIN_DISABLED', 'Abstaining is off.');
        } else {
          const eligible = voting.candidates.filter((c) => c !== playerId);
          const valid =
            targets.length === voting.picks &&
            new Set(targets).size === targets.length &&
            targets.every((t) => eligible.includes(t));
          if (!valid) return err('INVALID_VOTE', 'Invalid target selection.');
        }
        // Simultaneous unordered online ballot storage!
        this.onlineVotes = { ...this.onlineVotes, [playerId]: targets.slice() };
        const submittedAll = voting.voters.every((v) => this.onlineVotes[v] !== undefined);
        if (submittedAll) {
          const finalized = {
            ...voting,
            votes: { ...this.onlineVotes },
            voterIndex: voting.voters.length,
          };
          const outcome = resolveVote(finalized, this.game.config.tieRule, this.crypto.randomSeed());
          this.game = {
            ...this.game,
            phase: 'VOTE_RESULT',
            round: {
              ...round,
              voting: outcome.nobodyOut ? null : finalized,
              lastVote: outcome,
              skippedVotes: round.skippedVotes + outcome.unfilled,
            },
          };
          this.onlineVotes = {};
        }
        return { ok: true, broadcast: true };
      }

      case 'REVEAL_VOTES': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        const round = this.game.round;
        if (this.game.phase !== 'VOTING' || !round?.voting) return err('BAD_PHASE', 'Not voting.');
        if (!round.voting.voters.every((v) => this.onlineVotes[v] !== undefined)) {
          return err('VOTES_PENDING', 'Waiting for all voters.');
        }
        return { ok: true, broadcast: true };
      }

      case 'START_REVOTE': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        const round = this.game.round;
        if (
          (this.game.phase !== 'VOTE_RESULT' && this.game.phase !== 'NIGHT_REPORT') ||
          !round?.lastVote?.needsRevote
        ) {
          return err('BAD_PHASE', 'No revote needed.');
        }
        const { tied, revotePicks, alreadyOut } = round.lastVote;
        const livingTied = tied.filter((id) => round.alive.includes(id));
        if (livingTied.length < 2) return err('BAD_PHASE', 'Not enough tied players alive.');
        const nextVoting = startVoting(round.alive, livingTied, this.game.config.allowAbstain, revotePicks, alreadyOut);
        this.game = {
          ...this.game,
          phase: 'VOTING',
          round: { ...round, voting: { ...nextVoting, isRevote: true }, lastVote: null },
        };
        this.onlineVotes = {};
        return { ok: true, broadcast: true };
      }

      case 'CONFIRM_ELIMINATION': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'CONFIRM_ELIMINATION' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot confirm elimination.');
      }

      case 'START_GUESS': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'START_GUESS' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot start guess.');
      }

      case 'SUBMIT_GUESS': {
        const ok = this.dispatchLocal({ type: 'SUBMIT_GUESS', playerId, guess: cmd.guess });
        return ok ? { ok: true, broadcast: true } : err('INVALID_GUESS', 'Cannot submit guess.');
      }

      case 'ACCEPT_GUESS': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'ACCEPT_GUESS', playerId: cmd.playerId })
          ? { ok: true, broadcast: true }
          : err('INVALID_ACTION', 'Cannot accept guess.');
      }

      case 'CONTINUE_HUNT': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        if (MODES[this.config.mode].hasNightPhase) {
          const ok1 = this.dispatchLocal({ type: 'START_NIGHT', seed: this.crypto.randomSeed() });
          if (!ok1) return err('BAD_PHASE', 'Cannot start next night.');
          this.dispatchLocal({ type: 'BEGIN_NIGHT_TURNS' });
          return { ok: true, broadcast: true };
        }
        return this.dispatchLocal({ type: 'CONTINUE_HUNT', to: 'discussion' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot continue.');
      }

      case 'FINISH_ROUND': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'FINISH_ROUND' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot finish round.');
      }

      case 'SHOW_SCOREBOARD': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'SHOW_SCOREBOARD' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot show scoreboard.');
      }

      case 'REVEAL_ANSWER': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        return this.dispatchLocal({ type: 'REVEAL_ANSWER' })
          ? { ok: true, broadcast: true }
          : err('BAD_PHASE', 'Cannot reveal answer.');
      }

      case 'NEXT_ROUND': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        const res = createRoundSetup(
          this.playersList(),
          this.config,
          this.wordSource,
          this.crypto.randomSeed(),
          this.recentWords,
        );
        if (!res.ok) return err('INVALID_SETUP', res.errors.join(','));
        const ok = this.dispatchLocal({ type: 'NEXT_ROUND', setup: res.setup, roundId: this.nextId('r') });
        if (!ok) return err('BAD_PHASE', 'Cannot start next round.');
        if (res.setup.word.word.length > 0) {
          this.recentWords = [...this.recentWords.filter((k) => k !== res.setup.word.key), res.setup.word.key].slice(
            -60,
          );
        }
        this.onlineVotes = {};
        this.dispatchLocal({ type: 'BEGIN_REVEAL' });
        this.game = { ...this.game, phase: 'REVEAL_COMPLETE' };
        return { ok: true, broadcast: true };
      }

      case 'RETURN_TO_LOBBY': {
        if (!isHost) return err('HOST_ONLY', 'Host only.');
        this.status = 'lobby';
        this.game = createInitialState(this.config);
        this.onlineVotes = {};
        for (const m of this.members.values()) m.ready = m.id === this.hostId;
        return { ok: true, broadcast: true };
      }

      case 'SEND_CHAT': {
        if (member.muted) return err('MUTED', 'You are muted in this room.');
        const text = sanitizeChatText(cmd.text);
        if (!text) return err('INVALID_CHAT', 'Message must be 1–200 characters.');
        const scope: ChatScope = cmd.scope;

        // Strict server-side chat authorization!
        if (scope === 'lobby') {
          if (this.status !== 'lobby') return err('CHAT_FORBIDDEN', 'Lobby chat is closed.');
        } else if (scope === 'meeting') {
          if (this.status !== 'in_game' || !this.game.round?.alive.includes(playerId)) {
            return err('CHAT_FORBIDDEN', 'Only living players can use meeting chat.');
          }
        } else if (scope === 'imposters') {
          if (!this.canUseImposterChat(playerId)) {
            return err('CHAT_FORBIDDEN', 'Imposter chat is not available to you.');
          }
        } else if (scope === 'ghost') {
          if (this.status !== 'in_game' || this.game.round?.alive.includes(playerId)) {
            return err('CHAT_FORBIDDEN', 'Ghost chat is only for eliminated players.');
          }
        } else {
          return err('CHAT_FORBIDDEN', 'Unknown chat scope.');
        }

        // Token-bucket rate limiting + rapid duplicate suppression.
        member.chatTimestamps = member.chatTimestamps.filter((ts) => now - ts < CHAT_RATE_WINDOW_MS);
        if (member.chatTimestamps.length >= CHAT_RATE_MAX) {
          return err('RATE_LIMITED', 'Too many messages. Slow down.');
        }
        if (member.lastChatText === text && now - member.lastChatAt < 2_000) {
          return err('DUPLICATE_CHAT', 'Duplicate message ignored.');
        }
        member.chatTimestamps.push(now);
        member.lastChatText = text;
        member.lastChatAt = now;

        const message: ChatMessage = {
          id: this.nextId('m'),
          scope,
          senderId: playerId,
          senderName: member.name,
          text,
          sentAt: now,
        };
        this.chat = [...this.chat, message].slice(-MAX_CHAT_HISTORY);
        return { ok: true, broadcast: false, chatMessage: message };
      }

      default:
        return err('UNKNOWN_COMMAND', 'Unknown command.');
    }
  }

  /** Players allowed to receive a newly sent chat message. */
  getChatRecipients(scope: ChatScope): PlayerId[] {
    const out: PlayerId[] = [];
    for (const id of this.members.keys()) {
      if (scope === 'lobby') out.push(id);
      else if (scope === 'meeting' && this.game.round?.alive.includes(id)) out.push(id);
      else if (scope === 'imposters' && this.canUseImposterChat(id)) out.push(id);
      else if (scope === 'ghost' && this.game.round && !this.game.round.alive.includes(id)) out.push(id);
    }
    return out;
  }

  /**
   * Builds the strictly filtered per-player projection.
   * NEVER exposes another player's role, word, vote, night target, healer pick, or private chat.
   */
  projectClientView(playerId: PlayerId): ClientView | null {
    if (!this.members.has(playerId)) return null;
    const round = this.game.round;
    const roundEnded = ['ROUND_RESULT', 'SCOREBOARD', 'GAME_COMPLETE', 'ANSWER'].includes(this.game.phase);
    const alive = round ? round.alive.includes(playerId) : true;
    const secret = round && this.status === 'in_game' ? getSecretView(this.game, playerId) : null;
    const rawRole = round ? (round.setup.roles[playerId] ?? null) : null;
    // Never reveal a hidden role (Lost / Questions / unaware Undercover) through `self.role` either!
    const safeRole = secret ? secret.shownRole : rawRole;
    const voting = round?.voting ?? null;
    const night = round?.night ?? null;

    const eligibleTargets =
      round && this.game.phase === 'NIGHT_TURN' && alive
        ? eligibleNightTargets(round, this.game.config, playerId)
        : round && this.game.phase === 'VOTING' && voting && alive
          ? voting.candidates.filter((c) => c !== playerId)
          : [];

    const detResults = round && night && rawRole === 'detective' ? (night.detectiveResults[playerId] ?? []) : [];

    const guesserId = round?.pendingGuesser ?? null;
    // Scope lastGuess to the active guesser so imposter #2 gets their own input/choices after #1 misses.
    const lastGuessRaw = round && guesserId ? (round.guesses.find((g) => g.playerId === guesserId) ?? null) : null;
    const step = getNextStep(this.game);
    const batchCount = round ? lastBatch(round).length : 0;

    return {
      protocolVersion: PROTOCOL_VERSION,
      roomCode: this.roomCode,
      roomStatus: this.status,
      hostId: this.hostId,
      config: this.config,
      mode: this.config.mode,
      phase: this.status === 'lobby' ? 'IDLE' : this.game.phase,
      roundNumber: round?.number ?? 0,
      members: [...this.members.values()].map((m) => ({
        id: m.id,
        name: m.name,
        connected: m.connected,
        ready: m.ready,
        isHost: m.id === this.hostId,
        muted: m.muted,
        alive: round ? round.alive.includes(m.id) : true,
      })),
      scores: { ...this.game.scores },
      roundsPlayed: this.game.roundsPlayed,
      history: this.game.history.slice(),
      clueOrder: round?.clueOrder ?? [],
      direction: round?.setup.direction ?? 'clockwise',
      modifiers: round ? round.setup.modifiers.slice() : [],
      nextStep: step.kind,
      nextGuesserId: step.kind === 'guess' ? step.playerId : null,
      lastBatchCount: batchCount,
      self: {
        playerId,
        isHost: playerId === this.hostId,
        alive,
        role: safeRole,
        secret,
        hasSubmittedVote: this.onlineVotes[playerId] !== undefined,
        hasSubmittedNightAction: !!(night && night.actions[playerId] !== undefined),
        eligibleTargets,
        detectiveResults: detResults,
        canUseImposterChat: this.canUseImposterChat(playerId),
      },
      voteStatus: {
        active: this.game.phase === 'VOTING' && voting !== null,
        isRevote: voting?.isRevote ?? false,
        picks: voting?.picks ?? 1,
        allowAbstain: voting?.allowAbstain ?? false,
        candidates: voting?.candidates ?? [],
        submittedCount: Object.keys(this.onlineVotes).length,
        totalVoters: voting?.voters.length ?? 0,
        lastVote:
          this.game.phase === 'VOTE_RESULT' && round?.lastVote
            ? {
                ...round.lastVote,
                // Keep individual ballot privacy? Reveal counts/outcome; keep ballots hidden.
                votes: {},
              }
            : null,
      },
      nightStatus: {
        cycle: night?.cycle ?? 0,
        active: this.game.phase === 'NIGHT_TURN' && night !== null,
        submittedCount: night ? Object.keys(night.actions).length : 0,
        totalActors: night ? night.order.length : 0,
        lastOutcome:
          this.game.phase === 'NIGHT_REPORT' && night?.lastOutcome
            ? {
                ...night.lastOutcome,
                // Keep individual ballots private even in unified Nightfall reports.
                vote: night.lastOutcome.vote ? { ...night.lastOutcome.vote, votes: {} } : null,
              }
            : null,
      },
      guessStatus: {
        pendingGuesserId: guesserId,
        choices:
          round && this.game.phase === 'IMPOSTER_GUESS' && guesserId === playerId ? round.setup.guessChoices : [],
        guessStyle: this.config.mode === 'questions' ? 'choice' : this.config.guessStyle,
        lastGuess:
          lastGuessRaw && this.game.phase === 'IMPOSTER_GUESS'
            ? { playerId: lastGuessRaw.playerId, guess: lastGuessRaw.guess, correct: lastGuessRaw.correct }
            : null,
      },
      eliminations: round
        ? round.eliminations.map((e) => ({ playerId: e.playerId, role: e.role, night: !!e.night }))
        : [],
      result:
        round && roundEnded
          ? {
              winners: round.result?.winners ?? [],
              reason: round.result?.reason ?? 'allCaught',
              word: round.setup.word.word.length > 0 ? round.setup.word.word : null,
              altWord: round.setup.altWord,
              categoryName: round.setup.word.categoryName,
              roles: { ...round.setup.roles },
              scoreDeltas: round.result ? { ...round.result.scoreDeltas } : {},
            }
          : null,
      chat: this.visibleChatFor(playerId),
      expiresAt: this.expiresAt,
    };
  }

  /** Serializes a minimal snapshot for Durable Object persistence across hibernation. */
  serialize(): SerializedRoom {
    return {
      roomCode: this.roomCode,
      hostId: this.hostId,
      members: [...this.members.values()].map((m) => ({ ...m, chatTimestamps: m.chatTimestamps.slice() })),
      config: this.config,
      status: this.status,
      game: this.game,
      onlineVotes: { ...this.onlineVotes },
      chat: this.chat.slice(),
      actionOrder: this.actionOrder.slice(),
      recentWords: this.recentWords.slice(),
      expiresAt: this.expiresAt,
      seq: this.seq,
    };
  }

  static fromSerialized(
    data: SerializedRoom,
    wordSource: WordSource,
    crypto: CryptoProvider = defaultCryptoProvider(),
  ): RoomEngine {
    const engine = new RoomEngine(data.roomCode, wordSource, crypto);
    engine.hostId = data.hostId;
    engine.config = sanitizeConfig(data.config);
    engine.status = data.status;
    engine.game = data.game;
    engine.onlineVotes = { ...data.onlineVotes };
    engine.chat = data.chat.slice(-MAX_CHAT_HISTORY);
    engine.actionOrder = data.actionOrder.slice(-MAX_ACTION_IDS);
    engine.seenActions = new Set(engine.actionOrder);
    engine.recentWords = data.recentWords.slice(-60);
    engine.expiresAt = data.expiresAt;
    engine.seq = data.seq;
    for (const m of data.members) {
      engine.members.set(m.id, { ...m, chatTimestamps: m.chatTimestamps.slice() });
      engine.tokenIndex.set(m.token, m.id);
    }
    return engine;
  }

  getMaxVoteOut(): number {
    return this.game.round ? maxVoteOut(this.game.round) : 1;
  }

  getNextStep() {
    return getNextStep(this.game);
  }
}
