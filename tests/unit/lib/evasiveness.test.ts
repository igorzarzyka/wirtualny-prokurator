/** Odpowiedź wymijająca na podstawie kategorii od modelu. */

import { describe, expect, it } from 'vitest';
import { acceptEvasive } from '../../../src/lib/evasiveness';

const question = 'Pani Sońska, o czym dokładnie rozmawiała Pani z pokrzywdzonym?';

describe('acceptEvasive', () => {
  it('pytanie o konkret i odpowiedź bez żadnego konkretu → wymijająca', () => {
    expect(
      acceptEvasive({ question, answer: 'O różnych sprawach.', questionAsks: 'specifics', answerSpecifics: 'none' })
    ).toBe(true);
  });

  it('odpowiedź z konkretem nie jest wymijająca — dowolnymi słowami', () => {
    expect(
      acceptEvasive({
        question,
        answer: 'O przelewie dla firmy Delta.',
        questionAsks: 'specifics',
        answerSpecifics: 'some',
      })
    ).toBe(false);
  });

  it('odmowa składania wyjaśnień to prawo świadka, nie wymijanie', () => {
    expect(
      acceptEvasive({
        question,
        answer: 'Nie będę na to odpowiadać.',
        questionAsks: 'specifics',
        answerSpecifics: 'refusal',
      })
    ).toBe(false);
  });

  it('pytanie, które konkretu nie żądało, nie daje odpowiedzi wymijającej', () => {
    expect(
      acceptEvasive({
        question: 'Czy rozumie Pani pouczenie?',
        answer: 'Tak, rozumiem.',
        questionAsks: 'other',
        answerSpecifics: 'none',
      })
    ).toBe(false);
  });

  it('kategoria spoza słownika, brak pytania albo pusta odpowiedź → nie wymijająca', () => {
    expect(acceptEvasive({ question, answer: 'Różnie.', questionAsks: 'maybe', answerSpecifics: 'none' })).toBe(false);
    expect(
      acceptEvasive({ question: '', answer: 'O różnych sprawach.', questionAsks: 'specifics', answerSpecifics: 'none' })
    ).toBe(false);
    expect(acceptEvasive({ question, answer: '', questionAsks: 'specifics', answerSpecifics: 'none' })).toBe(false);
  });
});

describe('acceptEvasive — szczere „nie wiem"', () => {
  it('odpowiedź, w której świadek mówi, że czegoś nie wie (kategoria unknown), nie jest wymijająca', () => {
    expect(
      acceptEvasive({
        question: 'Kto jeszcze był wtedy w sali?',
        answer: 'Nie wiem, nie widziałam stamtąd sali.',
        questionAsks: 'specifics',
        answerSpecifics: 'unknown',
      })
    ).toBe(false);
  });
});
