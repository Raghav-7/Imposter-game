import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Card, Pill, SectionTitle, Segmented, Stepper, ToggleRow } from '../../components/controls';
import { toast } from '../../components/Overlay';
import { Screen } from '../../components/Screen';
import { CLUE_TIMER_OPTIONS, DISCUSSION_TIMER_OPTIONS } from '../../game/engine/config';
import {
  maxImposters,
  maxRoleCount,
  MIN_PLAYERS_FOR_JESTER,
  resolvedRoleCount,
  validateSetup,
} from '../../game/engine/validation';
import { imposterIsUnaware, MODE_ORDER } from '../../game/modes';
import { SCORE_LIMITS } from '../../game/scoring';
import type { GameConfig, GameModeId, ScoringConfig } from '../../game/types';
import { haptic } from '../../haptics';
import { useT } from '../../localization';
import { setupIssueMessage } from '../../utils/messages';
import { updateGameConfig, useCustomCategories, useGameConfig, useRoster } from '../../state/appData';
import { enterSetupPhase, startNewGame } from '../../state/gameStore';
import { describeTopics, useWordSource } from '../../state/wordSource';
import { RADIUS, SPACE, usePalette } from '../../theme';
import { useGuardedCallback } from '../../utils/useGuardedCallback';
import { safeBack } from '../../utils/navigation';

const MODE_STICKERS: Readonly<Record<GameModeId, { emoji: string; bg: string }>> = {
  classic: { emoji: '🎭', bg: '#FF4D6D' },
  undercover: { emoji: '🕶️', bg: '#FFD166' },
  lost: { emoji: '🧭', bg: '#06D6A0' },
  questions: { emoji: '❓', bg: '#4CC9F0' },
  chaos: { emoji: '🌀', bg: '#C77DFF' },
  nightfall: { emoji: '🌙', bg: '#3A0CA3' },
};

export default function ConfigScreen() {
  const t = useT();
  const p = usePalette();
  const players = useRoster();
  const config = useGameConfig();
  const custom = useCustomCategories();
  const source = useWordSource();
  const [advanced, setAdvanced] = useState(false);
  const [votingOptions, setVotingOptions] = useState(false);

  useFocusEffect(
    useCallback(() => {
      enterSetupPhase('config');
    }, []),
  );

  const n = players.length;
  const max = Math.max(1, maxImposters(n, config));
  const jesterAllowed =
    n >= MIN_PLAYERS_FOR_JESTER &&
    maxImposters(n, { mode: config.mode, roles: { ...config.roles, jester: true } }) >= 1;

  // Keep the config valid when the player count changes.
  useEffect(() => {
    if (config.imposterCount > max) updateGameConfig({ imposterCount: max });
    if (config.roles.jester && !jesterAllowed) updateGameConfig({ roles: { ...config.roles, jester: false } });
  }, [config.imposterCount, config.roles, max, jesterAllowed]);

  const set = (patch: Partial<GameConfig>) => updateGameConfig(patch);
  // Timers and scoring only apply when the whole game is played on the phone.
  const full = config.playStyle === 'full';
  const voting = config.voting;
  const setScoring = (patch: Partial<ScoringConfig>) => set({ scoring: { ...config.scoring, ...patch } });

  const issues = validateSetup(players, config, source);
  const category = describeTopics(config, t, custom, source);
  const isCustom = config.categoryId.startsWith('custom:');
  // Questions mode has its own question list: no topics, no difficulty.
  const questions = config.mode === 'questions';
  // Nightfall has no secret words, categories, difficulty, final guess, or voting-off toggle.
  const nightfall = config.mode === 'nightfall';
  const hiddenLabel = config.mode === 'undercover' ? t('config.undercovers') : t('config.imposters');
  const countLabel = (c: number) =>
    config.mode === 'undercover'
      ? t('common.undercovers_other', { count: c })
      : t('common.imposters_other', { count: c });

  const start = useGuardedCallback(() => {
    if (issues.length > 0) {
      haptic('error');
      toast(setupIssueMessage(issues[0]!, t, n, config.mode));
      return;
    }
    const res = startNewGame(players, config, source);
    if (!res.ok) {
      haptic('error');
      toast(setupIssueMessage(res.errors[0]!, t, n, config.mode));
      return;
    }
    haptic('confirm');
    router.push('/game');
  }, 1200);

  const sec = (s: number) => (s === 0 ? t('common.off') : t('common.seconds', { count: s }));
  const discussionLabel = (s: number) =>
    s === 0 ? '∞' : s % 60 === 0 ? t('common.minutes', { count: s / 60 }) : t('common.seconds', { count: s });

  return (
    <Screen
      title={t('config.title')}
      onBack={() => safeBack('/setup/players')}
      footer={
        <>
          {issues.length > 0 ? (
            <AppText variant="caption" tone="danger" align="center" accessibilityLiveRegion="polite">
              {setupIssueMessage(issues[0]!, t, n, config.mode)}
            </AppText>
          ) : null}
          <Button
            label={t('config.start')}
            icon="sparkles"
            size="lg"
            haptics="confirm"
            disabled={issues.length > 0}
            onPress={start}
            testID="config-start"
          />
        </>
      }
    >
      <View style={styles.summary}>
        <Pill label={t('common.players_other', { count: n })} tone="primary" />
        <Pill label={countLabel(Math.min(config.imposterCount, max))} tone="danger" />
      </View>

      <AppText variant="caption" tone="muted" style={styles.styleNote}>
        {t('config.playStyleNote', {
          style: full ? t('settings.playStyle.full') : t('settings.playStyle.simple'),
        })}
      </AppText>

      <SectionTitle>{t('config.mode')}</SectionTitle>
      <View style={styles.modes} accessibilityRole="radiogroup">
        {MODE_ORDER.map((id) => {
          const selected = config.mode === id;
          return (
            <Pressable
              key={id}
              onPress={() => {
                haptic('select');
                set({ mode: id });
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${t(`mode.${id}.name`)}. ${t(`mode.${id}.desc`)}`}
              testID={`mode-${id}`}
              style={[
                styles.mode,
                {
                  backgroundColor: selected ? (p.scheme === 'light' ? '#FFF3B0' : '#2B234A') : p.surface,
                  borderColor: selected
                    ? p.scheme === 'light'
                      ? '#1E1926'
                      : '#FFD166'
                    : p.scheme === 'light'
                      ? '#1E1926'
                      : '#FFFFFF38',
                  borderWidth: 2,
                },
                p.scheme === 'light' ? styles.paperCardShadow : styles.darkCardShadow,
              ]}
            >
              <View style={styles.modeHead}>
                <View style={[styles.modeIconBadge, { backgroundColor: MODE_STICKERS[id].bg, borderColor: p.border }]}>
                  <AppText style={styles.modeEmoji}>{MODE_STICKERS[id].emoji}</AppText>
                </View>
                {selected ? <Ionicons name="checkmark-circle" size={22} color={p.text} /> : null}
              </View>
              <AppText variant="heading">{t(`mode.${id}.name`)}</AppText>
              <AppText variant="caption" tone="muted">
                {t(`mode.${id}.desc`)}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      <SectionTitle
        hint={t('config.impostersHint', {
          max,
          players: t('common.players_other', { count: n }),
        }).replace('1 imposters', '1 imposter')}
      >
        {hiddenLabel}
      </SectionTitle>
      <Card style={styles.stepperCard}>
        <AppText variant="bodyStrong" style={styles.flex}>
          {countLabel(Math.min(config.imposterCount, max))}
        </AppText>
        <Stepper
          value={Math.min(config.imposterCount, max)}
          min={1}
          max={max}
          onChange={(v) => set({ imposterCount: v })}
          label={hiddenLabel}
        />
      </Card>

      {questions ? (
        <Card style={styles.note}>
          <AppText variant="caption" tone="muted" testID="config-questions-note">
            {t('config.questionsNote')}
          </AppText>
        </Card>
      ) : (
        <>
          <SectionTitle>{t('config.category')}</SectionTitle>
          <Pressable
            onPress={() => router.push('/setup/category')}
            accessibilityRole="button"
            accessibilityLabel={`${t('config.category')}: ${category.name}`}
            testID="config-category"
            style={({ pressed }) => [
              styles.categoryRow,
              {
                backgroundColor: pressed ? p.surfaceHigh : p.surface,
                borderColor: category.exists ? p.border : p.danger,
              },
            ]}
          >
            <AppText style={styles.categoryEmoji}>{category.emoji}</AppText>
            <View style={styles.flex}>
              <AppText variant="heading" numberOfLines={1}>
                {category.name}
              </AppText>
              {category.names ? (
                <AppText variant="caption" tone="muted" numberOfLines={2} testID="config-topic-names">
                  {category.names}
                </AppText>
              ) : null}
            </View>
            <Ionicons name="chevron-forward" size={22} color={p.textMuted} />
          </Pressable>

          {!isCustom ? (
            <>
              <SectionTitle hint={t(`difficulty.${config.difficulty}.hint`)}>{t('config.difficulty')}</SectionTitle>
              <Segmented
                label={t('config.difficulty')}
                value={config.difficulty}
                onChange={(v) => set({ difficulty: v })}
                options={(['easy', 'medium', 'hard'] as const).map((d) => ({ value: d, label: t(`difficulty.${d}`) }))}
              />
            </>
          ) : null}
        </>
      )}

      {full || nightfall ? (
        <>
          <SectionTitle>{t('config.timers')}</SectionTitle>
          {!nightfall ? (
            <>
              <AppText variant="caption" tone="muted" style={styles.subLabel}>
                {t('config.clueTimer')}
              </AppText>
              <Segmented
                label={t('config.clueTimer')}
                value={config.clueTimerSec}
                onChange={(v) => set({ clueTimerSec: v })}
                options={CLUE_TIMER_OPTIONS.map((s) => ({ value: s, label: sec(s) }))}
              />
            </>
          ) : null}
          <AppText variant="caption" tone="muted" style={styles.subLabel}>
            {t('config.discussionTimer')}
          </AppText>
          <Segmented
            label={t('config.discussionTimer')}
            value={config.discussionTimerSec}
            onChange={(v) => set({ discussionTimerSec: v })}
            options={DISCUSSION_TIMER_OPTIONS.map((s) => ({
              value: s,
              label: discussionLabel(s),
              accessibilityLabel: s === 0 ? t('common.unlimited') : discussionLabel(s),
            }))}
          />
        </>
      ) : null}

      {/* The switch itself is labelled "Voting", so it needs no section heading of its own. */}
      {!nightfall ? (
        <Card style={[styles.listCard, styles.votingCard]}>
          <ToggleRow
            icon="🗳️"
            label={t('config.voting')}
            hint={voting ? t('config.votingOn') : t('config.votingOff')}
            value={voting}
            onChange={(v) => set({ voting: v })}
            testID="config-voting"
          />
        </Card>
      ) : null}
      {voting || nightfall ? (
        <>
          <Pressable
            onPress={() => setVotingOptions((o) => !o)}
            accessibilityRole="button"
            accessibilityState={{ expanded: votingOptions }}
            style={styles.advancedToggle}
            testID="config-voting-options"
          >
            <AppText variant="label" tone="muted">
              {t('config.votingOptions')}
            </AppText>
            <Ionicons name={votingOptions ? 'chevron-up' : 'chevron-down'} size={18} color={p.textMuted} />
          </Pressable>
          {votingOptions ? (
            <View style={styles.advanced}>
              <AppText variant="caption" tone="muted" style={styles.subLabelFirst}>
                {t('config.tieRule')}
              </AppText>
              <Segmented
                label={t('config.tieRule')}
                value={config.tieRule}
                onChange={(v) => set({ tieRule: v })}
                options={[
                  { value: 'revote', label: t('config.tie.revote') },
                  { value: 'random', label: t('config.tie.random') },
                ]}
              />
              <Card style={[styles.listCard, styles.gapTop]}>
                <ToggleRow
                  label={t('config.allowAbstain')}
                  hint={t('config.allowAbstainHint')}
                  value={config.allowAbstain}
                  onChange={(v) => set({ allowAbstain: v })}
                  testID="config-abstain"
                />
                {!nightfall ? (
                  <ToggleRow
                    label={t('config.finalGuess')}
                    value={config.finalGuess}
                    onChange={(v) => set({ finalGuess: v })}
                  />
                ) : null}
              </Card>
              {config.finalGuess && !nightfall ? (
                <>
                  <AppText variant="caption" tone="muted" style={styles.subLabel}>
                    {t('config.guessStyle')}
                  </AppText>
                  <Segmented
                    label={t('config.guessStyle')}
                    value={config.guessStyle}
                    onChange={(v) => set({ guessStyle: v })}
                    options={[
                      { value: 'choice', label: t('config.guess.choice') },
                      { value: 'type', label: t('config.guess.type') },
                    ]}
                  />
                </>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      <SectionTitle hint={t('config.rolesHint')}>{t('config.roles')}</SectionTitle>
      <Card style={styles.listCard}>
        {config.mode === 'undercover' ? (
          <ToggleRow
            icon="🎭"
            label={t('config.undercoverWithImposter')}
            hint={players.length >= 4 ? t('config.undercoverWithImposterHint') : t('config.jesterNeeds', { min: 4 })}
            value={!!config.undercoverWithImposter && players.length >= 4}
            disabled={players.length < 4}
            onChange={(v) => set({ undercoverWithImposter: v })}
            testID="config-undercover-imposter"
          />
        ) : null}
        {nightfall ? (
          <>
            <ToggleRow
              icon="🛡️"
              label={t('role.healer')}
              hint={t('role.healer.desc')}
              value={config.roles.healer ?? true}
              onChange={(v) => set({ roles: { ...config.roles, healer: v } })}
              testID="config-healer"
            />
            {(config.roles.healer ?? true) && maxRoleCount(players.length, config, 'healer') > 1 ? (
              <Stepper
                value={Math.min(resolvedRoleCount(config, 'healer'), maxRoleCount(players.length, config, 'healer'))}
                min={1}
                max={maxRoleCount(players.length, config, 'healer')}
                onChange={(n) => set({ roleCounts: { ...config.roleCounts, healer: n } })}
                label={`${t('role.healer')}: ${Math.min(resolvedRoleCount(config, 'healer'), maxRoleCount(players.length, config, 'healer'))}`}
              />
            ) : null}
          </>
        ) : null}
        <ToggleRow
          icon="🔍"
          label={t('role.detective')}
          hint={nightfall ? t('role.detective.nightDesc') : t('role.detective.desc')}
          value={config.roles.detective}
          onChange={(v) => set({ roles: { ...config.roles, detective: v } })}
        />
        {config.roles.detective && maxRoleCount(players.length, config, 'detective') > 1 ? (
          <Stepper
            value={Math.min(resolvedRoleCount(config, 'detective'), maxRoleCount(players.length, config, 'detective'))}
            min={1}
            max={maxRoleCount(players.length, config, 'detective')}
            onChange={(n) => set({ roleCounts: { ...config.roleCounts, detective: n } })}
            label={`${t('role.detective')}: ${Math.min(resolvedRoleCount(config, 'detective'), maxRoleCount(players.length, config, 'detective'))}`}
          />
        ) : null}
        <ToggleRow
          icon="🃏"
          label={t('role.jester')}
          hint={jesterAllowed ? t('role.jester.desc') : t('config.jesterNeeds', { min: MIN_PLAYERS_FOR_JESTER })}
          value={config.roles.jester}
          disabled={!jesterAllowed}
          onChange={(v) => set({ roles: { ...config.roles, jester: v } })}
        />
        {config.roles.jester && jesterAllowed && maxRoleCount(players.length, config, 'jester') > 1 ? (
          <Stepper
            value={Math.min(resolvedRoleCount(config, 'jester'), maxRoleCount(players.length, config, 'jester'))}
            min={1}
            max={maxRoleCount(players.length, config, 'jester')}
            onChange={(n) => set({ roleCounts: { ...config.roleCounts, jester: n } })}
            label={`${t('role.jester')}: ${Math.min(resolvedRoleCount(config, 'jester'), maxRoleCount(players.length, config, 'jester'))}`}
          />
        ) : null}
      </Card>

      <Pressable
        onPress={() => setAdvanced((a) => !a)}
        accessibilityRole="button"
        accessibilityState={{ expanded: advanced }}
        style={styles.advancedToggle}
        testID="config-advanced"
      >
        <AppText variant="label" tone="muted">
          {t('config.advanced')}
        </AppText>
        <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={18} color={p.textMuted} />
      </Pressable>

      {advanced ? (
        <View style={styles.advanced}>
          <Card style={styles.listCard}>
            {config.mode === 'classic' || config.mode === 'chaos' || nightfall ? (
              <ToggleRow
                label={t('config.imposterHint')}
                hint={t('config.imposterHintHint')}
                value={config.imposterHint}
                onChange={(v) => set({ imposterHint: v })}
                testID="config-hint"
              />
            ) : null}
            {!imposterIsUnaware(config.mode) ? (
              <ToggleRow
                label={t('config.teammates')}
                value={config.impostersSeeTeammates}
                onChange={(v) => set({ impostersSeeTeammates: v })}
              />
            ) : null}
            {config.mode === 'undercover' ? (
              <ToggleRow
                label={t('config.undercoverAware')}
                value={config.undercoverAware}
                onChange={(v) => set({ undercoverAware: v })}
              />
            ) : null}
          </Card>
          {config.mode === 'chaos' ? (
            <>
              <AppText variant="caption" tone="muted" style={styles.subLabel}>
                {t('config.chaosCount')}
              </AppText>
              <Segmented
                label={t('config.chaosCount')}
                value={config.chaosModifierCount}
                onChange={(v) => set({ chaosModifierCount: v })}
                options={[
                  { value: 1, label: '1' },
                  { value: 2, label: '2' },
                ]}
              />
            </>
          ) : null}

          {(full && voting) || nightfall ? (
            <>
              <SectionTitle>{t('config.scoring')}</SectionTitle>
              <Card style={styles.listCard}>
                <ToggleRow
                  label={t('config.scoringEnabled')}
                  value={config.scoring.enabled}
                  onChange={(v) => setScoring({ enabled: v })}
                />
                {config.scoring.enabled
                  ? (
                      [
                        'civilianCorrectVote',
                        'civilianWin',
                        'imposterSurvive',
                        'imposterGuess',
                        'jesterVotedOut',
                      ] as const
                    ).map((k) => (
                      <View key={k} style={styles.scoreRow}>
                        <AppText variant="body" style={styles.flex}>
                          {t(`config.score.${k}`)}
                        </AppText>
                        <Stepper
                          value={config.scoring[k]}
                          min={SCORE_LIMITS.min}
                          max={SCORE_LIMITS.max}
                          onChange={(v) => setScoring({ [k]: v })}
                          label={t(`config.score.${k}`)}
                        />
                      </View>
                    ))
                  : null}
              </Card>
            </>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  styleNote: { marginTop: SPACE.sm },
  summary: { flexDirection: 'row', gap: SPACE.sm, flexWrap: 'wrap' },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  note: { marginTop: SPACE.xl, paddingVertical: SPACE.md },
  mode: { flexBasis: '47%', flexGrow: 1, borderRadius: RADIUS.lg, borderWidth: 2, padding: SPACE.md, gap: 4 },
  paperCardShadow: {
    elevation: 3,
    shadowColor: '#1E1926',
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
  },
  darkCardShadow: {
    elevation: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 0.7,
    shadowRadius: 0,
  },
  modeHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modeIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeEmoji: { fontSize: 20, lineHeight: 24 },
  stepperCard: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACE.sm },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACE.lg,
  },
  categoryEmoji: { fontSize: 28, lineHeight: 34 },
  subLabel: { marginTop: SPACE.md, marginBottom: SPACE.xs },
  subLabelFirst: { marginBottom: SPACE.xs },
  listCard: { paddingVertical: SPACE.xs, paddingHorizontal: SPACE.xs },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: SPACE.xl,
    minHeight: 48,
  },
  advanced: { gap: 2 },
  gapTop: { marginTop: SPACE.md },
  votingCard: { marginTop: SPACE.xl },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.sm,
    paddingVertical: SPACE.xs,
    gap: SPACE.sm,
  },
  flex: { flex: 1 },
});
