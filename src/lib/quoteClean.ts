/** Cytat do dokumentu formalnego — bez didaskaliów („(głos się łamie)”, „*wzdycha*”) i gwiazdek. */

const EMPHASIS = /[*_`]/g;

/** Czy wtrącenie to didaskalia: krótkie, bez liczb i nazw własnych. */
function looksLikeStageDirection(inner: string, minWords = 1): boolean {
  const text = inner.trim();
  if (!text || text.length > 60) return false;
  // Nawias bez liter to znak redakcyjny (np. pominięcie) — zostaje.
  if (!/[a-ząćęłńóśźż]/i.test(text)) return false;
  if (/\d/.test(text)) return false;
  if (/[A-ZĄĆĘŁŃÓŚŹŻ]/.test(text)) return false;
  const words = text.split(/\s+/).length;
  return words >= minWords && words <= 6;
}

export function cleanQuote(text: string): string {
  // Usuwamy całe wtrącenie razem ze znacznikami.
  let out = (text ?? '').replace(/\*+([^*]+)\*+/g, (_match, inner: string) =>
    looksLikeStageDirection(inner, 2) ? ' ' : inner
  );
  out = out.replace(/[([{]([^)\]}]*)[)\]}]/g, (whole, inner: string) =>
    looksLikeStageDirection(inner.replace(EMPHASIS, '')) ? ' ' : whole
  );
  out = out.replace(EMPHASIS, '');
  return out
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:–—-]+/, '')
    .replace(/[\s,;:–—-]+$/, '')
    .trim();
}
