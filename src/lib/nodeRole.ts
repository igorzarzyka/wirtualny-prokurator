/**
 * Rola węzła w grafie zeznań. Kolejność: ofiara i przesłuchiwani, przyznanie, potem polaryzacja przed statusem
 * (potwierdzone alibi nie może być czerwone).
 */

import type { CaseData, TestimonyNode } from '../types';

export type NodeRole = 'victim' | 'suspect' | 'admission' | 'contradiction' | 'supporting' | 'evidence' | 'parsed';

export function nodeRole(node: TestimonyNode, caseData: CaseData): NodeRole {
  if (node.id === 'victim') return 'victim';
  if ((caseData?.suspects ?? []).some((s) => s.id === node.id)) return 'suspect';
  if (node.admission) return 'admission';
  // Fakt, który obalił własną wersję osoby, jest sprzecznością także w sprawie ubocznej.
  if ((node.refutesClaimOf ?? []).length > 0) return 'contradiction';
  if (node.polarity === 'exculpatory') return 'supporting';
  if (node.status === 'contradiction') return 'contradiction';
  // Potwierdzenie (dowodem albo świadkiem) jest zielone.
  if (node.status === 'confirmed') return 'supporting';
  // Dowód okazany bez rozstrzygnięcia — osobny kształt.
  if (node.type === 'evidence') return 'evidence';
  return 'parsed';
}
