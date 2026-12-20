import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import type { SecretView } from '../../game/types';
import { useT } from '../../localization';
import { RADIUS, SPACE, usePalette } from '../../theme';
import { SecretWord } from './SecretWord';

/**
 * Simple, unambiguous two-section private role card.
 *
 * Section 1: Role identity (derived strictly from `view.shownRole`, never the raw role,
 *   so unaware Lost/Questions imposters and unaware Undercover players see a Civilian card).
 * Section 2: Secret information — either `SECRET WORD` + word, `YOUR QUESTION` + question,
 *   or a clear explanation for wordless Imposters (no "???", dashes, or empty labels).
 *
 * Rendered ONLY while the owner is looking; the parent unmounts it to hide.
 * All roles share identical colors, border, minimum height, sound, and haptic.
 */
export function RoleCard({ view }: { view: SecretView }) {
  const t = useT();
  const p = usePalette();
  const colors = p.secretBg;
  const accent = p.scheme === 'dark' ? '#B9A6FF' : p.primary;

  const isNightfall = view.contentKind === 'nightfall';
  let title: string;
  let tip: string | null = null;
  switch (view.shownRole) {
    case 'imposter':
      title = t('reveal.imposterTitle');
      break;
    case 'undercover':
      title = t('reveal.undercoverTitle');
      break;
    case 'detective':
      title = t('role.detective.card');
      tip = isNightfall ? null : t('role.detective.tip');
      break;
    case 'agent':
      title = t('role.agent.card');
      tip = t('role.agent.tip');
      break;
    case 'healer':
      title = t('role.healer.card');
      tip = isNightfall ? t('night.tip.healer') : t('role.healer.tip');
      break;
    case 'jester':
      title = t('role.jester.card');
      tip = t('role.jester.tip');
      break;
    default:
      title = t('role.civilian.card');
  }

  return (
    <View
      style={[styles.card, { borderColor: accent + '88' }]}
      accessible
      accessibilityLiveRegion="assertive"
      testID="role-card"
    >
      <LinearGradient colors={colors} style={StyleSheet.absoluteFill} />

      {/* Section 1: Role identity */}
      <View style={styles.sectionRole}>
        <AppText style={styles.emoji} accessibilityElementsHidden importantForAccessibility="no">
          🤫
        </AppText>
        <AppText variant="display" align="center" style={[styles.roleTitle, { color: accent }]} testID="role-title">
          {title}
        </AppText>
      </View>

      <View style={[styles.divider, { backgroundColor: accent + '33' }]} />

      {/* Section 2: Secret information */}
      <View style={styles.sectionSecret}>
        {view.contentKind === 'nightfall' ? (
          <>
            {view.word !== null ? (
              <>
                <AppText variant="label" tone="muted" align="center" style={styles.sectionLabel}>
                  {t('reveal.yourWord')}
                </AppText>
                <View style={styles.word}>
                  <SecretWord word={view.word} testID="role-word" />
                </View>
              </>
            ) : view.shownRole === 'imposter' && view.categoryHint ? (
              <View style={[styles.hint, { backgroundColor: '#00000033' }]}>
                <AppText variant="label" align="center" testID="role-category">
                  {t('reveal.categoryHint', { category: view.categoryHint.toUpperCase() })}
                </AppText>
              </View>
            ) : null}
            <AppText variant="label" tone="muted" align="center" style={styles.sectionLabel}>
              {t('night.objectiveLabel')}
            </AppText>
            <AppText variant="bodyStrong" align="center" style={styles.imposterExplain} testID="role-nightfall-goal">
              {t(
                `night.goal.${view.shownRole === 'undercover' || view.shownRole === 'agent' ? 'civilian' : view.shownRole}`,
              )}
            </AppText>
          </>
        ) : view.word !== null && view.contentKind === 'question' ? (
          <>
            <AppText variant="label" tone="muted" align="center" style={styles.sectionLabel}>
              {t('reveal.yourQuestion')}
            </AppText>
            <AppText
              variant="title"
              align="center"
              style={styles.question}
              testID="role-word"
              accessibilityLabel={view.word}
            >
              {view.word}
            </AppText>
            <AppText variant="caption" tone="muted" align="center">
              {t('reveal.answerIt')}
            </AppText>
          </>
        ) : view.word !== null ? (
          <>
            <AppText variant="label" tone="muted" align="center" style={styles.sectionLabel}>
              {t('reveal.yourWord')}
            </AppText>
            <View style={styles.word}>
              <SecretWord word={view.word} testID="role-word" />
            </View>
            <AppText variant="caption" tone="muted" align="center">
              {t('reveal.remember')}
            </AppText>
          </>
        ) : (
          <>
            <AppText variant="bodyStrong" align="center" style={styles.imposterExplain} testID="role-imposter-explain">
              {t('reveal.imposterBody')}
            </AppText>
            <AppText variant="body" tone="muted" align="center" style={styles.imposterTip}>
              {t('reveal.imposterTip')}
            </AppText>
            {view.categoryHint ? (
              <View style={[styles.hint, { backgroundColor: '#00000033' }]}>
                <AppText variant="label" align="center" testID="role-category">
                  {t('reveal.categoryHint', { category: view.categoryHint.toUpperCase() })}
                </AppText>
              </View>
            ) : null}
          </>
        )}

        {view.shownRole === 'undercover' ? (
          <AppText variant="body" tone="muted" align="center">
            {t('reveal.undercoverBody')}
          </AppText>
        ) : null}

        {view.teammateNames.length > 0 ? (
          <AppText variant="bodyStrong" align="center" style={{ color: accent }} testID="role-teammates">
            {t('reveal.teammates', { names: view.teammateNames.join(', ') })}
          </AppText>
        ) : null}

        {view.intel?.kind === 'innocent' ? (
          <AppText variant="bodyStrong" align="center" testID="role-intel">
            {t('reveal.innocent', { name: view.intel.name })}
          </AppText>
        ) : null}
        {view.intel?.kind === 'suspects' ? (
          <AppText variant="bodyStrong" align="center" testID="role-intel">
            {t('reveal.suspects', { a: view.intel.names[0], b: view.intel.names[1] })}
          </AppText>
        ) : null}
        {tip ? (
          <AppText variant="caption" tone="muted" align="center">
            {tip}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.xl,
    borderWidth: 2,
    paddingHorizontal: SPACE.xl,
    paddingVertical: SPACE.xl,
    gap: SPACE.lg,
    overflow: 'hidden',
    alignItems: 'stretch',
    minHeight: 340,
    justifyContent: 'center',
  },
  sectionRole: {
    alignItems: 'center',
    gap: SPACE.sm,
  },
  emoji: { fontSize: 48, lineHeight: 56, textAlign: 'center' },
  roleTitle: { fontSize: 26, lineHeight: 32, letterSpacing: 0.5 },
  divider: { height: 1, width: '100%' },
  sectionSecret: {
    alignItems: 'center',
    gap: SPACE.sm,
  },
  sectionLabel: { letterSpacing: 1.5 },
  word: { marginVertical: SPACE.xs, width: '100%' },
  question: { marginVertical: SPACE.xs },
  imposterExplain: { fontSize: 18, lineHeight: 24 },
  imposterTip: { maxWidth: 320 },
  hint: {
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    marginTop: SPACE.xs,
  },
});
