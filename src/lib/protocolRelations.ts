/** Najważniejsze powiązania grafu w formie tekstu do protokołu. */

import type { TestimonyLink, TestimonyNode } from '../types';
import { linkEndId } from './graphLinks';
import { truncateAtWord } from './timelineExtraction';

const LABEL_LIMIT = 70;
const LINK_WORD: Partial<Record<TestimonyLink['type'], string>> = {
  contradicts: 'przeczy',
  supports: 'potwierdza',
};

/** Sprzeczności i potwierdzenia z grafu: „A — przeczy: B”, bez powtórzeń i z etykietami uciętymi na słowie. */
export function keyRelations(links: TestimonyLink[], nodes: TestimonyNode[], limit = 20): string[] {
  const label = (id: string) => truncateAtWord(nodes.find((n) => n.id === id)?.label ?? id, LABEL_LIMIT);
  const lines = links
    .filter((l) => LINK_WORD[l.type])
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'contradicts' ? -1 : 1))
    .map((l) => `${label(linkEndId(l.source))} — ${LINK_WORD[l.type]}: ${label(linkEndId(l.target))}`);
  return Array.from(new Set(lines)).slice(0, limit);
}
