/** Komunikat stanu nie udaje nazwy przepisu. */

import { describe, expect, it } from 'vitest';
import { CHARGE_UNSETTLED, namesLegalArticle } from '../../../src/lib/chargeText';

describe('namesLegalArticle', () => {
  it('rozpoznaje kwalifikację z numerem artykułu', () => {
    expect(namesLegalArticle('Art. 148 §1 KK — zabójstwo')).toBe(true);
    expect(namesLegalArticle('art.286 KK')).toBe(true);
  });

  it('komunikat stanu nie jest kwalifikacją', () => {
    // Teksty wstawiane, gdy analiza nie powstała.
    expect(namesLegalArticle('Brak rozstrzygnięcia — odpowiedź modelu była niekompletna.')).toBe(false);
    expect(namesLegalArticle('Kwalifikacja do ustalenia — zarejestrowano przyznanie się do czynu')).toBe(false);
    expect(namesLegalArticle('')).toBe(false);
    expect(namesLegalArticle(undefined)).toBe(false);
  });
});

describe('CHARGE_UNSETTLED', () => {
  it('zdanie o nieustalonej kwalifikacji jest pełnym zdaniem', () => {
    expect(CHARGE_UNSETTLED.endsWith('.')).toBe(true);
  });
});
