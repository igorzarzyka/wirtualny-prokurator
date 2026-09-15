/** Rola węzła w grafie zeznań — czysta decyzja, wydzielona z komponentu Cytoscape, żeby dało
 *  się ją zablokować testem bez uruchamiania silnika grafu.
 *
 *  Kolejność decyzji jest treścią tej funkcji:
 *  1. ofiara i przesłuchiwani — węzły-kotwice,
 *  2. PRZYZNANIE SIĘ — najmocniejszy materiał w sprawie; wcześniej ginęło jako zwykła szara
 *     „encja z zeznań" między „napięciem w firmie" a „relacją ojca i syna",
 *  3. polaryzacja PRZED statusem — potwierdzone alibi bywa jednocześnie sporne (przeczy cudzej
 *     wersji) i oczyszczające, a mimo to malowało się na czerwono jak dowód obalający. */

import type { CaseData, TestimonyNode } from '../types';

export type NodeRole = 'victim' | 'suspect' | 'admission' | 'contradiction' | 'supporting' | 'parsed';

export function nodeRole(node: TestimonyNode, caseData: CaseData): NodeRole {
  if (node.id === 'victim') return 'victim';
  if ((caseData?.suspects ?? []).some((s) => s.id === node.id)) return 'suspect';
  if (node.admission) return 'admission';
  // Fakt, który obalił WŁASNĄ wersję osoby (także w sprawie ubocznej), jest sprzecznością — nawet
  // gdy w sprawie zabójstwa ją oczyszcza. SMS-y obalające zaprzeczenie romansu świeciły na zielono
  // jak alibi, choć złapały świadka na kłamstwie.
  if ((node.refutesClaimOf ?? []).length > 0) return 'contradiction';
  if (node.polarity === 'exculpatory') return 'supporting';
  if (node.status === 'contradiction') return 'contradiction';
  return 'parsed';
}
