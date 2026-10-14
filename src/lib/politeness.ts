/** Kontrola rejestru grzecznościowego pytań Prokuratora (czysta logika, bez Reacta/DOM).
 *  Prosty warunek `/\b(Pan|Pani|Panie|Państwo)\b/i` myliłby się w OBIE strony: odrzucałby poprawne
 *  formy zależne (Pana, Panu, Panią, Panem) — co generuje zbędne retry generacji — i jednocześnie
 *  w ogóle nie widziałby zwracania się per "ty", więc "Panie Kowalski, proszę wyjaśnić Twoją
 *  obecność" przeszłoby walidację tylko dlatego, że gdzieś padło "Panie". */

export interface RegisterCheck {
  ok: boolean;
  reason?: 'no_formal_address' | 'informal';
  hits?: string[];
}

/** Polski alfabet jako ręczna "granica słowa". `\b` jest tu bezużyteczne, bo `\w` w JS to
 *  wyłącznie ASCII: między "i" a "ą" widzi granicę, więc "panią" dopasowałoby się jako "pani",
 *  a "pański" jako "pan". Lookahead na tej klasie znaków tnie dopiero na prawdziwym końcu słowa. */
const LETTER = 'a-ząćęłńóśźż';

/** Otwarcie zwrotu grzecznościowego: początek tekstu, spacja albo polska interpunkcja
 *  otwierająca (cudzysłów, nawias, myślnik). Bez tego warunku "kompania" udawałaby "pani",
 *  bo zawiera ją jako podciąg. */
const FORMAL_OPENING = '(?:^|[\\s"„“»(\\-–—])';

/** Formy uporządkowane od najdłuższej: alternatywa w JS jest zachłanna po lewej, więc gdyby
 *  "pani" stało przed "panią", zjadłoby cztery pierwsze litery, lookahead odrzuciłby całe
 *  dopasowanie i legalna odmiana wypadłaby jako brak zwrotu grzecznościowego. */
const FORMAL_FORMS = `panowie|państw[${LETTER}]*|panią|panem|panie|pana|panu|pani|pan`;

/** Bez flagi `g` — `RegExp.test()` na globalnym wyrażeniu pamięta `lastIndex` między
 *  wywołaniami i co drugie sprawdzenie tego samego tekstu zwracałoby `false`. */
const FORMAL_RE = new RegExp(`${FORMAL_OPENING}(?:${FORMAL_FORMS})(?![${LETTER}])`, 'i');

/** Przy formach nieformalnych granica jest luźniejsza niż przy grzecznościowych (dowolny znak
 *  niebędący literą), bo "ty" w "(twoje" czy "?ty" to nadal zwrot per ty — a ryzyko fałszywej
 *  akceptacji jest tu groźniejsze niż fałszywe odrzucenie. */
const INFORMAL_OPENING = `(?:^|[^${LETTER}])`;

/** Kolejność znów od najdłuższej: "wasz" musi wyprzedzić "was", a "wami" — "wam". Lookahead na
 *  literę chroni przed trafieniami wewnątrz dłuższych słów: "wy" w "wyjaśnić", "ty" w "tylko",
 *  "cię" w "ciężko". */
const INFORMAL_FORMS = `ciebie|tobie|tobą|twój|twoj[${LETTER}]*|wasz[${LETTER}]*|wami|cię|was|wam|ty|wy`;

const INFORMAL_RE = new RegExp(`${INFORMAL_OPENING}(${INFORMAL_FORMS})(?![${LETTER}])`, 'gi');

/** Jedyny wzorzec czasownikowy, jaki sprawdzamy. Ogólne wykrywanie końcówek 2. os. l.poj.
 *  odpada — w polszczyźnie "-sz" i "-isz" mają zbyt wiele niewinnych trafień (np. "wreszcie",
 *  "jeszcze", 3. os. "przyznaje"), a fałszywy retry kosztuje pełną generację LLM. */
const IMPERATIVE_RE = new RegExp(
  `${INFORMAL_OPENING}((?:opowiedz|powiedz|wyjaśnij|podaj|przyznaj)\\s+(?:mi|nam))(?![${LETTER}])`,
  'gi'
);

/** Kandydaci na tryb rozkazujący 2. os. l.poj. — wyraz na początku zdania albo członu (po przecinku,
 *  dwukropku, myślniku), po którym stoi „się", „sobie", „mi" albo „nam" („odnieś się", „zastanów się",
 *  „przypomnij sobie", „opisz mi"). Kształt, nie lista czasowników: zakończenie typowe dla rozkaźnika
 *  (-aj/-ij/-yj/-uj/-ój, -ś/-ź/-ż, -dź/-dz/-cz/-rz/-sz, -ń, -ów, -ób, -up), bez słów funkcyjnych (zamknięta
 *  klasa: zaimki i przysłówki — „już się", „coś mi", „dzisiaj się"). Bezokolicznik („proszę odnieść się"),
 *  czas przeszły i 3. osoba mają inne zakończenia. To tylko KANDYDAT: ten sam kształt mają rzeczowniki
 *  („klucz się znalazł"), więc rozstrzyga drugie odczytanie (`QuestionCheck`) — chyba że rozkaźnik jest
 *  pewny (`certainImperatives`). Początek członu: początek tekstu albo znak interpunkcyjny, a po nim
 *  ewentualnie spójnik („…, i powiedz"). */
const CLAUSE_START = '(?:(?:^|[.!?;:,—–-])\\s*(?:(?:i|a|oraz|ale)\\s+)?|\\s(?:i|oraz)\\s+)';
const IMPERATIVE_SHAPE = new RegExp(`${CLAUSE_START}([${LETTER}]{3,})\\s+(?:się|sobie|mi|nam)(?![${LETTER}])`, 'gi');
/** Rozkaźnik przed zdaniem pytającym zależnym: „powiedz, co…", „wyjaśnij, dlaczego…", „opisz, jak…". */
const IMPERATIVE_CLAUSE = new RegExp(
  `${CLAUSE_START}([${LETTER}]{3,}),\\s+(?:co|czy|jak|dlaczego|kiedy|gdzie|kto|ile|o\\s+czym|z\\s+kim)(?![${LETTER}])`,
  'gi'
);
/** Zwrot grzecznościowy na początku pytania („Panie Kowalski, ", „Pani Nowak, "). */
const VOCATIVE = /^\s*(?:Panie|Pani|Panowie|Państwo)(?:\s+[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż-]+){1,2}\s*,\s*/;
const IMPERATIVE_ENDING = /(?:aj|ij|yj|uj|ój|ś|ź|ż|dź|dz|cz|rz|sz|ń|ów|ób|up)$/;
const FUNCTION_WORDS = new Set([
  'już', 'też', 'aż', 'tuż', 'przecież', 'gdyż', 'chociaż', 'również', 'zaś', 'lecz',
  'coś', 'ktoś', 'gdzieś', 'kiedyś', 'dziś', 'czegoś', 'jakiś', 'czyjś', 'komuś', 'czymś', 'kimś',
  'dzisiaj', 'wczoraj', 'tutaj', 'mój', 'swój', 'twój', 'czyj',
]);

function imperativeHits(text: string): Array<{ hit: string; word: string; index: number }> {
  const out: Array<{ hit: string; word: string; index: number }> = [];
  for (const re of [IMPERATIVE_SHAPE, IMPERATIVE_CLAUSE]) {
    for (const m of (text ?? '').matchAll(re)) {
      const word = m[1].toLowerCase();
      if (FUNCTION_WORDS.has(word) || !IMPERATIVE_ENDING.test(word)) continue;
      out.push({ hit: m[0].replace(/^[.!?;:,—–-]\s*/, '').trim(), word, index: (m.index ?? 0) + m[0].toLowerCase().indexOf(word) });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

export function imperativeCandidates(text: string): string[] {
  return dedupeHits(imperativeHits(text).map((h) => h.hit));
}

/** Rozkaźnik PEWNY — bez drugiego odczytania: stoi tuż po zwrocie grzecznościowym („Panie Kowalski, odnieś się
 *  do…") albo w pytaniu są dwa kształty rozkaźnika („odnieś się … i powiedz, co…"). Rzeczownik o tym samym
 *  kształcie zaraz po zwrocie, a tym bardziej dwa w jednym pytaniu, zdarzają się zbyt rzadko, by o tym
 *  rozstrzygał lżejszy model — który w praktyce przepuszczał formę na „ty". */
export function certainImperatives(text: string): string[] {
  const hits = imperativeHits(text);
  if (hits.length === 0) return [];
  const vocative = VOCATIVE.exec(text ?? '');
  const afterVocative = vocative ? hits.filter((h) => h.index === vocative[0].length) : [];
  if (afterVocative.length > 0 || new Set(hits.map((h) => h.word)).size >= 2) return dedupeHits(hits.map((h) => h.hit));
  return [];
}

/** `matchAll` zamiast pętli po `exec` — działa na wewnętrznej kopii wyrażenia, więc nie zostawia
 *  `lastIndex` w module-level regexie (to samo źródło błędów co przy `test()` z flagą `g`). */
function collectHits(text: string, re: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    if (m[1]) out.push(m[1].replace(/\s+/g, ' '));
  }
  return out;
}

/** Deduplikacja bez rozróżniania wielkości liter, ale z zachowaniem pisowni z tekstu —
 *  ostrzeżenie w retry ma cytować to, co model faktycznie napisał ("Twoją", nie "twoją"). */
function dedupeHits(words: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out;
}

/** Czy pytanie trzyma rejestr "Pan/Pani". Kolejność sprawdzeń nie jest dowolna: zwrot per "ty"
 *  wygrywa z obecnością "Panie", bo zdanie mieszające oba rejestry jest błędem cięższym niż
 *  samo pominięcie zwrotu — i wymaga innej podpowiedzi przy ponownej generacji. */
export function checkFormalRegister(text: string): RegisterCheck {
  const trimmed = (text || '').trim();
  const hits = dedupeHits([...collectHits(trimmed, INFORMAL_RE), ...collectHits(trimmed, IMPERATIVE_RE), ...certainImperatives(trimmed)]);
  if (hits.length > 0) return { ok: false, reason: 'informal', hits };
  if (!FORMAL_RE.test(trimmed)) return { ok: false, reason: 'no_formal_address' };
  return { ok: true };
}
