/** Zamiana wewnętrznych identyfikatorów na nazwy w tekście czytanym przez człowieka.
 *
 *  Uzasadnienie werdyktu nie może zawierać kluczy w rodzaju „(ev-odcisk-palca-3)" czy „S2" —
 *  prokurator nie pisze ich w akcie oskarżenia. Prompt prosi o nazwy, ale model 70B i tak czasem
 *  wstawia identyfikator, więc to jest deterministyczna siatka
 *  bezpieczeństwa stosowana do KAŻDEGO pola prozy werdyktu. Identyfikatory zostają wyłącznie
 *  w polach technicznych (sourceEvidenceIds, evidenceId), gdzie służą do powiązań w UI. */

import type { CaseData } from '../types';
import { inQuotes } from './quoteParts';
import { declineNamesInText, replaceIdsWithNames } from './nameCases';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Czy wszystkie nazwy padły już tuż przed nawiasem — wtedy nawias jest zbędnym powtórzeniem. */
function alreadyNamed(labels: string[], whole: string, offset: number): boolean {
  const before = whole.slice(Math.max(0, offset - 120), offset).toLowerCase();
  return labels.every((l) => before.includes(l.toLowerCase()));
}

export function humanizeRefs(text: string, caseData: CaseData): string {
  if (!text) return text;
  let out = text;

  const evidence = [...(caseData?.keyEvidence ?? [])]
    .filter((e) => e.id)
    .sort((a, b) => b.id.length - a.id.length); // najdłuższe najpierw: „ev-1-a" przed „ev-1"
  const labelOf = new Map(evidence.map((e) => [e.id.toLowerCase(), (e.label || e.id).trim()]));
  const idAlt = evidence.map((e) => escapeRe(e.id)).join('|');

  if (idAlt) {
    // 1. Nawias z samymi identyfikatorami: „statuetka (ev-odcisk-3)", „[ev-1, ev-2]".
    const group = new RegExp(`\\s*[(\\[]\\s*((?:${idAlt})(?:\\s*[,;/]\\s*(?:${idAlt}))*)\\s*[)\\]]`, 'gi');
    out = out.replace(group, (_m: string, ids: string, offset: number, whole: string) => {
      const labels = ids.split(/\s*[,;/]\s*/).map((id) => labelOf.get(id.toLowerCase()) ?? id);
      return alreadyNamed(labels, whole, offset) ? '' : ` (${labels.map((l) => `„${l}"`).join(', ')})`;
    });
    // 2. Goły identyfikator w zdaniu.
    out = out.replace(new RegExp(`(?<![\\w-])(?:${idAlt})(?![\\w-])`, 'gi'), (id) => `${inQuotes(labelOf.get(id.toLowerCase()) ?? id)}`);
  }

  // 3. Identyfikatory spoza katalogu (zmyślone przez model) znikają, zamiast straszyć w tekście.
  out = out.replace(/\s*[([]\s*ev-[\w-]+(?:\s*[,;/]\s*ev-[\w-]+)*\s*[)\]]/gi, '');
  out = out.replace(/(?<![\w-])ev-[\w-]+(?![\w-])/gi, '');

  // 4. Identyfikatory osób → imię i nazwisko W PRZYPADKU, którego wymaga zdanie („Alibi S1" →
  //    „Alibi Kamila Grabowskiego", nie „Alibi Kamil Grabowski").
  const people = caseData?.suspects ?? [];
  for (const s of people) {
    const id = escapeRe(s.id);
    out = out.replace(new RegExp(`\\s*[(\\[]\\s*${id}\\s*[)\\]]`, 'g'), (_m: string, offset: number, whole: string) =>
      alreadyNamed([s.fullName], whole, offset) ? '' : ` (${s.fullName})`
    );
  }
  out = replaceIdsWithNames(out, people);
  // 5. Nazwisko wpisane przez model w mianowniku po słowie wymagającym innego przypadku.
  out = declineNamesInText(out, people);

  return out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .trim();
}

/** Nazwa dowodu do wyświetlenia zamiast jego identyfikatora. */
export function evidenceLabel(caseData: CaseData, id: string): string {
  return (caseData?.keyEvidence ?? []).find((e) => e.id === id)?.label?.trim() || 'dowód spoza katalogu';
}
