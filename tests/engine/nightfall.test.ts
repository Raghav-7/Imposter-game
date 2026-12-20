import {
  allNightActionsIn,
  createNightState,
  createRng,
  createRoundSetup,
  eligibleNightTargets,
  evaluateNightfallWin,
  gameReducer,
  getNextStep,
  getSecretView,
  isHunted,
  maxImposters,
  resolveNight,
  seedFromNumber,
  submitNightAction,
  validateSetup,
  type GameState,
  type PlayerId,
} from '../../src/game';
import { isValidNightAction } from '../../src/game/engine/night';
import { decodeSave, encodeSave, validateGameState } from '../../src/game/engine/persist';
import { emptyStats, recordRound } from '../../src/state/stats';
import {
  apply,
  builtInSource,
  config,
  idsWithRole,
  makePlayers,
  revealAll,
  startGame,
  voteAll,
  voteFor,
} from '../helpers';

const nfConfig = (overrides = {}) =>
  config({
    mode: 'nightfall',
    playStyle: 'full',
    voting: true,
    impostersSeeTeammates: true,
    roles: { detective: true, jester: true, healer: true },
    ...overrides,
  });

function enterNight(s: GameState, seed = 7): GameState {
  let st = s.phase === 'WORD_GENERATED' ? revealAll(s) : s;
  st = apply(st, { type: 'START_NIGHT', seed: seedFromNumber(seed) });
  return apply(st, { type: 'BEGIN_NIGHT_TURNS' });
}

describe('Nightfall setup and role roster', () => {
  it('enforces 5–15 players and uses ONLY Civilian, Imposter, Healer, Detective, Jester', () => {
    const src = builtInSource();
    expect(validateSetup(makePlayers(4), nfConfig(), src)).toContain('tooFewPlayers');
    expect(validateSetup(makePlayers(16), nfConfig(), src)).toContain('tooManyPlayers');
    expect(
      validateSetup(makePlayers(5), nfConfig({ roles: { detective: false, jester: false, healer: true } }), src),
    ).toEqual([]);
    const allowed = new Set(['civilian', 'imposter', 'healer', 'detective', 'jester']);
    for (let seed = 1; seed <= 50; seed++) {
      const s = startGame(makePlayers(10), nfConfig({ imposterCount: 2 }), seed);
      const roles = Object.values(s.round!.setup.roles);
      for (const r of roles) expect(allowed.has(r)).toBe(true);
      expect(roles.filter((r) => r === 'imposter')).toHaveLength(2);
      expect(roles.filter((r) => r === 'healer')).toHaveLength(1);
      expect(roles.filter((r) => r === 'detective')).toHaveLength(1);
      expect(roles.filter((r) => r === 'jester')).toHaveLength(1);
    }
  });

  it('teammate awareness ON hides teammates from non-imposters and blocks friendly fire', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: true })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const civ = idsWithRole(s, 'civilian')[0]!;
    expect(getSecretView(s, imp1)!.teammateNames).toHaveLength(1);
    expect(getSecretView(s, civ)!.teammateNames).toEqual([]);
    const t1 = eligibleNightTargets(s.round!, s.config, imp1);
    expect(t1).not.toContain(imp1);
    expect(t1).not.toContain(imp2);
  });

  it('teammate awareness OFF exposes no teammates and ALLOWS friendly fire', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: false })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    expect(getSecretView(s, imp1)!.teammateNames).toEqual([]);
    expect(getSecretView(s, imp2)!.teammateNames).toEqual([]);
    const t1 = eligibleNightTargets(s.round!, s.config, imp1);
    expect(t1).not.toContain(imp1);
    expect(t1).toContain(imp2); // Friendly fire explicitly permitted!
  });
});

describe('Nightfall simultaneous night resolution', () => {
  it('two imposters targeting DIFFERENT players eliminate both in the same night', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: true })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const [c1, c2] = idsWithRole(s, 'civilian') as [PlayerId, PlayerId];
    const healer = idsWithRole(s, 'healer')[0]!;
    const det = idsWithRole(s, 'detective')[0]!;
    const jester = idsWithRole(s, 'jester')[0]!;
    let r = s.round!;
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: c1 }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: c2 }, false);
    r = submitNightAction(r, s.config, healer, { kind: 'protect', targetId: jester }, false);
    r = submitNightAction(r, s.config, det, { kind: 'investigate', targetId: imp1 }, false);
    r = submitNightAction(r, s.config, jester, { kind: 'watch' }, false);
    for (const c of idsWithRole(s, 'civilian')) {
      r = submitNightAction(r, s.config, c, { kind: 'watch' }, false);
    }
    expect(allNightActionsIn(r.night!, r.alive)).toBe(true);
    const out = resolveNight(r, s.config);
    expect(out.night!.lastOutcome!.eliminated.sort()).toEqual([c1, c2].sort());
    expect(out.alive).not.toContain(c1);
    expect(out.alive).not.toContain(c2);
    expect(out.night!.detectiveResults[det]).toEqual([{ targetId: imp1, isImposter: true }]);
  });

  it('two imposters targeting the SAME player eliminate them only ONCE', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2 })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const victim = idsWithRole(s, 'civilian')[0]!;
    let r = s.round!;
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: victim }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: victim }, false);
    const out = resolveNight(r, s.config);
    expect(out.night!.lastOutcome!.eliminated).toEqual([victim]);
  });

  it('Healer blocks MULTIPLE attacks on the same protected player', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2 })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const healer = idsWithRole(s, 'healer')[0]!;
    const target = idsWithRole(s, 'civilian')[0]!;
    let r = s.round!;
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: target }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: target }, false);
    r = submitNightAction(r, s.config, healer, { kind: 'protect', targetId: target }, false);
    const out = resolveNight(r, s.config);
    expect(out.night!.lastOutcome!.eliminated).toEqual([]);
    expect(out.night!.lastOutcome!.blockedCount).toBe(2);
    expect(out.alive).toContain(target);
  });

  it('friendly fire ON (awareness OFF): two imposters targeting EACH OTHER both die simultaneously', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: false })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    let r = s.round!;
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: imp2 }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: imp1 }, false);
    const out = resolveNight(r, s.config);
    expect(out.night!.lastOutcome!.eliminated.sort()).toEqual([imp1, imp2].sort());
    expect(evaluateNightfallWin(out)).toEqual({ kind: 'result', winners: ['civilians'], reason: 'allCaught' });
  });

  it('friendly fire ON: imposter A kills imposter B while B kills civilian C — BOTH resolve!', () => {
    const s = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: false })));
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const civ = idsWithRole(s, 'civilian')[0]!;
    let r = s.round!;
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: imp2 }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: civ }, false);
    const out = resolveNight(r, s.config);
    expect(out.night!.lastOutcome!.eliminated.sort()).toEqual([imp2, civ].sort());
  });

  it('Healer self-protect works once and forbids consecutive repeats; dead healer cannot protect', () => {
    const s = enterNight(startGame(makePlayers(7), nfConfig({ imposterCount: 1 })));
    const healer = idsWithRole(s, 'healer')[0]!;
    const imp = idsWithRole(s, 'imposter')[0]!;
    let r = s.round!;
    r = submitNightAction(r, s.config, healer, { kind: 'protect', targetId: healer }, false);
    r = submitNightAction(r, s.config, imp, { kind: 'eliminate', targetId: healer }, false);
    r = resolveNight(r, s.config);
    expect(r.alive).toContain(healer);
    expect(r.night!.healerSelfUsed).toBe(true);
    expect(r.night!.lastHealedId).toBe(healer);

    // Next night: cannot self-protect again or repeat lastHealedId.
    r = { ...r, night: createNightState(r.alive, 2, seedFromNumber(2), r.night) };
    expect(eligibleNightTargets(r, s.config, healer)).not.toContain(healer);

    // If healer is eliminated, they have zero eligible targets.
    r = { ...r, alive: r.alive.filter((id) => id !== healer) };
    expect(eligibleNightTargets(r, s.config, healer)).toEqual([]);
  });

  it('Jester killed at NIGHT does NOT win; Jester VOTED OUT in daytime DOES win', () => {
    const s1 = enterNight(startGame(makePlayers(7), nfConfig({ imposterCount: 1 })));
    const imp1 = idsWithRole(s1, 'imposter')[0]!;
    const jester1 = idsWithRole(s1, 'jester')[0]!;
    let r1 = submitNightAction(s1.round!, s1.config, imp1, { kind: 'eliminate', targetId: jester1 }, false);
    r1 = resolveNight(r1, s1.config);
    expect(r1.night!.lastOutcome!.eliminated).toEqual([jester1]);
    expect(evaluateNightfallWin(r1)).toEqual({ kind: 'continue' });

    // Daytime vote-out of Jester DOES trigger jesterVotedOut.
    let s2 = enterNight(startGame(makePlayers(7), nfConfig({ imposterCount: 1 })));
    const jester2 = idsWithRole(s2, 'jester')[0]!;
    for (const actorId of s2.round!.night!.order) {
      const role = s2.round!.setup.roles[actorId]!;
      const targets = eligibleNightTargets(s2.round!, s2.config, actorId);
      const action =
        role === 'imposter'
          ? ({ kind: 'eliminate', targetId: targets.find((x) => x !== jester2)! } as const)
          : role === 'healer'
            ? ({ kind: 'protect', targetId: targets[0]! } as const)
            : role === 'detective'
              ? ({ kind: 'investigate', targetId: targets[0]! } as const)
              : ({ kind: 'watch' } as const);
      s2 = apply(s2, { type: 'SUBMIT_NIGHT_ACTION', actorId, action });
    }
    s2 = apply(s2, { type: 'RESOLVE_NIGHT' });
    s2 = apply(s2, { type: 'ACK_NIGHT_REPORT' });
    s2 = voteAll(
      s2,
      voteFor(() => jester2),
    );
    s2 = apply(s2, { type: 'CONFIRM_ELIMINATION' });
    expect(getNextStep(s2)).toEqual({ kind: 'result', winners: ['jester', 'imposters'], reason: 'jesterVotedOut' });
  });

  it('always deals a secret word in Nightfall, supports Imposter hint, and enforces 7+/10+ caps', () => {
    expect(maxImposters(5, { mode: 'nightfall', roles: { jester: false } })).toBe(1);
    expect(maxImposters(6, { mode: 'nightfall', roles: { jester: false } })).toBe(1);
    expect(maxImposters(7, { mode: 'nightfall', roles: { jester: false } })).toBe(2);
    expect(maxImposters(10, { mode: 'nightfall', roles: { jester: false } })).toBe(3);

    // Non-imposters always get the word; Imposter gets null (+ category hint when imposterHint is on).
    const withHint = startGame(makePlayers(7), nfConfig({ imposterCount: 1, imposterHint: true }));
    const word = withHint.round!.setup.word.word;
    expect(word.length).toBeGreaterThan(0);
    const imp = idsWithRole(withHint, 'imposter')[0]!;
    const civ = idsWithRole(withHint, 'civilian')[0]!;
    const healer = idsWithRole(withHint, 'healer')[0]!;
    const det = idsWithRole(withHint, 'detective')[0]!;
    expect(getSecretView(withHint, civ)!.word).toBe(word);
    expect(getSecretView(withHint, healer)!.word).toBe(word);
    expect(getSecretView(withHint, det)!.word).toBe(word);
    expect(getSecretView(withHint, imp)!.word).toBeNull();
    expect(getSecretView(withHint, imp)!.categoryHint).toBe(withHint.round!.setup.word.categoryName);

    // Hint off: Imposter still gets no word and no category hint; Civilians still get the word.
    const noHint = startGame(makePlayers(7), nfConfig({ imposterCount: 1, imposterHint: false }));
    expect(noHint.round!.setup.word.word.length).toBeGreaterThan(0);
    expect(getSecretView(noHint, idsWithRole(noHint, 'civilian')[0]!)!.word).toBe(noHint.round!.setup.word.word);
    expect(getSecretView(noHint, idsWithRole(noHint, 'imposter')[0]!)!.categoryHint).toBeNull();
  });

  it('imposter parity triggers cleanly (no instant Night 1 win at 7p / 2i)', () => {
    const s = enterNight(
      startGame(
        makePlayers(7),
        nfConfig({ imposterCount: 2, roles: { detective: false, jester: false, healer: true } }),
      ),
    );
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const [c1, c2, c3] = idsWithRole(s, 'civilian') as [PlayerId, PlayerId, PlayerId];
    let r = submitNightAction(s.round!, s.config, imp1, { kind: 'eliminate', targetId: c1 }, false);
    r = submitNightAction(r, s.config, imp2, { kind: 'eliminate', targetId: c2 }, false);
    r = resolveNight(r, s.config);
    // 2 imposters vs 3 non-imposters after Night 1 -> game continues to Day 1!
    expect(evaluateNightfallWin(r)).toEqual({ kind: 'continue' });
    // One more night kill brings it to 2 vs 2 -> parity!
    r = { ...r, night: createNightState(r.alive, 2, seedFromNumber(2), r.night) };
    r = submitNightAction(r, s.config, imp1, { kind: 'eliminate', targetId: c3 }, false);
    r = resolveNight(r, s.config);
    expect(evaluateNightfallWin(r)).toEqual({ kind: 'result', winners: ['imposters'], reason: 'imposterParity' });
  });

  it('rejects corrupt NIGHT_REPORT save and excludes night deaths from timesCaught', () => {
    const s = enterNight(startGame(makePlayers(6), nfConfig({ imposterCount: 1 })));
    const bad = {
      ...s,
      phase: 'NIGHT_REPORT',
      round: { ...s.round!, night: { ...s.round!.night!, lastOutcome: null } },
    };
    expect(validateGameState(bad)).toBeNull();

    // Friendly fire night kill of an imposter must NOT increment timesCaught.
    const ff = enterNight(startGame(makePlayers(8), nfConfig({ imposterCount: 2, impostersSeeTeammates: false })));
    const [imp1, imp2] = idsWithRole(ff, 'imposter') as [PlayerId, PlayerId];
    let r = submitNightAction(ff.round!, ff.config, imp1, { kind: 'eliminate', targetId: imp2 }, false);
    r = submitNightAction(r, ff.config, imp2, { kind: 'eliminate', targetId: imp1 }, false);
    r = resolveNight(r, ff.config);
    const finished: GameState = {
      ...ff,
      phase: 'ROUND_RESULT',
      round: {
        ...r,
        result: { winners: ['civilians'], reason: 'allCaught', scoreDeltas: {}, breakdown: [] },
      },
    };
    const nextStats = recordRound(emptyStats(), finished);
    for (const p of Object.values(nextStats.players)) {
      expect(p.timesCaught).toBe(0);
    }
  });

  it('round-trips Nightfall active save safely', () => {
    const s = enterNight(startGame(makePlayers(6), nfConfig({ imposterCount: 1 })));
    const key = 'nightfall-save-key-0123456789';
    const restored = decodeSave(encodeSave(s, key), key);
    expect(restored).toEqual(s);
    expect(gameReducer(s, { type: 'VOTE_OUT_LOUD', playerIds: [s.round!.alive[0]!] })).toBe(s);
  });

  it('seeded simulation: 200 random full Nightfall games terminate cleanly with valid winners', () => {
    const rng = createRng(seedFromNumber(2026));
    const src = builtInSource();
    for (let i = 0; i < 200; i++) {
      const n = 5 + rng.int(11); // 5..15
      const jester = rng.int(2) === 0;
      const maxI = Math.max(1, maxImposters(n, { mode: 'nightfall', roles: { jester } }));
      const cfg = nfConfig({
        imposterCount: 1 + rng.int(maxI),
        impostersSeeTeammates: rng.int(2) === 0,
        imposterHint: rng.int(2) === 0,
        roles: { healer: rng.int(4) !== 0, detective: rng.int(2) === 0, jester },
      });
      const res = createRoundSetup(makePlayers(n), cfg, src, seedFromNumber(i + 1));
      if (!res.ok) throw new Error(res.errors.join(','));
      let s = revealAll(
        apply(
          {
            phase: 'IDLE',
            sessionId: '',
            players: [],
            config: cfg,
            round: null,
            scores: {},
            roundsPlayed: 0,
            history: [],
          },
          {
            type: 'START_GAME',
            players: makePlayers(n),
            config: cfg,
            setup: res.setup,
            roundId: `nf${i}`,
            sessionId: `s${i}`,
          },
        ),
      );
      for (let cycle = 0; cycle < 30 && s.phase !== 'ROUND_RESULT'; cycle++) {
        s = apply(s, { type: 'START_NIGHT', seed: seedFromNumber(i * 100 + cycle) });
        s = apply(s, { type: 'BEGIN_NIGHT_TURNS' });
        for (const actorId of s.round!.night!.order) {
          const role = s.round!.setup.roles[actorId]!;
          const targets = eligibleNightTargets(s.round!, s.config, actorId);
          const target = targets[rng.int(targets.length)];
          const action =
            role === 'imposter' && target
              ? ({ kind: 'eliminate', targetId: target } as const)
              : role === 'healer' && target
                ? ({ kind: 'protect', targetId: target } as const)
                : role === 'detective' && target
                  ? ({ kind: 'investigate', targetId: target } as const)
                  : ({ kind: 'watch' } as const);
          s = apply(s, { type: 'SUBMIT_NIGHT_ACTION', actorId, action });
        }
        s = apply(s, { type: 'RESOLVE_NIGHT' });
        const afterNight = getNextStep(s);
        if (afterNight.kind === 'result') {
          s = apply(s, { type: 'FINISH_ROUND' });
          break;
        }
        s = apply(s, { type: 'ACK_NIGHT_REPORT' });
        s = voteAll(s, (_v, t) => t[rng.int(t.length)]!, i * 100 + cycle);
        if (s.round!.lastVote!.needsRevote) {
          s = apply(s, { type: 'START_REVOTE' });
          s = voteAll(s, (_v, t) => t[rng.int(t.length)]!, i * 100 + cycle + 1);
        }
        if (!s.round!.lastVote!.nobodyOut) s = apply(s, { type: 'CONFIRM_ELIMINATION' });
        const afterDay = getNextStep(s);
        if (afterDay.kind === 'result') s = apply(s, { type: 'FINISH_ROUND' });
      }
      expect(s.phase).toBe('ROUND_RESULT');
      const huntedLeft = s.round!.alive.filter((id) => isHunted(s.round!.setup.roles[id]!)).length;
      if (s.round!.result!.reason === 'allCaught') expect(huntedLeft).toBe(0);
    }
  });

  it('unified Nightfall turn resolves Vote + Kill + Save + Check simultaneously (Jester vote precedence)', () => {
    const s = enterNight(
      startGame(
        makePlayers(8),
        nfConfig({
          imposterCount: 2,
          impostersSeeTeammates: true,
          roles: { healer: true, detective: true, jester: true },
        }),
      ),
    );
    const [imp1, imp2] = idsWithRole(s, 'imposter') as [PlayerId, PlayerId];
    const healer = idsWithRole(s, 'healer')[0]!;
    const det = idsWithRole(s, 'detective')[0]!;
    const jester = idsWithRole(s, 'jester')[0]!;
    const civs = idsWithRole(s, 'civilian');
    // Self-vote must be rejected.
    expect(isValidNightAction(s.round!, s.config, civs[0]!, { kind: 'watch', voteTargetId: civs[0]! })).toBe(false);
    // Everyone votes out Jester, while imp1 ALSO tries to kill Jester and imp2 attacks civs[0] (healed).
    let cur = s;
    for (const actorId of cur.round!.night!.order) {
      const role = cur.round!.setup.roles[actorId]!;
      const voteTargetId = actorId === jester ? civs[0]! : jester;
      const action =
        role === 'imposter'
          ? ({ kind: 'eliminate', targetId: actorId === imp1 ? jester : civs[0]!, voteTargetId } as const)
          : role === 'healer'
            ? ({ kind: 'protect', targetId: civs[0]!, voteTargetId } as const)
            : role === 'detective'
              ? ({ kind: 'investigate', targetId: imp1, voteTargetId } as const)
              : ({ kind: 'watch', voteTargetId } as const);
      cur = apply(cur, { type: 'SUBMIT_NIGHT_ACTION', actorId, action });
    }
    cur = apply(cur, { type: 'RESOLVE_NIGHT' });
    const out = cur.round!.night!.lastOutcome!;
    // Vote out takes precedence over simultaneous kill -> Jester has night:false and wins!
    expect(out.voteReport).toEqual([{ playerId: jester, role: 'jester' }]);
    expect(out.reports).toEqual([]);
    expect(out.blockedCount).toBe(1);
    expect(cur.round!.night!.detectiveResults[det]).toEqual([{ targetId: imp1, isImposter: true }]);
    expect(getNextStep(cur)).toEqual({ kind: 'result', winners: ['jester', 'imposters'], reason: 'jesterVotedOut' });
    // Suppress unused check warning on healer
    expect(healer).toBeTruthy();
    expect(imp2).toBeTruthy();
  });

  it('unified Nightfall tie revotes only among living tied candidates without double-killing', () => {
    const s = enterNight(
      startGame(
        makePlayers(7),
        nfConfig({
          imposterCount: 1,
          roles: { healer: true, detective: true, jester: false },
        }),
      ),
    );
    const imp = idsWithRole(s, 'imposter')[0]!;
    const healer = idsWithRole(s, 'healer')[0]!;
    const det = idsWithRole(s, 'detective')[0]!;
    const civs = idsWithRole(s, 'civilian');
    // Force a tie between civs[0] and civs[1] (2 votes each), everyone else gets <= 1.
    // Imposter attacks civs[2] (not tied), Healer protects civs[3].
    const voteMap: Record<PlayerId, PlayerId> = {
      [civs[0]!]: civs[1]!,
      [civs[1]!]: civs[0]!,
      [civs[2]!]: civs[0]!,
      [civs[3]!]: civs[1]!,
      [imp]: civs[2]!,
      [healer]: civs[3]!,
      [det]: imp,
    };
    let cur = s;
    for (const actorId of cur.round!.night!.order) {
      const role = cur.round!.setup.roles[actorId]!;
      const voteTargetId = voteMap[actorId]!;
      const action =
        role === 'imposter'
          ? ({ kind: 'eliminate', targetId: civs[2]!, voteTargetId } as const)
          : role === 'healer'
            ? ({ kind: 'protect', targetId: civs[3]!, voteTargetId } as const)
            : role === 'detective'
              ? ({ kind: 'investigate', targetId: imp, voteTargetId } as const)
              : ({ kind: 'watch', voteTargetId } as const);
      cur = apply(cur, { type: 'SUBMIT_NIGHT_ACTION', actorId, action });
    }
    cur = apply(cur, { type: 'RESOLVE_NIGHT' });
    expect(cur.phase).toBe('NIGHT_REPORT');
    expect(cur.round!.night!.lastOutcome!.vote?.needsRevote).toBe(true);
    expect(cur.round!.night!.lastOutcome!.reports).toEqual([{ playerId: civs[2]!, role: 'civilian' }]);
    const aliveAfterKill = cur.round!.alive.slice();

    // Start revote directly from NIGHT_REPORT (no double-kill, only living tied candidates).
    cur = apply(cur, { type: 'START_REVOTE' });
    expect(cur.phase).toBe('VOTING');
    expect(cur.round!.voting!.isRevote).toBe(true);
    expect(cur.round!.voting!.candidates.sort()).toEqual([civs[0]!, civs[1]!].sort());
    expect(cur.round!.alive).toEqual(aliveAfterKill);

    // Also test direct NIGHT_REPORT -> START_NIGHT transition preserves living clueOrder.
    const nextCycleBase = apply(
      {
        ...cur,
        phase: 'NIGHT_REPORT',
        round: {
          ...cur.round!,
          voting: null,
          lastVote: { ...cur.round!.night!.lastOutcome!.vote!, needsRevote: false, nobodyOut: true },
        },
      },
      { type: 'START_NIGHT', seed: seedFromNumber(99) },
    );
    expect(nextCycleBase.phase).toBe('NIGHT_INTRO');
    expect(nextCycleBase.round!.night!.cycle).toBe(2);
    expect(nextCycleBase.round!.clueOrder).not.toContain(civs[2]!);
  });

  it('drops a killed player from unified Nightfall tie pool cleanly', () => {
    const s = enterNight(
      startGame(
        makePlayers(6),
        nfConfig({
          imposterCount: 1,
          roles: { healer: true, detective: false, jester: false },
        }),
      ),
    );
    const imp = idsWithRole(s, 'imposter')[0]!;
    const healer = idsWithRole(s, 'healer')[0]!;
    const civs = idsWithRole(s, 'civilian');
    // Tie between civs[0] and civs[1], AND Imposter kills civs[0].
    const voteMap: Record<PlayerId, PlayerId> = {
      [civs[0]!]: civs[1]!,
      [civs[1]!]: civs[0]!,
      [civs[2]!]: civs[0]!,
      [civs[3]!]: civs[1]!,
      [imp]: civs[2]!,
      [healer]: civs[3]!,
    };
    let cur = s;
    for (const actorId of cur.round!.night!.order) {
      const role = cur.round!.setup.roles[actorId]!;
      const voteTargetId = voteMap[actorId]!;
      const action =
        role === 'imposter'
          ? ({ kind: 'eliminate', targetId: civs[0]!, voteTargetId } as const)
          : role === 'healer'
            ? ({ kind: 'protect', targetId: civs[3]!, voteTargetId } as const)
            : ({ kind: 'watch', voteTargetId } as const);
      cur = apply(cur, { type: 'SUBMIT_NIGHT_ACTION', actorId, action });
    }
    cur = apply(cur, { type: 'RESOLVE_NIGHT' });
    // civs[0] was killed, so only civs[1] remained in tied pool -> resolved to nobodyOut, no dead revote!
    expect(cur.round!.night!.lastOutcome!.vote?.needsRevote).toBe(false);
    expect(cur.round!.night!.lastOutcome!.vote?.nobodyOut).toBe(true);
    expect(cur.round!.night!.lastOutcome!.vote?.tied).toEqual([]);
    expect(cur.round!.night!.lastOutcome!.reports).toEqual([{ playerId: civs[0]!, role: 'civilian' }]);
  });
});
