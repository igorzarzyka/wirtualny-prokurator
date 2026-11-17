/** Cytat bez didaskaliów i markdownu. */

import { describe, expect, it } from 'vitest';
import { cleanQuote } from '../../../src/lib/quoteClean';

describe('cleanQuote', () => {
  it('usuwa didaskalia z transkryptu', () => {
    expect(cleanQuote('Nie chciałem tego (głos się łamie), to był wypadek.')).toBe(
      'Nie chciałem tego, to był wypadek.'
    );
  });

  it('usuwa didaskalia zapisane kursywą, ale nie wyróżnione słowo zdania', () => {
    // Pojedynczego słowa w gwiazdkach nie usuwamy.
    expect(cleanQuote('*milczy przez chwilę* Dobrze, powiem prawdę.')).toBe('Dobrze, powiem prawdę.');
    expect(cleanQuote('To **nie** ja.')).toBe('To nie ja.');
    expect(cleanQuote('(wzdycha) Dobrze.')).toBe('Dobrze.');
  });

  it('nie rusza nawiasu z treścią: godziną, liczbą albo nazwiskiem', () => {
    expect(cleanQuote('Wyszedłem (około 21:00) i wróciłem po godzinie.')).toContain('(około 21:00)');
    expect(cleanQuote('Byłem tam (z Markiem Dudą).')).toContain('(z Markiem Dudą)');
  });

  it('nie zostawia podwójnych spacji ani spacji przed przecinkiem', () => {
    expect(cleanQuote('Tak *(cicho)* , to prawda.')).toBe('Tak, to prawda.');
  });
});
