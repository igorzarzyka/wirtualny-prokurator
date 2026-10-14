/** Raport z ustaleń silnika — kolejność i postać ustalonych faktów. */

import { describe, expect, it } from 'vitest';
import { at, evid } from './factFixtures';
import { establishedFactsFrom } from './reportFromFindings';

describe('establishedFactsFrom', () => {
  it('ustalone fakty są w kolejności czasu sprawy (także przez północ), fakty bez godziny na końcu', () => {
    const late = evid('ev-a', { time: at('00:30'), quote: 'telefon ofiary zalogował się o 00:30' });
    const noTime = evid('ev-b', { quote: 'na klamce odciski palców' });
    const early = evid('ev-c', { time: at('20:10'), quote: 'wyjście z budynku o 20:10' });
    const mid = evid('ev-d', { time: at('21:35'), quote: 'wejście o 21:35' });
    const out = establishedFactsFrom(undefined, [late, noTime, early, mid], 10, 18).map((f) => f.fact);
    expect(out).toEqual([
      'Wyjście z budynku o 20:10.',
      'Wejście o 21:35.',
      'Telefon ofiary zalogował się o 00:30.',
      'Na klamce odciski palców.',
    ]);
  });

  it('fakt z akt bez godziny w cytacie dostaje godzinę z dowodu', () => {
    const f = evid('ev-a', { time: at('21:35'), quote: 'osoba wchodzi przez drzwi zaplecza' });
    expect(establishedFactsFrom(undefined, [f], 10, 18)[0].fact).toBe('Godz. 21:35: Osoba wchodzi przez drzwi zaplecza.');
  });
});
