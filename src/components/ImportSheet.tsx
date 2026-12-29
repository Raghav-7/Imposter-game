import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptic } from '../haptics';
import { useKeyboardVisible } from '../hooks/useKeyboardVisible';
import { useT } from '../localization';
import { useCustomCategories } from '../state/appData';
import { applyBackup, type Backup } from '../state/backup';
import { summarizeImport } from '../state/csvBackup';
import { pickAndParseWordFile } from '../state/fileIO';
import { type ImportMode, planImport, topicKey } from '../state/importPlan';
import { useWordSource } from '../state/wordSource';
import type { CategorySource } from '../game/types';
import { RADIUS, SPACE, usePalette } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card, Pill, Segmented } from './controls';
import { toast } from './Overlay';

const asNamed = (c: CategorySource) => ({ name: c.name, words: c.words.map((w) => w.word) });
const hasOtherData = (b: Backup) => !!b.players || !!b.settings;

/** Picks an Excel, CSV or TXT file, shows what it will change, then adds to or replaces the word list. */
export function ImportSheet({
  onClose,
  includePlayersAndSettings,
}: {
  onClose: () => void;
  includePlayersAndSettings: boolean;
}) {
  const t = useT();
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardVisible();
  const existing = useCustomCategories();
  const source = useWordSource();
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<Backup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [mode, setMode] = useState<ImportMode>('add');
  const [confirming, setConfirming] = useState(false);

  // What will really be saved, limits included, compared with the words in play now.
  const summary = useMemo(() => {
    if (!parsed || parsed.categories.length === 0) return null;
    const plan = planImport(parsed, existing, mode);
    const words = summarizeImport(parsed, mode === 'replace' ? [] : source.categories.map(asNamed), topicKey);
    return { ...words, leftOut: plan.leftOut };
  }, [parsed, existing, source, mode]);
  const canReplace = !!parsed?.categories.some((c) => c.words.length > 0);

  const pickFile = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await pickAndParseWordFile();
      if (!result) return;
      setSelectedName(result.filename);
      setMode('add');
      const { backup } = result;
      const useful = backup && (backup.categories.length > 0 || (includePlayersAndSettings && hasOtherData(backup)));
      if (!useful) {
        setParsed(null);
        setError(t('categories.importInvalid'));
        return;
      }
      setParsed(backup);
    } catch {
      setError(t('common.error.generic'));
    } finally {
      setBusy(false);
    }
  };

  const doImport = () => {
    if (!parsed) {
      setError(t('categories.importInvalid'));
      return;
    }
    // Asked inside this sheet: a second dialog would open behind it.
    if (mode === 'replace' && !confirming) {
      haptic('warning');
      setConfirming(true);
      return;
    }
    const res = applyBackup(parsed, {
      players: includePlayersAndSettings,
      settings: includePlayersAndSettings,
      mode,
    });
    toast(
      includePlayersAndSettings
        ? t('settings.importDone', { categories: res.categories, players: res.players })
        : t('categories.importDone_other', { count: res.categories }),
    );
    onClose();
  };

  return (
    <Modal
      visible
      animationType="slide"
      transparent
      onRequestClose={() => (confirming ? setConfirming(false) : onClose())}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView behavior="padding" style={[styles.backdrop, { backgroundColor: p.overlay }]}>
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: p.scheme === 'dark' ? '#1C1730' : '#FFFFFF',
              paddingBottom: (keyboard ? 0 : insets.bottom) + SPACE.lg,
              borderColor: p.border,
            },
          ]}
        >
          {confirming ? (
            <View style={styles.content}>
              <AppText variant="title" accessibilityRole="header">
                {t('categories.replaceTitle')}
              </AppText>
              <AppText variant="body" tone="muted">
                {existing.length > 0
                  ? t('categories.replaceBody_other', { count: existing.length })
                  : t('categories.replaceBodyEmpty')}
              </AppText>
              <Button
                label={t('categories.replaceDo')}
                variant="danger"
                onPress={doImport}
                testID="import-replace-confirm"
              />
              <Button
                label={t('common.cancel')}
                variant="ghost"
                size="md"
                onPress={() => setConfirming(false)}
                testID="import-replace-cancel"
              />
            </View>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
              <AppText variant="title" accessibilityRole="header">
                {t('categories.importTitle')}
              </AppText>
              <Card style={styles.guideCard}>
                <AppText variant="caption" tone="muted">
                  {t('categories.importSteps')}
                </AppText>
              </Card>

              <Button
                label={t('categories.importFile')}
                icon="folder-open-outline"
                variant={parsed ? 'secondary' : 'primary'}
                size="lg"
                disabled={busy}
                onPress={() => void pickFile()}
                testID="import-pick-file"
              />

              {selectedName ? (
                <AppText variant="caption" tone="muted" align="center" testID="import-selected-file">
                  {t('categories.importFileSelected', { name: selectedName })}
                </AppText>
              ) : null}

              {canReplace ? (
                <View style={styles.mode}>
                  <AppText variant="bodyStrong">{t('categories.importMode')}</AppText>
                  <Segmented
                    label={t('categories.importMode')}
                    value={mode}
                    onChange={setMode}
                    options={[
                      { value: 'add', label: t('categories.mode.add') },
                      { value: 'replace', label: t('categories.mode.replace') },
                    ]}
                    testID="import-mode"
                  />
                  <AppText variant="caption" tone="muted">
                    {t(`categories.mode.${mode}.hint`)}
                  </AppText>
                </View>
              ) : null}

              {summary && summary.items.length > 0 ? (
                <Card tone="primary" style={styles.preview}>
                  <AppText variant="label" tone="primary">
                    {mode === 'replace'
                      ? t('categories.previewReplace', {
                          count: summary.items.length,
                          words: summary.totalAddedWords,
                        })
                      : summary.totalAddedWords === 0
                        ? t('categories.noNewWords')
                        : t('categories.previewTitle', {
                            newCount: summary.newCategories,
                            updateCount: summary.updatedCategories,
                            words: summary.totalAddedWords,
                          })}
                  </AppText>
                  {summary.items.map((item) => (
                    <View key={item.name} style={styles.previewRow}>
                      <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                        {`${item.emoji} ${item.name}`}
                      </AppText>
                      <Pill
                        label={
                          item.isNew
                            ? t('categories.previewNew', { count: item.addedWords })
                            : t('categories.previewUpdate', { count: item.addedWords })
                        }
                        tone={item.isNew ? 'success' : 'primary'}
                      />
                    </View>
                  ))}
                </Card>
              ) : null}

              {summary && summary.leftOut > 0 ? (
                <AppText variant="caption" tone="warning" align="center" testID="import-left-out">
                  {t('categories.leftOut', { words: summary.leftOut })}
                </AppText>
              ) : null}
              {parsed?.notes?.shortened ? (
                <AppText variant="caption" tone="warning" align="center">
                  {t('categories.shortened', { words: parsed.notes.shortened })}
                </AppText>
              ) : null}

              {error ? (
                <AppText variant="caption" tone="danger" align="center" accessibilityLiveRegion="polite">
                  {error}
                </AppText>
              ) : null}

              <Button
                label={mode === 'replace' ? t('categories.replaceDo') : t('categories.importDo')}
                icon="checkmark-circle"
                variant={mode === 'replace' ? 'danger' : 'primary'}
                onPress={doImport}
                disabled={!parsed}
                testID="import-confirm"
              />
              <Button label={t('common.cancel')} variant="ghost" size="md" onPress={onClose} />
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: RADIUS.xl, borderTopRightRadius: RADIUS.xl, borderWidth: 1, maxHeight: '90%' },
  content: { padding: SPACE.xl, gap: SPACE.md, width: '100%', maxWidth: 560, alignSelf: 'center' },
  guideCard: { paddingVertical: SPACE.sm },
  mode: { gap: SPACE.sm },
  preview: { gap: SPACE.xs, paddingVertical: SPACE.sm },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  flex: { flex: 1 },
});
