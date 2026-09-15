/** Czy wygenerowana odpowiedź świadka naprawdę jest JEGO odpowiedzią (czysta logika).
 *
 *  Powód istnienia: w trybie automatycznym pytanie prokuratora potrafiło przytoczyć słowa innej
 *  osoby, a model odpowiadający za świadka kontynuował je w pierwszej osobie — pod zakładką Ewy
 *  pojawiały się zdania Kamila („uderzyłem go"). Do tego zła płeć w danych sprawy dawała
 *  kobiecie męskie formy („byłem"), co czytało się jak wypowiedź kogoś innego. Ten moduł
 *  wychwytuje oba przypadki, żeby agent mógł ponowić generację z ostrzeżeniem. */

import type { Message } from '../types';
import { sharesVerbatimRun } from './textLabels';

export type IntegrityIssue =
  | { kind: 'foreign_quote'; speakerId: string }
  | { kind: 'gender'; forms: string[] };

/** Formy czasu przeszłego 1. osoby: „byłem", „widziałam", „zrobiłbym". Polska granica słowa,
 *  bo `\b` nie zna polskich liter. */
const MASC_FIRST_PERSON = /(?<![a-ząćęłńóśźż])[a-ząćęłńóśźż]{1,}(?:łem|łbym)(?![a-ząćęłńóśźż])/gi;
const FEM_FIRST_PERSON = /(?<![a-ząćęłńóśźż])[a-ząćęłńóśźż]{1,}(?:łam|łabym)(?![a-ząćęłńóśźż])/gi;

/** Tekst bez fragmentów w cudzysłowie — świadek może przytoczyć cudze słowa i to nie jest błąd płci. */
function withoutQuotes(text: string): string {
  return text.replace(/„[^”"]*[”"]|"[^"]*"|«[^»]*»/g, ' ');
}

/** Formy 1. osoby niezgodne z płcią świadka. */
export function genderMismatchForms(answer: string, gender: 'M' | 'F'): string[] {
  const text = withoutQuotes(answer ?? '');
  const re = gender === 'F' ? MASC_FIRST_PERSON : FEM_FIRST_PERSON;
  return Array.from(text.matchAll(re), (m) => m[0]);
}

/** Pierwszy problem z odpowiedzią albo `null`, gdy odpowiedź jest w porządku. */
export function answerIntegrityIssue(
  answer: string,
  speaker: { id: string; gender: 'M' | 'F' },
  messages: Message[]
): IntegrityIssue | null {
  for (const m of messages ?? []) {
    if (m.sender !== 'suspect' || m.suspectId === speaker.id) continue;
    if (sharesVerbatimRun(answer, m.text)) return { kind: 'foreign_quote', speakerId: m.suspectId };
  }
  const forms = genderMismatchForms(answer, speaker.gender);
  if (forms.length > 0) return { kind: 'gender', forms };
  return null;
}
