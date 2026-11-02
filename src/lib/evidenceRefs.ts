/**
 * Zamienia identyfikatory na nazwy w tekście dla człowieka. Stosowane do każdego pola prozy werdyktu; id
 * zostają tylko w polach technicznych.
 */

import type { CaseData } from '../types';
import { inQuotes } from './quoteParts';
import { declineNamesInText, replaceIdsWithNames } from './nameCases';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Czy wszystkie nazwy stoją już przed nawiasem (nawias jest wtedy zbędny). */
function alreadyNamed(labels: string[], whole: string, offset: number): boolean {
  const before = whole.slice(Math.max(0, offset - 120), offset).toLowerCase();
  return labels.every((l) => before.includes(l.toLowerCase()));
}

export function humanizeRefs(text: string, caseData: CaseData): string {
  if (!text) return text;
  let out = text;

  const evidence = [...(caseData?.keyEvidence ?? [])]
    .filter((e) => e.id)
    .sort((a, b) => b.id.length - a.id.length);  // najdłuższe najpierw
  const labelOf = new Map(evidence.map((e) => [e.id.toLowerCase(), (e.label || e.id).trim()]));
  const idAlt = evidence.map((e) => escapeRe(e.id)).join('|');

  if (idAlt) {
    // 1. Nawias z samymi identyfikatorami.
    const group = new RegExp(`\\s*[(\\[]\\s*((?:${idAlt})(?:\\s*[,;/]\\s*(?:${idAlt}))*)\\s*[)\\]]`, 'gi');
    out = out.replace(group, (_m: string, ids: string, offset: number, whole: string) => {
      const labels = ids.split(/\s*[,;/]\s*/).map((id) => labelOf.get(id.toLowerCase()) ?? id);
      return alreadyNamed(labels, whole, offset) ? '' : ` (${labels.map((l) => `„${l}"`).join(', ')})`;
    });
    // 2. Identyfikator w zdaniu.
    out = out.replace(new RegExp(`(?<![\\w-])(?:${idAlt})(?![\\w-])`, 'gi'), (id) => `${inQuotes(labelOf.get(id.toLowerCase()) ?? id)}`);
  }

  // 3. Nieznane identyfikatory usuwamy.
  out = out.replace(/\s*[([]\s*ev-[\w-]+(?:\s*[,;/]\s*ev-[\w-]+)*\s*[)\]]/gi, '');
  out = out.replace(/(?<![\w-])ev-[\w-]+(?![\w-])/gi, '');

  // 4. Id osób → imię i nazwisko w odpowiednim przypadku.
  const people = caseData?.suspects ?? [];
  for (const s of people) {
    const id = escapeRe(s.id);
    out = out.replace(new RegExp(`\\s*[(\\[]\\s*${id}\\s*[)\\]]`, 'g'), (_m: string, offset: number, whole: string) =>
      alreadyNamed([s.fullName], whole, offset) ? '' : ` (${s.fullName})`
    );
  }
  out = replaceIdsWithNames(out, people);
  // 5. Nazwisko w mianowniku tam, gdzie zdanie wymaga innego przypadku.
  out = declineNamesInText(out, people);

  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/** Nazwa dowodu zamiast id. */
export function evidenceLabel(caseData: CaseData, id: string): string {
  return (caseData?.keyEvidence ?? []).find((e) => e.id === id)?.label?.trim() || 'dowód spoza katalogu';
}
