import * as Clipboard from 'expo-clipboard';
import React, { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardVisible } from '../hooks/useKeyboardVisible';
import { useT } from '../localization';
import { useCustomCategories } from '../state/appData';
import { applyBackup, parseBackup } from '../state/backup';
import { parseCsvCategories, summarizeImport } from '../state/csvBackup';
import { RADIUS, SPACE, usePalette } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Card, Pill } from './controls';
import { toast } from './Overlay';

/** Smart Excel / CSV / Backup import sheet with live category-split preview. Works 100% offline. */
/** Mount it only while open — each opening starts with an empty form. */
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
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    return parseBackup(text) ?? parseCsvCategories(text);
  }, [text]);

  const summary = useMemo(() => (parsed ? summarizeImport(parsed, existing) : null), [parsed, existing]);

  const paste = async () => {
    try {
      const value = await Clipboard.getStringAsync();
      if (value) {
        setText(value);
        setError(null);
      }
    } catch {
      setError(t('common.error.generic'));
    }
  };

  const pickWebCsvFile = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.txt,.json,text/csv,text/tab-separated-values,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setText(reader.result);
          setError(null);
        }
      };
      reader.readAsText(file, 'utf-8');
    };
    input.click();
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
            <TextInput
              value={text}
              onChangeText={(v) => {
                setText(v);
                setError(null);
              }}
              placeholder={t('categories.importPlaceholder')}
              placeholderTextColor={p.textFaint}
              multiline
              autoCorrect={false}
              autoCapitalize="none"
              accessibilityLabel={t('categories.importTitle')}
              style={[
                styles.input,
                {
                  color: p.text,
                  borderColor: error ? p.danger : parsed ? p.success : p.border,
                  backgroundColor: p.surfaceHigh,
                },
              ]}
            />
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
              <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
                {error}
              </AppText>
            ) : text.trim().length > 0 && !parsed ? (
              <AppText variant="caption" tone="warning" accessibilityLiveRegion="polite">
                {t('categories.importInvalid')}
              </AppText>
            ) : null}
            <View style={styles.btnRow}>
              <Button
                label={t('categories.importPaste')}
                icon="clipboard"
                variant="secondary"
                size="md"
                style={styles.flex}
                onPress={paste}
              />
              {Platform.OS === 'web' ? (
                <Button
                  label={t('categories.importFile')}
                  icon="document-text-outline"
                  variant="secondary"
                  size="md"
                  style={styles.flex}
                  onPress={pickWebCsvFile}
                />
              ) : null}
            </View>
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
  sheet: { borderTopLeftRadius: RADIUS.xl, borderTopRightRadius: RADIUS.xl, borderWidth: 1, maxHeight: '92%' },
  content: { padding: SPACE.xl, gap: SPACE.md, width: '100%', maxWidth: 560, alignSelf: 'center' },
  guideCard: { paddingVertical: SPACE.sm },
  input: {
    minHeight: 110,
    maxHeight: 180,
    borderWidth: 1.5,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    textAlignVertical: 'top',
    fontSize: 13,
  },
  preview: { gap: SPACE.xs, paddingVertical: SPACE.sm },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  btnRow: { flexDirection: 'row', gap: SPACE.sm },
  flex: { flex: 1 },
});
