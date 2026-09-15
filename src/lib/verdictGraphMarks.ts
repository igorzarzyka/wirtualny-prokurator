/** Graf zgodny z werdyktem — czysta logika, bez Reacta.
 *
 *  Powód istnienia: kolor dowodu w grafie zależał wyłącznie od oceny modelu w jednej turze
 *  przesłuchania. Skutki z raportu testera:
 *  - „Głosy kłótni" zostały zielone, choć werdykt wymienił je jako dowód obalający wersję podejrzanego —
 *    oznaczany był tylko jeden dowód na kłamstwo (`evidenceId`), a drugi, wymieniony z nazwy, nie;
 *  - analogiczne dowody alibi osób oczyszczonych raz były zielone („Rachunek za dostawę"), a raz szare
 *    („Wydruk z kasy"), zależnie od tego, jak model ocenił je w danej turze.
 *
 *  Po werdykcie decyduje reguła, jednakowa dla każdej sprawy:
 *  - CZERWONY — dowód obalił twierdzenie osoby (z `evidenceId` kłamstwa albo wymieniony z nazwy
 *    w `evidenceContradicting`);
 *  - ZIELONY — dowód okazany osobie oczyszczonej, który nie obalił żadnego jej twierdzenia, potwierdza
 *    jej wersję. Czerwony zawsze wygrywa; miejsce znalezienia ciała nigdy nie jest zielone. */

import type { CaseData, CrossWitnessContradiction, Message, TestimonyLink, TestimonyNode, VerdictReasoning } from '../types';
import { evidenceTargets } from './mapMarkers';
import { assessSuspects } from './suspectAssessment';
import { contentTokens, sharedTokenCount } from './textLabels';

export interface VerdictNodeMarks {
  /** Dowód → osoby, których twierdzenie obalił. */
  refutes: Map<string, string[]>;
  /** Dowód → osoba oczyszczona, której wersję potwierdza. */
  supports: Map<string, string>;
}

export interface VerdictMarksInput {
  caseData: CaseData;
  messages: Message[];
  nodes: TestimonyNode[];
  crossWitness: CrossWitnessContradiction[];
  reasoning: VerdictReasoning;
}

/** Dowody z akt wymienione z nazwy w tekście. Wymagamy co najmniej połowy znaczących słów etykiety
 *  (i nie mniej niż dwóch), żeby dwa ogólne słowa („zeznanie pracownicy") nie wskazały złego dowodu. */
export function evidenceNamedIn(text: string, caseData: CaseData): string[] {
  if (!text?.trim()) return [];
  return (caseData.keyEvidence ?? [])
    .filter((e) => {
      const size = contentTokens(e.label ?? '').size;
      if (size === 0) return false;
      const need = Math.min(size, Math.max(2, Math.ceil(size / 2)));
      return sharedTokenCount(e.label ?? '', text) >= need;
    })
    .map((e) => e.id);
}

export function verdictNodeMarks(input: VerdictMarksInput): VerdictNodeMarks {
  const { caseData, messages, nodes, crossWitness, reasoning } = input;
  const known = new Set((caseData.keyEvidence ?? []).map((e) => e.id));
  const refutes = new Map<string, string[]>();
  const addRefute = (id: string, who: string) =>
    refutes.set(id, Array.from(new Set([...(refutes.get(id) ?? []), who])));

  for (const lie of reasoning.detectedLies ?? []) {
    if (!lie.suspectId) continue;
    if (lie.evidenceId && known.has(lie.evidenceId)) addRefute(lie.evidenceId, lie.suspectId);
    for (const id of evidenceNamedIn(lie.evidenceContradicting, caseData)) addRefute(id, lie.suspectId);
  }

  // Status liczony z materiału sprzed oznaczenia. Oznaczamy wyłącznie osoby już oczyszczone, więc
  // dodatkowe potwierdzenie nie może zmienić ich statusu — wynik jest stabilny.
  const cleared = new Set(
    assessSuspects({ caseData, messages, nodes, crossWitness, reasoning })
      .filter((a) => a.standing === 'cleared')
      .map((a) => a.suspectId)
  );
  const targets = evidenceTargets(messages);
  const supports = new Map<string, string>();
  for (const e of caseData.keyEvidence ?? []) {
    if (e.kind === 'scene') continue;
    const who = targets[e.id];
    if (!who || !cleared.has(who)) continue;
    if ((refutes.get(e.id) ?? []).includes(who)) continue;
    const node = nodes.find((n) => n.id === e.id);
    if (node && (node.refutesClaimOf ?? []).includes(who)) continue;
    // Dowód, który w przesłuchaniu wyszedł jako obciążający, nie zmienia się w potwierdzenie.
    if (node && node.status === 'contradiction' && node.polarity !== 'exculpatory') continue;
    supports.set(e.id, who);
  }
  return { refutes, supports };
}

/** Nakłada znaczniki na węzły. Zwraca TĘ SAMĄ tablicę, gdy nic się nie zmieniło. */
export function applyVerdictNodeMarks(nodes: TestimonyNode[], marks: VerdictNodeMarks, caseData: CaseData): TestimonyNode[] {
  const uniq = (list: string[]) => Array.from(new Set(list));
  let changed = false;
  const next = nodes.map((n) => {
    let out = n;
    const who = marks.refutes.get(n.id);
    if (who) {
      const merged = uniq([...(n.refutesClaimOf ?? []), ...who]);
      if (merged.length !== (n.refutesClaimOf ?? []).length) out = { ...out, refutesClaimOf: merged };
    }
    const supporter = marks.supports.get(n.id);
    if (supporter) {
      const by = out.outcomeBy ?? [];
      if (out.polarity !== 'exculpatory' || !by.includes(supporter)) {
        out = { ...out, status: 'confirmed', polarity: 'exculpatory', outcomeBy: uniq([...by, supporter]) };
      }
    }
    if (out !== n) changed = true;
    return out;
  });

  const present = new Set(nodes.map((n) => n.id));
  for (const e of caseData.keyEvidence ?? []) {
    if (present.has(e.id)) continue;
    const who = marks.refutes.get(e.id);
    const supporter = marks.supports.get(e.id);
    if (who) {
      next.push({ id: e.id, label: e.label, type: e.type, suspects: e.suspectIds, status: 'unverified', refutesClaimOf: who });
      changed = true;
    } else if (supporter) {
      next.push({
        id: e.id,
        label: e.label,
        type: e.type,
        suspects: e.suspectIds,
        status: 'confirmed',
        polarity: 'exculpatory',
        outcomeBy: [supporter],
      });
      changed = true;
    }
  }
  return changed ? next : nodes;
}

/** Krawędzie do oznaczonych dowodów: osoba → dowód obalający (`contradicts`) i osoba → dowód
 *  potwierdzający (`supports`). Zwraca TĘ SAMĄ tablicę, gdy niczego nie brakuje. */
export function withVerdictLinks(links: TestimonyLink[], marks: VerdictNodeMarks): TestimonyLink[] {
  const add: TestimonyLink[] = [];
  const has = (source: string, target: string, type: TestimonyLink['type']) =>
    [...links, ...add].some((l) => l.source === source && l.target === target && l.type === type);
  for (const [id, who] of marks.refutes) {
    for (const s of who) if (!has(s, id, 'contradicts')) add.push({ source: s, target: id, type: 'contradicts' });
  }
  for (const [id, s] of marks.supports) {
    if (!has(s, id, 'supports')) add.push({ source: s, target: id, type: 'supports' });
  }
  return add.length > 0 ? [...links, ...add] : links;
}
