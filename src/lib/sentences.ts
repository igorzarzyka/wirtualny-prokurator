/** Operacje na zdaniach — wyłącznie struktura tekstu (interpunkcja, wielka litera), bez znaczenia słów.
 *
 *  O tym, CO zdanie mówi (przyznanie, zaprzeczenie, motyw, wzburzenie), decyduje model w zamkniętych
 *  kategoriach faktów. Kod potrzebuje tylko granic zdań: do cytatów, do przycinania i do wskazania
 *  zdania, z którego pochodzi cytat. */

/** Zdania tekstu. Kropka kończy zdanie tylko przed wielką literą, więc wielokropek w środku
 *  wypowiedzi („chwyciłem statuetkę i... to było") nie tnie jej na dwa urwane kawałki. */
export function sentencesOf(text: string): string[] {
  return (text ?? '')
    .split(/(?<=[.!?…])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Numer zdania źródła, w którym padł cytat — albo -1. */
export function sentenceIndexOf(quote: string, sourceText: string): number {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const q = norm(quote);
  if (!q) return -1;
  return sentencesOf(sourceText ?? '').findIndex((s) => norm(s).includes(q));
}

/** Zdanie ze źródła, w którym padł cytat — albo `null`, gdy cytatu tam nie ma. */
export function sourceSentenceOf(quote: string, sourceText: string): string | null {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const q = norm(quote);
  if (!q) return null;
  for (const s of sentencesOf(sourceText ?? '')) {
    if (norm(s).includes(q)) return s;
  }
  return null;
}
