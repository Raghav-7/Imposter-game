import * as XLSX from 'xlsx';

import {
  buildExcelWorkbookBase64,
  buildTxtTemplate,
  parseAnyTextImport,
  parseExcelWorkbook,
  parseTxtCategories,
} from '../../src/state/excelBackup';

describe('Real Excel (.xlsx) and TXT template export & import', () => {
  it('round-trips a real .xlsx workbook with Words + How to Use tabs', () => {
    const base64 = buildExcelWorkbookBase64([
      { name: 'Office Jokes', emoji: '💼', words: ['Coffee Machine', 'Standup'] },
      { name: 'தமிழ்', emoji: '🎬', words: ['விக்ரம்', 'ஜெயிலர்'] },
    ]);
    const parsed = parseExcelWorkbook(base64, 'base64');
    expect(parsed).not.toBeNull();
    expect(parsed!.categories).toEqual([
      { name: 'Office Jokes', emoji: '💼', words: ['Coffee Machine', 'Standup'] },
      { name: 'தமிழ்', emoji: '🎬', words: ['விக்ரம்', 'ஜெயிலர்'] },
    ]);
  });

  it('builds a sample .xlsx template that parses cleanly and ignores the How to Use tab', () => {
    const base64 = buildExcelWorkbookBase64([]);
    const parsed = parseExcelWorkbook(base64, 'base64');
    expect(parsed).not.toBeNull();
    expect(parsed!.categories.length).toBeGreaterThanOrEqual(3);
    expect(parsed!.categories.some((c) => c.name === 'How to Use')).toBe(false);
  });

  it('smartly splits multi-sheet Excel workbooks where each tab name is a category', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Goa'], ['Ooty'], ['Manali']]), 'Trips');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Word'], ['Biryani'], ['Dosa']]), 'Food');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ignore this note']]), 'Instructions');
    const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
    const parsed = parseExcelWorkbook(b64, 'base64');
    expect(parsed?.categories).toEqual([
      { name: 'Trips', emoji: '✨', words: ['Goa', 'Ooty', 'Manali'] },
      { name: 'Food', emoji: '✨', words: ['Biryani', 'Dosa'] },
    ]);
  });

  it('smartly splits human-friendly TXT templates and colon/bracket outlines', () => {
    const txt = buildTxtTemplate([]);
    const parsedTemplate = parseTxtCategories(txt);
    expect(parsedTemplate).not.toBeNull();
    expect(parsedTemplate!.categories.length).toBe(3);

    const custom = [
      '# Movies',
      'Inception',
      'Interstellar',
      '',
      'Snacks: Samosa, Pani Puri, Vada',
      '',
      '[Sports]',
      '- Cricket',
      '- Football',
    ].join('\n');
    const parsedCustom = parseAnyTextImport(custom);
    expect(parsedCustom?.categories).toEqual([
      { name: 'Movies', emoji: '✨', words: ['Inception', 'Interstellar'] },
      { name: 'Snacks', emoji: '✨', words: ['Samosa', 'Pani Puri', 'Vada'] },
      { name: 'Sports', emoji: '✨', words: ['Cricket', 'Football'] },
    ]);
  });
});
