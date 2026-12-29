import * as XLSX from 'xlsx';

import { normalizeKey } from '../game/engine/text';
import { type CustomCategory, detailOf } from './appData';
import { parseBackup, type Backup } from './backup';
import { parseCsvCategories } from './csvBackup';
import { collectRows, FALLBACK_CATEGORY, hasWordHeader, listNameFromFile, splitWords, WordCollector } from './wordRows';

const GUIDE_SHEET_NAMES = new Set(['how to use', 'instructions', 'guide', 'help', 'readme', 'notes']);

type ExportCategory = Pick<CustomCategory, 'name' | 'emoji' | 'words' | 'details'>;

const SAMPLES: ExportCategory[] = [
  { name: 'Office Jokes', emoji: '💼', words: ['Coffee Machine', 'Standup Meeting', 'Reply All Email'] },
  { name: 'College Friends', emoji: '🎓', words: ['Canteen Samosa', 'Last Bench'] },
  { name: 'Family Trips', emoji: '🏖️', words: ['Roadside Tea', 'Extra Suitcase'] },
];

/**
 * Generates a real `.xlsx` Excel workbook (returned as base64) with 2 user-friendly tabs:
 *  - `Words`: sample rows (or the user's existing custom categories) ready to edit
 *  - `How to Use`: plain-English guide for non-technical users
 */
export function buildExcelWorkbookBase64(categories: readonly ExportCategory[]): string {
  const rows: string[][] = [
    ['Category', 'Word', 'Emoji (Optional)', 'Difficulty (Optional)', 'Similar Words (Optional)'],
  ];
  for (const cat of categories.length > 0 ? categories : SAMPLES) {
    for (const word of cat.words) {
      const detail = detailOf(cat.details, normalizeKey(word));
      rows.push([
        cat.name,
        word,
        cat.emoji,
        detail?.difficulty ?? '',
        (detail?.related ?? []).map((r) => (/[,;|"]/.test(r) ? `"${r.replace(/"/g, '""')}"` : r)).join(', '),
      ]);
    }
  }

  const wordsSheet = XLSX.utils.aoa_to_sheet(rows);
  wordsSheet['!cols'] = [{ wch: 24 }, { wch: 28 }, { wch: 18 }, { wch: 20 }, { wch: 36 }];

  const guideRows = [
    ['How to Edit Your Imposter Party Words'],
    [''],
    ['1. Open the "Words" tab at the bottom.'],
    ['2. Add or edit words under any Category name.'],
    ['3. Want a brand new category? Just type a new Category name in Column A!'],
    ['4. You can also add a whole new tab (sheet) named after your category and list one word per row.'],
    ['5. You can type the Category once and leave the cells below it blank.'],
    ['6. Emoji, Difficulty (easy, medium or hard) and Similar Words are optional — leave them blank if you like.'],
    ['7. Delete the sample rows you do not want.'],
    ['8. Save the file, then open Imposter Party → Categories → Upload Excel / TXT.'],
    ['9. Choose "Add" to keep your current words, or "Replace all" to play with only the words in this file.'],
    [''],
    ['Tip: A category with the same name as one in the game (such as Food) adds your words to it.'],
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
export function buildTxtTemplate(categories: readonly ExportCategory[]): string {
  const lines = [
    '# Imposter Party Word List',
    '# Put each category in [Square Brackets]. An emoji after it is optional.',
    '# Then write one word per line. Put "quotes" around a word that has a comma in it.',
    '',
  ];
  for (const cat of categories.length > 0 ? categories : SAMPLES) {
    lines.push(`[${cat.name.replace(/\[/g, '(').replace(/\]/g, ')')}] ${cat.emoji}`);
    for (const w of cat.words) lines.push(/[",[\]]|^#|^[-*•]\s/.test(w) ? `"${w.replace(/"/g, '""')}"` : w);
    lines.push('');
  }
  return lines.join('\r\n');
}

/**
 * Reads a real `.xlsx` / `.xls` workbook. Every tab is read (see collectRows for the layouts);
 * a tab holding a plain list becomes a category named after the tab.
 */
export function parseExcelWorkbook(
  data: string | Uint8Array,
  inputType: 'base64' | 'array' = 'base64',
  filename = '',
): Backup | null {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(data, { type: inputType });
  } catch {
    return null;
  }
  const out = new WordCollector();
  for (const sheetName of wb.SheetNames) {
    const tab = sheetName.trim();
    const ws = wb.Sheets[sheetName];
    if (!ws || GUIDE_SHEET_NAMES.has(normalizeKey(tab))) continue;
    // raw: false gives the text as shown in Excel, so 1984 stays "1984" and dates stay readable.
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: false });
    const unnamed = !tab || /^(sheet|words)\s*\d*$/i.test(tab);
    collectRows(
      rows.map((r) => (Array.isArray(r) ? Array.from(r, (c) => String(c ?? '')) : [])),
      out,
      unnamed ? listNameFromFile(filename) : tab,
    );
  }
  return out.toBackup();
}

const BRACKET = /^\[([^\]]+)\]\s*(\S*)$/;
const COLON = /^([^:,;\t"]{1,40}):\s*(.*)$/;

const textLines = (input: string) =>
  input
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

const isNote = (line: string) => /^#+(\s|$)/.test(line);

/**
 * Which markers this file uses for its categories. "Mission: Impossible" in a list of films is a
 * word, and so is "#Alive", so a marker only counts when the file clearly uses it that way.
 */
function outlineStyle(lines: readonly string[]) {
  const bracket = lines.some((l) => BRACKET.test(l));
  const content = lines.filter((l) => !isNote(l));
  const colons = content.map((l) => l.match(COLON)).filter((m) => m !== null);
  const listsWords = (m: RegExpMatchArray) => !m[2] || splitWords(m[2]).length > 1;
  const colon = !bracket && colons.length > 0 && (colons.some(listsWords) || colons.length === content.length);
  const hash = !bracket && (lines[0] ?? '').startsWith('#');
  return { bracket, colon, hash, listsWords };
}

/**
 * Reads human-friendly `.txt` files:
 *  - `[Category]` (optionally followed by an emoji), then one word per line or comma-separated words
 *  - `Category:` or `Category: word1, word2`
 *  - `# Category` followed by words
 * Words above the first category go into `listName`, if given.
 * In a file that uses [brackets], a colon with a single word after it is part of that word
 * ("Mission: Impossible").
 */
export function parseTxtCategories(input: string, listName: string | null = null): Backup | null {
  const lines = textLines(input);
  const style = outlineStyle(lines);
  const out = new WordCollector();
  let current = listName;
  const add = (line: string, emoji = '') => {
    if (current === null) return;
    for (const w of splitWords(line.replace(/^[-*•]\s+/, ''))) out.add(current, w, { emoji });
  };
  let emoji = '';

  for (const line of lines) {
    const bracket = line.match(BRACKET);
    if (bracket) {
      current = bracket[1]!.trim();
      emoji = bracket[2] ?? '';
      continue;
    }
    if (/^#+\s/.test(line) || (style.hash && line.startsWith('#'))) {
      const rest = line.replace(/^#+\s*/, '').trim();
      const guidance = /^(imposter party|put each|then write|tip:|note:|example)/i.test(rest);
      if (rest && !guidance && rest.length <= 36 && !/[.!?]/.test(rest)) {
        current = rest;
        emoji = '';
      }
      continue;
    }
    const colon = line.match(COLON);
    if (colon && (style.colon || (style.bracket && !!colon[2] && style.listsWords(colon)))) {
      current = colon[1]!.replace(/^[-*•]\s+/, '').trim();
      emoji = '';
      if (colon[2]) add(colon[2]);
      continue;
    }
    add(line, emoji);
  }
  return out.toBackup();
}

/** Reads any text file: JSON backup, spreadsheet text (CSV / TSV), TXT outline, or a plain list of words. */
export function parseAnyTextImport(text: string, filename = ''): Backup | null {
  if (text.includes('\u0000')) return null;
  const backup = parseBackup(text);
  if (backup) return backup;
  const lines = textLines(text);
  if (lines.length === 0 || isOtherFormat(lines)) return null;
  const content = lines.filter((l) => !isNote(l));
  const spreadsheet = content
    .slice(0, 10)
    .some((l) => hasWordHeader(l.split(/[,;\t]/).map((c) => c.replace(/"/g, ''))));
  const style = outlineStyle(lines);
  const outline = style.bracket || style.colon;
  // In a .txt file, "Dosa, Idli" on one line is two words rather than two columns.
  const wordLines = /\.txt$/i.test(filename) && !content.some((l) => /[\t;]/.test(l));
  if (spreadsheet || (!outline && !wordLines) || /\.(csv|tsv)$/i.test(filename)) {
    const csv = parseCsvCategories(text);
    if (csv || spreadsheet) return csv;
  }
  return parseTxtCategories(text, filename ? listNameFromFile(filename) : null);
}

/** Web pages, PDFs and other programs' data are not word lists. */
function isOtherFormat(lines: readonly string[]): boolean {
  const first = lines[0]!;
  if (/^(%PDF|<!doctype|<html|<\?xml|\{\\rtf)/i.test(first)) return true;
  return (/^\{/.test(first) && /\}$/.test(lines.at(-1)!)) || /^\[\s*(\{|"|$)/.test(first);
}

/** Text from a file's bytes: UTF-8, UTF-16 (Excel "Unicode Text"), or the older Windows encoding. */
export function decodeText(bytes: Uint8Array): string {
  const chars: string[] = [];
  const push = (code: number) => chars.push(String.fromCodePoint(code));
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    const little = bytes[0] === 0xff;
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      chars.push(String.fromCharCode(little ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!));
    }
    return chars.join('');
  }
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b < 0x80) {
      push(b);
      continue;
    }
    const extra = b >= 0xf0 && b < 0xf5 ? 3 : b >= 0xe0 && b < 0xf0 ? 2 : b >= 0xc2 && b < 0xe0 ? 1 : 0;
    let code = b & (0x3f >> extra);
    let valid = extra > 0;
    for (let k = 1; valid && k <= extra; k++) {
      const next = bytes[i + k];
      if (next === undefined || (next & 0xc0) !== 0x80) valid = false;
      else code = (code << 6) | (next & 0x3f);
    }
    // Not UTF-8: Excel's plain "CSV" uses the Windows encoding.
    if (!valid || code > 0x10ffff) return Array.from(bytes, windowsChar).join('');
    push(code);
    i += extra;
  }
  return chars.join('');
}

/** Windows-1252 characters 0x80 to 0x9f; the rest match Unicode. */
const WINDOWS_CHARS = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const windowsChar = (b: number) => (b >= 0x80 && b < 0xa0 ? WINDOWS_CHARS[b - 0x80]! : String.fromCharCode(b));

/** Reads any supported file from its bytes. Goes by content, because phones often drop the file extension. */
export function parseWordFile(bytes: Uint8Array, filename: string): Backup | null {
  const isXlsx = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isXls = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (isXlsx || isXls) return parseExcelWorkbook(bytes, 'array', filename);
  return parseAnyTextImport(decodeText(bytes), filename || FALLBACK_CATEGORY);
}
