/** Godziny wypowiedziane SŁOWAMI — „o dziewiętnastej trzydzieści", „do dwudziestej drugiej pięć",
 *  „za kwadrans siódma", „kwadrans po ósmej", „tuż przed dziewiątą".
 *
 *  Cała maszyneria czasu w silniku (sprzeczność godzin, istotność dla zarzutu, okno zgonu, oś czasu)
 *  liczy na minutach, a świadek mówiący naturalnie podaje godzinę słowami. Bez tego modułu prawdziwe
 *  kłamstwo o godzinie przyjścia byłoby dla silnika niewidzialne, a zdanie o tej samej godzinie
 *  zapisane cyframi traktowane zupełnie inaczej. Godzina, której ten moduł nie rozpozna, jest dla
 *  silnika godziną, która „nie padła": fakt traci czas, a zaprzeczenie z taką godziną odpada w całości
 *  („do rana nie ruszałem się z domu" po „byłem w domu za dziesięć ósma" zniknęłoby niewykryte).
 *
 *  Reguła jest językowa (polskie liczebniki porządkowe w trzech przypadkach i konstrukcje zegarowe),
 *  nie zna żadnej sprawy. */

const LETTER = 'a-ząćęłńóśźż';

/** Przypadek liczebnika godziny: miejscownik/dopełniacz („o dziewiątej", „do dziewiątej", „po dziewiątej"),
 *  mianownik („za kwadrans siódma", „była dziewiąta") albo narzędnik („przed dziewiątą"). */
type HourCase = 'loc' | 'nom' | 'ins';

/** Liczebniki porządkowe 1–20 w trzech przypadkach; 21–24 składają się z „dwudziest-" i jednostki. */
const UNIT_FORMS: Array<[number, string, string, string]> = [
  [1, 'pierwszej', 'pierwsza', 'pierwszą'],
  [2, 'drugiej', 'druga', 'drugą'],
  [3, 'trzeciej', 'trzecia', 'trzecią'],
  [4, 'czwartej', 'czwarta', 'czwartą'],
  [5, 'piątej', 'piąta', 'piątą'],
  [6, 'szóstej', 'szósta', 'szóstą'],
  [7, 'siódmej', 'siódma', 'siódmą'],
  [8, 'ósmej', 'ósma', 'ósmą'],
  [9, 'dziewiątej', 'dziewiąta', 'dziewiątą'],
  [10, 'dziesiątej', 'dziesiąta', 'dziesiątą'],
  [11, 'jedenastej', 'jedenasta', 'jedenastą'],
  [12, 'dwunastej', 'dwunasta', 'dwunastą'],
  [13, 'trzynastej', 'trzynasta', 'trzynastą'],
  [14, 'czternastej', 'czternasta', 'czternastą'],
  [15, 'piętnastej', 'piętnasta', 'piętnastą'],
  [16, 'szesnastej', 'szesnasta', 'szesnastą'],
  [17, 'siedemnastej', 'siedemnasta', 'siedemnastą'],
  [18, 'osiemnastej', 'osiemnasta', 'osiemnastą'],
  [19, 'dziewiętnastej', 'dziewiętnasta', 'dziewiętnastą'],
  [20, 'dwudziestej', 'dwudziesta', 'dwudziestą'],
];

const CASE_INDEX: Record<HourCase, 1 | 2 | 3> = { loc: 1, nom: 2, ins: 3 };

/** Wzorce godzin: najpierw złożone („dwudziestej drugiej"), potem proste — przy tym samym początku
 *  wygrywa dłuższe dopasowanie. */
const HOUR_FORMS: Array<{ source: string; hour: number; kase: HourCase }> = (['loc', 'nom', 'ins'] as const).flatMap((kase) => {
  const i = CASE_INDEX[kase];
  const twenty = UNIT_FORMS[19][i];
  return [
    ...UNIT_FORMS.slice(0, 4).map((u) => ({ source: `${twenty}\\s+${u[i]}`, hour: 20 + u[0], kase })),
    ...UNIT_FORMS.map((u) => ({ source: u[i], hour: u[0], kase })),
  ];
});

/** Liczebniki główne minut (1–59) w mianowniku i w dopełniaczu („około dwudziestu po ósmej"), także
 *  złożone („dwadzieścia trzy"), z opcjonalnym „minut" („pięć minut po ósmej"). Klasa zamknięta języka,
 *  nie słownik zeznań: bez niej „dwanaście po siódmej" znaczyło dla silnika 19:00, a godzina 19:12 z faktu
 *  „nie padła" i fakt tracił czas. */
const UNITS: Array<[string, number]> = [
  ['jeden', 1], ['jedna', 1], ['dwa', 2], ['dwie', 2], ['trzy', 3], ['cztery', 4],
  ['pięć', 5], ['sześć', 6], ['siedem', 7], ['osiem', 8], ['dziewięć', 9],
];
const TEENS: Array<[string, number]> = [
  ['dziesięć', 10], ['jedenaście', 11], ['dwanaście', 12], ['trzynaście', 13], ['czternaście', 14],
  ['piętnaście', 15], ['szesnaście', 16], ['siedemnaście', 17], ['osiemnaście', 18], ['dziewiętnaście', 19],
];
const TENS: Array<[string, number]> = [['dwadzieścia', 20], ['trzydzieści', 30], ['czterdzieści', 40], ['pięćdziesiąt', 50]];
const UNITS_GEN: Array<[string, number]> = [
  ['jednej', 1], ['dwóch', 2], ['trzech', 3], ['czterech', 4], ['pięciu', 5], ['sześciu', 6], ['siedmiu', 7],
  ['ośmiu', 8], ['dziewięciu', 9],
];
const TEENS_GEN: Array<[string, number]> = [
  ['dziesięciu', 10], ['jedenastu', 11], ['dwunastu', 12], ['trzynastu', 13], ['czternastu', 14], ['piętnastu', 15],
  ['szesnastu', 16], ['siedemnastu', 17], ['osiemnastu', 18], ['dziewiętnastu', 19],
];
const TENS_GEN: Array<[string, number]> = [['dwudziestu', 20], ['trzydziestu', 30], ['czterdziestu', 40], ['pięćdziesięciu', 50]];
const QUARTER: Array<[string, number]> = [['kwadransa', 15], ['kwadrans', 15]];
const NUMBER_WORDS = new Map<string, number>([...UNITS, ...TEENS, ...TENS, ...UNITS_GEN, ...TEENS_GEN, ...TENS_GEN, ...QUARTER]);

const END = `(?![${LETTER}])`;
const alt = (list: Array<[string, number]>) =>
  list
    .map(([w]) => w)
    .sort((a, b) => b.length - a.length)
    .map((w) => `${w}${END}`)
    .join('|');
/** Liczebnik minut — najpierw złożony, potem nastki, potem jednostki (dłuższe dopasowanie wygrywa). */
const CARDINAL =
  `(?:(?:${alt(TENS)})(?:\\s+(?:${alt(UNITS)}))?|${alt(TEENS)}|${alt(UNITS)}` +
  `|(?:${alt(TENS_GEN)})(?:\\s+(?:${alt(UNITS_GEN)}))?|${alt(TEENS_GEN)}|${alt(UNITS_GEN)}|${alt(QUARTER)})`;
/** Minuty przed godziną („dwanaście po", „za pięć", „za dziesięć minut") — z opcjonalnym „minut". */
const MINUTE_SOURCE = `${CARDINAL}(?:\\s+minut[aęy]?${END})?`;

/** Wartość liczebnika minut („dwadzieścia trzy", „kwadrans", „pięć minut") — `null`, gdy to nie liczebnik. */
function minuteValue(phrase: string): number | null {
  const words = phrase.trim().toLowerCase().split(/\s+/).filter((w) => !/^minut[aęy]?$/.test(w));
  if (words.length === 0 || words.length > 2) return null;
  let total = 0;
  for (const w of words) {
    const v = NUMBER_WORDS.get(w);
    if (v === undefined) return null;
    total += v;
  }
  return total > 0 && total < 60 ? total : null;
}

/** Minuty PO godzinie podanej słowami („dziewiętnastej dwanaście", „dwudziestej trzydzieści pięć").
 *  Sama jednostka (1–9) liczy się tylko na końcu frazy — „o ósmej dwie osoby" to nie 8:02. */
const TAIL_FULL = new RegExp(`^([\\s,]*(?:(?:${alt(TENS)})(?:\\s+(?:${alt(UNITS)}))?|${alt(TEENS)}|zero\\s+(?:${alt(UNITS)})))`);
const TAIL_UNIT = new RegExp(`^([\\s,]*(?:${alt(UNITS)}))(?=\\s*(?:[^\\s${LETTER}]|$))`);

/** „wpół do dziewiątej" / „w pół do dziewiątej" — pół godziny przed. */
const HALF_BEFORE = /w\s?pół\s+do\s*$/;
/** „kwadrans po ósmej", „dwanaście po dziewiątej" — minuty po godzinie podane PRZED nią. */
const PAST_BEFORE = new RegExp(`(?<![${LETTER}])(${MINUTE_SOURCE})\\s+po\\s*$`);
/** „za kwadrans siódma", „za dwanaście jedenasta" — tyle minut przed pełną godziną. */
const TO_BEFORE = new RegExp(`(?<![${LETTER}])za\\s+(${MINUTE_SOURCE})\\s*$`);
/** Mianownik jest godziną tylko w kontekście zegara („była już dziewiąta", „godzina dziewiąta") — bez
 *  niego „druga wersja" i „pierwsza osoba" byłyby godzinami. */
const NOM_BEFORE = new RegExp(
  `(?<![${LETTER}])(?:godzina|godz\\.?|była|jest|było|wybiła)(?:\\s+już)?(?:\\s+(?:około|koło|prawie|dokładnie|chyba))?\\s*$`
);
/** Narzędnik jest godziną po „przed" i w „między ósmą a dziewiątą". */
const INS_BEFORE = new RegExp(
  `(?<![${LETTER}])(?:przed|między|pomiędzy)\\s*$|(?<![${LETTER}])(?:między|pomiędzy)\\s+[${LETTER}]+(?:\\s+[${LETTER}]+)?\\s+a\\s*$`
);
/** Po narzędniku „pierwszą/drugą/trzecią" w roli przymiotnika stoi rzeczownik („przed drugą rozmową");
 *  w roli godziny — koniec zdania, minuty albo słowo z tej zamkniętej klasy (spójniki, pory dnia). */
const AFTER_HOUR_OK = new RegExp(
  `^\\s*(?:[^\\s${LETTER}]|$)|^\\s+(?:a|i|lub|albo|czy|w|we|rano|wieczorem|po|przed|do|jak|kiedy|gdy|już)(?![${LETTER}])`
);

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function clock(hour: number, minutes: number): string {
  return `${pad(((hour % 24) + 24) % 24)}:${pad(minutes)}`;
}

/** Minuty podane po godzinie („dziewiętnastej trzydzieści") — długość dopasowania i wartość. */
function tailMinutes(tail: string): { minutes: number; length: number } {
  const hit = TAIL_FULL.exec(tail) ?? TAIL_UNIT.exec(tail);
  if (!hit) return { minutes: 0, length: 0 };
  const words = hit[1].replace(/^[\s,]+/, '').split(/\s+/).filter((w) => w !== 'zero');
  const minutes = minuteValue(words.join(' '));
  return minutes === null ? { minutes: 0, length: 0 } : { minutes, length: hit[1].length };
}

/** Godziny podane słowami, zwrócone w zapisie „HH:MM" — w kolejności wystąpienia w tekście.
 *
 *  Dopasowania nie mogą na siebie zachodzić: „dwudziestej drugiej" to JEDNA godzina (22), a nie
 *  „dwudziesta" i „druga" osobno. Dlatego zbieramy kandydatów, a potem bierzemy najdłuższe
 *  niezachodzące na siebie, idąc od początku tekstu. Mianownik i narzędnik liczą się wyłącznie
 *  w konstrukcji zegarowej — bez niej to zwykły liczebnik porządkowy i nie zajmuje miejsca. */
export function spelledClockTimes(text: string): string[] {
  const out: string[] = [];
  for (const m of spelledClockMentions(text)) if (!out.includes(m.time)) out.push(m.time);
  return out;
}

/** Godziny podane słowami razem z miejscem w tekście — indeks POCZĄTKU całej konstrukcji („dwanaście po
 *  siódmej", „za pięć ósma", „wpół do dziewiątej"), a nie samego liczebnika godziny. Tekst przed wzmianką
 *  decyduje, czy godzina jest granicą („po dziewiątej", „przed ósmą"): liczony od liczebnika godziny
 *  widziałby „po" z „pięć po szóstej" i chwila przyjścia znikała jako „granica". */
function spelledClockMentions(text: string): Array<{ time: string; index: number }> {
  const source = (text ?? '').toLowerCase();
  const candidates: Array<{ at: number; length: number; hour: number; kase: HourCase }> = [];
  for (const { source: form, hour, kase } of HOUR_FORMS) {
    const re = new RegExp(`(?<![${LETTER}])${form}(?![${LETTER}])`, 'g');
    for (let m = re.exec(source); m !== null; m = re.exec(source)) {
      candidates.push({ at: m.index, length: m[0].length, hour, kase });
    }
  }
  candidates.sort((a, b) => a.at - b.at || b.length - a.length);

  const out: Array<{ time: string; index: number }> = [];
  let at = 0;
  const push = (time: string, start = at) => out.push({ time, index: start });
  /** Początek konstrukcji, której końcem jest `before` (dopasowanie wyrażenia zakotwiczonego na końcu). */
  const startOf = (match: RegExpExecArray, before: string) => at - (before.length - match.index);
  let consumedTo = -1;
  for (const candidate of candidates) {
    const { length, hour, kase } = candidate;
    at = candidate.at;
    if (at < consumedTo) continue;
    const before = source.slice(Math.max(0, at - 48), at);
    const after = source.slice(at + length);
    const tail = tailMinutes(after.slice(0, 24));

    if (kase === 'loc') {
      // „Wpół do dwudziestej" znaczy 19:30, a nie 20:00 — bez tego godzina wychodziłaby o pół
      // godziny za późno.
      const half = HALF_BEFORE.exec(before);
      if (half) {
        consumedTo = at + length;
        push(clock(hour - 1, 30), startOf(half, before));
        continue;
      }
      const past = PAST_BEFORE.exec(before);
      const pastMinutes = past ? minuteValue(past[1]) : null;
      if (past && pastMinutes !== null) {
        consumedTo = at + length;
        push(clock(hour, pastMinutes), startOf(past, before));
        continue;
      }
      consumedTo = at + length + tail.length;
      push(clock(hour, tail.minutes));
      continue;
    }

    if (kase === 'nom') {
      const to = TO_BEFORE.exec(before);
      const toMinutes = to ? minuteValue(to[1]) : null;
      if (to && toMinutes !== null) {
        consumedTo = at + length;
        push(clock(hour - 1, 60 - toMinutes), startOf(to, before));
        continue;
      }
      if (NOM_BEFORE.test(before) || tail.length > 0) {
        consumedTo = at + length + tail.length;
        push(clock(hour, tail.minutes));
      }
      continue;
    }

    // Narzędnik: „przed dziewiątą", „między ósmą a dziewiątą".
    if (!INS_BEFORE.test(before)) continue;
    if (hour <= 3 && tail.length === 0 && !AFTER_HOUR_OK.test(after)) continue;
    consumedTo = at + length + tail.length;
    push(clock(hour, tail.minutes));
  }
  return out;
}

/** Minuty słowami przy godzinie cyframi: „kwadrans po 20" → 20:15, „za kwadrans 21" → 20:45. */
const PAST_DIGIT = new RegExp(`(?<![${LETTER}])(${MINUTE_SOURCE})\\s+po\\s+([01]?\\d|2[0-3])(?![\\d:]|\\.\\d)`, 'gi');
const TO_DIGIT = new RegExp(`(?<![${LETTER}])za\\s+(${MINUTE_SOURCE})\\s+([01]?\\d|2[0-4])(?![\\d:]|\\.\\d)`, 'gi');

/** Godziny z minutami słowami przy godzinie cyframi — z miejscem początku konstrukcji. */
function mixedClockMentions(text: string): Array<{ time: string; index: number }> {
  const out: Array<{ time: string; index: number }> = [];
  const source = (text ?? '').toLowerCase();
  for (const m of source.matchAll(PAST_DIGIT)) {
    const minutes = minuteValue(m[1]);
    if (minutes !== null) out.push({ time: clock(parseInt(m[2], 10), minutes), index: m.index ?? 0 });
  }
  for (const m of source.matchAll(TO_DIGIT)) {
    const minutes = minuteValue(m[1]);
    if (minutes !== null) out.push({ time: clock(parseInt(m[2], 10) - 1, 60 - minutes), index: m.index ?? 0 });
  }
  return out.sort((a, b) => a.index - b.index);
}

function mixedClockTimes(text: string): string[] {
  return mixedClockMentions(text).map((m) => m.time);
}

const DIGIT_CLOCK = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g;

/** Wszystkie godziny tekstu — zapisane cyframi ORAZ wypowiedziane słowami, w postaci „HH:MM". */
export function allClockTimes(text: string): string[] {
  const digits = ((text ?? '').match(DIGIT_CLOCK) ?? []).map((t) => t.padStart(5, '0'));
  const spelled = [...spelledClockTimes(text), ...mixedClockTimes(text)].filter((t) => !digits.includes(t));
  return [...digits, ...Array.from(new Set(spelled))];
}

/** „21.30" — zapis godziny z kropką. */
const DOTTED_CLOCK = /(?<![\d:.])([01]?\d|2[0-3])\.([0-5]\d)(?![\d.])/g;
/** Sama pełna godzina po przyimku albo słowie „godzina" — „o 21", „koło 22", „godz. 8". */
const BARE_HOUR = new RegExp(
  `(?<![${LETTER}])(?:o|od|do|około|koło|ok\\.|po|przed|godz\\.?|godzin[aęiy])\\s+([01]?\\d|2[0-3])(?![\\d:.])`,
  'gi'
);

/** Każda wzmianka o godzinie w tekście, w minutach od północy — cyframi (także „21.30" i samo
 *  „o 21"), słowami, „północ", „południe". Służy do SPRAWDZENIA, czy godzina, którą model wpisał do
 *  faktu, naprawdę padła w źródle; nie do wyłuskiwania faktów. */
export function mentionedClockMinutes(text: string): number[] {
  const source = text ?? '';
  const out = new Set<number>();
  for (const t of allClockTimes(source)) {
    const [h, m] = t.split(':');
    out.add((parseInt(h, 10) % 24) * 60 + parseInt(m, 10));
  }
  for (const m of source.matchAll(DOTTED_CLOCK)) out.add(parseInt(m[1], 10) * 60 + parseInt(m[2], 10));
  for (const m of source.matchAll(BARE_HOUR)) out.add(parseInt(m[1], 10) * 60);
  if (new RegExp(`(?<![${LETTER}])północ`, 'i').test(source)) out.add(0);
  if (new RegExp(`(?<![${LETTER}])południ`, 'i').test(source)) out.add(12 * 60);
  return [...out];
}

/** Wzmianki o godzinach razem z miejscem w tekście (indeks znaku) — do rozstrzygnięcia, przy którym
 *  ruchu w zdaniu godzina stoi. Cyframi (także „21.30" i „o 21") i słowami. */
export function clockMentions(text: string): Array<{ minutes: number; index: number }> {
  const source = text ?? '';
  const out: Array<{ minutes: number; index: number }> = [];
  const add = (minutes: number, index: number) => {
    if (!out.some((m) => m.index === index)) out.push({ minutes: ((minutes % 1440) + 1440) % 1440, index });
  };
  for (const m of source.matchAll(DIGIT_CLOCK)) {
    const [h, mm] = m[0].split(':');
    add(parseInt(h, 10) * 60 + parseInt(mm, 10), m.index ?? 0);
  }
  for (const m of source.matchAll(DOTTED_CLOCK)) add(parseInt(m[1], 10) * 60 + parseInt(m[2], 10), m.index ?? 0);
  for (const m of source.matchAll(BARE_HOUR)) add(parseInt(m[1], 10) * 60, (m.index ?? 0) + m[0].length - m[1].length);
  for (const m of [...spelledClockMentions(source), ...mixedClockMentions(source)]) {
    const [h, mm] = m.time.split(':');
    add(parseInt(h, 10) * 60 + parseInt(mm, 10), m.index);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Czy godzina (minuty od północy) padła w tekście. Zgodność modulo 12 h: „o ósmej" wieczorem to
 *  20:00, a słowo jest to samo co rano. */
export function clockMentioned(minutes: number, text: string): boolean {
  const target = ((minutes % 1440) + 1440) % 1440;
  return mentionedClockMinutes(text).some((m) => m % 720 === target % 720);
}
