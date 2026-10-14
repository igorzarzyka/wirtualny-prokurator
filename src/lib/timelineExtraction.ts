/** Okna tekstu wokół wzmianki — granice zdania i cytat do dymka mapy. Wyłącznie struktura tekstu
 *  (interpunkcja, skróty), bez rozpoznawania znaczenia słów. Etykiety osi czasu powstają z faktów. */

/** Skróty, po których kropka NIE kończy zdania. */
const ABBREVIATIONS = new Set([
  'ul', 'al', 'pl', 'os', 'nr', 'godz', 'ok', 'tj', 'np', 'dr', 'prof', 'mgr', 'inż', 'św', 'gen', 'tzw', 'im', 'lok',
  'm', 'r', 'ks', 'płk', 'mjr', 'kpt', 'mec', 'adw', 'tel', 'wg', 'pn', 'pt', 'sob', 'niedz',
]);

/** Czy znak na pozycji `i` kończy zdanie: nowa linia albo kropka/wykrzyknik/pytajnik, po których
 *  (za ewentualnym cudzysłowem) stoi wielka litera albo koniec tekstu. Wielokropek w środku
 *  wypowiedzi („i... to było") i skróty („ul. Puławska") NIE kończą zdania — inaczej cytat w dymku
 *  mapy urywałby się w pół myśli. */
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

/** Znajduje granice zdania (start, end) zawierającego pozycję matchStart w tekście. */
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

/** Tekst przycięty do `maxLen` na granicy słowa, z wielokropkiem — nigdy w pół wyrazu. */
export function truncateAtWord(text: string, maxLen: number): string {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const cut = s.lastIndexOf(' ', maxLen - 1);
  return `${s.slice(0, cut > maxLen * 0.5 ? cut : maxLen - 1).replace(/[,;:\s]+$/, '')}…`;
}

/** Cytat do dymka: zdanie z wypowiedzi, w którym pada `needle` (np. nazwa miejsca); gdy nazwy
 *  nie da się znaleźć — początek wypowiedzi. Zawsze na granicy słowa. */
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

/** Wyciąga zdanie zawierające pozycję match — używane jako cytat w popup mapy. */
export function sentenceContaining(text: string, matchStart: number, matchEnd: number, maxLen = 160): string {
  const { start, end } = sentenceBounds(text, matchStart, matchEnd);
  return truncateAtWord(text.slice(start, end), maxLen);
}
