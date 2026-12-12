/** Gramatyka cytatu: kierunek ruchu, zawężone przeczenia, zaprzeczony pobyt. */

import { describe, expect, it } from 'vitest';
import { deniesOwnStay, narrowedNegation, negationOutsideComplement, settleMove } from '../../../src/lib/quoteGrammar';

const LIBRARY = [['biblioteka']];
const FLAT = [['mieszkanie']];
const SIDE_DOOR = [['wejście', 'boczne']];

describe('settleMove — kierunek ruchu z przyimka i przedrostka', () => {
  it('„nie wracałem do X” to zaprzeczone przyjście, a nie wyjście', () => {
    expect(settleMove('departure', true, 'nie wracałem do biblioteki', LIBRARY)).toBe('arrival');
    expect(settleMove('departure', true, 'już tam nie wracałem', [])).toBe('arrival');
  });

  it('„nie wyszłam z X” to zaprzeczone wyjście, także bez nazwy miejsca', () => {
    expect(settleMove('arrival', true, 'Nie wyszłam z mieszkania', FLAT)).toBe('departure');
    expect(settleMove('arrival', true, 'Nie wyszłam w tym czasie', [])).toBe('departure');
  });

  it('przyimek przed miejscem rozstrzyga przed przedrostkiem', () => {
    expect(settleMove('departure', false, 'wyszedłem do sklepu', [['sklep']])).toBe('arrival');
    expect(settleMove('departure', false, 'wyszedłem do sklepu', [['dom']])).toBe('departure');
    expect(settleMove('arrival', false, 'wróciłem z biblioteki', LIBRARY)).toBe('departure');
  });

  it('cytat bez ruchu to pobyt, a nie przyjście', () => {
    expect(settleMove('arrival', false, 'wieczorem odebrałam telefon od siostry', [['dom']])).toBe('presence');
    expect(settleMove('departure', false, 'byłem w bibliotece do zamknięcia', LIBRARY)).toBe('presence');
  });

  it('ruch tylko w zaprzeczonym członie nie daje twierdzącego faktu', () => {
    expect(settleMove('departure', false, 'byłem w warsztacie, nie wracałem do biblioteki', LIBRARY)).toBeNull();
  });

  it('przy zaprzeczeniu liczy się tylko zaprzeczony człon', () => {
    expect(settleMove('arrival', true, 'Wyszedłem z biblioteki i już nie wróciłem', LIBRARY)).toBe('arrival');
    expect(settleMove('departure', true, 'bez wychodzenia z mieszkania', FLAT)).toBe('departure');
  });

  it('„nie później niż” nie zaprzecza ruchowi', () => {
    expect(settleMove('departure', false, 'Wyszłam z pracowni nie później niż o szóstej', [['pracownia']])).toBe(
      'departure'
    );
  });

  it('sprzeczne sygnały zostawiają odczyt modelu', () => {
    expect(settleMove('departure', false, 'przyszłam do pracowni i wyszłam z pracowni', [['pracownia']])).toBe(
      'departure'
    );
    expect(
      settleMove('arrival', false, 'Portier odnotował wejście Anny o siódmej i wyjście o dziewiątej', SIDE_DOOR)
    ).toBe('arrival');
  });

  it('nazwa miejsca nie jest czasownikiem ruchu', () => {
    expect(settleMove('departure', false, 'przy wejściu bocznym widać, jak wychodzi', SIDE_DOOR)).toBe('departure');
    expect(settleMove('arrival', false, 'przy wejściu bocznym widać, jak wchodzi', SIDE_DOOR)).toBe('arrival');
  });

  it('zaprzeczenie bez ruchu i bez „nie” zostaje bez zmian', () => {
    expect(settleMove('departure', true, 'bez oddalania się od stanowiska', [])).toBe('departure');
  });
});

describe('narrowedNegation — przeczenie zawężone do części osób albo rzeczy', () => {
  it('zdanie względne, przymiotnik i wyjątek zawężają przeczenie', () => {
    expect(narrowedNegation('Nie słyszałem niczego', 'Nie słyszałem niczego, co miałoby znaczenie.')).toBe(true);
    expect(narrowedNegation('Nie spotkałam nikogo obcego', 'Nie spotkałam nikogo obcego na klatce.')).toBe(true);
    expect(narrowedNegation('Nie widziałam nikogo', 'Nie widziałam nikogo oprócz portiera.')).toBe(true);
    expect(narrowedNegation('nie widziałem nikogo', 'Poza sąsiadem nie widziałem nikogo.')).toBe(true);
    expect(narrowedNegation('Nie miałam żadnych pilnych telefonów', '')).toBe(true);
  });

  it('przeczenie bez zawężenia zostaje', () => {
    expect(narrowedNegation('Nie widziałem nikogo', 'Nie widziałem nikogo tego wieczoru.')).toBe(false);
    expect(narrowedNegation('Nie widziałem nikogo', 'Nie widziałem nikogo.')).toBe(false);
    expect(narrowedNegation('Nie miałam żadnych telefonów', '')).toBe(false);
    expect(narrowedNegation('Nic nie widziałem', 'Nic nie widziałem.')).toBe(false);
    expect(narrowedNegation('Nie widziałem nikogo', 'Nie widziałem nikogo, jak wychodziłem.')).toBe(false);
  });

  it('liczy się zaimek z cytatu, a nie inny z tego samego zdania', () => {
    const sentence = 'Nie widziałem nikogo i nie słyszałem niczego, co by mnie zaniepokoiło.';
    expect(narrowedNegation('Nie widziałem nikogo', sentence)).toBe(false);
    expect(narrowedNegation('nie słyszałem niczego', sentence)).toBe(true);
  });
});

describe('deniesOwnStay — „nie byłem w X” to zaprzeczony pobyt', () => {
  it('„nie byłem w X” i „nie byłem tam” zaprzeczają pobytowi', () => {
    expect(deniesOwnStay('nie byłem w bibliotece o tej porze', LIBRARY)).toBe(true);
    expect(deniesOwnStay('nie byłam tam wtedy', LIBRARY)).toBe(true);
  });

  it('inne użycia „być” i inne czasowniki nie są zaprzeczeniem pobytu', () => {
    expect(deniesOwnStay('nie byłem świadkiem niczego w bibliotece', LIBRARY)).toBe(false);
    expect(deniesOwnStay('nie byłem w stanie nic zobaczyć', LIBRARY)).toBe(false);
    expect(deniesOwnStay('nie byłem w bibliotece, więc nic nie widziałem', LIBRARY)).toBe(false);
    expect(deniesOwnStay('nie było tam nikogo', LIBRARY)).toBe(false);
  });
});

describe('negationOutsideComplement — przeczenie tylko w zdaniu nadrzędnym', () => {
  it('„nie widziałem powodu, aby…” i „nie sądzę, żeby…” nie przeczą treści zdania podrzędnego', () => {
    expect(negationOutsideComplement('nie widziałem powodu, aby nasze relacje były nacechowane agresją')).toBe(true);
    expect(negationOutsideComplement('Nie sądzę, żeby tam był')).toBe(true);
  });

  it('przeczenie w zdaniu podrzędnym zostaje przeczeniem treści', () => {
    expect(negationOutsideComplement('jestem pewien, że potem nie wyjeżdżałem')).toBe(false);
    expect(negationOutsideComplement('Nie mówię, że tam nie byłem')).toBe(false);
  });

  it('„że” z dalszego członu albo cytat bez zdania podrzędnego nie zmieniają przeczenia', () => {
    expect(negationOutsideComplement('Nie wychodziłem z domu, bo bałem się, że ktoś zauważy')).toBe(false);
    expect(negationOutsideComplement('Nie wychodziłem z domu')).toBe(false);
  });
});
