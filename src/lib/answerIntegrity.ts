/** Czy odpowiedź z trybu Auto należy do tego świadka (bez cudzych słów, z formami jego płci). */

import type { Message } from '../types';
import { sharesVerbatimRun } from './textLabels';

export type IntegrityIssue =
  | { kind: 'foreign_quote'; speakerId: string }
  | { kind: 'gender'; forms: string[] }
  | { kind: 'informal'; forms: string[] }
  | { kind: 'repeat' };

/** Formy czasu przeszłego w 1. osobie („byłem”, „widziałam”). */
const MASC_FIRST_PERSON = /(?<![a-ząćęłńóśźż])[a-ząćęłńóśźż]{1,}(?:łem|łbym)(?![a-ząćęłńóśźż])/gi;
const FEM_FIRST_PERSON = /(?<![a-ząćęłńóśźż])[a-ząćęłńóśźż]{1,}(?:łam|łabym)(?![a-ząćęłńóśźż])/gi;

/** Tekst bez fragmentów w cudzysłowie. */
function withoutQuotes(text: string): string {
  return text.replace(/„[^”"]*[”"]|"[^"]*"|«[^»]*»/g, ' ');
}

/** Formy 1. osoby niezgodne z płcią świadka. */
export function genderMismatchForms(answer: string, gender: 'M' | 'F'): string[] {
  const text = withoutQuotes(answer ?? '');
  const re = gender === 'F' ? MASC_FIRST_PERSON : FEM_FIRST_PERSON;
  return Array.from(text.matchAll(re), (m) => m[0]);
}

/** Zwrot do rozmówcy na „ty”: czasownik w 2. osobie liczby pojedynczej albo zaimek. */
const INFORMAL_ADDRESS =
  /(?<![a-ząćęłńóśźż])(?:[a-ząćęłńóśźż]+(?:łeś|łaś|łbyś|łabyś)|ciebie|tobie|tobą|cię|twój|twoja|twoje|twojego|twojej|twoim)(?![a-ząćęłńóśźż])/gi;

/** Formy na „ty” poza cudzysłowem. */
export function informalAddressForms(answer: string): string[] {
  return Array.from(withoutQuotes(answer ?? '').matchAll(INFORMAL_ADDRESS), (m) => m[0]);
}

/** Pytanie prokuratora, na które odpowiada wiadomość o tym indeksie. */
function questionTo(messages: Message[], index: number): string {
  for (let i = index - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === messages[index].suspectId) return m.text;
  }
  return '';
}

/** Ten sam szablon pytania (np. pouczenie) — długi wspólny fragment. */
const SAME_TEMPLATE_WORDS = 8;

function normalized(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
    .trim();
}

/** Od tylu słów prawie cała odpowiedź przepisana z wcześniejszej to powtórka. */
const LONG_ANSWER_WORDS = 12;

/** Czy odpowiedź powtarza słowo w słowo którąś z wcześniejszych odpowiedzi tej osoby. */
function repeatsOwnAnswer(answer: string, speakerId: string, messages: Message[]): boolean {
  const words = normalized(answer).split(' ').filter(Boolean).length;
  if (words < 4) return false;
  return messages.some(
    (m) =>
      m.sender === 'suspect' &&
      m.suspectId === speakerId &&
      (normalized(m.text) === normalized(answer) ||
        (words >= LONG_ANSWER_WORDS && sharesVerbatimRun(answer, m.text, Math.ceil(words * 0.9))))
  );
}

/** Pierwszy problem z odpowiedzią albo `null`. */
export function answerIntegrityIssue(
  answer: string,
  speaker: { id: string; gender: 'M' | 'F' },
  messages: Message[],
  question = ''
): IntegrityIssue | null {
  const list = messages ?? [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.sender !== 'suspect' || m.suspectId === speaker.id) continue;
    // Ta sama formuła w odpowiedzi na to samo pytanie (np. pouczenie) nie jest cudzym zeznaniem.
    if (question && sharesVerbatimRun(question, questionTo(list, i), SAME_TEMPLATE_WORDS)) continue;
    if (sharesVerbatimRun(answer, m.text)) return { kind: 'foreign_quote', speakerId: m.suspectId };
  }
  const forms = genderMismatchForms(answer, speaker.gender);
  if (forms.length > 0) return { kind: 'gender', forms };
  const informal = informalAddressForms(answer);
  if (informal.length > 0) return { kind: 'informal', forms: informal };
  if (repeatsOwnAnswer(answer, speaker.id, list)) return { kind: 'repeat' };
  return null;
}
