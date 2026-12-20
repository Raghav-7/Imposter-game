import { customCategoriesStore } from '../../src/state/appData';
import { applyBackup, parseBackup } from '../../src/state/backup';
import { buildCsvTemplate, parseCsvCategories } from '../../src/state/csvBackup';

describe('Excel CSV template export & import', () => {
  beforeEach(() => {
    customCategoriesStore.set([]);
  });

  it('builds a sample UTF-8 BOM CSV template when no custom categories exist', () => {
    const csv = buildCsvTemplate([]);
    expect(csv.startsWith('\uFEFFCategory,Emoji,Word')).toBe(true);
    const parsed = parseCsvCategories(csv);
    expect(parsed).not.toBeNull();
    expect(parsed!.categories.length).toBeGreaterThanOrEqual(2);
    expect(parsed!.categories.some((c) => c.name === 'Office Jokes')).toBe(true);
  });

  it('round-trips categories with commas, quotes, emoji and Unicode words', () => {
    const csv = buildCsvTemplate([
      {
        name: 'Food, Drinks',
        emoji: '🍛',
        words: ['Filter Coffee', 'Idli "Soft"', 'Masala Dosa'],
      },
      {
        name: 'தமிழ்',
        emoji: '🎬',
        words: ['விக்ரம்', 'ஜெயிலர்'],
      },
    ]);
    const parsed = parseCsvCategories(csv);
    expect(parsed).not.toBeNull();
    expect(parsed!.categories).toHaveLength(2);
    expect(parsed!.categories[0]).toEqual({
      name: 'Food, Drinks',
      emoji: '🍛',
      words: ['Filter Coffee', 'Idli "Soft"', 'Masala Dosa'],
    });
    expect(parsed!.categories[1]!.words).toEqual(['விக்ரம்', 'ஜெயிலர்']);

    applyBackup(parsed!, { players: false, settings: false });
    expect(customCategoriesStore.get()).toHaveLength(2);
  });

  it('groups rows case-insensitively and merges duplicates with existing categories', () => {
    customCategoriesStore.set([{ id: 'custom:1', name: 'Office', emoji: '💼', words: ['Slack'], updatedAt: 1 }]);
    const csv = ['Category,Word', 'office,slack', 'OFFICE,Standup', 'Office,Coffee'].join('\n');
    const parsed = parseCsvCategories(csv);
    expect(parsed).not.toBeNull();
    expect(parsed!.categories).toHaveLength(1);
    expect(parsed!.categories[0]!.words).toEqual(['slack', 'Standup', 'Coffee']);

    applyBackup(parsed!, { players: false, settings: false });
    const stored = customCategoriesStore.get();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.words).toEqual(['Slack', 'Standup', 'Coffee']);
  });

  it('rejects invalid CSV without breaking JSON backup parsing', () => {
    expect(parseCsvCategories('not a csv')).toBeNull();
    expect(parseCsvCategories('Foo,Bar\n1,2')).toBeNull();
    expect(parseCsvCategories('Category,Emoji,Word\n,,')).toBeNull();

    const json = JSON.stringify({
      app: 'imposter-party',
      version: 1,
      categories: [{ name: 'Trip', emoji: '🏖️', words: ['Goa'] }],
    });
    expect(parseBackup(json)?.categories[0]?.name).toBe('Trip');
  });

  it('rejects unclosed quotes, handles inline quotes, keeps later-row emoji, and guards formula injection', () => {
    expect(parseCsvCategories('Category,Emoji,Word\n"Broken,✨,Hi')).toBeNull();
    expect(parseCsvCategories('Category,Emoji,Word\nFood,🍕,12" Pizza')?.categories[0]?.words).toEqual(['12" Pizza']);

    const lateEmoji = parseCsvCategories('Category,Emoji,Word\nPets,,Dog\nPets,🐶,Cat');
    expect(lateEmoji?.categories[0]?.emoji).toBe('🐶');

    const safeCsv = buildCsvTemplate([{ name: 'Test', emoji: '✨', words: ['=SUM(A1:A2)', '+cmd', '@evil'] }]);
    expect(safeCsv).toContain("'=SUM(A1:A2)");
    expect(safeCsv).toContain("'+cmd");
    expect(safeCsv).toContain("'@evil");
  });
});
