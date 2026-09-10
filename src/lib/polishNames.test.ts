import { describe, expect, it } from 'vitest';
import { genitiveOf } from './polishNames';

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
    ['Aleksander Mazur', 'Aleksandra Mazura'],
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
    ['Urszula Mazur', 'Urszuli Mazur'],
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
