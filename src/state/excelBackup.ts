import * as XLSX from 'xlsx';

import { normalizeKey } from '../game/engine/text';
import { sanitizeCustomCategories, type CustomCategory } from './appData';
import { parseBackup, type Backup } from './backup';
import { parseCsvCategories } from './csvBackup';

const DEFAULT_EMOJI = '✨';
const GUIDE_SHEET_NAMES = new Set(['how to use', 'instructions', 'guide', 'help', 'readme', 'notes']);
const CAT_ALIASES = new Set(['category', 'categories', 'topic', 'topics', 'group', 'category name', 'list']);
const WORD_ALIASES = new Set(['word', 'words', 'item', 'items', 'clue', 'clues', 'entry', 'name']);
const EMOJI_ALIASES = new Set(['emoji', 'emojis', 'icon', 'emoji optional', 'emoji (optional)']);

function unquoteFormulaGuard(val: string): string {
  return /^'[=+\-@\t\r]/.test(val) ? val.slice(1) : val;
}

/**
 * Generates a real `.xlsx` Excel workbook (returned as base64) with 2 user-friendly tabs:
 *  - `Words`: sample rows (or the user's existing custom categories) ready to edit
 *  - `How to Use`: plain-English guide for non-technical users
 */
export function buildExcelWorkbookBase64(categories: Pick<CustomCategory, 'name' | 'emoji' | 'words'>[]): string {
  const rows: (string | number)[][] = [['Category', 'Word', 'Emoji (Optional)']];
  if (categories.length === 0) {
    rows.push(['Office Jokes', 'Coffee Machine', '💼']);
    rows.push(['Office Jokes', 'Standup Meeting', '💼']);
    rows.push(['Office Jokes', 'Reply All Email', '💼']);
    rows.push(['College Friends', 'Canteen Samosa', '🎓']);
    rows.push(['College Friends', 'Last Bench', '🎓']);
    rows.push(['Family Trips', 'Roadside Tea', '🏖️']);
    rows.push(['Family Trips', 'Extra Suitcase', '🏖️']);
  } else {
    for (const cat of categories) {
      for (const word of cat.words) {
        rows.push([cat.name, word, cat.emoji]);
      }
    }
  }

  const wordsSheet = XLSX.utils.aoa_to_sheet(rows);
  wordsSheet['!cols'] = [{ wch: 24 }, { wch: 28 }, { wch: 18 }];

  const guideRows = [
    ['How to Edit Your Imposter Party Words'],
    [''],
    ['1. Open the "Words" tab at the bottom.'],
    ['2. Add or edit words under any Category name.'],
    ['3. Want a brand new category? Just type a new Category name in Column A!'],
    ['4. You can also add a whole new tab (sheet) named after your category and list one word per row.'],
    ['5. Emoji is completely optional — leave it blank if you like.'],
    ['6. Save the file, then open Imposter Party → Categories → Upload Excel / TXT.'],
    [''],
    ['Tip: Duplicate words are skipped automatically, and existing words are kept safe.'],
  ];
  const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
  guideSheet['!cols'] = [{ wch: 76 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wordsSheet, 'Words');
  XLSX.utils.book_append_sheet(wb, guideSheet, 'How to Use');
  return XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
}

/**
 * Generates a simple, human-readable `.txt` word file that anyone can edit in Notepad/Notes.
 */
export function buildTxtTemplate(categories: Pick<CustomCategory, 'name' | 'emoji' | 'words'>[]): string {
  const list =
    categories.length > 0
      ? categories
      : [
          { name: 'Office Jokes', emoji: '💼', words: ['Coffee Machine', 'Standup Meeting', 'Reply All Email'] },
          { name: 'College Friends', emoji: '🎓', words: ['Canteen Samosa', 'Last Bench'] },
          { name: 'Family Trips', emoji: '🏖️', words: ['Roadside Tea', 'Extra Suitcase'] },
        ];
  const lines = [
    '# Imposter Party Word List',
    '# Put each category in [Square Brackets] or end it with :',
    '# Then write one word per line (or separate words with commas).',
    '',
  ];
  for (const cat of list) {
    lines.push(`[${cat.name}]`);
    for (const w of cat.words) lines.push(w);
    lines.push('');
  }
  return lines.join('\r\n');
}

/**
 * Smartly parses a real `.xlsx` / `.xls` workbook (base64 or Uint8Array).
 * Understands all 3 common layouts non-technical users create:
 *  1. Single sheet with `Category` / `Word` / optional `Emoji` columns (any order)
 *  2. Multiple tabs (sheets) where each tab name is a category and rows are words
 *  3. Single sheet with one category per column (Row 1 = category headers, rows below = words)
 */
export function parseExcelWorkbook(data: string | Uint8Array, inputType: 'base64' | 'array' = 'base64'): Backup | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(data, { type: inputType });
  } catch {
    return null;
  }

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

  for (const sheetName of wb.SheetNames) {
    if (GUIDE_SHEET_NAMES.has(normalizeKey(sheetName.trim()))) continue;
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    const rows = rawRows
      .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
      .filter((r) => {
        const first = r[0] ?? '';
        return !first.startsWith('#') && r.some((cell) => cell.length > 0);
      });
    if (rows.length === 0) continue;

    const header = rows[0]!.map((c) => normalizeKey(c));
    const catIdx = header.findIndex((h) => CAT_ALIASES.has(h));
    const wordIdx = header.findIndex((h) => WORD_ALIASES.has(h));
    const emojiIdx = header.findIndex((h) => EMOJI_ALIASES.has(h));

    if (catIdx >= 0 && wordIdx >= 0 && rows.length >= 2) {
      // Layout 1: Category / Word / optional Emoji columns
      for (const row of rows.slice(1)) {
        addWord(row[catIdx] ?? '', row[wordIdx] ?? '', emojiIdx >= 0 ? (row[emojiIdx] ?? '') : '');
      }
      continue;
    }

    // Check if it's a multi-column category matrix (Row 1 = category headers, >=2 rows of words)
    const headers = rows[0]!;
    const nonEmptyCols = headers.filter((h) => h.length > 0 && !/^\d+$/.test(h)).length;
    if (nonEmptyCols >= 2 && rows.length >= 3) {
      // Layout 3: Column-per-category matrix
      for (let col = 0; col < headers.length; col++) {
        const catName = headers[col] ?? '';
        if (!catName || /^\d+$/.test(catName)) continue;
        for (const row of rows.slice(1)) {
          const w = row[col] ?? '';
          if (w) addWord(catName, w);
        }
      }
      continue;
    }

    // Layout 2: Treat the sheet tab name itself as the Category name!
    const cleanTab = sheetName.trim();
    if (cleanTab && !/^sheet\d*$/i.test(cleanTab)) {
      const startRow = wordIdx >= 0 ? 1 : 0;
      for (const row of rows.slice(startRow)) {
        const w = row[0] ?? '';
        if (w) addWord(cleanTab, w);
      }
    }
  }

  const sanitized = sanitizeCustomCategories(
    Array.from(grouped.values()).map((c) => ({ ...c, emoji: c.emoji ?? DEFAULT_EMOJI })),
  ).map((c) => ({ name: c.name, emoji: c.emoji, words: c.words }));

  return sanitized.length > 0 ? { app: 'imposter-party', version: 1, categories: sanitized } : null;
}

/**
 * Smartly parses human-friendly `.txt` files. Supports:
 *  - `[Category Name]` section headings followed by one word per line (or comma-separated)
 *  - `Category Name:` section headings followed by one word per line
 *  - `# Category Name` markdown-style headings followed by words
 *  - `Category Name: word1, word2, word3` single-line shorthand
 */
export function parseTxtCategories(input: string): Backup | null {
  const text = input.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const grouped = new Map<string, { name: string; emoji: string | null; words: string[] }>();
  let currentCat: string | null = null;

  const addWords = (cat: string, rawWords: string[]) => {
    const name = cat.trim();
    if (!name) return;
    const key = normalizeKey(name);
    for (const rw of rawWords) {
      const w = rw.trim().replace(/^[-*•]\s+/, '');
      if (!w) continue;
      const cur = grouped.get(key);
      if (cur) cur.words.push(w);
      else grouped.set(key, { name, emoji: null, words: [w] });
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // [Category Name]
    const bracket = line.match(/^\[([^\]]+)\]$/);
    if (bracket) {
      currentCat = bracket[1]!.trim();
      continue;
    }

    // Comment lines — skip guidance lines starting with `# Imposter`, `# Put`, `# Then`
    if (line.startsWith('#')) {
      const rest = line.replace(/^#+\s*/, '').trim();
      if (rest && !/^(imposter party|put each|then write|tip:|note:|example)/i.test(rest)) {
        // Treat `# Category Name` as a heading only if there aren't sentence punctuation marks.
        if (rest.length <= 36 && !/[.!?]/.test(rest)) currentCat = rest;
      }
      continue;
    }

    // Category Name:  OR  Category Name: word1, word2
    const colon = line.match(/^([^:]{1,40}):\s*(.*)$/);
    if (colon) {
      const name = colon[1]!.trim();
      const rest = colon[2]!.trim();
      if (name && !/^(http|https)$/i.test(name)) {
        currentCat = name;
        if (rest) addWords(currentCat, rest.split(','));
        continue;
      }
    }

    if (currentCat) {
      addWords(currentCat, line.includes(',') ? line.split(',') : [line]);
    }
  }

  const sanitized = sanitizeCustomCategories(
    Array.from(grouped.values()).map((c) => ({ ...c, emoji: c.emoji ?? DEFAULT_EMOJI })),
  ).map((c) => ({ name: c.name, emoji: c.emoji, words: c.words }));

  return sanitized.length > 0 ? { app: 'imposter-party', version: 1, categories: sanitized } : null;
}

/** Unified text parser: tries JSON backup → CSV/TSV spreadsheet → human-friendly TXT outline. */
export function parseAnyTextImport(text: string): Backup | null {
  return parseBackup(text) ?? parseCsvCategories(text) ?? parseTxtCategories(text);
}
