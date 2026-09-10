/** Kontrola rejestru grzecznościowego pytań Prokuratora (czysta logika, bez Reacta/DOM).
 *  Wydzielona, bo pierwotny warunek `/\b(Pan|Pani|Panie|Państwo)\b/i` mylił się w OBIE strony:
 *  odrzucał poprawne formy zależne (Pana, Panu, Panią, Panem) — co generowało zbędne retry
 *  generacji — i jednocześnie w ogóle nie widział zwracania się per "ty", więc "Panie Kowalski,
 *  proszę wyjaśnić Twoją obecność" przechodziło walidację tylko dlatego, że gdzieś padło "Panie". */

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
  const hits = dedupeHits([...collectHits(trimmed, INFORMAL_RE), ...collectHits(trimmed, IMPERATIVE_RE)]);
  if (hits.length > 0) return { ok: false, reason: 'informal', hits };
  if (!FORMAL_RE.test(trimmed)) return { ok: false, reason: 'no_formal_address' };
  return { ok: true };
}
