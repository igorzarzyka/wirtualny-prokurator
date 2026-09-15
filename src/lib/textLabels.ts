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

/** Słowa znaczące etykiety (>3 znaki) do porównań treści. */
export function significantWords(label: string): string[] {
  return label
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

export function sharedWordCount(a: string, bWords: string[]): number {
  const aWords = new Set(significantWords(a));
  return bWords.filter((w) => aWords.has(w)).length;
}

/** Czy dwie etykiety mają słowo o wspólnym rdzeniu (pierwsze `minStem` liter).
 *  Porównanie całych słów przegrywa z odmianą: „Skradziony laptop" i „Zabranie laptopa" nie
 *  mają ani jednego identycznego słowa, choć opisują ten sam przedmiot. 6 liter odcina
 *  przypadkowe przedrostki (prze-, przy-, zabi-). */
export function sharesStem(a: string, b: string, minStem = 6): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .split(/[^a-ząćęłńóśźż0-9]+/)
      .filter((w) => w.length >= minStem);
  const bStems = new Set(words(b).map((w) => w.slice(0, minStem)));
  return words(a).some((w) => bStems.has(w.slice(0, minStem)));
}

function normalizeForQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,;:!?„”"'()[\]—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

/** Czy fraza brzmi jak zdanie/klauzula (ma odmieniony czasownik gdziekolwiek w tekście,
 *  albo jest ucięta w pół zdania), a nie zwięzła fraza nominalna. Ogólny sygnał jakości —
 *  nie lista konkretnych przypadków, żeby łapać przyszłe warianty tego samego problemu.
 *  Wzorzec `\w+ł(em|am)` łapie DOWOLNY czasownik 1.os. cz. przeszłego (byłem, widziałam,
 *  mówiłem, słyszałam, zauważyłem...) niezależnie od tego, GDZIE w etykiecie się znajduje —
 *  w przeciwieństwie do `isWeakLabel`'s prefiksowej listy, która łapie tylko na początku frazy. */
export function looksLikeSentence(label: string): boolean {
  return (
    /\b\w{2,}ł(em|am)\b/i.test(label) ||
    /\b(było|są|jest|jestem|mam|mamy|mają|wiem|widzę|słyszę|została|zostały|potwierdza|potwierdzają|twierdzę|twierdzi)\b/i.test(
      label
    ) ||
    /…$|\.\.\.$/.test(label)
  );
}

/** Odfiltrowuje słabe etykiety Parsera (np. fragmenty narracji, identyfikatory typu "S3").
 *  Wcielony `looksLikeSentence` — jeden gate, żeby każde miejsce wywołujące `isWeakLabel`
 *  automatycznie łapało też wyciekłe surowe zdania świadka. */
export function isWeakLabel(label: string): boolean {
  const trimmed = label.trim();
  if (trimmed.length < 4 || trimmed.length > 50) return true;
  if (/^S\d+$/i.test(trimmed)) return true;
  if (/^Zeznanie\s+S\d+$/i.test(trimmed)) return true;
  if (/^[ZSP]\d+$/i.test(trimmed)) return true;
  // Meta-narracja: czasowniki w pierwszej osobie / trzeciej osobie opisowe
  if (
    /^(mówił|mówiłam|mówiłem|powiedział|powiedziałam|powiedziałem|wspomniał|wspomniała|widział|widziałam|widziałem|wracał|wracałam|wracałem|byłem|byłam|pamięt|twierdz|odczytał|usłyszał)/i.test(
      trimmed
    )
  )
    return true;
  // Prefiks czasu: "od 21:00", "do 23:00", "około 22"
  if (/^(od|do|około|przed|po)\s+\d/i.test(trimmed)) return true;
  // Zaczyna się od HH:MM — czas powinien być w polu `time`, nie w label
  if (/^\d{1,2}:\d{2}/.test(trimmed)) return true;
  if (looksLikeSentence(trimmed)) return true;
  return false;
}

/** Zapisuje etykietę wielką literą — spójnie w każdym miejscu, gdzie label trafia do stanu
 *  (oś czasu, graf). Bez tego jedne etykiety są z wielkiej, inne z małej, zależnie od źródła. */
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

/** Etykieta gotowa do pokazania: naturalniejsze brzmienie i wielka litera na początku. */
export function cap(s: string): string {
  if (!s) return s;
  let out = s;
  for (const [pattern, replacement] of CLUMSY_NOUNS) out = out.replace(pattern, replacement);
  return out.charAt(0).toLocaleUpperCase('pl-PL') + out.slice(1);
}

/** Czy `candidate` powinien zastąpić `existing` jako etykieta: najpierw jakość
 *  (fraza nominalna bije surowe zdanie), dopiero przy remisie jakości — długość
 *  (bardziej opisowa wygrywa). Odwraca naiwne "dłuższa zawsze wygrywa", które
 *  pozwalało surowemu, długiemu zdaniu bić krótszą, ale czystą etykietę Parsera. */
export function labelCandidateWins(existingLabel: string, candidateLabel: string): boolean {
  const candBad = looksLikeSentence(candidateLabel);
  const existingBad = looksLikeSentence(existingLabel);
  if (existingBad && !candBad) return true;
  if (!existingBad && candBad) return false;
  return candidateLabel.length > existingLabel.length;
}
