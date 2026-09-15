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

  it('bez flagi modelu i bez ogólnika odpowiedź nie jest wymijająca', () => {
    expect(acceptEvasive(ASK, 'O jego zdrowiu i o tym, że chce sprzedać dom.', false)).toBe(false);
  });

  it('ogólnik na pytanie o konkret wystarcza także bez flagi modelu', () => {
    expect(acceptEvasive(ASK, 'O różnych sprawach, nic szczególnego.', false)).toBe(true);
    expect(acceptEvasive('Kiedy dokładnie wyszła Pani z biura?', 'Trudno powiedzieć, jakoś wieczorem.', false)).toBe(true);
  });

  it('ogólnik w każdej odmianie — „o terminach projektu", „o bieżących kwestiach"', () => {
    expect(acceptEvasive(ASK, 'Rozmawialiśmy o terminach projektu i sprawach bieżących.', false)).toBe(true);
    expect(acceptEvasive(ASK, 'O kwestiach organizacyjnych.', false)).toBe(true);
  });

  it('nazwy i liczby powtórzone z pytania nie są konkretem', () => {
    const q = 'Pani Sońska, o czym rozmawiała Pani z Markiem Dudą w Trattorii Nova o 20:00?';
    expect(acceptEvasive(q, 'Z Markiem Dudą w Trattorii Nova o 20:00 rozmawialiśmy o różnych sprawach.', false)).toBe(true);
    // Nowa nazwa albo nowa godzina — to już konkret.
    expect(acceptEvasive(q, 'Z Markiem Dudą rozmawialiśmy o firmie Delta.', true)).toBe(false);
    expect(acceptEvasive(q, 'O różnych sprawach, wyszłam o 21:30.', true)).toBe(false);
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
