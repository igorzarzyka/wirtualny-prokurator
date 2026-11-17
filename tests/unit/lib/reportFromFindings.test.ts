/** Raport z ustaleń — kolejność i postać faktów. */

import { describe, expect, it } from 'vitest';
import { at, evid, testCase } from '../../fixtures/factFixtures';
import { establishedFactsFrom } from '../../../src/lib/reportFromFindings';

describe('establishedFactsFrom', () => {
  it('ustalone fakty są w kolejności czasu sprawy (także przez północ), fakty bez godziny na końcu', () => {
    const late = evid('ev-a', { time: at('00:30'), quote: 'telefon ofiary zalogował się o 00:30' });
    const noTime = evid('ev-b', { quote: 'na klamce odciski palców' });
    const early = evid('ev-c', { time: at('19:50'), quote: 'wyjście z budynku o 19:50' });
    const mid = evid('ev-d', { time: at('21:15'), quote: 'wejście o 21:15' });
    const out = establishedFactsFrom(undefined, [late, noTime, early, mid], 10, 18).map((f) => f.fact);
    expect(out).toEqual([
      'Wyjście z budynku o 19:50.',
      'Wejście o 21:15.',
      'Telefon ofiary zalogował się o 00:30.',
      'Na klamce odciski palców.',
    ]);
  });

  it('fakt z akt bez godziny w cytacie dostaje godzinę z dowodu', () => {
    const f = evid('ev-a', { time: at('21:15'), quote: 'osoba wchodzi przez boczne drzwi' });
    expect(establishedFactsFrom(undefined, [f], 10, 18)[0].fact).toBe('Godz. 21:15: Osoba wchodzi przez boczne drzwi.');
  });

  it('cytat z samą godziną dostaje nazwę zdarzenia z rejestru', () => {
    const registry = { places: [{ key: 'brama', name: 'brama' }], objects: [], scenePlaces: [] };
    const f = evid('ev-a', { predicate: 'departure', place: 'brama', time: at('19:50'), quote: 'ok. 19:50' });
    const [fact] = establishedFactsFrom(undefined, [f], 10, 18, testCase(), registry);
    expect(fact.fact).toBe('Adam Pierwszy — godz. 19:50: Wyjście — brama.');
  });
});
