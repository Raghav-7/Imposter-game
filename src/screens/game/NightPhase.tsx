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
import { dispatch } from '../../state/gameStore';
import { RADIUS, SPACE, TOUCH, usePalette } from '../../theme';
import { TIMING } from '../../utils/timing';
import { PassPhoneGate } from './PassPhoneGate';
import { usePrivateScreen } from './privateScreen';

/** NIGHT_INTRO: gathers the group before Nightfall's pass-the-phone night turns begin. */
export function NightIntroPhase({ state }: { state: GameState }) {
  const t = useT();
  const night = state.round!.night!;
  return (
    <View style={styles.root}>
      <View style={styles.center}>
        <PopIn>
          <AppText style={styles.bigEmoji}>🌙</AppText>
        </PopIn>
        <AppText variant="label" tone="muted" align="center">
          {t('night.cycle', { cycle: night.cycle })}
        </AppText>
        <AppText variant="display" align="center" accessibilityRole="header" testID="night-intro-title">
          {t('night.introTitle')}
        </AppText>
        <AppText variant="body" tone="muted" align="center" style={styles.body}>
          {t('night.introBody')}
        </AppText>
      </View>
      <Button
        label={t('night.beginTurns')}
        icon="moon"
        size="xl"
        haptics="confirm"
        onPress={() => dispatch({ type: 'BEGIN_NIGHT_TURNS' })}
        testID="night-begin"
      />
    </View>
  );
}

/**
 * NIGHT_TURN: private pass-the-phone night action for every living player.
 * Civilians and Jesters receive a harmless "Keep watch" screen so turn count
 * and timing never leak who has a night role.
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
            <AppText style={styles.bigEmoji}>🌅</AppText>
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
          icon="sunny"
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
  const [selected, setSelected] = useState<PlayerId | null>(null);
  const [justLocked, setJustLocked] = useState(showLocked && TIMING.voteLockedMs > 0);

  usePrivateScreen(open, () => {
    setOpen(false);
    setSelected(null);
  });

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') {
        setOpen(false);
        setSelected(null);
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
          emoji="🌙"
          buttonLabel={t('night.ready', { name: actor.name })}
          resetKey={`${night.cycle}:${actor.id}`}
          onReady={() => setOpen(true)}
          testID="night-gate"
        />
      </View>
    );
  }

  const nameOf = (id: PlayerId) => state.players.find((pl) => pl.id === id)?.name ?? '?';
  const targets = eligibleNightTargets(round, state.config, actor.id);
  const hasTarget = role === 'imposter' || role === 'healer' || role === 'detective';
  const detHistory = role === 'detective' ? (night.detectiveResults[actor.id] ?? []) : [];
  const teammates =
    role === 'imposter' && state.config.impostersSeeTeammates
      ? round.alive.filter((id) => id !== actor.id && round.setup.roles[id] === 'imposter').map(nameOf)
      : [];

  const submit = () => {
    let action: NightAction;
    if (role === 'imposter') {
      if (!selected) return;
      action = { kind: 'eliminate', targetId: selected };
    } else if (role === 'healer') {
      if (!selected) return;
      action = { kind: 'protect', targetId: selected };
    } else if (role === 'detective') {
      if (!selected) return;
      action = { kind: 'investigate', targetId: selected };
    } else {
      action = { kind: 'watch' };
    }
    playSound('vote');
    haptic('confirm');
    dispatch({ type: 'SUBMIT_NIGHT_ACTION', actorId: actor.id, action });
  };

  const heading =
    role === 'imposter'
      ? t('night.prompt.imposter')
      : role === 'healer'
        ? t('night.prompt.healer')
        : role === 'detective'
          ? t('night.prompt.detective')
          : t('night.prompt.watch');

  const desc =
    role === 'imposter'
      ? state.config.impostersSeeTeammates
        ? t('night.desc.imposterAware')
        : t('night.desc.imposterBlind')
      : role === 'healer'
        ? t('night.desc.healer')
        : role === 'detective'
          ? t('night.desc.detective')
          : t('night.desc.watch');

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
          <AppText variant="title" align="center" accessibilityRole="header">
            {heading}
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
                {nameOf(h.targetId)} — {h.isImposter ? t('night.resultImposter') : t('night.resultClean')}
              </AppText>
            ))}
          </Card>
        ) : null}

        {hasTarget ? (
          <ScrollView style={styles.listScroll} contentContainerStyle={styles.grid}>
            {targets.map((id) => {
              const name = nameOf(id);
              const isSel = selected === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => {
                    haptic('select');
                    setSelected(id);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSel }}
                  accessibilityLabel={name}
                  testID={`night-target-${name}`}
                  style={[
                    styles.target,
                    {
                      backgroundColor: isSel ? (role === 'imposter' ? p.dangerSoft : p.primarySoft) : p.surface,
                      borderColor: isSel ? (role === 'imposter' ? p.danger : p.primary) : p.border,
                    },
                  ]}
                >
                  <Ionicons
                    name={isSel ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={isSel ? (role === 'imposter' ? p.danger : p.primary) : p.textFaint}
                  />
                  <AppText variant="heading" numberOfLines={1} style={styles.flex}>
                    {name}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <View style={styles.center}>
            <AppText style={styles.bigEmoji}>🤫</AppText>
            <AppText variant="body" tone="muted" align="center">
              {t('night.watchNote')}
            </AppText>
          </View>
        )}
      </FadeIn>

      <Button
        label={hasTarget ? t('night.confirmAction') : t('night.doneWatch')}
        icon="lock-closed"
        variant={role === 'imposter' ? 'danger' : 'primary'}
        disabled={hasTarget && !selected}
        onPress={submit}
        cooldownMs={900}
        testID="night-submit"
      />
    </View>
  );
}

/** NIGHT_REPORT: morning announcement after simultaneous night resolution. */
export function NightReportPhase({ state }: { state: GameState }) {
  const t = useT();
  const outcome = state.round!.night!.lastOutcome!;
  const nameOf = (id: PlayerId) => state.players.find((pl) => pl.id === id)?.name ?? '?';
  const step = getNextStep(state);
  const noneDied = outcome.reports.length === 0;

  useEffect(() => {
    playSound(noneDied ? 'win' : 'imposter');
    haptic(noneDied ? 'success' : 'error');
  }, [noneDied]);

  return (
    <View style={styles.root}>
      {noneDied ? <Confetti emojis={['🌅', '🛡️', '✨']} /> : null}
      <View style={styles.center}>
        <PopIn>
          <AppText style={styles.bigEmoji}>{noneDied ? '🌅' : '💀'}</AppText>
        </PopIn>
        <AppText variant="label" tone="muted" align="center">
          {t('night.reportTitle', { cycle: outcome.cycle })}
        </AppText>
        {noneDied ? (
          <>
            <AppText variant="display" align="center" tone="success" testID="night-report-safe">
              {t('night.nobodyEliminated')}
            </AppText>
            <AppText variant="body" tone="muted" align="center">
              {t('night.nobodyEliminatedBody')}
            </AppText>
          </>
        ) : (
          <View style={styles.reportList}>
            <AppText variant="title" align="center" testID="night-report-deaths">
              {t('night.eliminatedHeading_other', { count: outcome.reports.length })}
            </AppText>
            {outcome.reports.map((r) => (
              <Card key={r.playerId} tone="danger" style={styles.reportRow}>
                <AppText style={styles.reportEmoji}>{ROLES[r.role].emoji}</AppText>
                <View style={styles.flex}>
                  <AppText variant="heading" numberOfLines={1}>
                    {nameOf(r.playerId)}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {t(`role.${r.role}` as const)}
                  </AppText>
                </View>
              </Card>
            ))}
          </View>
        )}
      </View>

      {step.kind === 'result' ? (
        <Button
          label={t('elim.seeResults')}
          icon="trophy"
          size="lg"
          onPress={() => dispatch({ type: 'FINISH_ROUND' })}
          testID="night-report-results"
        />
      ) : (
        <Button
          label={t('night.startDiscussion')}
          icon="people"
          size="lg"
          onPress={() => dispatch({ type: 'ACK_NIGHT_REPORT' })}
          testID="night-report-discuss"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, justifyContent: 'space-between', paddingVertical: SPACE.md, gap: SPACE.md },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: SPACE.md },
  bigEmoji: { fontSize: 68, lineHeight: 80 },
  body: { maxWidth: 340 },
  progressWrap: { gap: 6 },
  dots: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  turnBody: { flex: 1, gap: SPACE.md, minHeight: 0 },
  turnHead: { gap: SPACE.xs },
  intelCard: { gap: 4, paddingVertical: SPACE.sm },
  listScroll: { flex: 1 },
  grid: { gap: SPACE.sm },
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    minHeight: TOUCH + 8,
    borderRadius: RADIUS.md,
    borderWidth: 2,
    paddingHorizontal: SPACE.lg,
  },
  reportList: { width: '100%', gap: SPACE.sm },
  reportRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: SPACE.sm },
  reportEmoji: { fontSize: 28, lineHeight: 34 },
  flex: { flex: 1 },
});
