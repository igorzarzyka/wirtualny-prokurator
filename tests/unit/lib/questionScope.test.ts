/** Bez domysłów i bez cudzych godzin przypisanych przesłuchiwanemu. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../../../src/types';
import { speculativeAsk, timesFromOthers } from '../../../src/lib/questionScope';
import { acceptEvasive } from '../../../src/lib/evasiveness';

const msg = (id: string, sender: 'prosecutor' | 'suspect', suspectId: string, text: string) =>
  ({ id, sender, suspectId, text, timestamp: new Date(0) }) as unknown as Message;

const caseData = {
  victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime: '21:00–23:00' },
  synopsis: 'Zebranie trwało od 18:00 do 19:30.',
  suspects: [
    { id: 'S1', fullName: 'Adam Pierwszy', role: 'portier budynku' },
    { id: 'S2', fullName: 'Bogdan Drugi', role: 'księgowy' },
  ],
  keyEvidence: [{ id: 'e1', label: 'Rejestr wejść', description: 'Wejście o 20:05.', time: '20:05' }],
} as unknown as CaseData;

const messages = [
  msg('a1', 'suspect', 'S1', 'O 19:25 widziałem, jak księgowy wychodzi z biura.'),
  msg('a2', 'suspect', 'S2', 'Wyszedłem za dziesięć ósma i pojechałem do domu.'),
];

describe('speculativeAsk — pytanie o domysł', () => {
  it('zaimek pytający z „mógł/mogła/mogło" bez zwrotu do świadka — domysł', () => {
    expect(speculativeAsk('Panie Drugi, kim mógł być ten mężczyzna?')).toBe('kim mógł');
    expect(speculativeAsk('Panie Drugi, co mogło być powodem tej wizyty?')).toBe('co mogło');
    expect(speculativeAsk('Panie Drugi, czy wie Pan, kto lub co mogło spowodować ten hałas?')).toBe('kto lub co mogło');
  });

  it('pytanie o spostrzeżenie świadka („czy mógł Pan zobaczyć") i pytanie o fakt — nie', () => {
    expect(speculativeAsk('Panie Drugi, czy mógł Pan zobaczyć, kto wchodził do biura?')).toBeNull();
    expect(speculativeAsk('Panie Drugi, kogo Pan widział przy wejściu?')).toBeNull();
    expect(speculativeAsk('Panie Drugi, jak mógł Pan tego nie zauważyć?')).toBeNull();
  });

  it('szczere „nie wiem" na pytanie o domysł nie jest odpowiedzią wymijającą', () => {
    const question = 'Panie Drugi, kim mógł być ten mężczyzna?';
    expect(
      acceptEvasive({
        question,
        answer: 'Nie wiem, twarzy nie widziałem.',
        questionAsks: 'specifics',
        answerSpecifics: 'none',
      })
    ).toBe(false);
  });
});

describe('speculativeAsk — pytanie o to, co mogłaby zrobić inna osoba', () => {
  it('„czy X mógłby/mogłaby…” o osobie trzeciej to domysł', () => {
    expect(speculativeAsk('Panie Drugi, czy Pani Kowalska mogłaby to potwierdzić?')).toBe('czy Pani Kowalska mogłaby');
    expect(speculativeAsk('Panie Drugi, czy ktoś z sąsiadów mógłby to potwierdzić?')).toBe(
      'czy ktoś z sąsiadów mógłby'
    );
  });

  it('prośba do samego świadka nie jest domysłem', () => {
    expect(speculativeAsk('Panie Drugi, czy mógłby Pan to dokładniej opisać?')).toBeNull();
    expect(speculativeAsk('Pani Druga, czy Pani mogłaby wskazać tę osobę?')).toBeNull();
  });

  it('zaprzeczenie jest odpowiedzią, nawet gdy model uznał je za ogólnik', () => {
    expect(
      acceptEvasive({
        question: 'Panie Drugi, czy pomagał Pan w przeprowadzce w zeszłym tygodniu?',
        answer: 'Nigdy w niczym takim nie pomagałem.',
        questionAsks: 'specifics',
        answerSpecifics: 'none',
        deniesFact: true,
      })
    ).toBe(false);
  });
});

describe('timesFromOthers — godzina przypisana przesłuchiwanemu musi pochodzić od niego albo z akt', () => {
  it('godzina podana tylko przez inną osobę, bez jej wskazania — odrzucona', () => {
    expect(timesFromOthers('Panie Drugi, co robił Pan w domu od 19:25?', caseData, messages, 'S2')).toEqual([
      '19:25 (Adam Pierwszy)',
    ]);
  });

  it('z autorem w tym samym zdaniu (nazwiskiem albo rolą) — wolno', () => {
    expect(
      timesFromOthers(
        'Panie Drugi, Adam Pierwszy zeznał, że o 19:25 widział Pana przy biurze. Co Pan wtedy robił?',
        caseData,
        messages,
        'S2'
      )
    ).toEqual([]);
    expect(
      timesFromOthers('Panie Drugi, portier zeznał, że o 19:25 widział Pana przy biurze.', caseData, messages, 'S2')
    ).toEqual([]);
  });

  it('godziny przesłuchiwanego (także podane słowami) i godziny z akt są wolne', () => {
    expect(
      timesFromOthers(
        'Panie Drugi, wyszedł Pan o 19:50, a wejście zarejestrowano o 20:05 — dokąd Pan poszedł?',
        caseData,
        messages,
        'S2'
      )
    ).toEqual([]);
  });
});
