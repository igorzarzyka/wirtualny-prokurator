import { describe, expect, it } from 'vitest';
import { sentenceBounds, sentenceContaining } from './timelineExtraction';

describe('sentenceContaining', () => {
  it('zwraca całe zdanie zawierające pozycję dopasowania', () => {
    const text = 'Pierwsze zdanie. Drugie zdanie z ważnym faktem. Trzecie zdanie.';
    const idx = text.indexOf('ważnym');
    const sentence = sentenceContaining(text, idx, idx + 6);
    expect(sentence).toContain('Drugie zdanie z ważnym faktem');
    expect(sentence).not.toContain('Pierwsze');
    expect(sentence).not.toContain('Trzecie');
  });

  it('przycina długi cytat do maxLen', () => {
    const text = 'X'.repeat(200) + '.';
    const quote = sentenceContaining(text, 0, 1, 50);
    expect(quote.length).toBeLessThanOrEqual(50);
  });
});

describe('sentenceBounds', () => {
  it('poprawnie wyznacza granice pojedynczego zdania', () => {
    const text = 'Ala ma kota. Kot ma Alę. Koniec.';
    const idx = text.indexOf('Kot ma');
    const { start, end } = sentenceBounds(text, idx, idx + 6);
    // sentenceBounds zatrzymuje się DOKŁADNIE na znaku interpunkcyjnym (wyklucza go z zakresu).
    expect(text.slice(start, end).trim()).toBe('Kot ma Alę');
  });
});

