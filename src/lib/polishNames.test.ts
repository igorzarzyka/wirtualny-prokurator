import { describe, expect, it } from 'vitest';
import { accusativeOf, genderConflict, genderSignal, genitiveOf, suggestGender } from './polishNames';

describe('accusativeOf — biernik („widziała …", „oskarża …")', () => {
  it.each([
    ['Kamil Grabowski', 'M', 'Kamila Grabowskiego'],
    ['Marek Duda', 'M', 'Marka Dudę'],
    ['Kuba Lis', 'M', 'Kubę Lisa'],
    ['Ewa Nowicka', 'F', 'Ewę Nowicką'],
    ['Alicja Sońska', 'F', 'Alicję Sońską'],
    ['Anna Nowak', 'F', 'Annę Nowak'],
  ] as const)('%s → %s', (name, gender, expected) => {
    expect(accusativeOf(name, gender)).toBe(expected);
  });

  it('płeć sprzeczna z nazwiskiem — brak odmiany zamiast hybrydy', () => {
    expect(accusativeOf('Ewa Nowicka', 'M')).toBeNull();
  });
});

describe('suggestGender / genderSignal — płeć z formy imienia i nazwiska', () => {
  it.each([
    ['Ewa Nowicka', 'F'],
    ['Alicja Sońska', 'F'],
    ['Kamil Grabowski', 'M'],
    ['Marek Duda', 'M'],
    ['Anna Nowak', 'F'],
    ['Kuba Lis', 'M'],
    ['Barnaba Kot', 'M'],
    ['Jan Nowak-Kowalska', 'F'],
    ['dr Tomasz Nowicki', 'M'],
  ])('%s → %s', (name, expected) => {
    expect(suggestGender(name)).toBe(expected);
  });

  it('nazwisko przymiotnikowe i żeńskie imię na -a to sygnały pewne, imię na spółgłoskę — domysł', () => {
    expect(genderSignal('Ewa Nowak')?.strength).toBe('strong');
    expect(genderSignal('Jan Kowalski')?.strength).toBe('strong');
    expect(genderSignal('Jan Nowak')?.strength).toBe('weak');
    expect(genderSignal('Kuba Nowak')?.strength).toBe('weak');
  });

  it('sprzeczność płci wykrywa tylko przy pewnym sygnale', () => {
    expect(genderConflict('Ewa Nowicka', 'M')).toBe(true);
    expect(genderConflict('Ewa Nowicka', 'F')).toBe(false);
    // „Noemi", „Miriam" to kobiety — imię na spółgłoskę nie przesądza o niczym.
    expect(genderConflict('Noemi Nowak', 'F')).toBe(false);
    expect(genderConflict('Kuba Nowak', 'M')).toBe(false);
  });
});

describe('genitiveOf — płeć sprzeczna z nazwiskiem', () => {
  it('nie tworzy hybrydy „Ewy Nowicki" — zwraca null', () => {
    expect(genitiveOf('Ewa Nowicka', 'M')).toBeNull();
    expect(genitiveOf('Ewa Nowicka', 'F')).toBe('Ewy Nowickiej');
  });
});

describe('genitiveOf — mężczyźni', () => {
  it.each([
    ['Kamil Grabowski', 'Kamila Grabowskiego'],
    ['Marek Duda', 'Marka Dudy'],
    ['Piotr Nowak', 'Piotra Nowaka'],
    ['Paweł Zając', 'Pawła Zająca'],
    ['Jacek Kaczmarek', 'Jacka Kaczmarka'],
    ['Jerzy Wolny', 'Jerzego Wolnego'],
    ['Kuba Lis', 'Kuby Lisa'],
    ['Tomasz Nowicki', 'Tomasza Nowickiego'],
    ['Ryszard Bogucki', 'Ryszarda Boguckiego'],
    ['Aleksander Kowal', 'Aleksandra Kowala'],
    ['Antoni Kowalczyk', 'Antoniego Kowalczyka'],
    ['Wiktor Nowak', 'Wiktora Nowaka'],
  ])('%s → %s', (name, expected) => {
    expect(genitiveOf(name, 'M')).toBe(expected);
  });
});

describe('genitiveOf — kobiety', () => {
  it.each([
    ['Alicja Sońska', 'Alicji Sońskiej'],
    ['Ewa Nowicka', 'Ewy Nowickiej'],
    ['Ewa Nowak', 'Ewy Nowak'],
    ['Maria Kowalczyk', 'Marii Kowalczyk'],
    ['Olga Duda', 'Olgi Dudy'],
    ['Kasia Lis', 'Kasi Lis'],
    ['Maja Wolska', 'Mai Wolskiej'],
    ['Urszula Kowal', 'Urszuli Kowal'],
    ['Antonia Zawada', 'Antonii Zawady'],
    ['Monika Wiśniewska', 'Moniki Wiśniewskiej'],
  ])('%s → %s', (name, expected) => {
    expect(genitiveOf(name, 'F')).toBe(expected);
  });
});

describe('genitiveOf — formy złożone', () => {
  it('zostawia tytuł bez zmian', () => {
    expect(genitiveOf('gen. Marek Papała', 'M')).toBe('gen. Marka Papały');
  });

  it('odmienia nazwisko dwuczłonowe część po części', () => {
    expect(genitiveOf('Anna Nowak-Kowalska', 'F')).toBe('Anny Nowak-Kowalskiej');
  });
});

describe('genitiveOf — gdy wzorzec jest niepewny, zwraca null zamiast zgadywać', () => {
  it.each([
    ['Daniel Wróbel', 'M'], // Wróbla — oboczność
    ['Adam Mróz', 'M'], // Mroza — oboczność
    ['Bruno Kowalski', 'M'], // Brunona — nieregularne
    ['Beatrycze Nowak', 'F'], // imię obce
    ['', 'M'],
  ] as const)('%s', (name, gender) => {
    expect(genitiveOf(name, gender)).toBeNull();
  });
});
