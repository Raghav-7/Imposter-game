import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardVisible } from '../hooks/useKeyboardVisible';
import { useT } from '../localization';
import { useCustomCategories } from '../state/appData';
import { applyBackup, type Backup } from '../state/backup';
import { summarizeImport } from '../state/csvBackup';
import { pickAndParseWordFile } from '../state/fileIO';
import { RADIUS, SPACE, usePalette } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card, Pill } from './controls';
import { toast } from './Overlay';

/**
 * File-first Excel (.xlsx / .csv) & TXT import sheet with live category-split preview.
 * Works 100% offline — zero clipboard pasting, zero scary raw JSON.
 */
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
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<Backup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const summary = useMemo(() => (parsed ? summarizeImport(parsed, existing) : null), [parsed, existing]);

  const pickFile = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await pickAndParseWordFile();
      if (!result) return;
      setSelectedName(result.filename);
      if (!result.backup) {
        setParsed(null);
        setError(t('categories.importInvalid'));
        return;
      }
      setParsed(result.backup);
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
    const res = applyBackup(parsed, { players: includePlayersAndSettings, settings: includePlayersAndSettings });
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
      onRequestClose={onClose}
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

            {summary && summary.items.length > 0 ? (
              <Card tone="primary" style={styles.preview}>
                <AppText variant="label" tone="primary">
                  {t('categories.previewTitle', {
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

            {error ? (
              <AppText variant="caption" tone="danger" align="center" accessibilityLiveRegion="polite">
                {error}
              </AppText>
            ) : null}

            <Button
              label={t('categories.importDo')}
              icon="checkmark-circle"
              onPress={doImport}
              disabled={!parsed}
              testID="import-confirm"
            />
            <Button label={t('common.cancel')} variant="ghost" size="md" onPress={onClose} />
          </ScrollView>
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
  preview: { gap: SPACE.xs, paddingVertical: SPACE.sm },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  flex: { flex: 1 },
});
