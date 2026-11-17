import { describe, expect, it } from 'vitest';
import { quoteAround, sentenceContaining, truncateAtWord } from '../../../src/lib/timelineExtraction';

describe('cytaty do dymków — nigdy w pół słowa', () => {
  it('truncateAtWord tnie na spacji i dodaje wielokropek', () => {
    const out = truncateAtWord('Zajmowałam się organizacją przyjęcia dla gości z zagranicy przez cały wieczór', 40);
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out).not.toMatch(/\s…$/);
    expect('Zajmowałam się organizacją przyjęcia dla gości z zagranicy przez cały wieczór').toContain(out.slice(0, -1));
  });

  it('wielokropek i skrót „ul." w środku zdania nie kończą cytatu', () => {
    const text = 'Poszłam na ul. Mokotowską i... wtedy go zobaczyłam. Potem wróciłam.';
    expect(sentenceContaining(text, text.indexOf('zobaczyłam'), text.indexOf('zobaczyłam') + 3)).toBe(
      'Poszłam na ul. Mokotowską i... wtedy go zobaczyłam'
    );
  });

  it('quoteAround bierze zdanie z nazwą miejsca, także odmienioną', () => {
    const text = 'Najpierw byłam w biurze. Potem kolacja w Trattorii Nova, do wpół do jedenastej. Wróciłam taksówką.';
    expect(quoteAround(text, 'Trattoria Nova')).toBe('Potem kolacja w Trattorii Nova, do wpół do jedenastej');
  });

  it('bez nazwy w tekście — początek wypowiedzi przycięty na granicy słowa', () => {
    const out = quoteAround(
      'Rozmawialiśmy długo o różnych sprawach związanych z projektem i jego terminami.',
      'Hotel Katowice',
      30
    );
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(30);
  });
});
