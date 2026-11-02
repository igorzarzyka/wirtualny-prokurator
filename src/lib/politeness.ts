/**
 * Sprawdzanie formy grzecznościowej w pytaniach prokuratora: odmiany „Pan/Pani” są poprawne, a zwroty na „ty” —
 * nie.
 */

export interface RegisterCheck {
  ok: boolean;
  reason?: 'no_formal_address' | 'informal';
  hits?: string[];
}

/** Polskie litery jako granica słowa (`\b` w JS zna tylko ASCII). */
const LETTER = 'a-ząćęłńóśźż';

/** Początek zwrotu: początek tekstu, spacja albo interpunkcja otwierająca. */
const FORMAL_OPENING = '(?:^|[\\s"„“»(\\-–—])';

/** Formy od najdłuższej, żeby „pani” nie zjadło „panią”. */
const FORMAL_FORMS = `panowie|państw[${LETTER}]*|panią|panem|panie|pana|panu|pani|pan`;

/** Bez flagi `g` — `test()` na wyrażeniu globalnym pamięta `lastIndex`. */
const FORMAL_RE = new RegExp(`${FORMAL_OPENING}(?:${FORMAL_FORMS})(?![${LETTER}])`, 'i');

/** Przy formach na „ty” granica jest luźniejsza (dowolny znak niebędący literą). */
const INFORMAL_OPENING = `(?:^|[^${LETTER}])`;

/** Od najdłuższej formy; lookahead chroni przed trafieniami w środku słów („wy” w „wyjaśnić”). */
const INFORMAL_FORMS = `ciebie|tobie|tobą|twój|twoj[${LETTER}]*|wasz[${LETTER}]*|wami|cię|was|wam|ty|wy`;

const INFORMAL_RE = new RegExp(`${INFORMAL_OPENING}(${INFORMAL_FORMS})(?![${LETTER}])`, 'gi');

/** Jedyny sprawdzany wzorzec czasownika — ogólne końcówki 2. osoby dają za dużo fałszywych trafień. */
const IMPERATIVE_RE = new RegExp(
  `${INFORMAL_OPENING}((?:opowiedz|powiedz|wyjaśnij|podaj|przyznaj)\\s+(?:mi|nam))(?![${LETTER}])`,
  'gi'
);

/**
 * Kandydaci na rozkaźnik: wyraz na początku członu z „się”, „sobie”, „mi” albo „nam” po nim i końcówką typową
 * dla rozkaźnika. Ten sam kształt mają niektóre rzeczowniki, więc rozstrzyga `QuestionCheck` (poza
 * `certainImperatives`).
 */
const CLAUSE_START = '(?:(?:^|[.!?;:,—–-])\\s*(?:(?:i|a|oraz|ale)\\s+)?|\\s(?:i|oraz)\\s+)';
const IMPERATIVE_SHAPE = new RegExp(`${CLAUSE_START}([${LETTER}]{3,})\\s+(?:się|sobie|mi|nam)(?![${LETTER}])`, 'gi');
/** Rozkaźnik przed zdaniem zależnym: „powiedz, co…”, „wyjaśnij, dlaczego…”. */
const IMPERATIVE_CLAUSE = new RegExp(
  `${CLAUSE_START}([${LETTER}]{3,}),\\s+(?:co|czy|jak|dlaczego|kiedy|gdzie|kto|ile|o\\s+czym|z\\s+kim)(?![${LETTER}])`,
  'gi'
);
/** Zwrot grzecznościowy na początku pytania („Panie Kowalski, ”). */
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

/** Rozkaźnik pewny: tuż po zwrocie grzecznościowym albo dwa kształty rozkaźnika w jednym pytaniu. */
export function certainImperatives(text: string): string[] {
  const hits = imperativeHits(text);
  if (hits.length === 0) return [];
  const vocative = VOCATIVE.exec(text ?? '');
  const afterVocative = vocative ? hits.filter((h) => h.index === vocative[0].length) : [];
  if (afterVocative.length > 0 || new Set(hits.map((h) => h.word)).size >= 2) return dedupeHits(hits.map((h) => h.hit));
  return [];
}

/** `matchAll` nie zostawia `lastIndex` w wyrażeniu modułu. */
function collectHits(text: string, re: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    if (m[1]) out.push(m[1].replace(/\s+/g, ' '));
  }
  return out;
}

/** Bez powtórzeń, ale z pisownią z tekstu (do ostrzeżenia przy ponowieniu). */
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

/** Czy pytanie trzyma formę „Pan/Pani”. Zwrot na „ty” sprawdzamy przed brakiem zwrotu, bo wymaga innej podpowiedzi. */
export function checkFormalRegister(text: string): RegisterCheck {
  const trimmed = (text || '').trim();
  const hits = dedupeHits([...collectHits(trimmed, INFORMAL_RE), ...collectHits(trimmed, IMPERATIVE_RE), ...certainImperatives(trimmed)]);
  if (hits.length > 0) return { ok: false, reason: 'informal', hits };
  if (!FORMAL_RE.test(trimmed)) return { ok: false, reason: 'no_formal_address' };
  return { ok: true };
}
