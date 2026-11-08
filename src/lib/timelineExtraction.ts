/** Granice zdania i cytat do dymka mapy — tylko struktura tekstu. */

/** Skróty, po których kropka nie kończy zdania. */
const ABBREVIATIONS = new Set([
  'ul',
  'al',
  'pl',
  'os',
  'nr',
  'godz',
  'ok',
  'tj',
  'np',
  'dr',
  'prof',
  'mgr',
  'inż',
  'św',
  'gen',
  'tzw',
  'im',
  'lok',
  'm',
  'r',
  'ks',
  'płk',
  'mjr',
  'kpt',
  'mec',
  'adw',
  'tel',
  'wg',
  'pn',
  'pt',
  'sob',
  'niedz',
]);

/** Czy znak kończy zdanie: nowa linia albo kropka/wykrzyknik/pytajnik przed wielką literą lub końcem tekstu. */
function isSentenceEnd(text: string, i: number): boolean {
  const ch = text[i];
  if (ch === '\n') return true;
  if (!/[.!?…]/.test(ch)) return false;
  if (ch === '.' && text[i - 1] !== '.') {
    const word = (text.slice(Math.max(0, i - 8), i).match(/([A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+)$/)?.[1] ?? '').toLowerCase();
    if (ABBREVIATIONS.has(word)) return false;
  }
  let j = i + 1;
  while (j < text.length && /[.!?…"”»)]/.test(text[j])) j++;
  if (j >= text.length) return true;
  if (!/\s/.test(text[j])) return false;
  while (j < text.length && /\s/.test(text[j])) j++;
  return j >= text.length || /[A-ZĄĆĘŁŃÓŚŹŻ„"«]/.test(text[j]);
}

/** Granice zdania zawierającego `matchStart`. */
export function sentenceBounds(text: string, matchStart: number, matchEnd: number) {
  let s = 0;
  for (let k = matchStart - 1; k >= 0; k--) {
    if (isSentenceEnd(text, k)) {
      s = k + 1;
      break;
    }
  }
  let e = text.length;
  for (let k = Math.max(matchEnd, matchStart); k < text.length; k++) {
    if (isSentenceEnd(text, k)) {
      e = k;
      break;
    }
  }
  return { start: s, end: e };
}

/** Tekst przycięty do `maxLen` na granicy słowa, z wielokropkiem. */
export function truncateAtWord(text: string, maxLen: number): string {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const cut = s.lastIndexOf(' ', maxLen - 1);
  return `${s.slice(0, cut > maxLen * 0.5 ? cut : maxLen - 1).replace(/[,;:\s]+$/, '')}…`;
}

/** Cytat do dymka: zdanie z `needle`, a gdy go nie ma — początek wypowiedzi. */
export function quoteAround(text: string, needle: string, maxLen = 160): string {
  const low = (text ?? '').toLowerCase();
  const n = (needle ?? '').toLowerCase().trim();
  let idx = n ? low.indexOf(n) : -1;
  if (idx < 0 && n) {
    const word = n.split(/[^a-ząćęłńóśźż0-9]+/).find((w) => w.length >= 5);
    if (word) idx = low.indexOf(word.slice(0, 5));
  }
  if (idx < 0) return truncateAtWord(text ?? '', maxLen);
  return sentenceContaining(text, idx, idx + Math.max(1, n.length), maxLen);
}

/** Zdanie zawierające pozycję dopasowania (cytat w dymku mapy). */
export function sentenceContaining(text: string, matchStart: number, matchEnd: number, maxLen = 160): string {
  const { start, end } = sentenceBounds(text, matchStart, matchEnd);
  return truncateAtWord(text.slice(start, end), maxLen);
}
