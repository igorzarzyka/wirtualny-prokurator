/** Fakt trafia na kartę osoby tylko wtedy, gdy padł w JEJ odpowiedzi. Reguła ogólna: pytanie
 *  prokuratora cytuje cudze zeznania w każdej sprawie, więc bez tej bramki wątek jednej osoby
 *  potrafi wylądować w grafie drugiej. */

import { describe, expect, it } from 'vitest';
import { isGroundedInAnswer } from './entityGrounding';

describe('isGroundedInAnswer', () => {
  const question =
    'Panie Grabowski, Marek Duda zeznał, że przegrał przetarg na dostawę przez decyzję pokrzywdzonego. Jak Pan to wyjaśni?';

  it('odrzuca etykietę przepisaną z pytania, której nie ma w odpowiedzi', () => {
    const answer = 'Nie wiem nic o tej sprawie. Zajmowałem się wtedy wyłącznie sukcesją udziałów.';
    expect(isGroundedInAnswer('Konflikt o przetarg na dostawę', answer, question)).toBe(false);
  });

  it('przepuszcza etykietę przeformułowaną z odpowiedzi', () => {
    const answer = 'Nie wiem nic o tej sprawie. Zajmowałem się wtedy wyłącznie sukcesją udziałów.';
    expect(isGroundedInAnswer('Spór o sukcesję udziałów', answer, question)).toBe(true);
  });

  it('przepuszcza fakt, o który pytano i na który odpowiedziano — wspólny temat to nie przepisanie', () => {
    const answer = 'Tak, ten przetarg rzeczywiście przepadł, ale to była decyzja zarządu, nie moja.';
    expect(isGroundedInAnswer('Konflikt o przetarg na dostawę', answer, question)).toBe(true);
  });

  it('bez odpowiedzi do porównania niczego nie kasuje', () => {
    expect(isGroundedInAnswer('Cokolwiek o przetargu', '', question)).toBe(true);
  });

  it('pusta etykieta nie jest ugruntowana', () => {
    expect(isGroundedInAnswer('   ', 'dowolna odpowiedź', question)).toBe(false);
  });
});
