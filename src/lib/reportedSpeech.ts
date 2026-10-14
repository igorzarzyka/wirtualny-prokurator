/** Mowa zależna — słowa INNEJ osoby przytoczone przez mówiącego bez cudzysłowu („mówił, że…").
 *
 *  Motyw ma być powodem samej osoby, a lżejszy model (8B), zapytany, która część fragmentu to własne
 *  słowa mówiącego, zwraca raz cały fragment, raz właśnie jego cudzą część, raz tekst ze wzoru
 *  odpowiedzi — i do raportu trafiłyby słowa ofiary jako „ustalony motyw". O tym rozstrzyga gramatyka,
 *  nie model i nie lista słów:
 *  - zdanie podrzędne („że…", „żeby…", „iż…") zależy od członu, którego OSTATNIM wyrazem (pomijając
 *    zaimki-klityki: „mi", „mu", „się"…) jest czasownik w czasie przeszłym w 3. osobie — końcówki
 *    -ł, -ła, -li, -ły („on mówił, że", „powiedziała mi, że", „zaśmiał się, że");
 *  - mówiący o sobie ma końcówki osobowe (-łem, -łam, -liśmy, -łyśmy…), więc „krzyczałam, że…" to jego
 *    własne słowa; rodzaj nijaki (-ło: „okazało się, że", „chodziło o to, że") to forma bezosobowa —
 *    nikogo nie przytacza; człon zakończony czym innym („polegała na tym, że") też nie przytacza.
 *  Przytoczenie trwa do końca zdania — chyba że po przecinku spójnik otwiera nowe zdanie główne,
 *  w którym mówiący znów mówi o sobie („…, a ja odpowiedziałam", „…, więc pokłóciliśmy się"). */

import { anchorQuote } from './quoteAnchor';
import { sentencesOf } from './sentences';

const LETTER = 'a-ząćęłńóśźż';
const WORD = new RegExp(`[${LETTER}]+`, 'gi');
/** Czas przeszły, 3. osoba: rodzaj męski, żeński i liczba mnoga (bez nijakiego -ło). */
const THIRD_PERSON_PAST = new RegExp(`^[${LETTER}]{2,}(?:ł|ła|li|ły)$`);
/** Czas przeszły z końcówką osobową — mówiący (albo rozmówca) o sobie. */
const PERSONAL_PAST = /(?:łem|łam|łeś|łaś|liśmy|łyśmy|liście|łyście)$/;
/** Spójniki otwierające zdanie podrzędne z treścią wypowiedzi albo polecenia (klasa zamknięta). */
const COMPLEMENTIZER = new RegExp(
  `(?<![${LETTER}])(?:że|iż|żeby|żebym|żebyś|żebyśmy|żebyście|aby|abym|abyś|abyśmy|abyście)(?![${LETTER}])`,
  'gi'
);
/** Zaimki-klityki, które mogą stać po czasowniku członu przytaczającego (klasa zamknięta). */
const CLITICS = new Set(['się', 'mi', 'mu', 'jej', 'nam', 'wam', 'im', 'mnie', 'nas', 'was', 'ich', 'go', 'ją', 'je', 'ci', 'cię', 'tobie', 'sobie']);
/** Spójniki współrzędne — po przecinku mogą otwierać nowe zdanie główne (klasa zamknięta). */
const COORDINATORS = new Set(['a', 'ale', 'lecz', 'więc', 'zatem', 'dlatego', 'i', 'oraz', 'albo']);
const BOUNDARY = /[,;:—–(]/;
/** Zaimki pierwszej osoby (klasa zamknięta). */
const FIRST_PERSON = new Set(['ja', 'my']);
/** Formy pierwszej osoby: zaimki osobowe i dzierżawcze we wszystkich przypadkach (klasa zamknięta). */
const FIRST_PERSON_FORMS = new Set([
  'ja', 'my', 'mnie', 'mi', 'mną', 'nas', 'nam', 'nami',
  'mój', 'moja', 'moje', 'mojego', 'mojej', 'mojemu', 'moim', 'moją', 'moi', 'moich', 'moimi',
  'nasz', 'nasza', 'nasze', 'naszego', 'naszej', 'naszemu', 'naszym', 'naszą', 'nasi', 'naszych', 'naszymi',
]);
/** Czasownik w 1. osobie: czas przeszły i tryb przypuszczający z końcówką osobową („straciłem", „straciłabym"). */
const FIRST_PERSON_VERB = /(?:łem|łam|liśmy|łyśmy|bym|byśmy)$/;

/** Czy fragment mówi o samym mówiącym — gramatyka 1. osoby (czasownik z końcówką 1. osoby albo zaimek 1. osoby),
 *  bez listy słów treściowych. „Kłóciliśmy się o firmę", „mnie pominął" — tak; „chciała odejść ze spółki" — nie. */
export function speaksOfSelf(text: string): boolean {
  return words(text).some((w) => FIRST_PERSON_FORMS.has(w) || FIRST_PERSON_VERB.test(w));
}

function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/** Czy człon (tekst od granicy członu do spójnika) przytacza cudze słowa. */
function reportsSomeoneElse(head: string): boolean {
  const ws = words(head);
  if (ws.some((w) => PERSONAL_PAST.test(w))) return false;
  let i = ws.length - 1;
  while (i >= 0 && CLITICS.has(ws[i])) i--;
  return i >= 0 && THIRD_PERSON_PAST.test(ws[i]);
}

/** Przedział zdania z mową zależną — od początku członu przytaczającego — albo `null`. Indeksy w zdaniu. */
export function reportedSpan(sentence: string): { from: number; to: number } | null {
  for (const m of sentence.matchAll(COMPLEMENTIZER)) {
    const before = sentence.slice(0, m.index).replace(/[\s,]+$/, '');
    let start = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (BOUNDARY.test(before[i])) {
        start = i + 1;
        break;
      }
    }
    const head = before.slice(start);
    if (!reportsSomeoneElse(head)) continue;
    const from = start + (head.length - head.trimStart().length);
    return { from, to: endOfReport(sentence, (m.index ?? 0) + m[0].length) };
  }
  return null;
}

/** Koniec przytoczenia: koniec zdania albo przecinek, po którym spójnik współrzędny otwiera człon, w którym
 *  mówiący znów mówi o sobie — czasownikiem z końcówką osobową w czasie przeszłym („…, więc pokłóciliśmy
 *  się") albo zaimkiem pierwszej osoby tuż po spójniku („…, a ja uważam"). */
function endOfReport(sentence: string, after: number): number {
  const re = /,\s*/g;
  re.lastIndex = after;
  for (let m = re.exec(sentence); m; m = re.exec(sentence)) {
    const rest = sentence.slice(m.index + m[0].length);
    const next = rest.search(/[,;:—–]/);
    const clause = next >= 0 ? rest.slice(0, next) : rest;
    const ws = words(clause);
    if (ws.length > 0 && COORDINATORS.has(ws[0]) && (FIRST_PERSON.has(ws[1] ?? '') || ws.some((w) => PERSONAL_PAST.test(w)))) return m.index;
  }
  return sentence.length;
}

/** Ucina z końca fragmentu interpunkcję i osierocony spójnik („Kłóciliśmy się o skład, a" → „…o skład"). */
function trimTail(text: string): string {
  let t = text.replace(/[\s,;:—–-]+$/, '');
  const last = /(?:^|\s)([a-ząćęłńóśźż]+)$/i.exec(t);
  if (last && COORDINATORS.has(last[1].toLowerCase())) t = t.slice(0, last.index).replace(/[\s,;:—–-]+$/, '');
  return t.trim();
}

/** Ucina z początku fragmentu interpunkcję i spójnik, który łączył go z przytoczeniem („, więc pokłóciliśmy się"). */
function trimHead(text: string): string {
  let t = text.replace(/^[\s,;:—–-]+/, '');
  const first = /^([a-ząćęłńóśźż]+)\s+/i.exec(t);
  if (first && COORDINATORS.has(first[1].toLowerCase())) t = t.slice(first[0].length);
  return t.trim();
}

/** WŁASNE słowa mówiącego w cytacie: cytat bez przytoczonych cudzych słów. Pierwszy własny odcinek
 *  (co najmniej dwa wyrazy) — albo `null`, gdy cytat to wyłącznie cudze słowa. Cytat spoza odpowiedzi
 *  zostaje bez zmian (rozstrzyga o nim kotwiczenie cytatów). */
export function ownWords(quote: string, answerText: string): string | null {
  const anchored = anchorQuote(quote, answerText);
  if (!anchored) return quote;
  const at = answerText.indexOf(anchored.text);
  if (at < 0) return anchored.text;
  const end = at + anchored.text.length;
  const reported: Array<{ from: number; to: number }> = [];
  let cursor = 0;
  for (const sentence of sentencesOf(answerText)) {
    const pos = answerText.indexOf(sentence, cursor);
    if (pos < 0) continue;
    cursor = pos + sentence.length;
    if (cursor <= at || pos >= end) continue;
    const span = reportedSpan(sentence);
    if (span) reported.push({ from: pos + span.from, to: pos + span.to });
  }
  if (reported.length === 0) return anchored.text;
  let from = at;
  for (const r of reported.sort((a, b) => a.from - b.from)) {
    const own = trimTail(answerText.slice(from, Math.min(r.from, end)));
    if (words(own).length >= 2) return own;
    from = Math.max(from, r.to);
    if (from >= end) return null;
  }
  const rest = trimTail(trimHead(answerText.slice(from, end)));
  return words(rest).length >= 2 ? rest : null;
}
