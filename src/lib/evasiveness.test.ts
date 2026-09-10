import { describe, expect, it } from 'vitest';
import { acceptEvasive, hasConcreteDetail, questionAsksForSpecifics } from './evasiveness';

const ASK = 'Pani Sońska, o czym dokładnie rozmawiała Pani z pokrzywdzonym tego wieczoru?';

describe('acceptEvasive', () => {
  it('przyjmuje ogólnik w odpowiedzi na pytanie o treść', () => {
    expect(acceptEvasive(ASK, 'Rozmawialiśmy o różnych sprawach firmowych, nic szczególnego.', true)).toBe(true);
  });

  it('odrzuca flagę, gdy odpowiedź ma konkret — nazwisko, godzinę albo kwotę', () => {
    expect(acceptEvasive(ASK, 'Rozmawialiśmy o umowie z firmą Delta i o terminie płatności.', true)).toBe(false);
    expect(acceptEvasive(ASK, 'O przelewie na 40 tysięcy, który miał wyjść w poniedziałek.', true)).toBe(false);
  });

  it('odrzuca flagę, gdy pytanie nie żądało konkretu', () => {
    expect(acceptEvasive('Pani Sońska, czy rozumie Pani pouczenie?', 'Tak, rozumiem.', true)).toBe(false);
  });

  it('bez flagi modelu nigdy nie uznaje odpowiedzi za wymijającą', () => {
    expect(acceptEvasive(ASK, 'O różnych sprawach.', false)).toBe(false);
  });
});

describe('hasConcreteDetail', () => {
  it('forma grzecznościowa pisana wielką literą nie jest konkretem', () => {
    expect(hasConcreteDetail('Jak już mówiłam, Panie prokuratorze, nic konkretnego.')).toBe(false);
  });

  it('pierwsze słowo zdania nie jest traktowane jak nazwa własna', () => {
    expect(hasConcreteDetail('Różnie. Chyba o pracy.')).toBe(false);
  });
});

describe('questionAsksForSpecifics', () => {
  it('rozpoznaje pytania o osobę, czas, miejsce i treść', () => {
    for (const q of ['Kto jeszcze tam był?', 'Kiedy wyszedł Pan z biura?', 'Gdzie Pan był o 21:00?', 'Jaka była treść rozmowy?']) {
      expect(questionAsksForSpecifics(q)).toBe(true);
    }
  });
});
