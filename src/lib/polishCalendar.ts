/**
 * Czy zdanie mówi o innej porze niż badany okres: data, dzień tygodnia, pora dnia, „następnego dnia”. Takie
 * zdarzenie nie przeczy zeznaniom o badanym czasie i nie trafia na oś. Nazwy miesięcy, dni i pór dnia to
 * zamknięte klasy języka.
 */

import type { CaseData } from '../types';
import { clockMentions } from './polishClock';
import { timeAxis, type TimeAxis } from './facts';

const LETTER = 'a-ząćęłńóśźż';
const B = `(?<![${LETTER}])`;
const E = `(?![${LETTER}])`;

const MONTHS = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const MONTH_DATE = new RegExp(`${B}([0-3]?\\d)\\s+(${MONTHS.join('|')})${E}`, 'gi');
/** Data cyframi — tylko z rokiem („18.11” bywa godziną). */
const DIGIT_DATE = /(?<![\d.])([0-3]?\d)\.([01]?\d)\.(\d{2}|\d{4})(?![\d.])/g;

/**
 * Dzień tygodnia po „w”/„we” (z jednym słowem pomiędzy). Liczba mnoga („w piątki”) to zwyczaj. Indeks jak w
 * `Date.getDay()`.
 */
const WEEKDAYS: Array<[string, number]> = [
  ['niedzielę', 0], ['poniedziałek', 1], ['wtorek', 2], ['środę', 3], ['czwartek', 4], ['piątek', 5], ['sobotę', 6],
];
const WEEKDAY = new RegExp(`${B}we?\\s+(?:[${LETTER}]+\\s+)?(${WEEKDAYS.map(([w]) => w).join('|')})${E}`, 'gi');

/** Pory dnia z przybliżonym zakresem godzin. Pora po przyimku granicy („do rana”) jest granicą, więc ją pomijamy. */
const DAY_PARTS: Array<{ source: string; from: number; to: number }> = [
  { source: 'przed\\s+południem|przedpołudniem', from: 8 * 60, to: 12 * 60 },
  { source: 'po\\s+południu|popołudniu', from: 12 * 60, to: 18 * 60 },
  { source: 'w\\s+południe', from: 11 * 60 + 30, to: 13 * 60 },
  { source: 'nad\\s+ranem', from: 3 * 60, to: 6 * 60 },
  { source: 'z\\s+rana|rankiem|rano', from: 5 * 60, to: 10 * 60 },
  { source: 'wieczorem', from: 17 * 60, to: 24 * 60 - 1 },
  { source: 'w\\s+nocy|nocą', from: 22 * 60, to: 6 * 60 },
];
const BOUND_BEFORE = new RegExp(`${B}(?:do|od|aż|przed|po|około|koło|pod)\\s*$`, 'i');

/** Dzień względem dnia zdarzenia — zawsze inny dzień. */
const OTHER_DAY = new RegExp(
  `${B}(?:nazajutrz|następnego\\s+dnia|kolejnego\\s+dnia|poprzedniego\\s+dnia|dzień\\s+(?:wcześniej|później|przed)|tydzień\\s+(?:wcześniej|później)|w\\s+zeszłym\\s+tygodniu|sprzed\\s+tygodnia)${E}`,
  'gi'
);

interface TemporalMention {
  index: number;
  inPeriod: boolean;
}

function overlapsAxis(from: number, to: number, axis: TimeAxis): boolean {
  if (axis.length >= 1440) return true;
  const end = to >= from ? to : to + 1440;
  for (let m = from; m <= end; m += 15) {
    const off = (((m - axis.start) % 1440) + 1440) % 1440;
    if (off <= axis.length) return true;
  }
  return false;
}

function crimeDay(caseData: CaseData): { day: number; month: number; weekday: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(caseData?.crimeDate ?? '');
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return { day: Number(m[3]), month: Number(m[2]), weekday: date.getUTCDay() };
}

/** Wzmianki o czasie w zdaniu: badany okres czy inny. */
export function temporalMentions(sentence: string, caseData: CaseData): TemporalMention[] {
  const text = sentence ?? '';
  const lower = text.toLowerCase();
  const axis = timeAxis(caseData);
  const day = crimeDay(caseData);
  const out: TemporalMention[] = [];
  for (const m of lower.matchAll(MONTH_DATE)) {
    if (!day) continue;
    out.push({ index: m.index ?? 0, inPeriod: Number(m[1]) === day.day && MONTHS.indexOf(m[2]) + 1 === day.month });
  }
  for (const m of lower.matchAll(DIGIT_DATE)) {
    if (!day) continue;
    out.push({ index: m.index ?? 0, inPeriod: Number(m[1]) === day.day && Number(m[2]) === day.month });
  }
  for (const m of lower.matchAll(WEEKDAY)) {
    if (!day) continue;
    const weekday = WEEKDAYS.find(([w]) => w === m[1])?.[1];
    if (weekday !== undefined) out.push({ index: m.index ?? 0, inPeriod: weekday === day.weekday });
  }
  for (const m of lower.matchAll(OTHER_DAY)) out.push({ index: m.index ?? 0, inPeriod: false });
  for (const part of DAY_PARTS) {
    for (const m of lower.matchAll(new RegExp(`${B}(?:${part.source})${E}`, 'gi'))) {
      const at = m.index ?? 0;
      if (BOUND_BEFORE.test(lower.slice(Math.max(0, at - 12), at))) continue;
      out.push({ index: at, inPeriod: overlapsAxis(part.from, part.to, axis) });
    }
  }
  // Godzina słowna jest dwuznaczna co do pory doby — liczy się, gdy którakolwiek z dwóch pór leży w okresie.
  for (const c of clockMentions(text)) {
    const later = c.minutes < 720 ? c.minutes + 720 : c.minutes;
    out.push({ index: c.index, inPeriod: overlapsAxis(c.minutes, c.minutes, axis) || overlapsAxis(later, later, axis) });
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * Czy cytat faktu dotyczy innej pory niż badany okres. Decyduje najbliższa wzmianka o czasie: w cytacie albo
 * przed nim, a gdy przed nim nic nie ma — tuż po nim, w tym samym członie.
 */
export function outsidePeriod(quote: string, sentence: string, caseData: CaseData): boolean {
  const mentions = temporalMentions(sentence, caseData);
  if (mentions.length === 0) return false;
  const lower = (sentence ?? '').toLowerCase();
  const at = Math.max(0, lower.indexOf((quote ?? '').toLowerCase()));
  const end = at + (quote ?? '').length;
  const inside = mentions.filter((m) => m.index >= at && m.index < end);
  if (inside.length > 0) return inside.every((m) => !m.inPeriod);
  const before = mentions.filter((m) => m.index < at);
  if (before.length > 0) return !before[before.length - 1].inPeriod;
  const next = mentions.find((m) => m.index >= end);
  const adjacent = !!next && next.index - end <= 12 && !/[,;:.!?—–]/.test(lower.slice(end, next.index));
  return adjacent && !next!.inPeriod;
}
