import { MIXED_CATEGORY, RANDOM_CATEGORY } from '../../data/words/categories';
import type { Difficulty, WordEntry } from '../../data/words/types';
import type { CategorySource, GameConfig, SecretWord, WordSource } from '../types';
import { pick, type Rng, shuffle } from './rng';
import { normalizeKey } from './text';

export interface CategoryPool {
  kind: 'single' | 'random' | 'mixed';
  categories: CategorySource[];
  words: WordEntry[];
  /** At least one word has a related word (needed for Undercover without 2+ words). */
  hasRelated: boolean;
}

/** Which categories Random/Mixed may draw from. */
export type PoolOptions = Pick<GameConfig, 'excludedCategories' | 'customInRandom'>;

/**
 * True if this category takes part in Random/Mixed. Built-ins default on; custom
 * ones follow the "custom in random" switch, and any topic can be ticked off.
 */
export function inRandomPool(category: Pick<CategorySource, 'id' | 'custom'>, options: Partial<PoolOptions>): boolean {
  if (category.custom && !(options.customInRandom ?? false)) return false;
  return !(options.excludedCategories ?? []).includes(category.id);
}

type TopicConfig = Pick<GameConfig, 'categoryId'> & Partial<PoolOptions>;

/** The topics ticked in the picker. A single (older) category choice counts as just that one. */
export function enabledTopicIds(config: TopicConfig, all: readonly Pick<CategorySource, 'id' | 'custom'>[]): string[] {
  if (config.categoryId !== RANDOM_CATEGORY && config.categoryId !== MIXED_CATEGORY) {
    return all.some((c) => c.id === config.categoryId) ? [config.categoryId] : [];
  }
  return all.filter((c) => inRandomPool(c, config)).map((c) => c.id);
}

/** Config change that ticks exactly `ids`; each round draws from those topics. */
export function topicsPatch(
  ids: Iterable<string>,
  all: readonly Pick<CategorySource, 'id'>[],
  style: 'random' | 'mixed',
): Pick<GameConfig, 'categoryId' | 'excludedCategories' | 'customInRandom'> {
  const on = new Set(ids);
  return {
    categoryId: style === 'mixed' ? MIXED_CATEGORY : RANDOM_CATEGORY,
    excludedCategories: all.filter((c) => !on.has(c.id)).map((c) => c.id),
    customInRandom: true,
  };
}

/** Resolve the configured category id into the set of usable words, or null if it doesn't exist. */
export function resolveCategoryPool(
  categoryId: string,
  source: WordSource,
  options: Partial<PoolOptions> = {},
): CategoryPool | null {
  if (categoryId === RANDOM_CATEGORY || categoryId === MIXED_CATEGORY) {
    const categories = source.categories.filter((c) => c.words.length > 0 && inRandomPool(c, options));
    const words = categories.flatMap((c) => c.words);
    return {
      kind: categoryId === RANDOM_CATEGORY ? 'random' : 'mixed',
      categories,
      words,
      hasRelated: words.some((w) => w.related.length > 0),
    };
  }
  const category = source.categories.find((c) => c.id === categoryId);
  if (!category) return null;
  const words = category.words.filter((w) => w.word.trim().length > 0);
  return {
    kind: 'single',
    categories: [category],
    words,
    hasRelated: words.some((w) => w.related.length > 0),
  };
}

export type PickWordError = 'categoryMissing' | 'categoryEmpty' | 'needsTwoWords';

export interface PickedWord {
  secret: SecretWord;
  altWord: string | null;
  guessChoices: string[];
}

export const GUESS_CHOICE_COUNT = 6;

export function pickWord(
  config: Pick<GameConfig, 'categoryId' | 'difficulty'> & Partial<PoolOptions>,
  source: WordSource,
  rng: Rng,
  options: {
    needsAltWord: boolean;
    /** 'related' (default): a similar word. 'otherTopic': any word from a different topic (Lost). */
    altFrom?: 'related' | 'otherTopic';
    recentKeys?: readonly string[];
  },
): { ok: true; value: PickedWord } | { ok: false; error: PickWordError } {
  const pool = resolveCategoryPool(config.categoryId, source, config);
  if (!pool) return { ok: false, error: 'categoryMissing' };
  if (pool.words.length === 0) return { ok: false, error: 'categoryEmpty' };

  let category: CategorySource | undefined;
  let candidates: WordEntry[];
  if (pool.kind === 'random') {
    category = pick(rng, pool.categories);
    candidates = category ? category.words.slice() : [];
  } else {
    candidates = pool.words.slice();
  }
  if (candidates.length === 0) return { ok: false, error: 'categoryEmpty' };

  const categoryOf = (w: WordEntry): CategorySource | undefined =>
    category ?? pool.categories.find((c) => c.id === w.categoryId);
  const siblingsOf = (w: WordEntry): readonly WordEntry[] => categoryOf(w)?.words ?? candidates;

  const canAlt = (w: WordEntry): boolean =>
    w.related.some((r) => normalizeKey(r) !== normalizeKey(w.word)) ||
    siblingsOf(w).some((s) => normalizeKey(s.word) !== normalizeKey(w.word));

  const otherTopic = options.altFrom === 'otherTopic';
  if (options.needsAltWord && !otherTopic) {
    candidates = candidates.filter(canAlt);
    if (candidates.length === 0) return { ok: false, error: 'needsTwoWords' };
  }

  candidates = preferNonEmpty(candidates, fitsDifficulty(config.difficulty));
  const recent = new Set(options.recentKeys ?? []);
  candidates = preferNonEmpty(candidates, (w) => !recent.has(w.key));

  const chosen = pick(rng, candidates)!;
  const chosenKey = normalizeKey(chosen.word);
  const siblings = siblingsOf(chosen).filter((s) => normalizeKey(s.word) !== chosenKey);

  let altWord: string | null = null;
  if (options.needsAltWord && otherTopic) {
    altWord = otherTopicWord(rng, chosen, categoryOf(chosen)?.id ?? chosen.categoryId, pool, source, config.difficulty);
    if (altWord === null) return { ok: false, error: 'needsTwoWords' };
  } else if (options.needsAltWord) {
    const related = chosen.related.filter((r) => normalizeKey(r) !== chosenKey);
    altWord = related.length > 0 ? pick(rng, related)! : (pick(rng, siblings)?.word ?? null);
    if (altWord === null) return { ok: false, error: 'needsTwoWords' };
  }

  const guessChoices = buildGuessChoices(rng, chosen, siblings, altWord);
  const cat = categoryOf(chosen);
  return {
    ok: true,
    value: {
      secret: {
        key: chosen.key,
        word: chosen.word,
        categoryId: cat?.id ?? chosen.categoryId,
        categoryName: cat?.name ?? '',
      },
      altWord,
      guessChoices,
    },
  };
}

/**
 * Lost mode's decoy: a word from a different topic, preferably one of the group's own topics
 * (so it's a word they know) and of the same difficulty.
 */
function otherTopicWord(
  rng: Rng,
  chosen: WordEntry,
  ownCategory: string,
  pool: CategoryPool,
  source: WordSource,
  difficulty: Difficulty,
): string | null {
  const usable = (c: CategorySource) => c.id !== ownCategory && c.words.length > 0;
  const fromPool = pool.categories.filter(usable);
  const category = pick(rng, fromPool.length > 0 ? fromPool : source.categories.filter(usable));
  if (!category) return null;
  const key = normalizeKey(chosen.word);
  const words = preferNonEmpty(
    category.words.filter((w) => normalizeKey(w.word) !== key),
    fitsDifficulty(difficulty),
  );
  return pick(rng, words)?.word ?? null;
}

const fitsDifficulty = (d: Difficulty) => (w: WordEntry) => !!w.anyDifficulty || w.difficulty === d;

function preferNonEmpty<T>(items: T[], predicate: (item: T) => boolean): T[] {
  const filtered = items.filter(predicate);
  return filtered.length > 0 ? filtered : items;
}

/** Secret word plus up to 5 plausible decoys (related words first, then same-category words). */
function buildGuessChoices(
  rng: Rng,
  chosen: WordEntry,
  siblings: readonly WordEntry[],
  altWord: string | null,
): string[] {
  const seen = new Set<string>([normalizeKey(chosen.word)]);
  if (altWord) seen.add(normalizeKey(altWord));
  const decoys: string[] = [];
  const consider = (word: string) => {
    const key = normalizeKey(word);
    if (key.length === 0 || seen.has(key) || decoys.length >= GUESS_CHOICE_COUNT - 1) return;
    seen.add(key);
    decoys.push(word);
  };
  shuffle(rng, chosen.related).forEach(consider);
  shuffle(
    rng,
    siblings.map((s) => s.word),
  ).forEach(consider);
  return shuffle(rng, [chosen.word, ...decoys]);
}

export type { Difficulty };
