/**
 * Mowa zależna — cudze słowa przytoczone bez cudzysłowu („mówił, że…”). Rozstrzyga gramatyka: zdanie podrzędne
 * („że”, „żeby”, „iż”) po czasowniku w czasie przeszłym w 3. osobie (-ł, -ła, -li, -ły) to przytoczenie.
 * Końcówki 1. osoby oznaczają własne słowa, a forma nijaka (-ło) jest bezosobowa. Przytoczenie trwa do końca
 * zdania albo do nowego zdania głównego w 1. osobie.
 */

import { anchorQuote } from './quoteAnchor';
import { sentencesOf } from './sentences';

const LETTER = 'a-ząćęłńóśźż';
const WORD = new RegExp(`[${LETTER}]+`, 'gi');
/** Czas przeszły, 3. osoba (bez nijakiego -ło). */
const THIRD_PERSON_PAST = new RegExp(`^[${LETTER}]{2,}(?:ł|ła|li|ły)$`);
/** Czas przeszły z końcówką osobową. */
const PERSONAL_PAST = /(?:łem|łam|łeś|łaś|liśmy|łyśmy|liście|łyście)$/;
/** Spójniki zdania podrzędnego z treścią wypowiedzi. */
const COMPLEMENTIZER = new RegExp(
  `(?<![${LETTER}])(?:że|iż|żeby|żebym|żebyś|żebyśmy|żebyście|aby|abym|abyś|abyśmy|abyście)(?![${LETTER}])`,
  'gi'
);
/** Zaimki-klityki po czasowniku członu przytaczającego. */
const CLITICS = new Set(['się', 'mi', 'mu', 'jej', 'nam', 'wam', 'im', 'mnie', 'nas', 'was', 'ich', 'go', 'ją', 'je', 'ci', 'cię', 'tobie', 'sobie']);
/** Spójniki współrzędne. */
const COORDINATORS = new Set(['a', 'ale', 'lecz', 'więc', 'zatem', 'dlatego', 'i', 'oraz', 'albo']);
const BOUNDARY = /[,;:—–(]/;
/** Zaimki 1. osoby. */
const FIRST_PERSON = new Set(['ja', 'my']);
/** Formy 1. osoby: zaimki osobowe i dzierżawcze. */
const FIRST_PERSON_FORMS = new Set([
  'ja', 'my', 'mnie', 'mi', 'mną', 'nas', 'nam', 'nami',
  'mój', 'moja', 'moje', 'mojego', 'mojej', 'mojemu', 'moim', 'moją', 'moi', 'moich', 'moimi',
  'nasz', 'nasza', 'nasze', 'naszego', 'naszej', 'naszemu', 'naszym', 'naszą', 'nasi', 'naszych', 'naszymi',
]);
/** Czasownik w 1. osobie (czas przeszły i tryb przypuszczający). */
const FIRST_PERSON_VERB = /(?:łem|łam|liśmy|łyśmy|bym|byśmy)$/;

/** Czy fragment mówi o samym mówiącym (czasownik albo zaimek 1. osoby). */
export function speaksOfSelf(text: string): boolean {
  return words(text).some((w) => FIRST_PERSON_FORMS.has(w) || FIRST_PERSON_VERB.test(w));
}

function words(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/** Czy człon przytacza cudze słowa. */
function reportsSomeoneElse(head: string): boolean {
  const ws = words(head);
  if (ws.some((w) => PERSONAL_PAST.test(w))) return false;
  let i = ws.length - 1;
  while (i >= 0 && CLITICS.has(ws[i])) i--;
  return i >= 0 && THIRD_PERSON_PAST.test(ws[i]);
}

/** Przedział zdania z mową zależną albo `null` (indeksy w zdaniu). */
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

/** Koniec przytoczenia: koniec zdania albo przecinek ze spójnikiem, po którym mówiący znów mówi o sobie. */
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

/** Usuwa z końca interpunkcję i osierocony spójnik. */
function trimTail(text: string): string {
  let t = text.replace(/[\s,;:—–-]+$/, '');
  const last = /(?:^|\s)([a-ząćęłńóśźż]+)$/i.exec(t);
  if (last && COORDINATORS.has(last[1].toLowerCase())) t = t.slice(0, last.index).replace(/[\s,;:—–-]+$/, '');
  return t.trim();
}

/** Usuwa z początku interpunkcję i spójnik. */
function trimHead(text: string): string {
  let t = text.replace(/^[\s,;:—–-]+/, '');
  const first = /^([a-ząćęłńóśźż]+)\s+/i.exec(t);
  if (first && COORDINATORS.has(first[1].toLowerCase())) t = t.slice(first[0].length);
  return t.trim();
}

/**
 * Własne słowa mówiącego w cytacie: pierwszy własny odcinek (co najmniej dwa wyrazy) albo `null`. Cytat spoza
 * odpowiedzi zostaje bez zmian.
 */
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
