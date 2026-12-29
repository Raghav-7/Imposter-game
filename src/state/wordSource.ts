import { useMemo } from 'react';

import { BUILT_IN_CATEGORIES, MIXED_CATEGORY, RANDOM_CATEGORY, WORD_BANK } from '../data/words';
import type { WordEntry } from '../data/words/types';
import { normalizeKey } from '../game/engine/text';
import { enabledTopicIds } from '../game/engine/words';
import type { CategorySource, GameConfig, WordSource } from '../game/types';
import { type TFunction, useT } from '../localization';
import {
  type CustomCategory,
  detailOf,
  useCustomCategories,
  usesBuiltIns,
  useWordBank,
  type WordBankChoice,
} from './appData';
import { builtInIdForName } from './importPlan';

export function customToSource(c: CustomCategory): CategorySource {
  return {
    id: c.id,
    name: c.name,
    custom: true,
    words: c.words.map((w): WordEntry => {
      const key = normalizeKey(w);
      const detail = detailOf(c.details, key);
      return {
        key: `${c.id}:${key}`,
        word: w,
        categoryId: c.id,
        difficulty: detail?.difficulty ?? 'medium',
        ...(detail?.difficulty ? {} : { anyDifficulty: true }),
        related: detail?.related ?? [],
        tags: [],
      };
    }),
  };
}

const withoutRepeats = (words: readonly WordEntry[], seen: Set<string>) =>
  words.filter((w) => {
    const key = normalizeKey(w.word);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

/**
 * Every topic a game can use. A custom category named like a built-in one ("Food") adds its words
 * to that topic rather than showing up twice. With built-in words off, only custom ones are listed.
 */
export function buildWordSource(
  t: TFunction,
  custom: readonly CustomCategory[],
  bank: WordBankChoice = { builtIns: true },
): WordSource {
  if (!usesBuiltIns(bank, custom)) return { categories: custom.map(customToSource) };
  const extra = new Map<string, WordEntry[]>();
  const own: CustomCategory[] = [];
  for (const c of custom) {
    const id = builtInIdForName(c.name);
    if (!id) {
      own.push(c);
      continue;
    }
    const words = customToSource(c).words.map((w) => ({ ...w, categoryId: id }));
    extra.set(id, [...(extra.get(id) ?? []), ...words]);
  }
  return {
    categories: [
      ...BUILT_IN_CATEGORIES.map((c) => {
        const words = WORD_BANK[c.id] ?? [];
        const added = extra.get(c.id);
        return {
          id: c.id,
          name: t(`category.${c.id}`),
          custom: false,
          words: added ? [...words, ...withoutRepeats(added, new Set(words.map((w) => normalizeKey(w.word))))] : words,
        };
      }),
      ...own.map(customToSource),
    ],
  };
}

/** All words in play as spreadsheet categories, so the whole list can be edited and uploaded again. */
export function exportableCategories(source: WordSource, custom: readonly CustomCategory[]) {
  return source.categories
    .filter((c) => c.words.length > 0)
    .map((c) => ({
      name: c.name,
      emoji: BUILT_IN_CATEGORIES.find((b) => b.id === c.id)?.emoji ?? custom.find((x) => x.id === c.id)?.emoji ?? '✨',
      words: c.words.map((w) => w.word),
      details: Object.fromEntries(
        c.words.map((w) => [
          normalizeKey(w.word),
          { ...(w.anyDifficulty ? {} : { difficulty: w.difficulty }), related: w.related },
        ]),
      ),
    }));
}

export function useWordSource(): WordSource {
  const t = useT();
  const custom = useCustomCategories();
  const bank = useWordBank();
  return useMemo(() => buildWordSource(t, custom, bank), [t, custom, bank]);
}

/** Display info for a configured category id (handles random/mixed/custom/missing). */
export function describeCategory(
  id: string,
  t: TFunction,
  custom: readonly CustomCategory[],
): { emoji: string; name: string; exists: boolean } {
  if (id === RANDOM_CATEGORY) return { emoji: '🎲', name: t('category.random'), exists: true };
  if (id === MIXED_CATEGORY) return { emoji: '🌈', name: t('category.mixed'), exists: true };
  const builtIn = BUILT_IN_CATEGORIES.find((c) => c.id === id);
  if (builtIn) return { emoji: builtIn.emoji, name: t(`category.${builtIn.id}`), exists: true };
  const c = custom.find((x) => x.id === id);
  if (c) return { emoji: c.emoji, name: c.name, exists: true };
  return { emoji: '❔', name: t('config.error.categoryMissing'), exists: false };
}

/**
 * Display info for the ticked topics: one topic shows its own name, several show
 * a count plus their names, none is flagged as a problem.
 */
export function describeTopics(
  config: Pick<GameConfig, 'categoryId' | 'excludedCategories' | 'customInRandom'>,
  t: TFunction,
  custom: readonly CustomCategory[],
  source: WordSource,
): { emoji: string; name: string; exists: boolean; names: string | null } {
  const multi = config.categoryId === RANDOM_CATEGORY || config.categoryId === MIXED_CATEGORY;
  if (!multi) return { ...describeCategory(config.categoryId, t, custom), names: null };
  const ids = enabledTopicIds(config, source.categories);
  if (ids.length === 0) return { emoji: '⚠️', name: t('topics.noneShort'), exists: false, names: null };
  if (ids.length === 1) return { ...describeCategory(ids[0]!, t, custom), names: null };
  const all = ids.length === source.categories.length;
  return {
    emoji: config.categoryId === MIXED_CATEGORY ? '🌈' : '🎲',
    name: all ? t('topics.all') : t('topics.count', { count: ids.length }),
    exists: true,
    names: all ? null : ids.map((id) => source.categories.find((c) => c.id === id)?.name ?? id).join(', '),
  };
}
