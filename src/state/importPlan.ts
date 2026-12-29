import { BUILT_IN_CATEGORIES } from '../data/words/categories';
import { MIXED_CATEGORY } from '../data/words';
import type { BuiltInCategoryId } from '../data/words/types';
import { enabledTopicIds, topicsPatch } from '../game/engine/words';
import { randomId } from '../game/engine/seed';
import { normalizeKey } from '../game/engine/text';
import { en } from '../localization/en';
import { hi } from '../localization/hi';
import {
  cleanWordList,
  configStore,
  type CustomCategory,
  customCategoriesStore,
  detailOf,
  detailsPatch,
  type WordDetail,
  MAX_CUSTOM_CATEGORIES,
  updateGameConfig,
  usesBuiltIns,
  setBuiltIns,
  wordBankStore,
} from './appData';
import type { Backup } from './backup';

/** `add` keeps the current words; `replace` leaves only the words from the file. */
export type ImportMode = 'add' | 'replace';

/**
 * Android can't read back a saved value over about 2 MB, so all custom categories together stay
 * well below that (roughly 20,000 to 50,000 plain words).
 */
export const MAX_CUSTOM_BYTES = 1_500_000;

const BUILT_IN_BY_NAME = new Map<string, BuiltInCategoryId>(
  BUILT_IN_CATEGORIES.flatMap(({ id }) =>
    [id.replace(/_/g, ' '), en[`category.${id}`], hi[`category.${id}`] ?? id].map(
      (n) => [normalizeKey(n), id] as const,
    ),
  ),
);

/** The game's own topic with this name (in either language), if there is one. */
export const builtInIdForName = (name: string): BuiltInCategoryId | null =>
  BUILT_IN_BY_NAME.get(normalizeKey(name)) ?? null;

/** A category named like a built-in topic gets that topic's emoji unless the file gives one. */
export const builtInEmoji = (name: string): string | null => {
  const id = builtInIdForName(name);
  return BUILT_IN_CATEGORIES.find((c) => c.id === id)?.emoji ?? null;
};

/** Two names with the same key are the same topic: "food", "Food" and "खाना" all match the built-in one. */
export const topicKey = (name: string): string => builtInIdForName(name) ?? normalizeKey(name);

function utf8Length(text: string): number {
  let n = 0;
  for (const c of text) {
    const code = c.codePointAt(0)!;
    n += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return n;
}

const detailBytes = (word: string, detail: WordDetail | undefined): number =>
  detail ? utf8Length(JSON.stringify(detail)) + utf8Length(word) + 6 : 0;

const wordBytes = (word: string, details: CustomCategory['details']): number => {
  return utf8Length(word) + 4 + detailBytes(word, detailOf(details, normalizeKey(word)));
};

const categoryBytes = (c: CustomCategory) =>
  120 + utf8Length(c.name) + c.words.reduce((n, w) => n + wordBytes(w, c.details), 0);

export interface ImportPlan {
  /** The custom categories as they will be saved. */
  next: CustomCategory[];
  /** Names of the topics the file touches, for switching them on. */
  touched: string[];
  /** Words in the file that don't fit within the limits. */
  leftOut: number;
}

/** Works out exactly what an import will save, so the preview and the result always agree. */
export function planImport(backup: Backup, existing: readonly CustomCategory[], mode: ImportMode): ImportPlan {
  const next = mode === 'replace' ? [] : existing.slice();
  let bytes = next.reduce((n, c) => n + categoryBytes(c), 0);
  let leftOut = backup.notes?.overLimit ?? 0;
  const touched: string[] = [];

  for (const c of backup.categories) {
    const at = next.findIndex((x) => topicKey(x.name) === topicKey(c.name));
    if (at < 0 && next.length >= MAX_CUSTOM_CATEGORIES) {
      leftOut += c.words.length;
      continue;
    }
    const cur: CustomCategory = next[at] ?? {
      id: `custom:${randomId()}`,
      name: c.name,
      emoji: c.emoji,
      words: [],
      updatedAt: 0,
    };
    const have = new Set(cur.words.map(normalizeKey));
    const incoming = cleanWordList(c.words).filter((w) => !have.has(normalizeKey(w)));
    const fits: string[] = [];
    if (at < 0) bytes += categoryBytes(cur);
    for (const w of incoming) {
      const size = wordBytes(w, c.details);
      if (bytes + size > MAX_CUSTOM_BYTES) break;
      bytes += size;
      fits.push(w);
    }
    // Extras for words that were already there also take space; they are skipped when it runs out.
    const extras: Record<string, WordDetail> = {};
    for (const w of cur.words) {
      const key = normalizeKey(w);
      const detail = detailOf(c.details, key);
      if (!detail || detailOf(cur.details, key)) continue;
      const size = detailBytes(w, detail);
      if (bytes + size > MAX_CUSTOM_BYTES) break;
      bytes += size;
      extras[key] = detail;
    }
    for (const w of fits) {
      const key = normalizeKey(w);
      const detail = detailOf(c.details, key);
      if (detail) extras[key] = detail;
    }
    const words = cleanWordList([...cur.words, ...fits]);
    leftOut += incoming.length - (words.length - cur.words.length);
    if (words.length === 0) continue;
    const { details, ...rest } = cur;
    const merged: CustomCategory = {
      ...rest,
      words,
      ...detailsPatch({ ...extras, ...details }, words),
      updatedAt: Date.now(),
    };
    if (at >= 0) next[at] = merged;
    else next.push(merged);
    touched.push(c.name);
  }
  return { next, touched, leftOut };
}

/** Saves an import and ticks its topics, so the new words come up in the next game. */
export function applyImport(backup: Backup, mode: ImportMode): number {
  const plan = planImport(backup, customCategoriesStore.get(), mode);
  if (plan.touched.length === 0) return 0;
  customCategoriesStore.set(plan.next);
  if (mode === 'replace') {
    setBuiltIns(false);
    return plan.touched.length;
  }

  const builtIns = usesBuiltIns(wordBankStore.get(), plan.next);
  const topics = [
    ...(builtIns ? BUILT_IN_CATEGORIES.map((c) => ({ id: c.id as string, custom: false })) : []),
    ...plan.next.map((c) => ({ id: c.id, custom: true })),
  ];
  const config = configStore.get();
  const touchedKeys = new Set(plan.touched.map(topicKey));
  const on = [
    ...enabledTopicIds(config, topics),
    ...plan.next
      .filter((c) => touchedKeys.has(topicKey(c.name)))
      .flatMap((c) => [c.id, ...(builtIns ? [builtInIdForName(c.name) ?? c.id] : [])]),
  ];
  updateGameConfig(topicsPatch(on, topics, config.categoryId === MIXED_CATEGORY ? 'mixed' : 'random'));
  return plan.touched.length;
}
