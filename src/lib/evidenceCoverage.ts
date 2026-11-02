/** Pokrycie materiału dowodowego: ile zaplanowanych dowodów przedstawiono, a ile pominięto. */

import type { CaseData, Message } from '../types';
import { effectiveConfrontationSequence } from '../agents/pipeline';

export interface EvidenceCoverage {
  /** Dowody, które przesłuchanie miało wykorzystać. */
  planned: string[];
  /** Zaplanowane dowody przywołane w pytaniu prokuratora. */
  confronted: string[];
  /** Zaplanowane, ale nieużyte. */
  skipped: string[];
  /** Przywołane spoza planu (np. dowód sceny). */
  extraCited: string[];
  /** Dowody-kontekst (miejsce znalezienia ciała). */
  sceneEvidence: string[];
}

/** Bez powtórzeń, w kolejności pierwszego wystąpienia. */
function dedupe(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Rozliczenie dowodów względem protokołu. `planned` bierzemy z `effectiveConfrontationSequence` (tej samej
 * kolejności co przesłuchanie). Pomijamy dowody `kind === 'scene'` i id bez dowodu w sprawie.
 */
export function computeEvidenceCoverage(caseData: CaseData, messages: Message[]): EvidenceCoverage {
  const evidence = caseData?.keyEvidence ?? [];
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const sceneEvidence = evidence.filter((e) => e.kind === 'scene').map((e) => e.id);

  const planned = dedupe(effectiveConfrontationSequence(caseData)).filter((id) => {
    const e = byId.get(id);
    return !!e && e.kind !== 'scene';
  });

  // Liczy się tylko przywołanie w pytaniu prokuratora.
  const cited = dedupe(
    (messages ?? [])
      .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
      .map((m) => m.citedEvidenceId as string)
  );
  const citedSet = new Set(cited);
  const plannedSet = new Set(planned);

  return {
    planned,
    confronted: planned.filter((id) => citedSet.has(id)),
    skipped: planned.filter((id) => !citedSet.has(id)),
    extraCited: cited.filter((id) => !plannedSet.has(id)),
    sceneEvidence,
  };
}
