/** Komunikat stanu nie może udawać nazwy przepisu w zdaniu raportu. */

import { describe, expect, it } from 'vitest';
import { CHARGE_UNSETTLED, namesLegalArticle } from './chargeText';

describe('namesLegalArticle', () => {
  it('rozpoznaje kwalifikację z numerem artykułu', () => {
    expect(namesLegalArticle('Art. 148 §1 KK — zabójstwo')).toBe(true);
    expect(namesLegalArticle('art.286 KK')).toBe(true);
  });

  it('komunikat stanu nie jest kwalifikacją', () => {
    // Te dwa teksty wstawia siatka bezpieczeństwa, gdy analiza nie powstała.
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
