import { randomId } from '../game/engine/seed';
import { MAX_PLAYERS } from '../game/modes';
import { clampLength, cleanText, MAX_WORD_LENGTH, normalizeKey } from '../game/engine/text';
import {
  customCategoriesStore,
  rosterStore,
  sanitizeCustomCategories,
  sanitizeRoster,
  setBuiltIns,
  wordBankStore,
  type CustomCategory,
} from './appData';
import { applyImport, type ImportMode } from './importPlan';
import { type AppSettings, sanitizeSettings, settingsStore } from './settings';

/** Plain-text backup format for sharing categories, players and settings. No secrets, no stats. */
export interface Backup {
  app: 'imposter-party';
  version: 1;
  categories: Pick<CustomCategory, 'name' | 'emoji' | 'words' | 'details'>[];
  /** False when only the player's own words are used. */
  builtIns?: boolean;
  /** Set by the file readers: words over the limits, and words cut to the maximum length. */
  notes?: { overLimit: number; shortened: number };
  players?: string[];
  settings?: Partial<AppSettings>;
}

const toPlain = (c: CustomCategory): Backup['categories'][number] => ({
  name: c.name,
  emoji: c.emoji,
  words: c.words,
  ...(c.details ? { details: c.details } : {}),
});

export function buildBackup(opts: { players: boolean; settings: boolean }): Backup {
  const backup: Backup = {
    app: 'imposter-party',
    version: 1,
    categories: customCategoriesStore.get().map(toPlain),
  };
  if (opts.players) backup.players = rosterStore.get().map((p) => p.name);
  if (opts.settings) {
    backup.builtIns = wordBankStore.get().builtIns;
    const { onboardingDone: _skip, ...rest } = settingsStore.get();
    backup.settings = rest;
  }
  return backup;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const uniqueWordCount = (words: readonly unknown[]) =>
  new Set(
    words
      .filter((w): w is string => typeof w === 'string')
      .map((w) => normalizeKey(clampLength(cleanText(w), MAX_WORD_LENGTH)))
      .filter((k) => k.length > 0),
  ).size;

/** Parses untrusted text. Returns null if it isn't a valid backup. */
export function parseBackup(text: string): Backup | null {
  let raw: unknown;
  try {
    // Accept a backup embedded in surrounding text (e.g. a chat message).
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.app !== 'imposter-party' || raw.version !== 1) return null;
  const categories = sanitizeCustomCategories(Array.isArray(raw.categories) ? raw.categories : []).map(toPlain);
  const inFile = (Array.isArray(raw.categories) ? raw.categories : []).reduce<number>(
    (n, c) => n + (isRecord(c) && Array.isArray(c.words) ? uniqueWordCount(c.words) : 0),
    0,
  );
  const overLimit = inFile - categories.reduce((n, c) => n + c.words.length, 0);
  const backup: Backup = { app: 'imposter-party', version: 1, categories };
  if (overLimit > 0) backup.notes = { overLimit, shortened: 0 };
  if (Array.isArray(raw.players)) {
    backup.players = sanitizeRoster(raw.players.map((name) => ({ name })))
      .map((p) => p.name)
      .filter((n) => n.length > 0);
  }
  if (typeof raw.builtIns === 'boolean') backup.builtIns = raw.builtIns;
  if (isRecord(raw.settings)) backup.settings = raw.settings as Partial<AppSettings>;
  return backup;
}

/**
 * Applies a backup. Categories with the same name get their words merged (or, in `replace` mode,
 * the file's categories become the only ones); new players are appended (no duplicates), settings are applied.
 */
export function applyBackup(backup: Backup, opts: { players: boolean; settings: boolean; mode?: ImportMode }) {
  const categoriesTouched = applyImport(backup, opts.mode ?? 'add');

  let playersAdded = 0;
  if (opts.players && backup.players) {
    rosterStore.set((roster) => {
      const taken = new Set(roster.map((p) => normalizeKey(p.name)));
      const next = roster.slice();
      for (const name of backup.players ?? []) {
        if (next.length >= MAX_PLAYERS || taken.has(normalizeKey(name))) continue;
        taken.add(normalizeKey(name));
        next.push({ id: randomId('p_'), name });
        playersAdded++;
      }
      return next;
    });
  }
  if (opts.settings && opts.mode !== 'replace' && backup.builtIns !== undefined) {
    if (backup.builtIns !== wordBankStore.get().builtIns) setBuiltIns(backup.builtIns);
  }
  if (opts.settings && backup.settings) {
    settingsStore.set((cur) => sanitizeSettings({ ...cur, ...backup.settings, onboardingDone: cur.onboardingDone }));
  }
  return { categories: categoriesTouched, players: playersAdded };
}
