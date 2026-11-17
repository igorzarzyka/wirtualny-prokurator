/** Odpowiedź wymijająca: pytanie żądało konkretu, odpowiedź go nie podała i nie jest odmową wyjaśnień. */

import { speculativeAsk } from './questionScope';

export interface EvasivenessInput {
  question?: string;
  answer: string;
  /** Kategoria pytania: 'specifics' | 'other'. */
  questionAsks: unknown;
  /** Kategoria odpowiedzi: 'some' | 'none' | 'unknown' | 'refusal'. */
  answerSpecifics: unknown;
  /** Czy z odpowiedzi wynika zaprzeczenie faktu. */
  deniesFact?: boolean;
}

export function acceptEvasive(input: EvasivenessInput): boolean {
  if (!input.question?.trim()) return false;
  if ((input.answer ?? '').trim().length < 3) return false;
  // Pytanie o domysł nie żąda konkretu, więc „nie wiem” nie jest wymijające.
  if (speculativeAsk(input.question)) return false;
  // Zaprzeczenie („nigdy tam nie byłem”) jest odpowiedzią, a nie ogólnikiem.
  if (input.deniesFact) return false;
  return input.questionAsks === 'specifics' && input.answerSpecifics === 'none';
}
