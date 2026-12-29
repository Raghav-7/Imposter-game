import { Redirect, router, useFocusEffect } from 'expo-router';
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { setMusicWanted } from '../audio/sound';
import { AppText } from '../components/AppText';
import { FadeIn, Pulse } from '../components/anim';
import { Button } from '../components/Button';
import { Card } from '../components/controls';
import { choose, toast } from '../components/Overlay';
import { Screen } from '../components/Screen';
import { BUILT_IN_CATEGORIES, totalBuiltInWords } from '../data/words';
import type { GameState } from '../game/types';
import { useT } from '../localization';
import { useCustomCategories, usesBuiltIns, useWordBank } from '../state/appData';
import { discardSavedGame, getGameState, loadSavedGame, resumeGame } from '../state/gameStore';
import { updateSettings, useSettings } from '../state/settings';
import { RADIUS, SPACE, usePalette } from '../theme';
import { useGuardedCallback } from '../utils/useGuardedCallback';

const WORD_COUNT = Math.floor(totalBuiltInWords() / 100) * 100;

export default function HomeScreen() {
  const t = useT();
  const p = usePalette();
  const settings = useSettings();
  const { isUpdatePending } = Updates.useUpdates();
  const custom = useCustomCategories();
  const ownWordsOnly = !usesBuiltIns(useWordBank(), custom);
  const [saved, setSaved] = useState<GameState | null>(null);
  const checkedSave = useRef(false);
  const isLight = p.scheme === 'light';
  const paperBorder = isLight ? '#1E1926' : '#FFFFFF38';
  const paperShadowStyle = isLight ? styles.paperShadow : styles.darkPaperShadow;

  useFocusEffect(
    useCallback(() => {
      setMusicWanted(true);
    }, []),
  );

  const askResume = useCallback(
    async (game: GameState) => {
      const players = t('common.players_other', { count: game.players.length });
      const choice = await choose(
        t('resume.title'),
        t('resume.body', { players }),
        [
          { label: t('resume.resume'), value: 'resume', variant: 'primary' },
          { label: t('resume.new'), value: 'new', variant: 'secondary' },
          { label: t('resume.abandon'), value: 'abandon', variant: 'ghost' },
        ],
        'later',
      );
      if (choice === 'resume') {
        resumeGame(game);
        setSaved(null);
        router.push('/game');
      } else if (choice === 'new' || choice === 'abandon') {
        await discardSavedGame();
        setSaved(null);
        if (choice === 'new') router.push('/setup/players');
      }
    },
    [t],
  );

  useEffect(() => {
    if (!settings.onboardingDone || checkedSave.current) return;
    checkedSave.current = true;
    loadSavedGame().then((res) => {
      if (res.kind === 'found' && getGameState().phase === 'IDLE') {
        setSaved(res.game);
        void askResume(res.game);
      } else if (res.kind === 'corrupted') {
        toast(t('resume.corrupted'));
      }
    });
  }, [settings.onboardingDone, askResume, t]);

  const go = useGuardedCallback(
    (path: '/setup/players' | '/online' | '/rules' | '/categories' | '/stats' | '/settings') => router.push(path),
  );

  if (!settings.onboardingDone) return <Redirect href="/onboarding" />;

  const tiles = [
    { key: 'rules', emoji: '📖', bg: '#FFD166', label: t('home.rules'), path: '/rules' as const },
    { key: 'categories', emoji: '🗂️', bg: '#06D6A0', label: t('home.categories'), path: '/categories' as const },
    { key: 'stats', emoji: '📊', bg: '#C77DFF', label: t('home.stats'), path: '/stats' as const },
    { key: 'settings', emoji: '⚙️', bg: '#FF4D6D', label: t('home.settings'), path: '/settings' as const },
  ];

  return (
    <Screen contentStyle={styles.content}>
      <View style={styles.topBar}>
        {isUpdatePending ? (
          <Pressable
            onPress={() => void Updates.reloadAsync()}
            accessibilityRole="button"
            testID="home-update-ready"
            style={[styles.updatePill, { borderColor: paperBorder }]}
          >
            <AppText variant="caption" style={styles.updatePillText}>
              ↻ Update ready — tap to reload
            </AppText>
          </Pressable>
        ) : (
          <View />
        )}
        <Pressable
          onPress={() => updateSettings({ theme: isLight ? 'dark' : 'light' })}
          accessibilityRole="button"
          accessibilityLabel={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
          testID="home-theme-toggle"
          style={({ pressed }) => [
            styles.themePill,
            { backgroundColor: pressed ? p.surfaceHigh : p.surface, borderColor: paperBorder },
            paperShadowStyle,
          ]}
        >
          <AppText variant="caption" style={{ color: p.text, fontWeight: '800' }}>
            {isLight ? '🌙 Dark' : '☀️ Light'}
          </AppText>
        </Pressable>
      </View>

      <FadeIn style={styles.hero}>
        <Pulse>
          <View collapsable={false} style={[styles.paperEmblem, { borderColor: paperBorder }, paperShadowStyle]}>
            <AppText style={styles.paperEmblemEmoji} accessible={false}>
              🎭
            </AppText>
          </View>
        </Pulse>
        <AppText variant="hero" align="center" accessibilityRole="header" style={styles.title}>
          IMPOSTER
        </AppText>
        <View style={[styles.partyTag, { backgroundColor: '#FFD166', borderWidth: 2, borderColor: paperBorder }]}>
          <AppText variant="label" style={[styles.partyText, { color: '#1E1926', letterSpacing: 2.5 }]}>
            PARTY EDITION
          </AppText>
        </View>
        <AppText variant="body" tone="muted" align="center" style={styles.tagline}>
          {t('app.tagline')}
        </AppText>
      </FadeIn>

      {saved ? (
        <FadeIn>
          <Card tone="primary" style={styles.resume}>
            <AppText variant="heading">{t('home.resumeTitle')}</AppText>
            <AppText variant="caption" tone="muted">
              {t('home.resumeBody', {
                round: saved.round?.number ?? saved.roundsPlayed + 1,
                players: t('common.players_other', { count: saved.players.length }),
              })}
            </AppText>
            <View style={styles.resumeRow}>
              <Button
                label={t('home.resume')}
                size="md"
                style={styles.flex}
                onPress={() => {
                  resumeGame(saved);
                  setSaved(null);
                  router.push('/game');
                }}
              />
              <Button
                label={t('home.abandon')}
                size="md"
                variant="ghost"
                style={styles.flex}
                onPress={() => {
                  void discardSavedGame();
                  setSaved(null);
                }}
              />
            </View>
          </Card>
        </FadeIn>
      ) : null}

      <FadeIn delay={120} style={styles.actions}>
        <Pressable
          onPress={() => go('/setup/players')}
          accessibilityRole="button"
          accessibilityLabel={t('home.play')}
          testID="home-play"
          style={({ pressed }) => [
            styles.paperPlayBtn,
            { borderColor: paperBorder, opacity: pressed ? 0.92 : 1 },
            paperShadowStyle,
          ]}
        >
          <AppText variant="heading" style={styles.paperPlayTitle}>
            {`▶  ${t('home.play')}`}
          </AppText>
          <AppText variant="caption" style={styles.paperPlaySub}>
            {t('home.playHint')}
          </AppText>
        </Pressable>
        <Pressable
          onPress={() => go('/online')}
          accessibilityRole="button"
          accessibilityLabel="Online Multiplayer"
          testID="home-online"
          style={({ pressed }) => [
            styles.paperOnlineBtn,
            { backgroundColor: pressed ? p.surfaceHigh : p.surface, borderColor: paperBorder },
            paperShadowStyle,
          ]}
        >
          <View style={[styles.tileBadge, { backgroundColor: '#4CC9F0', borderColor: paperBorder }]}>
            <AppText style={styles.tileEmoji}>🌐</AppText>
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong" style={{ color: p.text }}>
              Online Multiplayer
            </AppText>
            <AppText variant="caption" tone="muted">
              Join with a 6-letter room code
            </AppText>
          </View>
        </Pressable>
      </FadeIn>

      <FadeIn delay={220} style={styles.grid}>
        {tiles.map((tile) => (
          <Pressable
            key={tile.key}
            onPress={() => go(tile.path)}
            accessibilityRole="button"
            accessibilityLabel={tile.label}
            testID={`home-${tile.key}`}
            style={({ pressed }) => [
              styles.tile,
              { backgroundColor: pressed ? p.surfaceHigh : p.surface, borderColor: paperBorder },
              paperShadowStyle,
            ]}
          >
            <View style={[styles.tileBadge, { backgroundColor: tile.bg, borderColor: paperBorder }]}>
              <AppText style={styles.tileEmoji}>{tile.emoji}</AppText>
            </View>
            <AppText variant="bodyStrong" numberOfLines={1} adjustsFontSizeToFit>
              {tile.label}
            </AppText>
          </Pressable>
        ))}
      </FadeIn>

      <AppText variant="caption" tone="faint" align="center" style={styles.footer}>
        {ownWordsOnly
          ? t('home.wordCountOwn', {
              words: custom.reduce((n, c) => n + c.words.length, 0).toLocaleString(),
              categories: custom.length,
            })
          : t('home.wordCount', { count: WORD_COUNT.toLocaleString(), categories: BUILT_IN_CATEGORIES.length })}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: SPACE.md, gap: SPACE.lg },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
  themePill: {
    borderRadius: RADIUS.pill,
    borderWidth: 2,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
  },
  updatePill: {
    backgroundColor: '#FFD166',
    borderRadius: RADIUS.pill,
    borderWidth: 2,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
  },
  updatePillText: { color: '#1E1926', fontWeight: '800' },
  darkPaperShadow: {
    elevation: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 0.75,
    shadowRadius: 0,
  },
  hero: { alignItems: 'center' },
  logoWrap: {
    width: 124,
    height: 124,
    borderRadius: 36,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  logo: { width: 124, height: 124 },
  paperEmblem: {
    width: 78,
    height: 78,
    borderRadius: 22,
    borderWidth: 2.5,
    backgroundColor: '#FF4D6D',
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-5deg' }],
    marginBottom: SPACE.sm,
  },
  paperEmblemEmoji: { fontSize: 38, lineHeight: 44 },
  paperPlayBtn: {
    backgroundColor: '#06D6A0',
    borderRadius: 20,
    borderWidth: 2.5,
    paddingVertical: SPACE.md + 2,
    paddingHorizontal: SPACE.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  paperPlayTitle: { color: '#1E1926', fontSize: 20, fontWeight: '900' },
  paperPlaySub: { color: '#1E1926', opacity: 0.85, fontWeight: '600' },
  paperOnlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    borderRadius: 20,
    borderWidth: 2.5,
    paddingVertical: SPACE.md,
    paddingHorizontal: SPACE.md + 2,
  },
  title: { marginTop: -2 },
  partyTag: {
    marginTop: 2,
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    transform: [{ rotate: '-3deg' }],
  },
  partyText: { color: '#FFFFFF', letterSpacing: 6 },
  tagline: { marginTop: SPACE.sm },
  actions: { gap: SPACE.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md },
  tile: {
    flexBasis: '46%',
    flexGrow: 1,
    minHeight: 88,
    borderRadius: RADIUS.lg,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: SPACE.md,
  },
  tileBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileEmoji: { fontSize: 18, lineHeight: 22 },
  paperShadow: {
    elevation: 4,
    shadowColor: '#1E1926',
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
  },
  resume: { gap: SPACE.sm },
  resumeRow: { flexDirection: 'row', gap: SPACE.sm, marginTop: SPACE.xs },
  flex: { flex: 1 },
  footer: { marginTop: 'auto', paddingTop: SPACE.md },
});
