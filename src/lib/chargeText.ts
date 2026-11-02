/**
 * Kwalifikacja w zdaniu albo informacja o jej braku. Gdy analiza nie powstała, pole kwalifikacji zawiera
 * komunikat stanu, a nie przepis.
 */

/** Czy tekst nazywa przepis (ma numer artykułu). */
export function namesLegalArticle(charge: string | undefined): boolean {
  const text = (charge ?? '').trim();
  if (!text) return false;
  return /art\.?\s*\d/i.test(text);
}

/** Zdanie, gdy kwalifikacji nie ustalono. */
export const CHARGE_UNSETTLED = 'Kwalifikacja czynu pozostaje do ustalenia.';
