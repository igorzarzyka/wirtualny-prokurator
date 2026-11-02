/**
 * Stała z hooka użyta przed deklaracją kompiluje się, ale w renderze rzuca `ReferenceError`. Test czyta pliki
 * komponentów jako tekst i sprawdza, że każda stała z hooka jest zadeklarowana przed pierwszym użyciem.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');

/** Pliki komponentów i linia, od której zaczyna się ciało komponentu. */
const COMPONENTS: Array<{ file: string; startsWith: RegExp }> = [
  { file: 'App.tsx', startsWith: /^export default function App\(/ },
  { file: 'components/map/CaseMap.tsx', startsWith: /^export const CaseMap/ },
  { file: 'components/timeline/CaseTimeline.tsx', startsWith: /^export const CaseTimeline|^export function CaseTimeline/ },
  { file: 'components/report/PrintableProtocol.tsx', startsWith: /^export const PrintableProtocol|^export function PrintableProtocol/ },
];

const HOOK_CONST = /^\s{2}const (\w+) = (useMemo|useCallback|useRef|useState|useReducer)\(/;

function usedBeforeDeclared(source: string, startsWith: RegExp): string[] {
  const lines = source.split('\n');
  const bodyStart = lines.findIndex((l) => startsWith.test(l));
  if (bodyStart < 0) return [];

  const declaredAt = new Map<string, number>();
  lines.forEach((line, i) => {
    const m = HOOK_CONST.exec(line);
    if (m && i > bodyStart && !declaredAt.has(m[1])) declaredAt.set(m[1], i);
  });

  const problems: string[] = [];
  for (const [name, at] of declaredAt) {
    const word = new RegExp(`(?<![\\w.])${name}(?![\\w])`);
    for (let i = bodyStart; i < at; i++) {
      const text = lines[i].trim();
      if (text.startsWith('//') || text.startsWith('*') || text.startsWith('/*')) continue;
      if (word.test(lines[i])) {
        problems.push(`${name}: użyte w linii ${i + 1}, zadeklarowane w ${at + 1}`);
        break;
      }
    }
  }
  return problems;
}

describe('kolejność deklaracji w komponentach', () => {
  it.each(COMPONENTS)('$file nie używa stałej przed jej deklaracją', ({ file, startsWith }) => {
    const source = readFileSync(join(ROOT, file), 'utf-8');
    expect(usedBeforeDeclared(source, startsWith)).toEqual([]);
  });
});
