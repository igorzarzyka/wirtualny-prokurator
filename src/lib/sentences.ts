/** Podział na zdania — tylko interpunkcja i wielkie litery. */

/** Zdania tekstu. Kropka kończy zdanie tylko przed wielką literą (wielokropek w środku nie tnie). */
export function sentencesOf(text: string): string[] {
  return (text ?? '')
    .split(/(?<=[.!?…])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Numer zdania z cytatem albo -1. */
export function sentenceIndexOf(quote: string, sourceText: string): number {
  const norm = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const q = norm(quote);
  if (!q) return -1;
  return sentencesOf(sourceText ?? '').findIndex((s) => norm(s).includes(q));
}

/** Zdanie z cytatem albo `null`. */
export function sourceSentenceOf(quote: string, sourceText: string): string | null {
  const norm = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const q = norm(quote);
  if (!q) return null;
  for (const s of sentencesOf(sourceText ?? '')) {
    if (norm(s).includes(q)) return s;
  }
  return null;
}
