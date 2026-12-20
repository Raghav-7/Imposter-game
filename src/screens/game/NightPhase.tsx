import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { playSound } from '../../audio/sound';
import { AppText } from '../../components/AppText';
import { Confetti, FadeIn, PopIn } from '../../components/anim';
import { Button } from '../../components/Button';
import { Card } from '../../components/controls';
import { allNightActionsIn, eligibleNightTargets } from '../../game/engine/night';
import { getNextStep } from '../../game/engine/outcome';
import { ROLES } from '../../game/roles';
import type { GameState, NightAction, PlayerId } from '../../game/types';
import { haptic } from '../../haptics';
import { useT } from '../../localization';
import { dispatch, startNight } from '../../state/gameStore';
import { RADIUS, SPACE, TOUCH, usePalette } from '../../theme';
import { TIMING } from '../../utils/timing';
import { PassPhoneGate } from './PassPhoneGate';
import { usePrivateScreen } from './privateScreen';

const AUTO_REVEAL_SECONDS = 5;

/** NIGHT_INTRO: shows speaking order for the cycle before unified Vote + Role turns begin. */
export function NightIntroPhase({ state }: { state: GameState }) {
  const t = useT();
  const p = usePalette();
  const round = state.round!;
  const night = round.night!;
  const order = round.clueOrder.filter((id) => round.alive.includes(id));
  const starter = state.players.find((pl) => pl.id === order[0])?.name ?? '?';
  const dirLabel = round.setup.direction === 'clockwise' ? t('simple.clockwise') : t('simple.anticlockwise');
  const dirIcon = round.setup.direction === 'clockwise' ? 'refresh' : 'reload';

  return (
    <View style={styles.root}>
      <View style={styles.center}>
        <AppText variant="label" tone="muted" align="center">
          {t('night.cycle', { cycle: night.cycle })}
        </AppText>
        <Card tone="primary" style={styles.orderCard}>
          <AppText variant="display" align="center" accessibilityRole="header" testID="night-intro-title">
            {t('simple.starts', { name: starter })}
          </AppText>
          <View style={styles.orderDir}>
            <Ionicons name={dirIcon} size={20} color={p.primary} />
            <AppText variant="title" tone="primary">
              {dirLabel}
            </AppText>
          </View>
        </Card>
        <View style={styles.orderChips}>
          {order.map((id, i) => {
            const name = state.players.find((pl) => pl.id === id)?.name ?? '?';
            return (
              <View
                key={id}
                style={[
                  styles.orderChip,
                  { backgroundColor: i === 0 ? p.primary : p.surfaceHigh, borderColor: p.border },
                ]}
              >
                <AppText variant="caption" style={{ color: i === 0 ? '#FFFFFF' : p.text, fontWeight: '700' }}>
                  {`${i + 1}. ${name}`}
                </AppText>
              </View>
            );
          })}
        </View>
        <AppText variant="body" tone="muted" align="center" style={styles.body}>
          {t('night.introBody')}
        </AppText>
      </View>
      <Button
        label={t('night.beginTurns')}
        icon="hand-left"
        size="xl"
        haptics="confirm"
        onPress={() => dispatch({ type: 'BEGIN_NIGHT_TURNS' })}
        testID="night-begin"
      />
    </View>
  );
}

/**
 * NIGHT_TURN: ONE unified private pass-the-phone turn per living player.
 * Everyone casts a Vote right beside player names; Imposters also tap Kill,
 * Healers also tap Save, and Detectives also tap Check.
 */
export function NightTurnPhase({ state }: { state: GameState }) {
  const t = useT();
  const p = usePalette();
  const round = state.round!;
  const night = round.night!;
  const total = night.order.length;
  const done = night.turnIndex;
  const actorId = night.order[done];
  const actor = state.players.find((pl) => pl.id === actorId);

  const progress = (
    <View style={styles.progressWrap} accessibilityLabel={t('night.progress', { done, total })}>
      <AppText variant="label" tone="muted" align="center">
        {t('night.cycle', { cycle: night.cycle })}
      </AppText>
      <View style={styles.dots}>
        {night.order.map((id, i) => (
          <View key={id} style={[styles.dot, { backgroundColor: i < done ? p.primary : p.border }]} />
        ))}
      </View>
      <AppText variant="bodyStrong" align="center" testID="night-progress">
        {t('night.progress', { done, total })}
      </AppText>
    </View>
  );

  if (done >= total || allNightActionsIn(night, round.alive)) {
    return (
      <View style={styles.root}>
        {progress}
        <View style={styles.center}>
          <PopIn>
            <AppText style={styles.bigEmoji}>🗳️</AppText>
          </PopIn>
          <AppText variant="display" align="center">
            {t('night.allIn')}
          </AppText>
          <AppText variant="body" tone="muted" align="center">
            {t('night.allInBody')}
          </AppText>
        </View>
        <Button
          label={t('night.wakeUp')}
          icon="sparkles"
          size="xl"
          haptics="reveal"
          onPress={() => dispatch({ type: 'RESOLVE_NIGHT' })}
          testID="night-resolve"
        />
      </View>
    );
  }

  if (!actor) return null;

  return (
    <NightActorTurn
      key={`${night.cycle}:${done}:${actor.id}`}
      state={state}
      actor={actor}
      progress={progress}
      showLocked={done > 0}
    />
  );
}

function NightActorTurn({
  state,
  actor,
  progress,
  showLocked,
}: {
  state: GameState;
  actor: { id: PlayerId; name: string };
  progress: React.ReactNode;
  showLocked: boolean;
}) {
  const t = useT();
  const p = usePalette();
  const round = state.round!;
  const night = round.night!;
  const role = round.setup.roles[actor.id] ?? 'civilian';
  const [open, setOpen] = useState(false);
  const [votePick, setVotePick] = useState<PlayerId | null>(null);
  const [abstaining, setAbstaining] = useState(false);
  const [actionPick, setActionPick] = useState<PlayerId | null>(null);
  const [justLocked, setJustLocked] = useState(showLocked && TIMING.voteLockedMs > 0);

  usePrivateScreen(open, () => {
    setOpen(false);
    setVotePick(null);
    setAbstaining(false);
    setActionPick(null);
  });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') {
        setOpen(false);
        setVotePick(null);
        setAbstaining(false);
        setActionPick(null);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!justLocked) return;
    const id = setTimeout(() => setJustLocked(false), TIMING.voteLockedMs);
    return () => clearTimeout(id);
  }, [justLocked]);

  if (justLocked && !open) {
    return (
      <View style={styles.root}>
        {progress}
        <View style={styles.center}>
          <PopIn>
            <AppText style={styles.bigEmoji}>🔒</AppText>
          </PopIn>
          <AppText variant="display" align="center">
            {t('night.locked')}
          </AppText>
          <AppText variant="body" tone="muted" align="center">
            {t('night.lockedBody')}
          </AppText>
        </View>
      </View>
    );
  }

  if (!open) {
    return (
      <View style={styles.root}>
        {progress}
        <PassPhoneGate
          heading={t('reveal.passTo')}
          name={actor.name}
          note={t('reveal.lookAway')}
          emoji="🗳️"
          buttonLabel={t('night.ready', { name: actor.name })}
          resetKey={`${night.cycle}:${actor.id}`}
          onReady={() => setOpen(true)}
          testID="night-gate"
        />
      </View>
    );
  }

  const nameOf = (id: PlayerId) => state.players.find((pl) => pl.id === id)?.name ?? '?';
  const actionTargets = eligibleNightTargets(round, state.config, actor.id);
  const hasRoleAction = role === 'imposter' || role === 'healer' || role === 'detective';
  const detHistory = role === 'detective' ? (night.detectiveResults[actor.id] ?? []) : [];
  const teammates =
    role === 'imposter' && state.config.impostersSeeTeammates
      ? round.alive.filter((id) => id !== actor.id && round.setup.roles[id] === 'imposter').map(nameOf)
      : [];

  const voteReady = abstaining || votePick !== null;
  const actionReady = !hasRoleAction || actionPick !== null;
  const canLock = voteReady && actionReady;

  const submit = () => {
    if (!canLock) return;
    const voteTargetId: PlayerId | null = abstaining ? null : votePick;
    let action: NightAction;
    if (role === 'imposter') {
      if (!actionPick) return;
      action = { kind: 'eliminate', targetId: actionPick, voteTargetId };
    } else if (role === 'healer') {
      if (!actionPick) return;
      action = { kind: 'protect', targetId: actionPick, voteTargetId };
    } else if (role === 'detective') {
      if (!actionPick) return;
      action = { kind: 'investigate', targetId: actionPick, voteTargetId };
    } else {
      action = { kind: 'watch', voteTargetId };
    }
    playSound('vote');
    haptic('confirm');
    dispatch({ type: 'SUBMIT_NIGHT_ACTION', actorId: actor.id, action });
  };

  const roleActionLabel =
    role === 'imposter' ? t('night.btn.kill') : role === 'healer' ? t('night.btn.save') : t('night.btn.check');
  const roleActionDoneLabel =
    role === 'imposter'
      ? `${t('night.btn.kill')} ✓`
      : role === 'healer'
        ? `${t('night.btn.save')} ✓`
        : `${t('night.btn.check')} ✓`;
  const roleActionColor = role === 'imposter' ? p.danger : role === 'healer' ? p.success : p.primary;

  const desc =
    role === 'imposter'
      ? state.config.impostersSeeTeammates
        ? t('night.unified.imposterAware')
        : t('night.unified.imposterBlind')
      : role === 'healer'
        ? t('night.unified.healer')
        : role === 'detective'
          ? t('night.unified.detective')
          : t('night.unified.civilian');

  return (
    <View style={styles.root}>
      {progress}
      <FadeIn style={styles.turnBody}>
        <View style={styles.turnHead}>
          <AppText variant="label" tone="primary" align="center" testID="night-role-label">
            {role === 'imposter'
              ? t('reveal.imposterTitle')
              : role === 'healer'
                ? t('role.healer.card')
                : role === 'detective'
                  ? t('role.detective.card')
                  : role === 'jester'
                    ? t('role.jester.card')
                    : t('role.civilian.card')}
          </AppText>
          <AppText variant="caption" tone="muted" align="center">
            {desc}
          </AppText>
          {teammates.length > 0 ? (
            <AppText variant="bodyStrong" tone="danger" align="center" testID="night-teammates">
              {t('reveal.teammates', { names: teammates.join(', ') })}
            </AppText>
          ) : null}
        </View>

        {detHistory.length > 0 ? (
          <Card tone="primary" style={styles.intelCard}>
            <AppText variant="label" tone="muted">
              {t('night.detectiveHistory')}
            </AppText>
            {detHistory.map((h, i) => (
              <AppText key={`${h.targetId}-${i}`} variant="bodyStrong" testID={`night-intel-${i}`}>
                {`${nameOf(h.targetId)} — ${h.isImposter ? t('night.resultImposter') : t('night.resultClean')}`}
              </AppText>
            ))}
          </Card>
        ) : null}

        <ScrollView style={styles.listScroll} contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
          {round.alive.map((id) => {
            const name = nameOf(id);
            const isSelf = id === actor.id;
            const canVote = !isSelf;
            const canAct = hasRoleAction && actionTargets.includes(id);
            if (!canVote && !canAct) return null;
            const voted = votePick === id && !abstaining;
            const acted = actionPick === id;

            return (
              <View
                key={id}
                style={[
                  styles.target,
                  {
                    backgroundColor: acted || voted ? p.surfaceHigh : p.surface,
                    borderColor: acted ? roleActionColor : voted ? p.danger : p.border,
                  },
                ]}
              >
                <AppText variant="heading" numberOfLines={1} style={styles.flex}>
                  {isSelf ? `${name} (${t('common.you')})` : name}
                </AppText>
                <View style={styles.btnRow}>
                  {canVote ? (
                    <Pressable
                      onPress={() => {
                        haptic('select');
                        setAbstaining(false);
                        setVotePick(id);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: voted }}
                      accessibilityLabel={`${t('vote.actionVote')} ${name}`}
                      testID={`night-vote-${name}`}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: voted ? p.danger : p.surface,
                          borderColor: voted ? p.danger : p.border,
                        },
                      ]}
                    >
                      <AppText variant="caption" style={{ color: voted ? '#FFFFFF' : p.text, fontWeight: '700' }}>
                        {voted ? `${t('vote.actionVoted')} ✓` : t('vote.actionVote')}
                      </AppText>
                    </Pressable>
                  ) : null}
                  {canAct ? (
                    <Pressable
                      onPress={() => {
                        haptic('select');
                        setActionPick(id);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: acted }}
                      accessibilityLabel={`${roleActionLabel} ${name}`}
                      testID={`night-target-${name}`}
                      style={[
                        styles.actionBtn,
                        {
                          backgroundColor: acted ? roleActionColor : p.surface,
                          borderColor: acted ? roleActionColor : roleActionColor + '88',
                        },
                      ]}
                    >
                      <AppText
                        variant="caption"
                        style={{ color: acted ? '#FFFFFF' : roleActionColor, fontWeight: '700' }}
                      >
                        {acted ? roleActionDoneLabel : roleActionLabel}
                      </AppText>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}

          {state.config.allowAbstain ? (
            <Pressable
              onPress={() => {
                haptic('select');
                setVotePick(null);
                setAbstaining(true);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: abstaining }}
              testID="night-abstain"
              style={[
                styles.target,
                styles.abstainRow,
                {
                  backgroundColor: abstaining ? p.surfaceHigh : 'transparent',
                  borderColor: abstaining ? p.textMuted : p.border,
                },
              ]}
            >
              <AppText variant="heading" style={styles.flex}>
                {t('vote.abstain')}
              </AppText>
              <View
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: abstaining ? p.textMuted : p.surface,
                    borderColor: abstaining ? p.textMuted : p.border,
                  },
                ]}
              >
                <AppText variant="caption" style={{ color: abstaining ? '#FFFFFF' : p.text, fontWeight: '700' }}>
                  {abstaining ? `${t('vote.abstain')} ✓` : t('vote.abstain')}
                </AppText>
              </View>
            </Pressable>
          ) : null}
        </ScrollView>
      </FadeIn>

      <Button
        label={canLock ? t('night.confirmAction') : t('night.pickRequired')}
        icon="lock-closed"
        variant={canLock && role === 'imposter' ? 'danger' : 'primary'}
        disabled={!canLock}
        onPress={submit}
        cooldownMs={900}
        testID="night-submit"
      />
    </View>
  );
}

/**
 * NIGHT_REPORT: shows each player's votes immediately, counts down 5 seconds
 * automatically (or tap "Reveal now"), then unveils the full result:
 * voted-out player + role, tie/revote, killed player + role, or Healer save!
 */
export function NightReportPhase({ state }: { state: GameState }) {
  const t = useT();
  const p = usePalette();
  const outcome = state.round!.night!.lastOutcome!;
  const nameOf = (id: PlayerId) => state.players.find((pl) => pl.id === id)?.name ?? '?';
  const step = getNextStep(state);
  const vote = outcome.vote ?? null;
  const voteReport = outcome.voteReport ?? [];
  const saved = outcome.blockedCount > 0;
  const noneKilled = outcome.reports.length === 0;
  const [countdown, setCountdown] = useState(vote ? AUTO_REVEAL_SECONDS : 0);
  const revealed = countdown <= 0;

  useEffect(() => {
    if (!revealed) return;
    playSound(noneKilled && voteReport.length === 0 ? 'win' : 'imposter');
    haptic(noneKilled && voteReport.length === 0 ? 'success' : 'error');
  }, [revealed, noneKilled, voteReport.length]);

  useEffect(() => {
    if (revealed) return;
    const id = setTimeout(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [revealed, countdown]);

  const maxVotes = vote ? Math.max(1, ...Object.values(vote.tally.counts)) : 1;

  return (
    <View style={styles.root}>
      {revealed && noneKilled && saved ? <Confetti emojis={['🛡️', '✨', '🎉']} /> : null}
      <ScrollView contentContainerStyle={styles.reportScroll} showsVerticalScrollIndicator={false}>
        <AppText variant="label" tone="muted" align="center">
          {t('night.reportTitle', { cycle: outcome.cycle })}
        </AppText>

        {vote ? (
          <Card style={styles.tallyCard}>
            <AppText variant="label" tone="muted">
              {t('night.voteCountsTitle')}
            </AppText>
            {Object.entries(vote.tally.counts)
              .sort(([, a], [, b]) => b - a)
              .map(([id, count]) => (
                <View key={id} style={styles.barWrap}>
                  <View style={styles.barHead}>
                    <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
                      {nameOf(id)}
                    </AppText>
                    <AppText variant="bodyStrong" tone={count > 0 ? 'danger' : 'muted'}>
                      {count}
                    </AppText>
                  </View>
                  <View style={[styles.barTrack, { backgroundColor: p.surfaceHigh }]}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${Math.round((count / maxVotes) * 100)}%`,
                          backgroundColor: count > 0 ? p.danger : p.border,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))}
            <AppText variant="caption" tone="muted">
              {vote.tally.abstained === 1
                ? t('result.abstained_one', { count: vote.tally.abstained })
                : t('result.abstained_other', { count: vote.tally.abstained })}
            </AppText>
          </Card>
        ) : null}

        {!revealed ? (
          <View style={styles.countdownWrap}>
            <PopIn>
              <AppText variant="hero" align="center" tone="primary" testID="night-countdown">
                {`${countdown}`}
              </AppText>
            </PopIn>
            <AppText variant="body" tone="muted" align="center">
              {t('night.revealingIn', { seconds: countdown })}
            </AppText>
            <Button
              label={t('night.revealNow')}
              variant="ghost"
              size="md"
              onPress={() => setCountdown(0)}
              testID="night-reveal-now"
            />
          </View>
        ) : (
          <FadeIn style={styles.reportList}>
            {vote?.needsRevote ? (
              <Card tone="warning" style={styles.reportRow}>
                <AppText style={styles.reportEmoji}>⚖️</AppText>
                <View style={styles.flex}>
                  <AppText variant="heading">{t('result.tie')}</AppText>
                  <AppText variant="caption" tone="muted">
                    {t('result.tieBody', { names: vote.tied.map(nameOf).join(' & ') })}
                  </AppText>
                </View>
              </Card>
            ) : voteReport.length > 0 ? (
              voteReport.map((r) => (
                <Card key={`v-${r.playerId}`} tone="danger" style={styles.reportRow}>
                  <AppText style={styles.reportEmoji}>{ROLES[r.role].emoji}</AppText>
                  <View style={styles.flex}>
                    <AppText variant="heading" numberOfLines={1}>
                      {t('result.out', { name: nameOf(r.playerId) })}
                    </AppText>
                    <AppText variant="caption" tone="muted">
                      {t(`role.${r.role}` as const)}
                    </AppText>
                  </View>
                </Card>
              ))
            ) : vote?.nobodyOut ? (
              <Card style={styles.reportRow}>
                <AppText style={styles.reportEmoji}>🤷</AppText>
                <AppText variant="heading" style={styles.flex}>
                  {t('result.nobodyOut')}
                </AppText>
              </Card>
            ) : null}

            {outcome.reports.length > 0
              ? outcome.reports.map((r) => (
                  <Card key={`k-${r.playerId}`} tone="danger" style={styles.reportRow}>
                    <AppText style={styles.reportEmoji}>🗡️</AppText>
                    <View style={styles.flex}>
                      <AppText variant="heading" numberOfLines={1}>
                        {t('night.killedLine', { name: nameOf(r.playerId) })}
                      </AppText>
                      <AppText variant="caption" tone="muted">
                        {t(`role.${r.role}` as const)}
                      </AppText>
                    </View>
                  </Card>
                ))
              : null}

            {saved ? (
              <Card tone="primary" style={styles.reportRow}>
                <AppText style={styles.reportEmoji}>🛡️</AppText>
                <AppText variant="heading" style={styles.flex} testID="night-report-saved">
                  {t('night.playerSaved')}
                </AppText>
              </Card>
            ) : noneKilled ? (
              <Card style={styles.reportRow}>
                <AppText style={styles.reportEmoji}>🌅</AppText>
                <AppText variant="heading" style={styles.flex} testID="night-report-safe">
                  {t('night.nobodyEliminated')}
                </AppText>
              </Card>
            ) : null}
          </FadeIn>
        )}
      </ScrollView>

      {revealed ? (
        step.kind === 'result' ? (
          <Button
            label={t('elim.seeResults')}
            icon="trophy"
            size="lg"
            onPress={() => dispatch({ type: 'FINISH_ROUND' })}
            testID="night-report-results"
          />
        ) : vote?.needsRevote ? (
          <Button
            label={t('result.revote')}
            icon="refresh"
            size="lg"
            onPress={() => dispatch({ type: 'START_REVOTE' })}
            testID="night-report-revote"
          />
        ) : (
          <Button
            label={t('night.nextNight')}
            icon="play"
            size="lg"
            onPress={() => startNight()}
            testID="night-report-next"
          />
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, justifyContent: 'space-between', paddingVertical: SPACE.md, gap: SPACE.md },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: SPACE.md },
  bigEmoji: { fontSize: 68, lineHeight: 80 },
  body: { maxWidth: 340 },
  orderCard: { alignSelf: 'stretch', gap: SPACE.xs, alignItems: 'center' },
  orderDir: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  orderChips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SPACE.xs },
  orderChip: {
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    paddingHorizontal: SPACE.sm + 2,
    paddingVertical: 5,
  },
  progressWrap: { gap: 6 },
  dots: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  turnBody: { flex: 1, gap: SPACE.sm, minHeight: 0 },
  turnHead: { gap: 2 },
  intelCard: { gap: 4, paddingVertical: SPACE.sm },
  listScroll: { flex: 1 },
  grid: { gap: 6, paddingBottom: SPACE.xs },
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    minHeight: TOUCH + 2,
    borderRadius: RADIUS.md,
    borderWidth: 2,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
  },
  abstainRow: { borderStyle: 'dashed' },
  btnRow: { flexDirection: 'row', gap: SPACE.xs },
  actionBtn: {
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    paddingHorizontal: SPACE.md,
    paddingVertical: 7,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportScroll: { gap: SPACE.sm, paddingBottom: SPACE.xs },
  tallyCard: { gap: 6, paddingVertical: SPACE.sm },
  barWrap: { gap: 3 },
  barHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  barTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4 },
  countdownWrap: { alignItems: 'center', gap: SPACE.xs, paddingVertical: SPACE.sm },
  reportList: { width: '100%', gap: SPACE.xs },
  reportRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingVertical: SPACE.xs + 2 },
  reportEmoji: { fontSize: 26, lineHeight: 32 },
  flex: { flex: 1 },
});
