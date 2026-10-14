/** Kwalifikacja czynu w zdaniu — albo jej brak nazwany po ludzku.
 *
 *  Gdy analiza nie powstała, w polu kwalifikacji stoi komunikat stanu („Brak rozstrzygnięcia —
 *  odpowiedź modelu była niekompletna."). Szablon zdania, który wstawi go w miejsce nazwy przepisu,
 *  da zdanie połamane gramatycznie („prokurator wnosi o postawienie zarzutu — Brak rozstrzygnięcia…").
 *  Każde miejsce, które wstawia kwalifikację do zdania, musi wiedzieć, że to może być komunikat,
 *  a nie przepis. */

/** Czy tekst kwalifikacji NAZYWA przepis (zawiera numer artykułu). */
export function namesLegalArticle(charge: string | undefined): boolean {
  const text = (charge ?? '').trim();
  if (!text) return false;
  return /art\.?\s*\d/i.test(text);
}

/** Zdanie domykające, gdy kwalifikacji nie ustalono — mówi to wprost, zamiast wstawiać komunikat
 *  stanu w miejsce przepisu. */
export const CHARGE_UNSETTLED = 'Kwalifikacja czynu pozostaje do ustalenia.';
