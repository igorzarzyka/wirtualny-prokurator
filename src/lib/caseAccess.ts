import { CaseData } from '../types';

type Evidence = CaseData['keyEvidence'][number];

/** Dowód z miejscem znalezienia ciała — kontekst, a nie materiał do konfrontacji. Rozpoznawany tylko po polu `kind`. */
export function crimeSceneEvidence(caseData: CaseData): Evidence | undefined {
  return caseData.keyEvidence?.find((e) => e.kind === 'scene');
}

/** Dowody do konfrontacji — wszystkie poza `scene`. Kolejność ustala `effectiveConfrontationSequence`. */
export function confrontableEvidence(caseData: CaseData): Evidence[] {
  return (caseData.keyEvidence ?? []).filter((e) => e.kind !== 'scene');
}
