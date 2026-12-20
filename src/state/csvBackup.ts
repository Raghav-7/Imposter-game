import { normalizeKey } from '../game/engine/text';
import { sanitizeCustomCategories, type CustomCategory } from './appData';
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

/** RFC-4180 CSV parser supporting quoted fields, escaped quotes, and CRLF/LF newlines. Rejects unclosed quotes. */
export function parseCsvRows(input: string): string[][] | null {
  if (input.length > MAX_CSV_CHARS) return null;
  const text = input.replace(/^\uFEFF/, '');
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
    } else if (ch === ',') {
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
 * Uses existing custom categories when present, or sample rows so anyone can start editing immediately.
 */
export function buildCsvTemplate(categories: Pick<CustomCategory, 'name' | 'emoji' | 'words'>[]): string {
  const lines = ['Category,Emoji,Word'];
  if (categories.length === 0) {
    lines.push('Office Jokes,💼,Coffee Machine');
    lines.push('Office Jokes,💼,Standup Meeting');
    lines.push('College Friends,🎓,Canteen Samosa');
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
 * Parses Excel-exported CSV (`Category,Emoji,Word` or `Category,Word`) into a `Backup`
 * so the existing `applyBackup` merge flow can import it safely offline.
 */
export function parseCsvCategories(text: string): Backup | null {
  const rows = parseCsvRows(text);
  if (!rows || rows.length < 2) return null;

  const header = rows[0]!.map((c) => normalizeKey(c));
  const catIdx = header.indexOf('category');
  const wordIdx = header.indexOf('word');
  const emojiIdx = header.indexOf('emoji');
  if (catIdx < 0 || wordIdx < 0) return null;

  const grouped = new Map<string, { name: string; emoji: string | null; words: string[] }>();
  for (const row of rows.slice(1)) {
    const rawName = (row[catIdx] ?? '').trim();
    const rawWord = (row[wordIdx] ?? '').trim();
    if (!rawName || !rawWord) continue;
    const rawEmoji = emojiIdx >= 0 ? (row[emojiIdx] ?? '').trim() : '';
    const key = normalizeKey(rawName);
    const cur = grouped.get(key);
    if (cur) {
      cur.words.push(rawWord);
      if (!cur.emoji && rawEmoji) cur.emoji = rawEmoji;
    } else {
      grouped.set(key, { name: rawName, emoji: rawEmoji || null, words: [rawWord] });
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
