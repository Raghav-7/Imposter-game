import * as XLSX from 'xlsx';

import { BUILT_IN_CATEGORIES, WORD_BANK } from '../../src/data/words';
import { DEFAULT_GAME_CONFIG, type GameConfig, type WordSource } from '../../src/game';
import { normalizeKey } from '../../src/game/engine/text';
import { enabledTopicIds } from '../../src/game/engine/words';
import { type Language, type TFunction, translate } from '../../src/localization';
import {
  configStore,
  createCustomCategory,
  customCategoriesStore,
  deleteCustomCategory,
  MAX_CUSTOM_CATEGORIES,
  MAX_CUSTOM_WORDS,
  recentWordsStore,
  rosterStore,
  sanitizeCustomCategories,
  setBuiltIns,
  updateGameConfig,
  wordBankStore,
} from '../../src/state/appData';
import { applyBackup, type Backup, buildBackup, parseBackup } from '../../src/state/backup';
import { buildCsvTemplate, parseCsvCategories } from '../../src/state/csvBackup';
import {
  buildExcelWorkbookBase64,
  buildTxtTemplate,
  decodeText,
  parseAnyTextImport,
  parseExcelWorkbook,
  parseWordFile,
} from '../../src/state/excelBackup';
import { __resetGameStoreForTests, getGameState, startNewGame } from '../../src/state/gameStore';
import { applyImport, MAX_CUSTOM_BYTES, planImport } from '../../src/state/importPlan';
import { settingsStore } from '../../src/state/settings';
import { collectRows, WordCollector } from '../../src/state/wordRows';
import { buildWordSource, exportableCategories } from '../../src/state/wordSource';
import { makePlayers } from '../helpers';

type Cell = string | number | boolean | Date | null;
type Sheets = Record<string, Cell[][] | XLSX.WorkSheet>;

const tFor =
  (lang: Language): TFunction =>
  (key, params) =>
    translate(lang, key, params);
const t = tFor('en');
const FOOD = WORD_BANK.food!;

/** The bytes of a workbook with these tabs. */
function workbook(sheets: Sheets, bookType: XLSX.BookType = 'xlsx'): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, Array.isArray(rows) ? XLSX.utils.aoa_to_sheet(rows) : rows, name);
  }
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer);
}

const utf8 = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));

/** { category: words } — the part most cases care about. */
const wordsOf = (b: Backup | null) => b && Object.fromEntries(b.categories.map((c) => [c.name, c.words]));
const fromSheets = (sheets: Sheets, filename = 'words.xlsx') => wordsOf(parseWordFile(workbook(sheets), filename));
const fromText = (text: string, filename = 'words.txt') => wordsOf(parseWordFile(utf8(text), filename));

const backupOf = (categories: Record<string, string[]>, extra: Partial<Backup> = {}): Backup => ({
  app: 'imposter-party',
  version: 1,
  categories: Object.entries(categories).map(([name, words]) => ({ name, emoji: '✨', words })),
  ...extra,
});

const many = (n: number, prefix = 'Word') => Array.from({ length: n }, (_, i) => `${prefix} ${i}`);
const currentSource = () => buildWordSource(t, customCategoriesStore.get(), wordBankStore.get());
const allWords = (source: WordSource) => source.categories.flatMap((c) => c.words.map((w) => w.word));
const ticked = () => enabledTopicIds(configStore.get(), currentSource().categories);
const idOf = (name: string) => customCategoriesStore.get().find((c) => c.name === name)!.id;
const savedWordCount = () => customCategoriesStore.get().reduce((n, c) => n + c.words.length, 0);

beforeEach(() => {
  customCategoriesStore.reset();
  wordBankStore.reset();
  configStore.reset();
  recentWordsStore.reset();
  rosterStore.reset();
  settingsStore.reset();
  __resetGameStoreForTests();
});

describe('Excel layouts', () => {
  const expected = { Snacks: ['Samosa', 'Vada'], Trips: ['Goa', 'Ooty'] };

  it('reads a category typed once with blanks below it, even across empty rows', () => {
    expect(
      fromSheets({
        Sheet1: [['Category', 'Word'], ['Snacks', 'Samosa'], ['', 'Vada'], [], ['Trips', 'Goa'], [null, 'Ooty']],
      }),
    ).toEqual(expected);
  });

  it('reads merged category cells', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Category', 'Word'],
      ['Snacks', 'Samosa'],
      [null, 'Vada'],
      ['Trips', 'Goa'],
      [null, 'Ooty'],
    ]);
    ws['!merges'] = [XLSX.utils.decode_range('A2:A3'), XLSX.utils.decode_range('A4:A5')];
    expect(fromSheets({ Sheet1: ws })).toEqual(expected);
  });

  it('skips a merged title and a note above the headings, with columns in any order', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['My party words'],
      ['Made by the office gang', '', '2026'],
      [],
      ['No.', 'WORDS', 'Topic *'],
      [1, 'Samosa', 'Snacks'],
      [2, 'Vada', 'Snacks'],
      [3, 'Goa', 'Trips'],
      [4, 'Ooty', 'Trips'],
    ]);
    ws['!merges'] = [XLSX.utils.decode_range('A1:C1')];
    expect(fromSheets({ Sheet1: ws })).toEqual(expected);
  });

  it('reads one column per category, with uneven lengths', () => {
    expect(
      fromSheets({
        Sheet1: [
          ['Snacks', 'Trips', 'Films'],
          ['Samosa', 'Goa', 'RRR'],
          ['Vada', 'Ooty', ''],
        ],
      }),
    ).toEqual({ ...expected, Films: ['RRR'] });
  });

  it('reads one column per category with one word each', () => {
    expect(
      fromSheets({
        Sheet1: [
          ['Snacks', 'Trips'],
          ['Samosa', 'Goa'],
        ],
      }),
    ).toEqual({ Snacks: ['Samosa'], Trips: ['Goa'] });
  });

  it('reads one column per category under a title row', () => {
    expect(
      fromSheets({
        Sheet1: [['My party words'], ['Snacks', 'Trips'], ['Samosa', 'Goa'], ['Vada', 'Ooty']],
      }),
    ).toEqual(expected);
  });

  it('names a category after its tab, and reads several kinds of tab together', () => {
    expect(
      fromSheets({
        Snacks: [['Samosa'], ['Vada']],
        Sheet2: [
          ['Category', 'Word'],
          ['Trips', 'Goa'],
          ['Trips', 'Ooty'],
        ],
        'How to Use': [['Ignore me']],
      }),
    ).toEqual(expected);
  });

  it('uses the tab name when there is a Word column with extras but no Category column', () => {
    expect(
      fromSheets({
        Snacks: [
          ['Word', 'Difficulty'],
          ['Samosa', 'easy'],
          ['Vada', 'hard'],
        ],
      }),
    ).toEqual({ Snacks: ['Samosa', 'Vada'] });
  });

  it('names a plain list on Sheet1 after the file', () => {
    const rows = [['Samosa'], ['Vada']];
    expect(fromSheets({ Sheet1: rows }, 'Office_snacks.xlsx')).toEqual({ 'Office snacks': ['Samosa', 'Vada'] });
    expect(fromSheets({ Sheet1: rows }, 'Book1.xlsx')).toEqual({ 'My words': ['Samosa', 'Vada'] });
    expect(fromSheets({ Sheet1: rows }, '')).toEqual({ 'My words': ['Samosa', 'Vada'] });
  });

  it('keeps numbers and dates as they look in Excel', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Category', 'Word'],
      ['Numbers', 1984],
      ['Numbers', 24.5],
      ['Numbers', '007'],
      [2012, 'Movie'],
    ]);
    ws['B6'] = { t: 'n', v: 45292, z: 'dd-mmm-yyyy' };
    ws['A6'] = { t: 's', v: 'Numbers' };
    ws['!ref'] = 'A1:B6';
    expect(fromSheets({ Sheet1: ws })).toEqual({ Numbers: ['1984', '24.5', '007', '01-Jan-2024'], '2012': ['Movie'] });
  });

  it('keeps words that start with #', () => {
    expect(
      fromSheets({
        Sheet1: [
          ['Category', 'Word'],
          ['Tags', '#MeToo'],
          ['', '# 1 Fan'],
          ['#Trends', '#OOTD'],
        ],
      }),
    ).toEqual({ Tags: ['#MeToo', '# 1 Fan'], '#Trends': ['#OOTD'] });
    expect(fromSheets({ Tags: [['#MeToo'], ['#OOTD']] })).toEqual({ Tags: ['#MeToo', '#OOTD'] });
  });

  it('reads .xls and files without an extension', () => {
    const rows = {
      Sheet1: [
        ['Category', 'Word'],
        ['சினிமா', 'விக்ரம்'],
        ['Trips', 'Goa'],
      ],
    };
    const words = { சினிமா: ['விக்ரம்'], Trips: ['Goa'] };
    expect(wordsOf(parseWordFile(workbook(rows, 'biff8'), 'old.xls'))).toEqual(words);
    expect(wordsOf(parseWordFile(workbook(rows, 'biff8'), 'document'))).toEqual(words);
    expect(wordsOf(parseWordFile(workbook(rows), 'msf 1000'))).toEqual(words);
    expect(wordsOf(parseWordFile(utf8('Category,Word\nTrips,Goa'), 'primary 42'))).toEqual({ Trips: ['Goa'] });
  });

  it('keeps extras on a word that is also a JavaScript property name', () => {
    const backup = parseWordFile(
      workbook({
        Sheet1: [
          ['Category', 'Word', 'Difficulty'],
          ['Coding', 'Constructor', 'hard'],
          ['Coding', 'Compiler', 'easy'],
        ],
      }),
      'words.xlsx',
    )!;
    const details = Object.entries(backup.categories[0]!.details ?? {});
    expect(Object.fromEntries(details)).toEqual({
      constructor: { difficulty: 'hard' },
      compiler: { difficulty: 'easy' },
    });
  });

  it('reads a very long sheet without throwing', () => {
    // The rows of a sheet as parseExcelWorkbook hands them over; writing the file itself takes too long here.
    const out = new WordCollector();
    expect(() =>
      collectRows(
        many(130_000).map((w) => [w]),
        out,
        'Long',
      ),
    ).not.toThrow();
    const backup = out.toBackup();
    expect(backup?.categories[0]?.words).toHaveLength(MAX_CUSTOM_WORDS);
    expect(backup?.notes?.overLimit).toBe(130_000 - MAX_CUSTOM_WORDS);
  });
});

describe('TXT and CSV', () => {
  const tricky = [
    'Mission: Impossible',
    'Hello:',
    'Lights, Camera, Action',
    'The "Real" Deal',
    '"Quoted"',
    'Say "a, b"',
    '[Brackets]',
    'Rock [live]',
    '#MeToo',
    '# 1 Fan',
    '- Dash',
    '=SUM',
    '-5',
    '@home',
    'Semi; colon',
    '24',
    'दोसा',
    '👍',
  ];

  it('round-trips awkward words through TXT', () => {
    const txt = buildTxtTemplate([{ name: 'Odd: ones, all', emoji: '🎬', words: tricky }]);
    expect(parseWordFile(utf8(txt), 'x.txt')?.categories).toEqual([
      { name: 'Odd: ones, all', emoji: '🎬', words: tricky },
    ]);
  });

  it('round-trips a word with both a colon and a comma through TXT', () => {
    const words = ['Dune', 'Me: Myself, I', 'Heat'];
    expect(fromText(buildTxtTemplate([{ name: 'Films', emoji: '🎬', words }]))).toEqual({ Films: words });
  });

  it('round-trips awkward words through CSV', () => {
    const csv = buildCsvTemplate([{ name: '#Odd, "ones"', emoji: '🎬', words: tricky }]);
    expect(parseCsvCategories(csv)?.categories).toEqual([{ name: '#Odd, "ones"', emoji: '🎬', words: tricky }]);
    expect(parseWordFile(utf8(csv), 'x.csv')).toEqual(parseCsvCategories(csv));
  });

  it('reads UTF-16 files in both byte orders', () => {
    const text = '\uFEFFCategory\tWord\r\nसिनेमा\t🎬 शोले\r\nTrips\tGoa\r\n';
    const little = new Uint8Array(Buffer.from(text, 'utf16le'));
    const big = new Uint8Array(Buffer.from(text, 'utf16le').swap16());
    const expected = { सिनेमा: ['🎬 शोले'], Trips: ['Goa'] };
    expect(wordsOf(parseWordFile(little, 'unicode.txt'))).toEqual(expected);
    expect(wordsOf(parseWordFile(big, 'unicode.txt'))).toEqual(expected);
  });

  it('reads Windows-1252 bytes', () => {
    const bytes = new Uint8Array(
      Buffer.from('Category,Word\r\nCaf\xe9,Cr\xe8me br\xfbl\xe9e\r\nCaf\xe9,Don\x92t', 'latin1'),
    );
    expect(wordsOf(parseWordFile(bytes, 'old.csv'))).toEqual({ Café: ['Crème brûlée', 'Don’t'] });
  });

  it('decodes every Windows-1252 letter', () => {
    const bytes = new Uint8Array([0x8a, 0x9a, 0x8e, 0x9e, 0x8c, 0x9c, 0x9f, 0x82, 0x84, 0x83]);
    expect(decodeText(bytes)).toBe('ŠšŽžŒœŸ‚„ƒ');
  });

  it('reads semicolon and tab files, keeping commas inside words', () => {
    const expected = { Films: ['Me, Myself', 'Dune'], Trips: ['Goa'] };
    expect(fromText('Category;Word\nFilms;Me, Myself\nFilms;Dune\nTrips;Goa', 'eu.csv')).toEqual(expected);
    expect(fromText('Category\tWord\nFilms\tMe, Myself\n\tDune\nTrips\tGoa', 'x.tsv')).toEqual(expected);
  });

  it('finds the separator when a title line comes first', () => {
    expect(fromText('My words\nCategory;Word\nTrips;Goa\nTrips;Ooty', 'eu.csv')).toEqual({ Trips: ['Goa', 'Ooty'] });
  });

  it('reads "Name: a, b" lines', () => {
    expect(fromText('Snacks: Samosa, "Idli, soft"\nTrips: Goa\nOoty\nFilms:\nDune\n- Heat')).toEqual({
      Snacks: ['Samosa', 'Idli, soft'],
      Trips: ['Goa', 'Ooty'],
      Films: ['Dune', 'Heat'],
    });
  });

  it('reads a category line with no space after the colon', () => {
    expect(fromText('Food:Dosa, Idli\nPets:Dog, Cat')).toEqual({ Food: ['Dosa', 'Idli'], Pets: ['Dog', 'Cat'] });
  });

  it('reads several words per line in a plain list', () => {
    expect(fromText('Dosa, Idli\nVada, Poori', 'Snacks.txt')).toEqual({ Snacks: ['Dosa', 'Idli', 'Vada', 'Poori'] });
  });

  it('reads a plain list, one word per line', () => {
    expect(fromText('Dune\nHeat\nJaws', 'Films.txt')).toEqual({ Films: ['Dune', 'Heat', 'Jaws'] });
  });

  it.each([
    ['a colon', 'Dune\nMission: Impossible\nHeat'],
    ['a leading #', 'Dune\n#Alive\nHeat'],
  ])('does not lose the words above one with %s in a plain list', (_name, text) => {
    const words = Object.values(fromText(text, 'Films.txt') ?? {}).flat();
    expect(words).toEqual(expect.arrayContaining(['Dune', 'Heat']));
  });

  it('reads a CSV with one column per category when a word has a colon', () => {
    expect(fromText('Films,Snacks\nMission: Impossible,Samosa\nDune,Vada', 'x.csv')).toEqual({
      Films: ['Mission: Impossible', 'Dune'],
      Snacks: ['Samosa', 'Vada'],
    });
  });
});

describe('the built-in bank as a spreadsheet', () => {
  it.each(['en', 'hi'] as const)('survives export and import unchanged (%s)', (lang) => {
    const source = buildWordSource(tFor(lang), []);
    expect(source.categories).toHaveLength(28);
    expect(allWords(source)).toHaveLength(1978);

    const backup = parseExcelWorkbook(buildExcelWorkbookBase64(exportableCategories(source, [])))!;
    expect(backup.notes).toBeUndefined();
    expect(backup.categories.map((c) => [c.name, c.emoji])).toEqual(
      source.categories.map((c, i) => [c.name, BUILT_IN_CATEGORIES[i]!.emoji]),
    );
    expect(applyImport(backup, 'replace')).toBe(28);
    const shape = (s: WordSource) =>
      s.categories.map((c) => ({
        name: c.name,
        words: c.words.map((w) => ({ word: w.word, difficulty: w.difficulty, related: w.related })),
      }));
    const after = currentSource();
    expect(after.categories.every((c) => c.custom)).toBe(true);
    expect(ticked()).toHaveLength(28);
    expect(shape(after)).toEqual(shape(source));
  });

  it('exports own words along with the built-in ones', () => {
    applyImport(
      parseAnyTextImport('Category,Word,Emoji,Difficulty,Similar\nFood,Zzz Roll,,,\nOffice,Printer,💼,hard,Scanner')!,
      'add',
    );
    const source = currentSource();
    const backup = parseExcelWorkbook(
      buildExcelWorkbookBase64(exportableCategories(source, customCategoriesStore.get())),
    )!;
    const food = backup.categories.find((c) => c.name === 'Food')!;
    expect(food.words).toContain('Zzz Roll');
    expect(food.details?.['zzz roll']).toBeUndefined();
    expect(backup.categories.find((c) => c.name === 'Office')).toEqual({
      name: 'Office',
      emoji: '💼',
      words: ['Printer'],
      details: { printer: { difficulty: 'hard', related: ['Scanner'] } },
    });
  });
});

describe('applyImport: add', () => {
  it.each(['food', 'FOOD ', 'खाना'])('puts "%s" into the built-in Food topic', (name) => {
    applyImport(backupOf({ [name]: ['Zzz Roll', FOOD[0]!.word] }), 'add');
    const source = currentSource();
    expect(source.categories).toHaveLength(28);
    const food = source.categories.find((c) => c.id === 'food')!;
    expect(food.words).toHaveLength(FOOD.length + 1);
    expect(food.words.at(-1)?.word).toBe('Zzz Roll');
  });

  it('ticks new topics and leaves unticked ones alone', () => {
    const old = createCustomCategory('Old list', ['One', 'Two']);
    updateGameConfig({ excludedCategories: ['animals', 'food', old.id] });
    applyImport(backupOf({ Office: ['Printer'] }), 'add');
    const on = ticked();
    expect(on).toContain(idOf('Office'));
    expect(on).not.toContain('animals');
    expect(on).not.toContain('food');
    expect(on).not.toContain(old.id);
    expect(on).toHaveLength(27);

    applyImport(backupOf({ Food: ['Zzz Roll'] }), 'add');
    expect(ticked()).toContain('food');
    expect(ticked()).not.toContain('animals');
  });

  it('keeps a single chosen topic, plus the new one', () => {
    updateGameConfig({ categoryId: 'cricket' });
    applyImport(backupOf({ Office: ['Printer'] }), 'add');
    expect(ticked()).toEqual(['cricket', idOf('Office')]);
  });

  it('changes nothing the second time', () => {
    const backup = parseAnyTextImport(
      'Category,Word,Difficulty\nFood,Zzz Roll,hard\nOffice,Printer,\nOffice,Desk,easy',
    )!;
    const snapshot = () => ({
      categories: customCategoriesStore.get().map(({ updatedAt: _t, ...c }) => c),
      config: configStore.get(),
      bank: wordBankStore.get(),
    });
    applyImport(backup, 'add');
    const first = snapshot();
    applyImport(backup, 'add');
    expect(snapshot()).toEqual(first);
  });

  it('accepts the word "Constructor" next to a word with extras', () => {
    const backup = parseAnyTextImport('Category,Word,Difficulty\nCoding,Compiler,hard\nCoding,Constructor,')!;
    expect(() => applyImport(backup, 'add')).not.toThrow();
    expect(customCategoriesStore.get()[0]?.words).toEqual(['Compiler', 'Constructor']);
  });
});

describe('applyImport: replace', () => {
  const file = { Food: ['Zzz Roll', 'Yyy Curry', 'Xxx Soup'], Office: ['Printer', 'Desk'], Solo: ['Only', 'Pair'] };
  const own = new Set(Object.values(file).flat());

  it('leaves only the words from the file', () => {
    createCustomCategory('Old list', ['One', 'Two']);
    updateGameConfig({ categoryId: 'animals', excludedCategories: ['food'], customInRandom: false });
    expect(applyImport(backupOf(file), 'replace')).toBe(3);
    expect(new Set(allWords(currentSource()))).toEqual(own);
    expect(ticked()).toHaveLength(3);
  });

  it.each<[string, Partial<GameConfig>]>([
    ['classic', { mode: 'classic' }],
    ['undercover', { mode: 'undercover' }],
    ['undercover with an Imposter', { mode: 'undercover', undercoverWithImposter: true }],
    ['lost', { mode: 'lost' }],
    ['chaos', { mode: 'chaos' }],
  ])('only ever deals words from the file: %s', (_name, patch) => {
    applyImport(backupOf(file), 'replace');
    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) {
      const categoryId = i % 2 ? 'mixed' : 'random';
      const config: GameConfig = { ...DEFAULT_GAME_CONFIG, ...configStore.get(), ...patch, categoryId };
      expect(startNewGame(makePlayers(6), config, currentSource())).toEqual({ ok: true });
      const { word, altWord, guessChoices } = getGameState().round!.setup;
      seen.add(word.word);
      for (const w of [word.word, ...(altWord === null ? [] : [altWord]), ...guessChoices]) expect(own).toContain(w);
    }
    expect(seen).toEqual(own);
  });

  it('brings the built-in words back when switched on, keeping own ones', () => {
    applyImport(backupOf(file), 'replace');
    setBuiltIns(true);
    const source = currentSource();
    expect(source.categories).toHaveLength(30);
    expect(allWords(source)).toHaveLength(1978 + own.size);
    expect(ticked()).toHaveLength(30);
  });

  it('goes back to the built-in words when the last own category is deleted', () => {
    applyImport(backupOf(file), 'replace');
    for (const c of customCategoriesStore.get()) deleteCustomCategory(c.id);
    expect(wordBankStore.get().builtIns).toBe(true);
    expect(allWords(currentSource())).toHaveLength(1978);
    expect(ticked()).toHaveLength(28);
    expect(startNewGame(makePlayers(4), configStore.get(), currentSource())).toEqual({ ok: true });
  });

  it('keeps the current words when the file has none', () => {
    createCustomCategory('Old list', ['One', 'Two']);
    expect(applyImport(backupOf({ Empty: [' ', ''] }), 'replace')).toBe(0);
    expect(savedWordCount()).toBe(2);
    expect(wordBankStore.get().builtIns).toBe(true);
  });
});

describe('limits', () => {
  /** Plans and applies the import, and checks that nothing goes missing without being reported. */
  function expectAccounted(backup: Backup, uniqueInFile: number) {
    const { leftOut } = planImport(backup, customCategoriesStore.get(), 'replace');
    applyImport(backup, 'replace');
    expect({ saved: savedWordCount(), leftOut }).toEqual({
      saved: savedWordCount(),
      leftOut: uniqueInFile - savedWordCount(),
    });
    return leftOut;
  }

  it('reports words over 1,000 in a category', () => {
    const rows = [['Category', 'Word'], ...many(1010).flatMap((w) => [['Big', w]]), ['Big', 'word 3']];
    expect(expectAccounted(parseWordFile(workbook({ Sheet1: rows }), 'x.xlsx')!, 1010)).toBe(10);
  });

  it('reports words that no longer fit in an existing category', () => {
    applyImport(backupOf({ Big: many(995) }), 'add');
    const backup = backupOf({ big: many(1000) });
    expect(planImport(backup, customCategoriesStore.get(), 'add').leftOut).toBe(0);
    const other = backupOf({ big: many(8, 'Other') });
    expect(planImport(other, customCategoriesStore.get(), 'add').leftOut).toBe(3);
    applyImport(other, 'add');
    expect(savedWordCount()).toBe(MAX_CUSTOM_WORDS);
  });

  it('reports categories over 100', () => {
    const csv = ['Category,Word', ...many(103, 'Topic').flatMap((c) => [`${c},One`, `${c},Two`])].join('\n');
    expect(expectAccounted(parseAnyTextImport(csv)!, 206)).toBe(6);
    expect(customCategoriesStore.get()).toHaveLength(MAX_CUSTOM_CATEGORIES);
  });

  it('counts a repeated word once in the categories over 100', () => {
    const csv = ['Category,Word', ...many(101, 'Topic').flatMap((c) => [`${c},One`, `${c},one`])].join('\n');
    expect(expectAccounted(parseAnyTextImport(csv)!, 101)).toBe(1);
  });

  it('reports what a JSON backup over the limits loses', () => {
    const text = JSON.stringify(backupOf({ Big: many(1005) }));
    expect(expectAccounted(parseAnyTextImport(text)!, 1005)).toBe(5);
  });

  const heavy = (words: number) =>
    Object.fromEntries(many(60, 'Topic').map((c) => [c, Array.from({ length: words }, (_, i) => 'த'.repeat(36) + i)]));
  const storedBytes = () => Buffer.byteLength(JSON.stringify(customCategoriesStore.get()), 'utf8');

  it('stops at the byte cap and reports the rest', () => {
    expect(expectAccounted(backupOf(heavy(400)), 24_000)).toBeGreaterThan(0);
    expect(storedBytes()).toBeLessThanOrEqual(MAX_CUSTOM_BYTES);
    expect(storedBytes()).toBeGreaterThan(MAX_CUSTOM_BYTES * 0.95);
  });

  it('stays under the byte cap when an import only adds similar words to existing ones', () => {
    const categories = heavy(40);
    applyImport(backupOf(categories), 'add');
    const backup = backupOf(categories);
    for (const c of backup.categories) {
      c.details = Object.fromEntries(c.words.map((w) => [normalizeKey(w), { related: many(10, 'ம'.repeat(30)) }]));
    }
    applyImport(backup, 'add');
    expect(storedBytes()).toBeLessThanOrEqual(MAX_CUSTOM_BYTES);
  });

  it('saves nothing that would be dropped when the app is opened again', () => {
    applyImport(backupOf({ ...heavy(10), Food: ['Zzz Roll'], ['N'.repeat(30)]: ['W'.repeat(60)] }), 'add');
    const saved = customCategoriesStore.get();
    expect(sanitizeCustomCategories(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
});

describe('JSON backup', () => {
  it('round-trips categories with extras, players and the built-in switch', () => {
    applyImport(
      parseAnyTextImport('Category,Word,Difficulty,Similar\nOffice,Printer,hard,"Scanner, Fax"\nFood,Zzz,,')!,
      'replace',
    );
    rosterStore.set(makePlayers(3));
    const backup = buildBackup({ players: true, settings: true });
    const text = JSON.stringify(backup, null, 2);
    expect(parseWordFile(utf8(text), 'backup.json')).toEqual(backup);
    expect(parseBackup(`Here you go: ${text} enjoy!`)).toEqual(backup);

    customCategoriesStore.reset();
    wordBankStore.reset();
    rosterStore.reset();
    expect(applyBackup(parseBackup(text)!, { players: true, settings: true })).toEqual({ categories: 2, players: 3 });
    expect(buildBackup({ players: true, settings: true })).toEqual(backup);
    expect(new Set(allWords(currentSource()))).toEqual(new Set(['Printer', 'Zzz']));
  });
});

describe('garbage files', () => {
  const zip = workbook({
    Sheet1: [
      ['Category', 'Word'],
      ['A', 'B'],
    ],
  });
  const xls = workbook(
    {
      Sheet1: [
        ['Category', 'Word'],
        ['A', 'B'],
      ],
    },
    'biff8',
  );
  const bytes = (...b: number[]) => new Uint8Array(b);

  it.each<[string, Uint8Array]>([
    ['an empty file', bytes()],
    ['only a BOM', bytes(0xef, 0xbb, 0xbf)],
    ['blank lines', utf8('\r\n \n\t\n')],
    ['a PNG', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52)],
    ['a zip header and noise', bytes(0x50, 0x4b, 3, 4, 9, 9, 9, 9)],
    ['half an .xlsx', zip.slice(0, zip.length / 2)],
    ['a third of an .xls', xls.slice(0, xls.length / 3)],
    ['an empty workbook', workbook({ Sheet1: [] })],
    ['headings only', workbook({ Sheet1: [['Category', 'Word']] })],
    ['another app’s JSON', utf8('{"name": "x", "words": ["a", "b"]}')],
    ['a JSON list', utf8('[{"id": 1, "x": "a"}, {"id": 2, "x": "b"}]')],
    ['broken JSON', utf8('{"app": "imposter-party", "version": 1, "categories": [}')],
    ['a PDF', utf8('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\ntrailer\n%%EOF')],
    ['a web page', utf8('<!DOCTYPE html>\n<html>\n<body>\n<p>Sign in</p>\n</body>\n</html>')],
  ])('gives null for %s', (_name, data) => {
    expect(parseWordFile(data, 'file')).toBeNull();
  });

  it('never throws on random or damaged bytes', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
    for (let i = 0; i < 150; i++) {
      const noise = Uint8Array.from({ length: 200 }, () => next() & 0xff);
      const damaged = (i % 2 ? zip : xls).slice();
      for (let k = 0; k < 20; k++) damaged[8 + (next() % (damaged.length - 8))] = next() & 0xff;
      for (const data of [noise, damaged]) expect(() => parseWordFile(data, 'file')).not.toThrow();
    }
  });
});
