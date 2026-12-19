import { en } from '../../src/localization/en';
import { hi } from '../../src/localization/hi';

describe('localization parity', () => {
  it('Hindi covers every English translation key', () => {
    const missing = Object.keys(en).filter((k) => !(k in hi));
    expect(missing).toEqual([]);
  });

  it('Hindi has no empty string translations', () => {
    const empty = Object.entries(hi)
      .filter(([, v]) => typeof v !== 'string' || v.trim().length === 0)
      .map(([k]) => k);
    expect(empty).toEqual([]);
  });
});
