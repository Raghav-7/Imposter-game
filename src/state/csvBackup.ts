import { normalizeKey } from '../game/engine/text';
import { cleanWordList, sanitizeCustomCategories, type CustomCategory } from './appData';
import type { Backup } from './backup';

/** UTF-8 BOM helps Microsoft Excel open emoji and Unicode (Hindi/Tamil) correctly. */
const CSV_BOM = '\uFEFF';
const DEFAULT_EMOJI = '✨';
const MAX_CSV_CHARS = 200_000;
const MAX_CSV_ROWS = 5_000;

function escapeCsvCell(value: string): string {
  // Defuse spreadsheet formula injection (=, +, -, @, tab, CR) when opening in Excel.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** Auto-detects delimiter from the first non-comment line: TAB (Excel paste), `;` (EU CSV), or `,` (CSV). */
function detectDelimiter(input: string): ',' | '\t' | ';' {
  const sample = input
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((line) => {
      const t = line.trim();
      return t.length > 0 && !t.startsWith('#');
    });
  if (!sample) return ',';
  let tabs = 0;
  let commas = 0;
  let semis = 0;
  let inQ = false;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i]!;
    if (ch === '"') inQ = !inQ;
    else if (!inQ) {
      if (ch === '\t') tabs++;
      else if (ch === ',') commas++;
      else if (ch === ';') semis++;
    }
  }
  if (tabs > 0 && tabs >= commas && tabs >= semis) return '\t';
  if (semis > commas && semis > tabs) return ';';
  return ',';
}

/** RFC-4180 CSV/TSV parser supporting quoted fields, escaped quotes, CRLF/LF newlines, and `#` comment rows. Rejects unclosed quotes. */
export function parseCsvRows(input: string, delimiter?: ',' | '\t' | ';'): string[][] | null {
  if (input.length > MAX_CSV_CHARS) return null;
  const text = input.replace(/^\uFEFF/, '');
  const sep = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_CSV_ROWS) return null;
      row = [];
      field = '';
      if (text[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_CSV_ROWS) return null;
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) return null;
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => {
    const first = (r[0] ?? '').trim();
    if (first.startsWith('#')) return false;
    return r.some((cell) => cell.trim().length > 0);
  });
}

function unquoteFormulaGuard(val: string): string {
  return /^'[=+\-@\t\r]/.test(val) ? val.slice(1) : val;
}

const CAT_ALIASES = new Set(['category', 'categories', 'topic', 'topics', 'group', 'category name', 'list']);
const WORD_ALIASES = new Set(['word', 'words', 'item', 'items', 'clue', 'clues', 'entry', 'name']);
const EMOJI_ALIASES = new Set(['emoji', 'emojis', 'icon', 'emoji optional', 'emoji (optional)']);

/**
 * Generates an Excel-friendly CSV template for custom categories.
 * Includes clear sample rows for non-technical users, plus any existing custom categories.
 */
export function buildCsvTemplate(categories: Pick<CustomCategory, 'name' | 'emoji' | 'words'>[]): string {
  const lines = ['Category,Emoji,Word'];
  if (categories.length === 0) {
    lines.push('Office Jokes,💼,Coffee Machine');
    lines.push('Office Jokes,💼,Standup Meeting');
    lines.push('Office Jokes,💼,Reply All Email');
    lines.push('College Friends,🎓,Canteen Samosa');
    lines.push('College Friends,🎓,Last Bench');
    lines.push('Family Trips,🏖️,Roadside Tea');
    lines.push('Family Trips,🏖️,Extra Suitcase');
  } else {
    for (const cat of categories) {
      for (const word of cat.words) {
        lines.push(`${escapeCsvCell(cat.name)},${escapeCsvCell(cat.emoji)},${escapeCsvCell(word)}`);
      }
    }
  }
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

/**
 * Smart parser for Excel/Google Sheets exports & direct copy-paste:
 * - Auto-detects `,` (CSV), TAB (copied cells from Excel/Sheets), and `;` (regional Excel CSV).
 * - Layout 1 (row list): `Category, Emoji, Word` (any order, optional Emoji, friendly header aliases).
 * - Layout 2 (column-per-category sheet): Row 1 holds category names, rows below hold words under each column.
 * - Ignores blank rows and `#` guide/comment lines.
 * - Automatically splits words by category so brand-new categories are created on import.
 */
export function parseCsvCategories(text: string): Backup | null {
  const rows = parseCsvRows(text);
  if (!rows || rows.length < 2) return null;

  const rawHeader = rows[0]!.map((c) => normalizeKey(c.trim()));
  const catIdx = rawHeader.findIndex((h) => CAT_ALIASES.has(h));
  const wordIdx = rawHeader.findIndex((h) => WORD_ALIASES.has(h));
  const emojiIdx = rawHeader.findIndex((h) => EMOJI_ALIASES.has(h));

  const grouped = new Map<string, { name: string; emoji: string | null; words: string[] }>();

  const addWord = (rawCat: string, rawWord: string, rawEmoji = '') => {
    const name = unquoteFormulaGuard(rawCat.trim());
    const word = unquoteFormulaGuard(rawWord.trim());
    const emoji = unquoteFormulaGuard(rawEmoji.trim());
    if (!name || !word) return;
    const key = normalizeKey(name);
    const cur = grouped.get(key);
    if (cur) {
      cur.words.push(word);
      if (!cur.emoji && emoji) cur.emoji = emoji;
    } else {
      grouped.set(key, { name, emoji: emoji || null, words: [word] });
    }
  };

  if (catIdx >= 0 && wordIdx >= 0) {
    // Layout 1: Row list (Category / Word / optional Emoji)
    for (const row of rows.slice(1)) {
      addWord(row[catIdx] ?? '', row[wordIdx] ?? '', emojiIdx >= 0 ? (row[emojiIdx] ?? '') : '');
    }
  } else {
    // Layout 2: Column-per-category sheet — Row 1 is category headers, rows below are words.
    // Guard against misreading random 2-column CSVs (`Foo,Bar\n1,2`) by requiring:
    //  - either >= 2 data rows OR multiple words under the same header, AND
    //  - headers are non-numeric descriptive names.
    const headers = rows[0]!.map((h) => h.trim());
    const body = rows.slice(1);
    const validCols = headers.filter((h) => h.length > 0 && !/^\d+$/.test(h)).length;
    const looksLikeMatrix =
      validCols >= 2 &&
      body.length >= 2 &&
      headers.every((h) => h.length === 0 || (!/^\d+$/.test(h) && !/^(foo|bar|baz|col\d+)$/i.test(h)));
    if (!looksLikeMatrix) return null;
    for (let col = 0; col < headers.length; col++) {
      const catName = headers[col] ?? '';
      if (!catName) continue;
      for (const row of body) {
        const word = (row[col] ?? '').trim();
        if (word) addWord(catName, word);
      }
    }
  }

  const sanitized = sanitizeCustomCategories(
    Array.from(grouped.values()).map((c) => ({ ...c, emoji: c.emoji ?? DEFAULT_EMOJI })),
  ).map((c) => ({
    name: c.name,
    emoji: c.emoji,
    words: c.words,
  }));
  if (sanitized.length === 0) return null;

  return { app: 'imposter-party', version: 1, categories: sanitized };
}

export interface ImportCategoryPreview {
  name: string;
  emoji: string;
  isNew: boolean;
  addedWords: number;
  skippedDuplicates: number;
  totalInFile: number;
}

export interface ImportSummary {
  newCategories: number;
  updatedCategories: number;
  totalAddedWords: number;
  items: ImportCategoryPreview[];
}

/** Previews exactly how an Excel/CSV or JSON backup will be split into new vs updated categories before saving. */
export function summarizeImport(
  backup: Backup,
  existing: readonly Pick<CustomCategory, 'name' | 'words'>[],
): ImportSummary {
  const byKey = new Map<string, Set<string>>();
  for (const c of existing) {
    byKey.set(normalizeKey(c.name), new Set(c.words.map((w) => normalizeKey(w))));
  }
  let newCategories = 0;
  let updatedCategories = 0;
  let totalAddedWords = 0;
  const items: ImportCategoryPreview[] = [];

  for (const c of backup.categories) {
    const cleaned = cleanWordList(c.words);
    const key = normalizeKey(c.name);
    const curWords = byKey.get(key);
    if (!curWords) {
      newCategories++;
      totalAddedWords += cleaned.length;
      items.push({
        name: c.name,
        emoji: c.emoji,
        isNew: true,
        addedWords: cleaned.length,
        skippedDuplicates: c.words.length - cleaned.length,
        totalInFile: c.words.length,
      });
      byKey.set(key, new Set(cleaned.map((w) => normalizeKey(w))));
    } else {
      updatedCategories++;
      let added = 0;
      for (const w of cleaned) {
        const wk = normalizeKey(w);
        if (!curWords.has(wk)) {
          curWords.add(wk);
          added++;
        }
      }
      totalAddedWords += added;
      items.push({
        name: c.name,
        emoji: c.emoji,
        isNew: false,
        addedWords: added,
        skippedDuplicates: c.words.length - added,
        totalInFile: c.words.length,
      });
    }
  }

  return { newCategories, updatedCategories, totalAddedWords, items };
}
