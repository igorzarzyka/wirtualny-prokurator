/**
 * Fakty i ustalenia bieżącej sesji. Korzystają z nich maszyna stanów, prokurator, graf, karty i werdykt.
 * Ustalenia liczymy od nowa z całej listy faktów.
 */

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

/** Ustalenia z faktów sesji i faktów dowodów. */
export function recomputeFindings(caseData: CaseData, withEvidence: SessionEvidence = evidence): Findings {
  // Brak faktów z akt w tej turze nie kasuje już zapisanych.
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

/** Dopisuje fakty odpowiedzi i zwraca ustalenia, które z niej wynikły. */
export function recordClaims(newClaims: Fact[], caseData: CaseData, withEvidence: SessionEvidence): Findings {
  const fresh = newClaims.filter((c) => !claims.some((x) => x.id === c.id));
  claims = [...claims, ...fresh];
  recomputeFindings(caseData, withEvidence);
  return findingsInvolving(findings, fresh.map((c) => c.id));
}
