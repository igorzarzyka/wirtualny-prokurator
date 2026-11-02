/** Okno zgonu sprawy. Istotność kłamstwa liczy `chargeRelevance` w `factRelations.ts`. */

import type { CaseData } from '../types';
import { timeToMinutes } from './timelineMerge';

/**
 * Okno zgonu w minutach. `victim.deathTime` to tekst (zwykle zakres), więc wyciągamy z niego godziny. Bez
 * godziny — `null`.
 */
export function deathWindowMinutes(caseData: CaseData): { from: number; to: number } | null {
  const raw = caseData?.victim?.deathTime ?? '';
  const found = (raw.match(/\d{1,2}:\d{2}/g) ?? [])
    .map((t) => timeToMinutes(t))
    .filter((m): m is number => m !== null);
  if (found.length === 0) return null;
  return { from: found[0], to: found.length > 1 ? found[1] : found[0] };
}
