import { DIFFICULTIES, type Difficulty } from '../data/words/types';
import { DEFAULT_GAME_CONFIG, sanitizeConfig } from '../game/engine/config';
import { randomId } from '../game/engine/seed';
import {
  cleanText,
  clampLength,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_NAME_LENGTH,
  MAX_WORD_LENGTH,
  normalizeKey,
} from '../game/engine/text';
import { RANDOM_CATEGORY } from '../data/words/categories';
import { MAX_PLAYERS } from '../game/modes';
import type { GameConfig, Player } from '../game/types';
import { STORAGE_KEYS } from '../storage/storage';
import { createPersistentStore, useStore } from './persistentStore';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ---------------------------------- roster --------------------------------- */

export function sanitizeRoster(raw: unknown): Player[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: Player[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    const name = clampLength(cleanText(item.name), MAX_NAME_LENGTH);
    let id = typeof item.id === 'string' && item.id.length > 0 ? item.id : randomId('p_');
    if (seenIds.has(id)) id = randomId('p_');
    seenIds.add(id);
    out.push({ id, name });
    if (out.length >= MAX_PLAYERS) break;
  }
  return out;
}

export const rosterStore = createPersistentStore(STORAGE_KEYS.roster, sanitizeRoster, () => [] as Player[]);
export const useRoster = () => useStore(rosterStore);

/* ------------------------------ preferred config ---------------------------- */

export const configStore = createPersistentStore(STORAGE_KEYS.config, sanitizeConfig, () => ({
  ...DEFAULT_GAME_CONFIG,
}));
export const useGameConfig = () => useStore(configStore);
export function updateGameConfig(patch: Partial<GameConfig>) {
  configStore.set((prev) => ({ ...prev, ...patch }));
}

/* ----------------------------- custom categories ---------------------------- */

export const CUSTOM_PREFIX = 'custom:';
export const MAX_CUSTOM_WORDS = 1000;
export const MAX_CUSTOM_CATEGORIES = 100;

/** Optional extras for one word, from the spreadsheet's Difficulty and Similar Words columns. */
export interface WordDetail {
  difficulty?: Difficulty;
  related?: string[];
}

export interface CustomCategory {
  id: string;
  name: string;
  emoji: string;
  words: string[];
  /** Keyed by the word's normalizeKey; only words that have extras are listed. */
  details?: Record<string, WordDetail>;
  updatedAt: number;
}

/** A single emoji (joined ones such as 👩‍🚒 and flags included), or null. */
export function cleanEmoji(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const emoji = raw.trim();
  const points = Array.from(emoji);
  if (points.length === 0 || points.length > 8 || /[\s\x21-\x7e]/.test(emoji)) return null;
  const joined = points.some((c) => c === '\u200d' || (c >= '\u{1F3FB}' && c <= '\u{1F3FF}'));
  return points.length <= 2 || joined ? emoji : null;
}

const MAX_RELATED = 10;

/** A word's extras. Checks own keys only, so the word "Constructor" isn't mistaken for a built-in property. */
export function detailOf(details: Record<string, WordDetail> | undefined, key: string): WordDetail | undefined {
  return details && Object.prototype.hasOwnProperty.call(details, key) ? details[key] : undefined;
}

/** Keeps valid extras for the given words only. */
export function sanitizeDetails(raw: unknown, words: readonly string[]): Record<string, WordDetail> {
  const out: Record<string, WordDetail> = {};
  if (!isRecord(raw)) return out;
  for (const word of words) {
    const key = normalizeKey(word);
    const item = Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined;
    if (!isRecord(item) || key === '__proto__') continue;
    const difficulty = DIFFICULTIES.find((d) => d === item.difficulty);
    const related = cleanWordList(Array.isArray(item.related) ? item.related : [])
      .filter((r) => normalizeKey(r) !== key)
      .slice(0, MAX_RELATED);
    if (!difficulty && related.length === 0) continue;
    out[key] = { ...(difficulty ? { difficulty } : {}), ...(related.length > 0 ? { related } : {}) };
  }
  return out;
}

/** Spread into a category: `details` is left out entirely when no word has extras. */
export function detailsPatch(raw: unknown, words: readonly string[]): Pick<CustomCategory, 'details'> {
  const details = sanitizeDetails(raw, words);
  return Object.keys(details).length > 0 ? { details } : {};
}

/** Cleans a word list: trimmed, length-limited, de-duplicated (case-insensitive), non-empty. */
export function cleanWordList(words: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (typeof w !== 'string') continue;
    const word = clampLength(cleanText(w), MAX_WORD_LENGTH);
    const key = normalizeKey(word);
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
    if (out.length >= MAX_CUSTOM_WORDS) break;
  }
  return out;
}

/** Splits pasted text ("Goa, Pizza\nBeach") into words. */
export function splitWordInput(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((w) => cleanText(w))
    .filter((w) => w.length > 0);
}

export function sanitizeCustomCategories(raw: unknown): CustomCategory[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomCategory[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    const name = clampLength(cleanText(item.name), MAX_CATEGORY_NAME_LENGTH);
    if (name.length === 0) continue;
    let id =
      typeof item.id === 'string' && item.id.startsWith(CUSTOM_PREFIX) ? item.id : `${CUSTOM_PREFIX}${randomId()}`;
    if (ids.has(id)) id = `${CUSTOM_PREFIX}${randomId()}`;
    ids.add(id);
    const words = cleanWordList(Array.isArray(item.words) ? item.words : []);
    out.push({
      id,
      name,
      emoji: cleanEmoji(item.emoji) ?? '✨',
      words,
      ...detailsPatch(item.details, words),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
    });
    if (out.length >= MAX_CUSTOM_CATEGORIES) break;
  }
  return out;
}

export const customCategoriesStore = createPersistentStore(
  STORAGE_KEYS.customCategories,
  sanitizeCustomCategories,
  () => [] as CustomCategory[],
);
export const useCustomCategories = () => useStore(customCategoriesStore);

/* --------------------------------- word bank -------------------------------- */

/** Whether games use the built-in words as well, or only the player's own categories. */
export interface WordBankChoice {
  builtIns: boolean;
}

export const wordBankStore = createPersistentStore(
  STORAGE_KEYS.wordBank,
  (raw): WordBankChoice => ({ builtIns: !(isRecord(raw) && raw.builtIns === false) }),
  (): WordBankChoice => ({ builtIns: true }),
);
export const useWordBank = () => useStore(wordBankStore);

/** Built-in words stay on if there is nothing else to play with. */
export function usesBuiltIns(choice: WordBankChoice, custom: readonly Pick<CustomCategory, 'words'>[]): boolean {
  return choice.builtIns || !custom.some((c) => c.words.length > 0);
}

/** Switches the built-in words on or off and ticks every topic, so nothing points at a missing one. */
export function setBuiltIns(on: boolean) {
  wordBankStore.set({ builtIns: on });
  updateGameConfig({ categoryId: RANDOM_CATEGORY, excludedCategories: [], customInRandom: true });
}

/** A unique display name: "My Friends", "My Friends (2)", … */
export function uniqueCategoryName(name: string, existing: readonly CustomCategory[], ignoreId?: string): string {
  const base = clampLength(cleanText(name), MAX_CATEGORY_NAME_LENGTH);
  const taken = new Set(existing.filter((c) => c.id !== ignoreId).map((c) => normalizeKey(c.name)));
  if (!taken.has(normalizeKey(base))) return base;
  for (let i = 2; i < 1000; i++) {
    const suffix = ` (${i})`;
    const candidate = `${clampLength(base, MAX_CATEGORY_NAME_LENGTH - suffix.length).trim()}${suffix}`;
    if (!taken.has(normalizeKey(candidate))) return candidate;
  }
  return `${clampLength(base, 16)} ${randomId()}`;
}

export function createCustomCategory(name: string, words: string[] = [], emoji = '✨'): CustomCategory {
  const list = customCategoriesStore.get();
  const category: CustomCategory = {
    id: `${CUSTOM_PREFIX}${randomId()}`,
    name: uniqueCategoryName(name, list),
    emoji,
    words: cleanWordList(words),
    updatedAt: Date.now(),
  };
  customCategoriesStore.set([...list, category]);
  return category;
}

export function updateCustomCategory(id: string, patch: Partial<Omit<CustomCategory, 'id'>>) {
  customCategoriesStore.set((list) =>
    list.map((c) => {
      if (c.id !== id) return c;
      const { details, ...rest } = c;
      const words = patch.words !== undefined ? cleanWordList(patch.words) : c.words;
      return {
        ...rest,
        ...patch,
        name: patch.name !== undefined ? uniqueCategoryName(patch.name, list, id) : c.name,
        words,
        ...detailsPatch(patch.details ?? details, words),
        updatedAt: Date.now(),
      };
    }),
  );
}

export function deleteCustomCategory(id: string) {
  customCategoriesStore.set((list) => list.filter((c) => c.id !== id));
  // With no own words left, games go back to the built-in ones.
  if (!wordBankStore.get().builtIns && !customCategoriesStore.get().some((c) => c.words.length > 0)) setBuiltIns(true);
  // A deleted category can no longer be the selected one.
  if (configStore.get().categoryId === id) updateGameConfig({ categoryId: DEFAULT_GAME_CONFIG.categoryId });
}

/* -------------------------------- recent words ------------------------------- */

export const RECENT_WORDS_LIMIT = 60;

export function sanitizeRecent(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-RECENT_WORDS_LIMIT) : [];
}

export const recentWordsStore = createPersistentStore(STORAGE_KEYS.recentWords, sanitizeRecent, () => [] as string[]);

export function rememberWord(key: string) {
  recentWordsStore.set((prev) => [...prev.filter((k) => k !== key), key].slice(-RECENT_WORDS_LIMIT));
}
