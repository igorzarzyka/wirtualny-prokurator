/** Słownik sprawy — wszystkie słowa, które NAPRAWDĘ padły: w aktach i w protokole.
 *
 *  Powód istnienia: warstwa opisowa (proza werdyktu, etykiety węzłów) potrafi dopowiedzieć
 *  szczegół, którego nikt nie wprowadził — nieistniejący dowód z godziną, atrybut osoby, której
 *  świadek nigdy nie opisał. Sprawdzenie samych nazwisk tego nie łapie, bo model buduje zdanie
 *  z prawdziwych nazwisk i wymyślonej reszty. Zdanie zbudowane ze słów spoza tego zbioru jest
 *  wymyślone — i to jest reguła, nie ocena.
 *
 *  Mieszka w `lib`, bo korzysta z niej i warstwa werdyktu, i warstwa grafu. */

import type { CaseData, Message } from '../types';
import { contentTokens } from './textLabels';
import { mentionedClockMinutes, spelledClockTimes } from './polishClock';

/** Ile obcych słów wystarczy, żeby uznać zdanie za wymyślone. Jedno bywa parafrazą; dwa to już
 *  nowa treść — „odcisk palca" i „karta" w sprawie, która żadnego z nich nie zna. */
export const FOREIGN_WORD_LIMIT = 2;

/** Próg dla swobodnej PROZY (uzasadnienie, łańcuch, podsumowania osób). Wyższy niż dla
  * krótkiego faktu, bo zdanie prozą niesie więcej języka oceny niż treści sprawy — dwa
  * generyczne czasowniki to jeszcze język, trzy nowe słowa to już nowa treść. Wymyślony
  * artefakt („rejestr logowań pokazuje otwarcie drzwi") przekracza ten próg z zapasem. */
export const PROSE_FOREIGN_LIMIT = 3;

/** Rdzenie (4 litery) wszystkich słów z akt i z protokołu. */
export function caseVocabulary(caseData: CaseData, messages: Message[]): Set<string> {
  const parts = [
    caseData?.synopsis,
    caseData?.victim?.fullName,
    caseData?.victim?.role,
    caseData?.victim?.deathTime,
    ...(caseData?.suspects ?? []).flatMap((s) => [s.fullName, s.role, s.publicProfile]),
    ...(caseData?.keyEvidence ?? []).flatMap((e) => [e.label, e.description, e.address ?? '', e.time ?? '']),
    ...(messages ?? []).map((m) => m.text),
  ];
  return contentTokens(parts.filter(Boolean).join('\n'), 4);
}

/** Rdzenie polskich słów funkcyjnych i „urzędowych", które nie niosą treści sprawy: zaimki,
 *  spójniki i czasowniki, którymi pisze się każdy raport. Ich brak w aktach nic nie znaczy —
 *  „należy" i „niego" nie są wymysłem, tylko językiem. Celowo pomijamy rdzenie dwuznaczne
 *  („prze" — przeczy i przez, „spra" — sprawie i sprawca, „świa" — świadczy i świadek,
 *  „dowo" — dowodzi i dowód). */
const REPORT_WORDS = new Set([
  'nale', 'nieg', 'niej', 'nich', 'nimi', 'jemu', 'temu', 'tych', 'tymi', 'któr', 'ktor', 'taki', 'taka',
  'sieb', 'możn', 'mozn', 'powi', 'musi', 'będz', 'bedz', 'zost', 'miał', 'mial', 'wyni', 'wska', 'potw',
  'stwi', 'usta', 'doty', 'opie', 'poni', 'dlat', 'jedn', 'nato', 'równ', 'rown', 'takż', 'takz', 'zate',
  'wobe', 'mimo', 'pomi', 'międ', 'mied', 'późn', 'pozn', 'nast', 'tera', 'mate', 'okol', 'pods', 'kwes',
  'spos', 'osob', 'wers', 'twie', 'zezn', 'godz', 'mome', 'czas', 'miej', 'wsze', 'wcho', 'wysz',
  // Język prawa karnego i protokołu: te słowa opisują OCENĘ, nie fakt ze sprawy. Ich brak
  // w aktach jest normą — żaden autor nie wpisuje do opisu sprawy słowa „kwalifikacja".
  // Reguła ma łapać wymyślone PRZEDMIOTY i zdarzenia („rejestr", „log", „odcisk"), nie prozę.
  'spra', 'zami', 'wzbu', 'afek', 'prem', 'kwal', 'wina', 'winy', 'umyś', 'umys', 'nieu', 'oska',
  'zarz', 'prok', 'prot', 'wyja', 'wiar', 'posz', 'anal', 'ocen', 'stan', 'utra', 'nagł', 'nagl',
  'opis', 'przy', 'prze', 'dowo', 'świa', 'swia', 'inny', 'inne', 'obec', 'zbro', 'ofia', 'czyn',
  'wyka', 'skła', 'skla', 'treś', 'tres', 'pyta', 'odpo', 'kons', 'wnio', 'uzas', 'rozs', 'ustn',
  'wyma', 'rozw', 'poka', 'wyjś', 'wyjs', 'wejś', 'wejs', 'zach', 'wzgl', 'doty', 'brak', 'całe',
]);

/** Słowa tekstu, których w sprawie nie ma. Rdzeń 4-literowy, bo o obcości nie może decydować
 *  odmiana; słowa krótsze niż 5 liter i słowa funkcyjne pomijamy — o treści decydują dłuższe
 *  rzeczowniki. */
export function foreignWords(text: string, vocabulary: Set<string>): string[] {
  const out: string[] = [];
  for (const word of (text ?? '').toLowerCase().split(/[^a-ząćęłńóśźż]+/)) {
    if (word.length < 5) continue;
    const stem = word.slice(0, 4);
    if (REPORT_WORDS.has(stem) || vocabulary.has(stem) || out.includes(word)) continue;
    out.push(word);
  }
  return out;
}

const CLOCK = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g;

/** Godziny, które w sprawie padły — w aktach albo w protokole, w postaci „HH:MM". */
export function caseClockTimes(caseData: CaseData, messages: Message[]): Set<string> {
  const parts = [
    caseData?.victim?.deathTime ?? '',
    caseData?.synopsis ?? '',
    ...(caseData?.keyEvidence ?? []).flatMap((e) => [e.label ?? '', e.description ?? '', e.time ?? '']),
    ...(messages ?? []).map((m) => m.text),
  ];
  const out = new Set<string>();
  for (const t of parts.join('\n').match(CLOCK) ?? []) out.add(t.padStart(5, '0'));
  return out;
}

/** Godziny tekstu, których w materiale sprawy nie ma. Werdykt wolno oprzeć wyłącznie na godzinach,
 *  które ktoś podał — godzina „dopowiedziana" do nieistniejącego dowodu jest wymysłem. */
export function foreignClockTimes(text: string, known: Set<string>): string[] {
  const out: string[] = [];
  for (const t of (text ?? '').match(CLOCK) ?? []) {
    const padded = t.padStart(5, '0');
    if (known.has(padded) || out.includes(padded)) continue;
    out.push(padded);
  }
  return out;
}

/** Godziny podane w tekście SŁOWAMI („kwadrans po dziewiątej"), których w materiale sprawy nie ma —
 *  ani cyframi, ani słowami (porównanie co do pory doby: „dziewiąta" to 9:00 albo 21:00). Bez tego
 *  pytanie, które przekręca „za dziesięć ósma" na „dziesięć po ósmej", przeszłoby kontrolę samych
 *  godzin zapisanych cyframi. */
export function foreignSpelledTimes(text: string, caseData: CaseData, messages: Message[]): string[] {
  const spelled = spelledClockTimes(text);
  if (spelled.length === 0) return [];
  const material = [
    caseData?.victim?.deathTime ?? '',
    caseData?.synopsis ?? '',
    ...(caseData?.keyEvidence ?? []).flatMap((e) => [e.label ?? '', e.description ?? '', e.time ?? '']),
    ...(messages ?? []).map((m) => m.text),
  ].join('\n');
  const known = new Set(mentionedClockMinutes(material).map((m) => m % 720));
  return spelled.filter((t) => {
    const [h, m] = t.split(':').map(Number);
    return !known.has((h * 60 + m) % 720);
  });
}

/** Rodzaje materiału dowodowego, którymi operuje śledztwo.
 *
 *  Warstwa redagująca uzasadnienie potrafi powołać się na rodzaj poszlaki, którego w aktach nie ma.
 *  Ogólna reguła obcych słów tego nie łapie:
 *  pomija wyrazy krótsze niż pięć liter („krew", „ślad", „DNA"), a całe zdanie potrafi być poza tym
 *  zbudowane ze słów sprawy. Tu sprawdzamy wprost: skoro werdykt powołuje się na rodzaj dowodu,
 *  to ten rodzaj musi występować w aktach albo w protokole. Lista jest słownikiem kryminalistyki,
 *  nie listą pod konkretną sprawę. */
const EVIDENCE_KINDS: Array<{ re: RegExp; stems: string[]; name: string }> = [
  { re: /(?<![a-ząćęłńóśźż])odcisk[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['odci'], name: 'odcisk' },
  { re: /(?<![a-ząćęłńóśźż])ślad(?:y|ów|ami|em|u)?(?![a-ząćęłńóśźż])/i, stems: ['ślad'], name: 'ślad' },
  { re: /(?<![a-ząćęłńóśźż])(?:krew|krwi|krwawy|krwawe)(?![a-ząćęłńóśźż])/i, stems: ['krew', 'krwi', 'krwa'], name: 'krew' },
  { re: /(?<![a-ząćęłńóśźż])włos(?:y|ów|em|ach)?(?![a-ząćęłńóśźż])/i, stems: ['włos'], name: 'włos' },
  { re: /(?<![a-ząćęłńóśźż])włókn[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['włók'], name: 'włókno' },
  { re: /(?<![a-ząćęłńóśźż])nagra(?:nie|nia|niu|niem|ń)(?![a-ząćęłńóśźż])/i, stems: ['nagr'], name: 'nagranie' },
  { re: /(?<![a-ząćęłńóśźż])monitoring[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['moni'], name: 'monitoring' },
  { re: /(?<![a-ząćęłńóśźż])billing[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['bill'], name: 'billing' },
  { re: /(?<![a-ząćęłńóśźż])rejestr[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['reje'], name: 'rejestr' },
  { re: /(?<![a-ząćęłńóśźż])log(?:i|u|ów|owania|owań)?(?![a-ząćęłńóśźż])/i, stems: ['logi', 'logo', 'log'], name: 'log' },
  { re: /(?<![a-ząćęłńóśźż])ekspertyz[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['eksp'], name: 'ekspertyza' },
  { re: /(?<![a-ząćęłńóśźż])biegł[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['bieg'], name: 'opinia biegłego' },
  { re: /(?<![a-ząćęłńóśźż])sekcj[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['sekc'], name: 'sekcja zwłok' },
  { re: /(?<![A-Za-ząćęłńóśźż])DNA(?![A-Za-ząćęłńóśźż])/, stems: ['dna'], name: 'DNA' },
  { re: /(?<![a-ząćęłńóśźż])daktyloskop[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['dakt'], name: 'badanie daktyloskopijne' },
  { re: /(?<![a-ząćęłńóśźż])balistyc[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['bali'], name: 'badanie balistyczne' },
  { re: /(?<![a-ząćęłńóśźż])toksykolog[a-ząćęłńóśźż]*(?![a-ząćęłńóśźż])/i, stems: ['toks'], name: 'badanie toksykologiczne' },
];

/** Rodzaje dowodów wymienione w tekście, których w materiale sprawy nie ma. */
export function inventedEvidenceKinds(text: string, vocabulary: Set<string>): string[] {
  const out: string[] = [];
  for (const kind of EVIDENCE_KINDS) {
    if (!kind.re.test(text ?? '')) continue;
    if (kind.stems.some((s) => vocabulary.has(s))) continue;
    if (!out.includes(kind.name)) out.push(kind.name);
  }
  return out;
}
