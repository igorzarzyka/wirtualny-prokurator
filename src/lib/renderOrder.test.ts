/** Martwa strefa `const` w ciele komponentu — blokada na klasę błędu, która wyłącza całą aplikację.
 *
 *  `const x = useMemo(...)` użyty WYŻEJ, niż został zadeklarowany, jest poprawny dla TypeScriptu
 *  (odwołanie siedzi w callbacku, więc kompilator nie wie, kiedy się wykona), a w czasie renderu rzuca
 *  `ReferenceError` i użytkownik dostaje ekran błędu zamiast aplikacji. Zwykły test jednostkowy tego
 *  nie złapie, bo komponenty nie są renderowane w testach.
 *
 *  Ten test czyta pliki komponentów jako tekst i sprawdza kolejność: każda stała z hooka musi być
 *  zadeklarowana przed pierwszym użyciem w ciele TEGO SAMEGO komponentu. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');

/** Pliki komponentów i linia, od której zaczyna się ciało głównego komponentu. Kod NAD nią
 *  (funkcje pomocnicze, typy propsów) ma własne zakresy i nie podlega tej regule. */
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
