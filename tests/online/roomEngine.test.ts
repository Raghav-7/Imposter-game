import { generateRoomCode, RoomEngine, type CryptoProvider } from '../../src/online/roomEngine';
import { HOST_DISCONNECT_GRACE_MS, isValidRoomCode, sanitizeChatText } from '../../src/online/protocol';
import { builtInSource } from '../helpers';

// Re-export check helper using deterministic CSPRNG stub for reproducible tests.
function detCrypto(seed = 1): CryptoProvider {
  let x = seed >>> 0 || 1;
  const next = () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x;
  };
  return {
    randomBytes(len: number) {
      const b = new Uint8Array(len);
      for (let i = 0; i < len; i++) b[i] = next() & 0xff;
      return b;
    },
    randomSeed() {
      return [next(), next(), next(), next()];
    },
  };
}

function makeRoom(
  count: number,
  mode: 'classic' | 'undercover' | 'lost' | 'questions' | 'chaos' | 'nightfall' = 'classic',
  seed = 42,
  extraConfig: Record<string, unknown> = {},
) {
  const crypto = detCrypto(seed);
  const code = generateRoomCode(crypto);
  const room = new RoomEngine(code, builtInSource(), crypto, 1_000);
  const ids: string[] = [];
  const tokens: string[] = [];
  for (let i = 0; i < count; i++) {
    const joined = room.createMember(`Player${i + 1}`, 1_000 + i);
    if (!joined.ok) throw new Error(joined.message);
    ids.push(joined.playerId);
    tokens.push(joined.sessionToken);
  }
  const host = ids[0]!;
  const cfg = room.handleCommand(host, {
    type: 'UPDATE_CONFIG',
    patch: { mode, playStyle: 'full', voting: true, ...extraConfig },
  });
  if (!cfg.ok) throw new Error(cfg.message);
  return { room, code, host, ids, tokens };
}

describe('online protocol helpers', () => {
  it('generates valid 6-char unambiguous room codes', () => {
    const crypto = detCrypto(99);
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode(crypto);
      expect(isValidRoomCode(code)).toBe(true);
      expect(code).not.toMatch(/[0O1IL]/);
    }
  });

  it('sanitizes chat text and enforces length bounds', () => {
    expect(sanitizeChatText('  hello\x00world  ')).toBe('hello world');
    expect(sanitizeChatText('   ')).toBeNull();
    expect(sanitizeChatText('a'.repeat(201))).toBeNull();
  });
});

describe('online room security & zero-leak projections', () => {
  it('civilians NEVER receive imposter identity or altWord; imposters NEVER receive secret word', () => {
    for (const mode of ['classic', 'undercover', 'lost', 'questions', 'chaos'] as const) {
      const { room, host, ids } = makeRoom(6, mode, 10 + mode.length);
      expect(room.handleCommand(host, { type: 'START_GAME' }).ok).toBe(true);
      const anyEnd = ids.map((id) => room.projectClientView(id)!);
      for (const view of anyEnd) {
        expect(view.result).toBeNull();
        expect(JSON.stringify(view)).not.toContain('"setup"');
        expect(JSON.stringify(view)).not.toContain('"actions"');
        expect(view.guessStatus.choices).toEqual([]);
      }
      if (mode === 'classic') {
        const imp = anyEnd.find((v) => v.self.role === 'imposter')!;
        const civ = anyEnd.find((v) => v.self.role === 'civilian')!;
        expect(imp.self.secret?.word).toBeNull();
        expect(civ.self.secret?.word).toBeTruthy();
        expect(JSON.stringify(imp)).not.toContain(civ.self.secret!.word!);
        expect(JSON.stringify(civ)).not.toContain('"imposter"');
      }
      if (mode === 'lost' || mode === 'questions') {
        // Unaware imposters must NOT see role='imposter' anywhere in their projection!
        for (const v of anyEnd) {
          expect(v.self.role).toBe('civilian');
          expect(v.self.secret?.shownRole).toBe('civilian');
          expect(v.self.canUseImposterChat).toBe(false);
        }
      }
    }
  });

  it('simultaneous unordered voting rejects duplicates, self-votes, dead voters, and early reveals', () => {
    const { room, host, ids } = makeRoom(5, 'classic', 7);
    room.handleCommand(host, { type: 'START_GAME' });
    room.handleCommand(host, { type: 'START_DISCUSSION' });
    room.handleCommand(host, { type: 'START_VOTING', picks: 1 });

    // Non-host cannot trigger reveal or start voting.
    expect(room.handleCommand(ids[1]!, { type: 'REVEAL_VOTES' }).ok).toBe(false);
    // Out-of-order voting works (last player votes FIRST).
    expect(room.handleCommand(ids[4]!, { type: 'CAST_VOTE', targetIds: [ids[0]!] }).ok).toBe(true);
    // Duplicate vote rejected.
    expect(room.handleCommand(ids[4]!, { type: 'CAST_VOTE', targetIds: [ids[1]!] }).ok).toBe(false);
    // Self-vote rejected.
    expect(room.handleCommand(ids[0]!, { type: 'CAST_VOTE', targetIds: [ids[0]!] }).ok).toBe(false);
    // Votes remain strictly hidden before all ballots are in.
    expect(room.projectClientView(ids[0]!)!.voteStatus.lastVote).toBeNull();
    expect(room.projectClientView(ids[0]!)!.voteStatus.submittedCount).toBe(1);

    // Remaining players vote for ids[1] (except ids[1] votes ids[0]).
    for (const id of ids.slice(0, 4)) {
      const target = id === ids[1] ? ids[0]! : ids[1]!;
      expect(room.handleCommand(id, { type: 'CAST_VOTE', targetIds: [target] }).ok).toBe(true);
    }
    const after = room.projectClientView(ids[0]!)!;
    expect(after.phase).toBe('VOTE_RESULT');
    expect(after.voteStatus.lastVote!.eliminated).toEqual([ids[1]]);
    // Individual ballots remain private!
    expect(after.voteStatus.lastVote!.votes).toEqual({});
  });

  it('Nightfall online: independent Imposters, Healer, zero-leak actions & chat scope isolation', () => {
    const { room, host, ids } = makeRoom(7, 'nightfall', 5, {
      imposterCount: 2,
      impostersSeeTeammates: true,
      roles: { healer: true, detective: true, jester: true },
    });
    expect(room.handleCommand(host, { type: 'START_GAME' }).ok).toBe(true);
    expect(room.handleCommand(host, { type: 'START_NIGHT' }).ok).toBe(true);

    const views = ids.map((id) => room.projectClientView(id)!);
    const imps = views.filter((v) => v.self.role === 'imposter').map((v) => v.self.playerId);
    const civs = views.filter((v) => v.self.role === 'civilian').map((v) => v.self.playerId);
    const healer = views.find((v) => v.self.role === 'healer')!.self.playerId;
    const det = views.find((v) => v.self.role === 'detective')!.self.playerId;
    const jester = views.find((v) => v.self.role === 'jester')!.self.playerId;

    // Imposter chat allowed for imposters when awareness ON, strictly forbidden to civilians.
    expect(room.handleCommand(imps[0]!, { type: 'SEND_CHAT', scope: 'imposters', text: 'I take P1' }).ok).toBe(true);
    expect(room.handleCommand(civs[0]!, { type: 'SEND_CHAT', scope: 'imposters', text: 'sneak' }).ok).toBe(false);
    expect(room.projectClientView(civs[0]!)!.chat.some((m) => m.scope === 'imposters')).toBe(false);
    expect(room.projectClientView(imps[1]!)!.chat.some((m) => m.text === 'I take P1')).toBe(true);

    // Rate limiting works (max 5 msgs per 5s window).
    for (let i = 0; i < 5; i++) {
      expect(
        room.handleCommand(civs[0]!, { type: 'SEND_CHAT', scope: 'meeting', text: `msg ${i}` }, 2_000 + i * 10).ok,
      ).toBe(true);
    }
    expect(room.handleCommand(civs[0]!, { type: 'SEND_CHAT', scope: 'meeting', text: 'msg spam' }, 2_100).ok).toBe(
      false,
    );

    // Simultaneous night submissions: healer saves civs[0], imps target civs[0] and jester.
    expect(
      room.handleCommand(imps[0]!, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'eliminate', targetId: civs[0]! } })
        .ok,
    ).toBe(true);
    // Civilians cannot see who imposter picked!
    expect(JSON.stringify(room.projectClientView(civs[0]!))).not.toContain(civs[0]! + '","kind":"eliminate"');
    expect(
      room.handleCommand(imps[1]!, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'eliminate', targetId: jester } }).ok,
    ).toBe(true);
    expect(
      room.handleCommand(healer, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'protect', targetId: civs[0]! } }).ok,
    ).toBe(true);
    expect(
      room.handleCommand(det, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'investigate', targetId: imps[0]! } }).ok,
    ).toBe(true);
    room.handleCommand(jester, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'watch' } });
    for (const c of civs) room.handleCommand(c, { type: 'SUBMIT_NIGHT_ACTION', action: { kind: 'watch' } });

    const morning = room.projectClientView(civs[0]!)!;
    expect(morning.phase).toBe('NIGHT_REPORT');
    expect(morning.nightStatus.lastOutcome!.eliminated).toEqual([jester]); // civs[0] was saved!
    expect(room.projectClientView(det)!.self.detectiveResults).toEqual([{ targetId: imps[0], isImposter: true }]);
    // Dead jester cannot use meeting chat, and CANNOT read living players' private chat.
    expect(room.handleCommand(jester, { type: 'SEND_CHAT', scope: 'meeting', text: 'ghost leak' }).ok).toBe(false);
    expect(room.handleCommand(jester, { type: 'SEND_CHAT', scope: 'ghost', text: 'boo' }).ok).toBe(true);
    expect(room.projectClientView(civs[0]!)!.chat.some((m) => m.scope === 'ghost')).toBe(false);
    expect(room.projectClientView(jester)!.chat.some((m) => m.scope === 'imposters')).toBe(false);
  });

  it('Nightfall awareness OFF blocks imposter chat completely and allows friendly fire', () => {
    const { room, host, ids } = makeRoom(7, 'nightfall', 9, { imposterCount: 2, impostersSeeTeammates: false });
    room.handleCommand(host, { type: 'START_GAME' });
    room.handleCommand(host, { type: 'START_NIGHT' });
    const imps = ids.filter((id) => room.projectClientView(id)!.self.role === 'imposter');
    expect(room.handleCommand(imps[0]!, { type: 'SEND_CHAT', scope: 'imposters', text: 'hello' }).ok).toBe(false);
    expect(room.projectClientView(imps[0]!)!.self.eligibleTargets).toContain(imps[1]!);
  });

  it('supports reconnect by session token and automatic host transfer on disconnect timeout', () => {
    const { room, host, ids, tokens } = makeRoom(4, 'classic', 11);
    expect(room.authenticateToken('bad-token')).toBeNull();
    expect(room.authenticateToken(tokens[1]!)).toBe(ids[1]);
    room.markDisconnected(host, 5_000);
    expect(room.maybeTransferHost(5_000 + 1_000)).toBe(false);
    expect(room.maybeTransferHost(5_000 + HOST_DISCONNECT_GRACE_MS + 1)).toBe(true);
    expect(room.getHostId()).toBe(ids[1]);
  });

  it('rejects replayed actionId commands idempotently', () => {
    const { room, host, ids } = makeRoom(4, 'classic', 12);
    const r1 = room.handleCommand(ids[1]!, { type: 'SET_READY', ready: true, actionId: 'act-1' });
    const r2 = room.handleCommand(ids[1]!, { type: 'SET_READY', ready: false, actionId: 'act-1' });
    expect(r1.ok).toBe(true);
    expect(r2).toEqual({ ok: true, broadcast: false });
    expect(room.projectClientView(host)!.members.find((m) => m.id === ids[1])!.ready).toBe(true);
  });
});
