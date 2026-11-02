/**
 * Odpowiedź wymijająca: pytanie żądało konkretu, odpowiedź go nie podała i nie jest odmową wyjaśnień. Kategorie
 * nadaje model. To powód do dopytania, a nie podstawa zarzutu.
 */

import { speculativeAsk } from './questionScope';

export interface EvasivenessInput {
  question?: string;
  answer: string;
  /** Kategoria pytania: 'specifics' | 'other'. */
  questionAsks: unknown;
  /** Kategoria odpowiedzi: 'some' | 'none' | 'refusal'. */
  answerSpecifics: unknown;
}

export function acceptEvasive(input: EvasivenessInput): boolean {
  if (!input.question?.trim()) return false;
  if ((input.answer ?? '').trim().length < 3) return false;
  // Pytanie o domysł nie żąda konkretu, więc „nie wiem” nie jest wymijające.
  if (speculativeAsk(input.question)) return false;
  return input.questionAsks === 'specifics' && input.answerSpecifics === 'none';
}
