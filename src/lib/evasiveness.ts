/** Odpowiedź wymijająca — reguła na KATEGORIACH, nie na słowach.
 *
 *  Powód istnienia: świadek, którego nie obciąża żaden dokument, nie może na każde pytanie o treść rozmowy
 *  odpowiadać ogólnikiem bez dopytania. Lista zwrotów nie wystarcza — każda sprawa przynosi ogólnik spoza listy.
 *  Model czyta pytanie i odpowiedź i nadaje dwie zamknięte kategorie; kod stosuje jedną regułę:
 *
 *    pytanie żądało konkretu ∧ odpowiedź nie podała żadnego konkretu ∧ nie jest odmową wyjaśnień.
 *
 *  Odmowa składania wyjaśnień to prawo przesłuchiwanego, nie wymijanie. Odpowiedź wymijająca to SŁABY
 *  sygnał — powód do dopytania, nigdy samodzielna podstawa zarzutu. */

import { speculativeAsk } from './questionScope';

export interface EvasivenessInput {
  question?: string;
  answer: string;
  /** Kategoria pytania od modelu: 'specifics' | 'other'. */
  questionAsks: unknown;
  /** Kategoria odpowiedzi od modelu: 'some' | 'none' | 'refusal'. */
  answerSpecifics: unknown;
}

export function acceptEvasive(input: EvasivenessInput): boolean {
  if (!input.question?.trim()) return false;
  if ((input.answer ?? '').trim().length < 3) return false;
  // Pytanie o domysł („kim mógł być ten mężczyzna") nie żąda konkretu, który świadek zna — „nie wiem" na nie
  // jest szczere, a nie wymijające.
  if (speculativeAsk(input.question)) return false;
  return input.questionAsks === 'specifics' && input.answerSpecifics === 'none';
}
