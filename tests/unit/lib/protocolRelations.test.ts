/** Powiązania grafu w protokole. */

import { describe, expect, it } from 'vitest';
import type { TestimonyLink, TestimonyNode } from '../../../src/types';
import { keyRelations } from '../../../src/lib/protocolRelations';

const node = (id: string, label: string): TestimonyNode => ({
  id,
  label,
  type: 'event',
  suspects: [],
  status: 'unverified',
});

describe('keyRelations — tylko sprzeczności i potwierdzenia', () => {
  const nodes = [
    node('a', 'Rejestr bramy: wyjście o 18:40'),
    node(
      'b',
      'cały wieczór siedziałem w pracowni i nigdzie się nie ruszałem aż do późnej nocy, bo kończyłem zamówienie'
    ),
    node('c', 'Bilet parkingowy'),
  ];
  const links: TestimonyLink[] = [
    { source: 'c', target: 'a', type: 'relates' },
    { source: 'a', target: 'c', type: 'supports' },
    { source: 'a', target: 'b', type: 'contradicts' },
    { source: 'a', target: 'b', type: 'contradicts' },
  ];

  it('pomija zwykłe powiązania, sprzeczności idą pierwsze, bez powtórzeń', () => {
    const lines = keyRelations(links, nodes);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Rejestr bramy: wyjście o 18:40 — przeczy: /);
    expect(lines[1]).toBe('Rejestr bramy: wyjście o 18:40 — potwierdza: Bilet parkingowy');
  });

  it('długą etykietę ucina na granicy słowa', () => {
    const [first] = keyRelations(links, nodes);
    expect(first.endsWith('…')).toBe(true);
    expect(first).not.toMatch(/\s…$/);
    expect(first).toContain('przeczy: cały wieczór siedziałem w pracowni');
  });
});
