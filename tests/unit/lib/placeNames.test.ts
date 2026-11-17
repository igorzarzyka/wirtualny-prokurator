import { describe, expect, it } from 'vitest';
import { isNamedPlace } from '../../../src/lib/placeNames';

describe('isNamedPlace — nazwa albo adres, rozpoznane po zapisie, nie po słowach', () => {
  it('adres z numerem i nazwa własna w środku zdania to miejsca do mapy', () => {
    expect(isNamedPlace('Klonowej 4', 'Wstąpiłem do sklepu na Klonowej 4 po piwo.')).toBe(true);
    expect(isNamedPlace('Trattoria Nova', 'Byłem wtedy w Trattoria Nova z żoną.')).toBe(true);
  });

  it('ogólnik nie jest miejscem do geokodowania — także gdy zaczyna zdanie wielką literą', () => {
    expect(isNamedPlace('dom', 'Potem wróciłem prosto do domu.')).toBe(false);
    expect(isNamedPlace('Biuro', 'Biuro było już zamknięte, więc poszedłem.')).toBe(false);
    expect(isNamedPlace('parking', 'Samochód stał na parkingu. Parking był pusty.')).toBe(false);
  });

  it('nazwa, która nie padła w odpowiedzi (np. tylko w pytaniu), nie jest wzmianką świadka', () => {
    expect(isNamedPlace('Galeria Mokotów', 'Nie, nie byłem tam tego dnia.')).toBe(false);
  });
});
