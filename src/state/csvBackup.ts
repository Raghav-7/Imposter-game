import { normalizeKey } from '../game/engine/text';
import { cleanWordList, type CustomCategory } from './appData';
import type { Backup } from './backup';
import { collectRows, WordCollector } from './wordRows';

/** UTF-8 BOM helps Microsoft Excel open emoji and Unicode (Hindi/Tamil) correctly. */
const CSV_BOM = '\uFEFF';
const MAX_CSV_CHARS = 5_000_000;
const MAX_CSV_ROWS = 100_000;

function escapeCsvCell(value: string): string {
  // Defuse spreadsheet formula injection (=, +, -, @, tab, CR) when opening in Excel.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** Finds the separator from the first line that has one: TAB (Excel paste), `;` (EU CSV), or `,` (CSV). */
function detectDelimiter(input: string): ',' | '\t' | ';' {
  const lines = input
    .slice(0, 20_000)
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim() && !/^#+(\s|$)/.test(line.trim()));
  const sample = lines.find((line) => /[\t;,]/.test(line));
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
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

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
 * Reads CSV and TSV text, including cells pasted from Excel (see collectRows for the layouts).
 * A single column isn't accepted here; parseAnyTextImport files that as a plain list.
 */
export function parseCsvCategories(text: string): Backup | null {
  const rows = parseCsvRows(text);
  if (!rows || rows.length < 2) return null;
  const out = new WordCollector();
  return collectRows(rows, out, null) ? out.toBackup() : null;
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
  existing: readonly { name: string; words: readonly string[] }[],
  keyOf: (name: string) => string = normalizeKey,
): ImportSummary {
  const byKey = new Map<string, Set<string>>();
  for (const c of existing) {
    byKey.set(keyOf(c.name), new Set(c.words.map((w) => normalizeKey(w))));
  }
  let newCategories = 0;
  let updatedCategories = 0;
  let totalAddedWords = 0;
  const items: ImportCategoryPreview[] = [];

  for (const c of backup.categories) {
    const cleaned = cleanWordList(c.words);
    const key = keyOf(c.name);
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
