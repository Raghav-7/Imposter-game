import { screen } from '@testing-library/react-native';

import { customCategoriesStore, wordBankStore } from '../../src/state/appData';
import { parseAnyTextImport } from '../../src/state/excelBackup';
import * as fileIO from '../../src/state/fileIO';
import { installUiHarness, press, renderApp } from './harness';

jest.useFakeTimers();

const FILE = 'Category,Word\nOur Gang,Zeta One\n,Zeta Two\nFood,Zeta Roll';

const names = () => customCategoriesStore.get().map((c) => c.name);

describe('uploading words', () => {
  installUiHarness();

  const openAndPick = async (text = FILE) => {
    jest
      .spyOn(fileIO, 'pickAndParseWordFile')
      .mockResolvedValue({ filename: 'words.csv', backup: parseAnyTextImport(text, 'words.csv') });
    await renderApp('/categories');
    await press('categories-import');
    await press('import-pick-file');
  };

  it('adds the words to the current ones', async () => {
    customCategoriesStore.set([{ id: 'custom:old', name: 'Old', emoji: '✨', words: ['Kept'], updatedAt: 1 }]);
    await openAndPick();
    await press('import-confirm');
    expect(names()).toEqual(['Old', 'Our Gang', 'Food']);
    expect(wordBankStore.get().builtIns).toBe(true);
  });

  it('replaces everything only after a confirmation, and can bring the built-in words back', async () => {
    customCategoriesStore.set([{ id: 'custom:old', name: 'Old', emoji: '✨', words: ['Gone'], updatedAt: 1 }]);
    await openAndPick();
    await press('import-mode-replace');
    await press('import-confirm');
    expect(names()).toEqual(['Old']);
    await press('import-replace-cancel');
    await press('import-confirm');
    await press('import-replace-confirm');
    expect(names()).toEqual(['Our Gang', 'Food']);
    expect(wordBankStore.get().builtIns).toBe(false);
    expect(screen.getByText('2 of 2 topics on')).toBeTruthy();
    await press('categories-built-ins');
    expect(wordBankStore.get().builtIns).toBe(true);
    expect(screen.getByText('29 of 29 topics on')).toBeTruthy();
  });

  it('explains a file with no words and saves nothing', async () => {
    await openAndPick('%PDF-1.4');
    expect(screen.getByText(/^No words found in that file/)).toBeTruthy();
    expect(screen.getByTestId('import-confirm').props.accessibilityState?.disabled).toBe(true);
    expect(names()).toEqual([]);
  });
});
