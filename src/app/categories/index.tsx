import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Card, ListRow, SectionTitle, ToggleRow } from '../../components/controls';
import { ImportSheet } from '../../components/ImportSheet';
import { choose, confirm, toast } from '../../components/Overlay';
import { Screen } from '../../components/Screen';
import { enabledTopicIds } from '../../game';
import { useT } from '../../localization';
import { setBuiltIns, useCustomCategories, useGameConfig, usesBuiltIns, useWordBank } from '../../state/appData';
import { buildExcelWorkbookBase64, buildTxtTemplate } from '../../state/excelBackup';
import { saveExcel, saveTextFile, type SaveTarget } from '../../state/fileIO';
import { exportableCategories, useWordSource } from '../../state/wordSource';
import { RADIUS, SPACE, usePalette } from '../../theme';
import { safeBack } from '../../utils/navigation';

export default function CategoriesScreen() {
  const t = useT();
  const p = usePalette();
  const custom = useCustomCategories();
  const [importing, setImporting] = useState(false);
  const config = useGameConfig();
  const source = useWordSource();
  const enabledCount = enabledTopicIds(config, source.categories).length;

  const bank = useWordBank();
  const builtIns = usesBuiltIns(bank, custom);
  const hasOwnWords = custom.some((c) => c.words.length > 0);

  /** Asks where to put the file (phones only), then saves or shares it. */
  const save = async (filename: string, write: (to: SaveTarget) => Promise<boolean>) => {
    try {
      let to: SaveTarget = 'phone';
      if (Platform.OS !== 'web') {
        const choice = await choose(
          t('categories.saveTitle'),
          undefined,
          [
            { label: t('categories.saveToPhone'), value: 'phone', variant: 'primary' },
            { label: t('categories.shareFile'), value: 'share', variant: 'secondary' },
            { label: t('common.cancel'), value: 'cancel', variant: 'ghost' },
          ],
          'cancel',
        );
        if (choice === 'cancel') return;
        to = choice === 'phone' ? 'phone' : 'share';
      }
      if ((await write(to)) && to === 'phone') toast(t('categories.saved', { name: filename }));
    } catch {
      toast(t('common.error.generic'));
    }
  };

  const excel = (filename: string, categories: Parameters<typeof buildExcelWorkbookBase64>[0]) =>
    save(filename, (to) => saveExcel(filename, buildExcelWorkbookBase64(categories), to));

  const exportAll = async () => {
    const ok = await confirm({
      title: t('categories.exportAllTitle'),
      body: t('categories.exportAllBody'),
      confirmLabel: t('categories.exportAll'),
      cancelLabel: t('common.cancel'),
    });
    if (ok) await excel('imposter-party-all-words.xlsx', exportableCategories(source, custom));
  };

  return (
    <Screen title={t('categories.title')} onBack={() => safeBack()}>
      <SectionTitle>{t('category.yours')}</SectionTitle>
      {custom.length === 0 ? (
        <AppText variant="body" tone="muted" style={styles.emptyText}>
          {t('categories.emptyCustom')}
        </AppText>
      ) : (
        <View style={styles.list}>
          {custom.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => router.push({ pathname: '/categories/[id]', params: { id: c.id } })}
              accessibilityRole="button"
              accessibilityLabel={`${c.name}, ${t('category.words_other', { count: c.words.length })}`}
              style={({ pressed }) => [
                styles.row,
                {
                  backgroundColor: pressed ? p.surfaceHigh : p.surface,
                  borderColor: c.words.length === 0 ? p.warning : p.border,
                },
              ]}
            >
              <AppText style={styles.emoji}>{c.emoji}</AppText>
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {c.name}
                </AppText>
                <AppText variant="caption" tone={c.words.length === 0 ? 'warning' : 'muted'}>
                  {c.words.length === 0 ? t('editor.emptyWords') : t('category.words_other', { count: c.words.length })}
                </AppText>
              </View>
              <Ionicons name="create-outline" size={20} color={p.textMuted} />
            </Pressable>
          ))}
        </View>
      )}
      <Button
        label={t('categories.new')}
        icon="add"
        onPress={() => router.push({ pathname: '/categories/[id]', params: { id: 'new' } })}
        style={styles.newBtn}
        testID="categories-new"
      />

      <SectionTitle hint={t('categories.fileHint')}>Excel & TXT</SectionTitle>
      <View style={styles.fileActions}>
        <Button
          label={t('categories.import')}
          icon="cloud-upload-outline"
          variant="primary"
          size="md"
          onPress={() => setImporting(true)}
          testID="categories-import"
        />
        <Button
          label={t('categories.csvTemplate')}
          icon="grid-outline"
          variant="secondary"
          size="md"
          onPress={() => void excel('imposter-party-words-template.xlsx', [])}
          testID="categories-excel-template"
        />
        <View style={styles.tools}>
          <Button
            label={t('categories.txtTemplate')}
            icon="document-text-outline"
            variant="ghost"
            size="md"
            style={styles.flex}
            onPress={() =>
              void save('imposter-party-words.txt', (to) =>
                saveTextFile('imposter-party-words.txt', buildTxtTemplate([]), to),
              )
            }
            testID="categories-txt-template"
          />
          <Button
            label={t('categories.export')}
            icon="share-outline"
            variant="ghost"
            size="md"
            style={styles.flex}
            onPress={() => void excel('imposter-party-my-words.xlsx', custom)}
            disabled={!hasOwnWords}
            testID="categories-export"
          />
        </View>
        <Button
          label={t('categories.exportAll')}
          icon="albums-outline"
          variant="ghost"
          size="md"
          onPress={() => void exportAll()}
          testID="categories-export-all"
        />
      </View>

      <SectionTitle hint={builtIns ? t('categories.subtitle') : undefined}>{t('categories.poolTitle')}</SectionTitle>
      <Card style={styles.builtIn}>
        <ToggleRow
          icon="📚"
          label={t('categories.builtIns')}
          hint={t(`categories.builtIns.${!hasOwnWords ? 'needOwn' : builtIns ? 'on' : 'off'}`)}
          value={builtIns}
          onChange={setBuiltIns}
          disabled={!hasOwnWords}
          testID="categories-built-ins"
        />
        <ListRow
          icon="checkbox-outline"
          label={t('category.poolEdit')}
          hint={t('topics.onCount', { on: enabledCount, total: source.categories.length })}
          onPress={() => router.push('/setup/category')}
          testID="categories-topics"
        />
      </Card>

      {importing ? <ImportSheet onClose={() => setImporting(false)} includePlayersAndSettings={false} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  emptyText: { marginBottom: SPACE.sm },
  list: { gap: SPACE.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: SPACE.md,
    minHeight: 60,
  },
  emoji: { fontSize: 26, lineHeight: 32 },
  newBtn: { marginTop: SPACE.md, marginBottom: SPACE.lg },
  fileActions: { gap: SPACE.sm },
  tools: { flexDirection: 'row', gap: SPACE.sm },
  builtIn: { paddingVertical: SPACE.xs, paddingHorizontal: SPACE.xs },
  flex: { flex: 1 },
});
