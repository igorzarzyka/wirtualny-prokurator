import { anchorQuote } from './quoteAnchor';
/** Czysta logika oceny/porównywania etykiet (bez zależności od Reacta/DOM) — wydzielona
 *  z App.tsx, żeby dało się ją testować jednostkowo bez ciągnięcia całego grafu modułów
 *  komponentu (leaflet/cytoscape/motion). */

/** Normalizacja etykiety do porównań semantycznych: bez ⚠, dat, godzin, interpunkcji. */
export function semanticLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/⚠/g, '')
    .replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, '')
    .replace(/\b\d{1,2}:\d{2}\b/g, '')
    .replace(/\b\d{4}\b/g, '')
    .replace(/[^a-ząćęłńóśźż0-9]+/g, '')
    .trim();
}

/** Czy dwie etykiety opisują to samo (identyczne lub jedna zawiera drugą, min 8 znaków). */
export function isSimilarLabel(a: string, b: string): boolean {
  const na = semanticLabel(a);
  const nb = semanticLabel(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 8 && nb.includes(na)) return true;
  if (nb.length >= 8 && na.includes(nb)) return true;
  return false;
}

function normalizeForQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,;:!?„”"'()[\]—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Czy cytat padł w tekście DOSŁOWNIE — z dokładnością do interpunkcji i wielkości liter. */
export function quoteIsVerbatimIn(quote: string, text: string): boolean {
  const q = normalizeForQuote(quote ?? '');
  return q.length >= 3 && normalizeForQuote(text ?? '').includes(q);
}

/** Czy cytat naprawdę padł w tekście. Toleruje interpunkcję, wielkość liter i skrót
 *  wielokropkiem — wtedy wymaga, żeby 70% znaczących słów było w tekście. Chroni przed
 *  cytatem wymyślonym przez model (np. „przyznaję się", którego świadek nie powiedział). */
export function quoteAppearsInText(quote: string, text: string): boolean {
  const q = normalizeForQuote(quote ?? '');
  const t = normalizeForQuote(text ?? '');
  if (q.length < 3 || t.length === 0) return false;
  if (t.includes(q)) return true;
  const words = q.split(' ').filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  return words.filter((w) => t.includes(w)).length / words.length >= 0.7;
}

/** Odfiltrowuje słabe etykiety węzłów — regułami STRUKTURY, nie listą słów.
 *
 *  Etykieta węzła ma być zwięzłą frazą opisującą fakt, a nie przepisanym zdaniem świadka — i to da się sprawdzić bez
 *  znajomości słów:
 *  - długość w rozsądnych granicach;
 *  - nie jest identyfikatorem osoby ani dowodu;
 *  - nie zawiera godziny (czas ma własne pole) i nie jest urwana wielokropkiem;
 *  - nie jest DOSŁOWNYM fragmentem odpowiedzi dłuższym niż cztery słowa — wtedy to przepisane
 *    zdanie, a nie nazwa faktu. Krótka fraza („kolacja w restauracji") bywa dosłowna i nadal jest
 *    dobrą nazwą — niższy próg odrzucałby właśnie takie podpisy i węzły dostawałyby ogólniki. */
export function isWeakLabel(label: string, source = ''): boolean {
  const trimmed = (label ?? '').trim();
  if (trimmed.length < 4 || trimmed.length > 50) return true;
  if (/^(?:[A-Z]{1,3}\d+|[a-z]+-[a-z0-9-]+)$/i.test(trimmed) && /\d|-/.test(trimmed)) return true;
  if (/\d{1,2}:\d{2}/.test(trimmed)) return true;
  if (/(?:…|\.\.\.)$/.test(trimmed)) return true;
  if (source && trimmed.split(/\s+/).length > 4 && anchorQuote(trimmed, source)) return true;
  return false;
}

/** Słowa, które występują w niemal każdym zeznaniu i nic nie mówią o jego treści. */
const CONTENT_STOP = new Set([
  'byłem', 'byłam', 'było', 'była', 'były', 'jestem', 'wtedy', 'potem', 'później', 'wcześniej', 'tego',
  'który', 'która', 'które', 'gdzie', 'kiedy', 'około', 'godzinie', 'godziny', 'godzina', 'wieczorem',
  'wieczór', 'rano', 'tylko', 'może', 'bardzo', 'jakieś', 'nigdy', 'cały', 'całą', 'całym', 'dnia', 'dzień',
  'mnie', 'sobie', 'jego', 'oraz', 'przez', 'pana', 'pani', 'panie', 'żeby', 'tamtego', 'tutaj',
]);

/** Znaczące elementy tekstu: rdzenie słów (5 liter) i godziny. Odmiana („w domu" / „domu",
 *  „e-mail" / „e-maila") nie przeszkadza w porównaniu. */
export function contentTokens(text: string, stemLength = 5): Set<string> {
  const out = new Set<string>();
  for (const t of (text ?? '').match(/\d{1,2}:\d{2}/g) ?? []) out.add(t.padStart(5, '0'));
  for (const w of (text ?? '').toLowerCase().split(/[^a-ząćęłńóśźż]+/)) {
    if (w.length < 4 || CONTENT_STOP.has(w)) continue;
    out.add(w.slice(0, stemLength));
  }
  return out;
}

/** Krótszy rdzeń (4 litery) zbliża do siebie formy, które przy 5 literach się rozjeżdżają:
 *  „biuro" i „biura", „opuszcza" i „opuszczenie". Używany tam, gdzie porównujemy ETYKIETY
 *  tego samego faktu, a nie całe zdania. */
export function sharedTokenCount(a: string, b: string, stemLength = 5): number {
  const tb = contentTokens(b, stemLength);
  let shared = 0;
  for (const t of contentTokens(a, stemLength)) if (tb.has(t)) shared++;
  return shared;
}

/** Czy dwa teksty mówią o tym samym: podobne etykiety albo co najmniej dwa wspólne znaczące
 *  elementy (rdzeń słowa, godzina). */
export function statementsMatch(a: string, b: string): boolean {
  if (isSimilarLabel(a, b)) return true;
  return sharedTokenCount(a, b) >= 2;
}

/** Czy dwa cytaty to ta sama wypowiedź — jeden zawiera drugi po normalizacji (wersja ucięta
 *  i pełna tego samego zdania). */
export function sameQuote(a: string, b: string): boolean {
  const x = normalizeForQuote(a ?? '');
  const y = normalizeForQuote(b ?? '');
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x);
}

/** Słowa tekstu bez interpunkcji i wielkości liter — do porównań dosłownych ciągów. */
function plainWords(s: string): string[] {
  return (s ?? '')
    .toLowerCase()
    .split(/[^a-ząćęłńóśźż0-9]+/)
    .filter(Boolean);
}

/** Czy `text` zawiera dosłowny ciąg co najmniej `minWords` kolejnych słów z `source`.
 *  Parafraza („Pan Grabowski twierdzi, że wyszedł przed dziewiątą") przechodzi; przepisane
 *  zdanie innej osoby — nie. Sześć słów to próg, poniżej którego zbieżność bywa przypadkowa
 *  („w piątek wieczorem w biurze"). */
export function sharesVerbatimRun(text: string, source: string, minWords = 6): boolean {
  const src = plainWords(source);
  if (src.length < minWords) return false;
  const runs = new Set<string>();
  for (let i = 0; i + minWords <= src.length; i++) runs.add(src.slice(i, i + minWords).join(' '));
  const t = plainWords(text);
  for (let i = 0; i + minWords <= t.length; i++) {
    if (runs.has(t.slice(i, i + minWords).join(' '))) return true;
  }
  return false;
}

/** Rzeczowniki odczasownikowe, które model tworzy poprawnie, ale brzmią nienaturalnie
 *  („Wrócenie do biura" zamiast „Powrót do biura"). Wymiana działa na etykietach każdej sprawy. */
const CLUMSY_NOUNS: Array<[RegExp, string]> = [
  [/(?<![a-ząćęłńóśźż])wrócenie(?![a-ząćęłńóśźż])/gi, 'powrót'],
  [/(?<![a-ząćęłńóśźż])przyjście(?![a-ząćęłńóśźż])/gi, 'przybycie'],
  [/(?<![a-ząćęłńóśźż])pójście(?![a-ząćęłńóśźż])/gi, 'wyjście'],
  [/(?<![a-ząćęłńóśźż])dzwonienie(?![a-ząćęłńóśźż])/gi, 'rozmowa telefoniczna'],
];

/** Etykieta gotowa do pokazania: naturalniejsze brzmienie i wielka litera na początku — spójnie
 *  w każdym miejscu, gdzie label trafia do stanu (oś czasu, graf), niezależnie od źródła. */
export function cap(s: string): string {
  if (!s) return s;
  let out = s;
  for (const [pattern, replacement] of CLUMSY_NOUNS) out = out.replace(pattern, replacement);
  return out.charAt(0).toLocaleUpperCase('pl-PL') + out.slice(1);
}
