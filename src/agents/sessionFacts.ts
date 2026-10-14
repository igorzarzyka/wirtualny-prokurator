/** Fakty i ustalenia bieżącej sesji przesłuchania.
 *
 *  Jedno miejsce, z którego czytają: maszyna stanów (dociśnięcie świeżej sprzeczności), prokurator
 *  (rozbieżności między świadkami), graf, karta osoby i werdykt. Każda odpowiedź dopisuje swoje
 *  fakty, a ustalenia są liczone od nowa z CAŁEJ listy — deterministycznie, bez modelu. */

import type { CaseData } from '../types';
import { EMPTY_REGISTRY, type CaseRegistry, type Fact } from '../lib/facts';
import { canonicalizeFact } from '../lib/factNormalize';
import { relationContext } from '../lib/factRelations';
import { EMPTY_FINDINGS, deriveFindings, findingsInvolving, type Findings } from '../lib/findings';

export interface SessionEvidence {
  registry: CaseRegistry;
  facts: Fact[];
  status: 'ok' | 'unavailable';
}

let claims: Fact[] = [];
let findings: Findings = EMPTY_FINDINGS;
let evidence: SessionEvidence = { registry: EMPTY_REGISTRY, facts: [], status: 'unavailable' };

export function resetSessionFacts(): void {
  claims = [];
  findings = EMPTY_FINDINGS;
  evidence = { registry: EMPTY_REGISTRY, facts: [], status: 'unavailable' };
}

export function sessionClaims(): Fact[] {
  return claims;
}

export function sessionFindings(): Findings {
  return findings;
}

export function sessionEvidence(): SessionEvidence {
  return evidence;
}

/** Ustalenia z bieżących faktów sesji i podanych faktów dowodów. */
export function recomputeFindings(caseData: CaseData, withEvidence: SessionEvidence = evidence): Findings {
  // Brak faktów z akt w tej turze (ekstrakcja jeszcze trwa) nie kasuje tych, które już są.
  if (withEvidence.status === 'ok' || evidence.status !== 'ok') evidence = withEvidence;
  claims = claims.map((c) => canonicalizeFact(c, evidence.registry));
  findings = deriveFindings({
    claims,
    evidenceFacts: evidence.facts,
    ctx: relationContext(caseData, evidence.registry),
    caseData,
  });
  return findings;
}

/** Dopisuje fakty nowej odpowiedzi i zwraca ustalenia, które ta odpowiedź odsłoniła. */
export function recordClaims(newClaims: Fact[], caseData: CaseData, withEvidence: SessionEvidence): Findings {
  const fresh = newClaims.filter((c) => !claims.some((x) => x.id === c.id));
  claims = [...claims, ...fresh];
  recomputeFindings(caseData, withEvidence);
  return findingsInvolving(findings, fresh.map((c) => c.id));
}
