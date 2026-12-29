import {
  clampLength,
  cleanText,
  charLength,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_WORD_LENGTH,
  normalizeKey,
} from '../game/engine/text';
import {
  cleanEmoji,
  cleanWordList,
  detailsPatch,
  MAX_CUSTOM_CATEGORIES,
  MAX_CUSTOM_WORDS,
  sanitizeDetails,
  type WordDetail,
} from './appData';
import type { Backup } from './backup';
import { builtInEmoji } from './importPlan';

/** Turns spreadsheet rows and text outlines into categories. Shared by the Excel, CSV and TXT readers. */

export const DEFAULT_EMOJI = '✨';
export const FALLBACK_CATEGORY = 'My words';

const keys = (...names: string[]) => new Set(names.map(normalizeKey));
const CATEGORY_HEADERS = keys(
  'category',
  'categories',
  'category name',
  'topic',
  'topics',
  'group',
  'list',
  'कैटेगरी',
  'श्रेणी',
  'வகை',
);
const WORD_HEADERS = keys(
  'word',
  'words',
  'item',
  'items',
  'clue',
  'clues',
  'entry',
  'name',
  'secret word',
  'शब्द',
  'சொல்',
);
const EMOJI_HEADERS = keys('emoji', 'emojis', 'icon', 'emoji optional');
const DIFFICULTY_HEADERS = keys('difficulty', 'level');
const SIMILAR_HEADERS = keys('similar words', 'similar word', 'similar', 'related words', 'related');

/** "Emoji (Optional)" → "emoji" */
const headerKey = (cell: string) => normalizeKey(cell.replace(/\([^)]*\)/g, ' ').replace(/[:*]+\s*$/, ''));

/** Strips the apostrophe that stops spreadsheets running a word such as "=SUM" as a formula. */
const unguard = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

/** Splits "a, b" but keeps a "quoted, phrase" whole. */
export function splitWords(line: string, separators = ','): string[] {
  const parts = line.match(new RegExp(`\\s*"(?:[^"]|"")*"\\s*(?=[${separators}]|$)|[^${separators}]+`, 'g')) ?? [];
  return parts
    .map((w) => w.trim())
    .map((w) => (/^".*"$/.test(w) && w.length > 1 ? w.slice(1, -1).replace(/""/g, '"') : w));
}

interface Group {
  name: string;
  emoji: string | null;
  words: string[];
  seen: Set<string>;
  details: Record<string, WordDetail>;
  shortened: number;
}

export class WordCollector {
  private readonly groups = new Map<string, Group>();
  private last: { category: string; group: Group } | null = null;

  private groupFor(category: string): Group | null {
    if (this.last?.category === category) return this.last.group;
    const name = clampLength(cleanText(unguard(category.trim())), MAX_CATEGORY_NAME_LENGTH).trim();
    if (!name) return null;
    const key = normalizeKey(name);
    let group = this.groups.get(key);
    if (!group) {
      group = { name, emoji: null, words: [], seen: new Set(), details: {}, shortened: 0 };
      this.groups.set(key, group);
    }
    this.last = { category, group };
    return group;
  }

  add(category: string, word: string, extra: { emoji?: string; difficulty?: string; similar?: string } = {}) {
    const text = cleanText(unguard(word.trim()));
    if (!text) return;
    const group = this.groupFor(category);
    if (!group) return;
    if (extra.emoji && !group.emoji) group.emoji = cleanEmoji(unguard(extra.emoji));
    const key = normalizeKey(clampLength(text, MAX_WORD_LENGTH));
    if (!group.seen.has(key)) {
      group.seen.add(key);
      if (group.words.length < MAX_CUSTOM_WORDS) {
        group.words.push(text);
        if (charLength(text) > MAX_WORD_LENGTH) group.shortened++;
      }
    }
    if (!extra.difficulty && !extra.similar) return;
    const raw = {
      difficulty: normalizeKey(extra.difficulty ?? ''),
      related: splitWords((extra.similar ?? '').replace(/\n/g, ','), ',;|').map(unguard),
    };
    const detail = sanitizeDetails({ [key]: raw }, [text])[key];
    if (detail && !Object.prototype.hasOwnProperty.call(group.details, key)) group.details[key] = detail;
  }

  /** The finished import, or null when no usable word was found. */
  toBackup(): Backup | null {
    const all = [...this.groups.values()];
    if (all.length === 0) return null;
    const kept = all.slice(0, MAX_CUSTOM_CATEGORIES);
    const categories = kept.map((g) => {
      const words = cleanWordList(g.words);
      return {
        name: g.name,
        emoji: g.emoji ?? builtInEmoji(g.name) ?? DEFAULT_EMOJI,
        words,
        ...detailsPatch(g.details, words),
      };
    });
    const found = all.reduce((n, g) => n + g.seen.size, 0);
    const overLimit = found - categories.reduce((n, c) => n + c.words.length, 0);
    const shortened = kept.reduce((n, g) => n + g.shortened, 0);
    return {
      app: 'imposter-party',
      version: 1,
      categories,
      ...(overLimit > 0 || shortened > 0 ? { notes: { overLimit, shortened } } : {}),
    };
  }
}

/** A note such as "# My words" on its own. "#MeToo" is a word, and a row with other cells filled is data. */
const isComment = (row: readonly string[]) => /^#+(\s|$)/.test(row[0] ?? '') && row.slice(1).every((c) => !c);

/**
 * Reads one sheet (or CSV file). Understands:
 *  1. Category / Word columns in any order, with a title above them, and with the category typed
 *     only once (blank or merged cells below it belong to the same category)
 *  2. the same two columns without a heading row
 *  3. one column per category, with the category name on top
 *  4. a plain list of words, filed under `listName` (the tab or file name)
 * Returns false if the rows don't look like any of these.
 */
export function collectRows(input: readonly (readonly string[])[], out: WordCollector, listName: string | null) {
  const rows = input.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c) && !isComment(r));
  if (rows.length === 0) return false;

  const headers = rows.slice(0, 10).map((r) => r.map(headerKey));
  const at = headers.findIndex(
    (h) =>
      h.some((c) => WORD_HEADERS.has(c)) &&
      h.some(
        (c) => CATEGORY_HEADERS.has(c) || EMOJI_HEADERS.has(c) || DIFFICULTY_HEADERS.has(c) || SIMILAR_HEADERS.has(c),
      ),
  );
  if (at >= 0) {
    const col = (set: Set<string>) => headers[at]!.findIndex((c) => set.has(c));
    const [cat, word, emoji, difficulty, similar] = [
      col(CATEGORY_HEADERS),
      col(WORD_HEADERS),
      col(EMOJI_HEADERS),
      col(DIFFICULTY_HEADERS),
      col(SIMILAR_HEADERS),
    ] as const;
    const cell = (row: readonly string[], i: number) => (i >= 0 ? (row[i] ?? '') : '');
    let current = '';
    for (const row of rows.slice(at + 1)) {
      current = cell(row, cat) || current;
      out.add(current || listName || FALLBACK_CATEGORY, cell(row, word), {
        emoji: cell(row, emoji),
        difficulty: cell(row, difficulty),
        similar: cell(row, similar),
      });
    }
    return true;
  }

  const filled = (r: readonly string[]) => r.filter((c) => c).length;
  const width = rows.reduce(
    (n, r) =>
      Math.max(
        n,
        r.reduce((m, c, i) => (c ? i + 1 : m), 0),
      ),
    0,
  );
  if (width >= 2) {
    // Category and word without headings: the first column repeats itself.
    const firsts = rows.map((r) => normalizeKey(r[0] ?? ''));
    const repeats = firsts.some((c, i) => i > 0 && c !== '' && c === firsts[i - 1]);
    if (width <= 3 && repeats && rows.every((r) => r[1])) {
      let current = '';
      for (const row of rows) {
        current = row[0] || current;
        out.add(current || listName || FALLBACK_CATEGORY, row[1] ?? '', { emoji: row[2] ?? '' });
      }
      return true;
    }
    // A title on its own above the headings isn't one of the categories.
    const top = Math.max(
      0,
      rows.findIndex((r) => filled(r) > 1),
    );
    const names = rows[top]!;
    const usable = (n: string | undefined) => !!n && !/^\d+$/.test(n);
    const body = rows.slice(top + 1);
    const hasText = body.some((r) => r.some((c) => c && !/^[\d.,/-]+$/.test(c)));
    if (names.filter(usable).length < 2 || !hasText) return false;
    names.forEach((name, i) => {
      if (usable(name)) for (const row of body) out.add(name, row[i] ?? '');
    });
    return true;
  }

  if (listName === null) return false;
  const start = WORD_HEADERS.has(headerKey(rows[0]![0] ?? '')) ? 1 : 0;
  for (const row of rows.slice(start)) out.add(listName, row.find((c) => c) ?? '');
  return true;
}

/** True if the first real line has Category and Word headings, so the text is a spreadsheet. */
export function hasWordHeader(cells: readonly string[]): boolean {
  const h = cells.map(headerKey);
  return h.some((c) => CATEGORY_HEADERS.has(c)) && h.some((c) => WORD_HEADERS.has(c));
}

/** "Office words.xlsx" → "Office words"; used to name a plain list. */
export function listNameFromFile(filename: string): string {
  const base = cleanText(filename.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_]+/g, ' '));
  return base && !/^(sheet|book|untitled|document|new text document)[\s\d()]*$/i.test(base) ? base : FALLBACK_CATEGORY;
}
