/** Graf zeznań budowany z faktów i ustaleń silnika, tak jak oś czasu. */

import type { CaseData, Message, SuspectId, TestimonyLink, TestimonyNode } from '../types';
import {
  ANYONE,
  LOCATION_PREDICATES,
  placeRelation,
  sameFreeName,
  sameStayOtherName,
  spanOf,
  stayHostIndex,
  timeAxis,
  type CaseRegistry,
  type Fact,
} from './facts';
import { crossWitnessFactIds, elementLabel, type Findings } from './findings';
import { factLabel, placeName } from './factLabel';
import { minutesToTime } from './timelineMerge';
import { truncateAtWord } from './timelineExtraction';

type Testimony = Fact & { origin: Extract<Fact['origin'], { kind: 'testimony' }> };

export interface FactGraphInput {
  caseData: CaseData;
  claims: Fact[];
  findings: Findings;
  registry: CaseRegistry;
  messages: Message[];
}

export interface FactGraph {
  nodes: TestimonyNode[];
  links: TestimonyLink[];
}

/** Znacznik zaprzeczenia w podpisie węzła. */
export const DENIED_MARK = '✗ ';

const unique = <T>(items: T[]) => Array.from(new Set(items));

/** Klucz węzła faktu (bez czasu — różne godziny to wersje, a nie osobne fakty). */
function nodeKey(f: Fact, place: (key: string | undefined) => string): string {
  if (LOCATION_PREDICATES.has(f.predicate)) return [f.subject, 'location', f.polarity, place(f.place)].join('|');
  if (f.predicate === 'action' && (f.crimeLink ?? 'none') !== 'none' && f.actionType && f.actionType !== 'other') {
    return [f.subject, 'action', f.polarity, f.actionType, 'element'].join('|');
  }
  return [
    f.subject,
    f.predicate,
    f.polarity,
    place(f.place),
    f.object ?? '',
    f.actionType ?? '',
    f.relationKind ?? '',
    f.channel ?? '',
  ].join('|');
}

/** Grupa miejsca: pierwsza nazwa tej samej rzeczy z rejestru albo z zeznań. */
function placeGrouping(registry: CaseRegistry): (key: string | undefined) => string {
  const seenFree: string[] = [];
  const top = [...registry.places.filter((p) => !p.within), ...registry.places.filter((p) => !!p.within)];
  return (key) => {
    if (!key) return '';
    if (key.startsWith('other:')) {
      const known = seenFree.find((k) => sameFreeName(k, key));
      if (known) return known;
      seenFree.push(key);
      return key;
    }
    return top.find((p) => placeRelation(p.key, key, registry) === 'same')?.key ?? key;
  };
}

/** Podpis zaprzeczenia „nikogo / z nikim” jako zdanie. */
function nobodyLabel(f: Fact, registry: CaseRegistry, caseData: CaseData): string {
  const female = caseData.suspects.find((s) => s.id === f.subject)?.gender === 'F';
  const where = placeName(f.place, registry, caseData);
  const head =
    f.predicate === 'sighting'
      ? `Nikogo nie ${female ? 'widziała' : 'widział'}`
      : f.channel === 'meet'
        ? `Z nikim się nie ${female ? 'spotkała' : 'spotkał'}`
        : `Z nikim się nie ${female ? 'kontaktowała' : 'kontaktował'}`;
  return where ? `${head} — ${where}` : head;
}

function clockOf(f: Fact): string | undefined {
  const m = f.time?.from ?? f.time?.to;
  return m === undefined ? undefined : minutesToTime(m);
}

export function graphFromFacts(input: FactGraphInput): FactGraph {
  const { caseData, findings, registry } = input;
  const messages = input.messages ?? [];
  const isSuspect = (id: string): id is SuspectId => caseData.suspects.some((s) => s.id === id);

  // Wersja porzucona po przyznaniu do czynu nie trafia do grafu.
  const withdrawn = new Set(findings.withdrawn ?? []);
  const refuted = new Set<string>([
    ...findings.lies.filter((l) => l.kind === 'evidence').map((l) => l.claimId),
    ...(findings.retracted ?? []),
  ]);
  const placeGroup = placeGrouping(registry);
  const testimony = (input.claims ?? [])
    .filter((f): f is Testimony => f.origin.kind === 'testimony' && !withdrawn.has(f.id))
    .sort((a, b) => a.origin.seq - b.origin.seq || (a.id < b.id ? -1 : 1));

  const nodes: TestimonyNode[] = [];
  const links: TestimonyLink[] = [];
  const nodeById = new Map<string, TestimonyNode>();
  const addNode = (n: TestimonyNode) => {
    if (nodeById.has(n.id)) return nodeById.get(n.id)!;
    nodes.push(n);
    nodeById.set(n.id, n);
    return n;
  };
  const addLink = (source: string, target: string, type: TestimonyLink['type']) => {
    if (source === target || !nodeById.has(source) || !nodeById.has(target)) return;
    const same = links.find((l) => l.source === source && l.target === target);
    if (!same) {
      links.push({ source, target, type });
      return;
    }
    // Relacja z ustalenia ma pierwszeństwo przed „dotyczy”.
    if (same.type === 'relates' && type !== 'relates') same.type = type;
  };

  // ── Osoby: ofiara i każdy, kto zeznawał albo o kim zeznano ──
  const speakers = unique(
    messages.filter((m) => m.sender === 'suspect' && isSuspect(m.suspectId)).map((m) => m.suspectId)
  );
  const subjects = testimony.flatMap((f) => [f.subject, f.object ?? '']).filter(isSuspect);
  const people = caseData.suspects.map((s) => s.id).filter((id) => speakers.includes(id) || subjects.includes(id));
  if (people.length === 0) return { nodes, links };
  addNode({ id: 'victim', label: caseData.victim.fullName, type: 'person', suspects: [], status: 'confirmed' });
  for (const id of people) {
    const s = caseData.suspects.find((x) => x.id === id)!;
    addNode({ id, label: s.fullName, type: 'person', suspects: [id], status: 'unverified' });
    addLink('victim', id, 'relates');
  }

  // ── Fakty z zeznań ──
  const nodeOfFact = new Map<string, string>();
  const groups = new Map<string, Testimony[]>();
  const axis = timeAxis(caseData);
  // Pobyt bez miejsca w czasie pobytu w znanym miejscu to ten sam węzeł (`stayHostIndex`).
  const placedStays = testimony.filter((f) => f.predicate === 'presence' && !!f.place && !!spanOf(f, axis));
  const hostOf = (f: Testimony): Testimony | undefined => {
    if (f.predicate !== 'presence' || f.place) return undefined;
    const span = spanOf(f, axis);
    if (!span) return undefined;
    const candidates = placedStays.filter((g) => g.subject === f.subject && g.polarity === f.polarity);
    const i = stayHostIndex(
      span,
      candidates.map((g) => spanOf(g, axis)!)
    );
    return i >= 0 ? candidates[i] : undefined;
  };
  // Ta sama rzecz podpisana tak samo to jeden węzeł.
  const labelKeys = new Map<string, string>();
  for (const f of testimony) {
    const host = hostOf(f);
    // Obalony pobyt nie łączy się z prawdziwym w tym samym miejscu.
    let key = `${host ? nodeKey(host, placeGroup) : nodeKey(f, placeGroup)}${refuted.has(f.id) ? '|obalone' : ''}`;
    if (!LOCATION_PREDICATES.has(f.predicate)) {
      const shown = [
        f.subject,
        f.predicate,
        f.polarity,
        f.actionType ?? '',
        f.channel ?? '',
        f.relationKind ?? '',
        f.place ?? '',
        factLabel(f, registry, caseData).toLowerCase(),
      ].join('|');
      const known = labelKeys.get(shown);
      if (known) key = known;
      else labelKeys.set(shown, key);
    }
    // Ten sam pobyt pod inną nazwą miejsca to jeden węzeł.
    if (!groups.has(key) && LOCATION_PREDICATES.has(f.predicate)) {
      for (const [k, list] of groups) {
        if (sameStayOtherName(list[0], f, registry, axis)) {
          key = k;
          break;
        }
      }
    }
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const admissionByFact = new Map(findings.admissions.map((a) => [a.factId, a]));
  for (const [key, facts] of groups) {
    const first = facts[0];
    const id = `fact:${key}`;
    const saidBy = unique(facts.map((f) => f.origin.speakerId));
    const admission = facts.map((f) => admissionByFact.get(f.id)).find(Boolean);
    // Zaprzeczenie dostaje podpis z pól faktu, a przeczenie niesie tylko znacznik.
    const location = LOCATION_PREDICATES.has(first.predicate);
    const stay = facts.find((f) => f.predicate === 'presence') ?? first;
    const nobody =
      first.polarity === 'denied' &&
      first.object === ANYONE &&
      (first.predicate === 'sighting' || first.predicate === 'contact');
    const grouped = first.predicate === 'action' && facts.length > 1 ? elementLabel(facts, registry, caseData) : '';
    const baseLabel = nobody
      ? nobodyLabel(first, registry, caseData)
      : grouped ||
        admission?.label?.trim() ||
        (location
          ? factLabel({ ...stay, label: undefined }, registry, caseData)
          : first.polarity === 'denied'
            ? factLabel({ ...first, label: undefined }, registry, caseData)
            : factLabel(first, registry, caseData));
    addNode({
      id,
      label: first.polarity === 'denied' && !nobody ? `${DENIED_MARK}${baseLabel}` : baseLabel,
      type: LOCATION_PREDICATES.has(first.predicate) ? 'location' : 'event',
      suspects: unique([...(isSuspect(first.subject) ? [first.subject] : []), ...saidBy]),
      status: 'unverified',
      polarity: 'neutral',
      quote: admission?.quote ?? first.quote,
      saidBy,
      factIds: facts.map((f) => f.id),
      ...(clockOf(first) ? { time: clockOf(first) } : {}),
      ...(admission
        ? { admission: true, admissionScope: admission.scope, status: 'confirmed', polarity: 'incriminating' }
        : {}),
    });
    for (const f of facts) nodeOfFact.set(f.id, id);
    for (const sp of saidBy) addLink(sp, id, 'relates');
    if (isSuspect(first.subject)) addLink(first.subject, id, 'relates');
    // Fakt o osobie (kontakt, widzenie, relacja, przemoc) łączy się z tą osobą.
    if (first.object && (first.object === 'victim' || isSuspect(first.object))) addLink(id, first.object, 'relates');
  }

  // ── Dowody z akt: okazane albo podstawa ustalenia ──
  const presentedTo = new Map<string, string[]>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || !m.citedEvidenceId) continue;
    presentedTo.set(m.citedEvidenceId, unique([...(presentedTo.get(m.citedEvidenceId) ?? []), m.suspectId]));
  }
  const evidenceIds = unique([
    ...presentedTo.keys(),
    ...findings.lies.map((l) => l.evidenceId).filter(Boolean),
    ...findings.confirmations.map((c) => c.evidenceId),
  ]);
  for (const evId of evidenceIds) {
    const ev = caseData.keyEvidence.find((e) => e.id === evId);
    if (!ev) continue;
    const refutes = unique(
      findings.lies.filter((l) => l.kind === 'evidence' && l.evidenceId === evId).map((l) => l.suspectId)
    );
    const confirms = findings.confirmations.filter((c) => c.evidenceId === evId && !refutes.includes(c.suspectId));
    const alibiFor = unique(confirms.filter((c) => c.alibi).map((c) => c.suspectId));
    const to = presentedTo.get(evId) ?? [];
    addNode({
      id: ev.id,
      label: ev.label,
      type: 'evidence',
      suspects: unique([...(ev.suspectIds ?? []), ...to, ...refutes, ...confirms.map((c) => c.suspectId)]).filter(
        isSuspect
      ),
      status: refutes.length > 0 ? 'contradiction' : confirms.length > 0 ? 'confirmed' : 'unverified',
      polarity: refutes.length > 0 ? 'incriminating' : alibiFor.length > 0 ? 'exculpatory' : 'neutral',
      ...(refutes.length > 0
        ? { refutesClaimOf: refutes, outcomeBy: refutes }
        : confirms.length > 0
          ? { outcomeBy: unique(confirms.map((c) => c.suspectId)) }
          : {}),
      ...(ev.time ? { time: ev.time } : {}),
    });
    for (const sid of to) addLink(sid, ev.id, 'relates');
  }

  // ── Ustalenia: kolory węzłów i krawędzie ──
  const mark = (factId: string, patch: (n: TestimonyNode) => void) => {
    const nid = nodeOfFact.get(factId);
    const n = nid ? nodeById.get(nid) : undefined;
    if (n) patch(n);
  };
  const refute = (suspectId: string) => (n: TestimonyNode) => {
    if (n.admission) return;
    n.status = 'contradiction';
    n.polarity = 'incriminating';
    n.outcomeBy = unique([...(n.outcomeBy ?? []), suspectId]);
  };
  const confirm = (exculpatory: boolean) => (n: TestimonyNode) => {
    if (n.admission || n.status === 'contradiction') return;
    n.status = 'confirmed';
    if (exculpatory) n.polarity = 'exculpatory';
  };

  for (const lie of findings.lies) {
    mark(lie.claimId, refute(lie.suspectId));
    const claimNode = nodeOfFact.get(lie.claimId);
    if (!claimNode) continue;
    if (lie.kind === 'evidence') addLink(claimNode, lie.evidenceId, 'contradicts');
    else {
      // Niespójność wersji: każda wypowiedź grupy jest stroną sprzeczności.
      if (lie.kind === 'inconsistency')
        for (const id of [lie.basisFactId, ...(lie.factIds ?? [])]) mark(id, refute(lie.suspectId));
      for (const id of [lie.basisFactId, ...(lie.factIds ?? [])]) {
        const other = nodeOfFact.get(id);
        if (other && other !== claimNode) addLink(claimNode, other, 'contradicts');
      }
    }
  }
  for (const c of findings.confirmations) {
    mark(c.claimId, confirm(c.alibi));
    const claimNode = nodeOfFact.get(c.claimId);
    if (claimNode) addLink(claimNode, c.evidenceId, 'supports');
  }
  for (const w of findings.witnessSupport) {
    mark(w.claimId, confirm(false));
    const a = nodeOfFact.get(w.supportingId);
    const b = nodeOfFact.get(w.claimId);
    if (a && b) addLink(a, b, 'supports');
  }
  for (const x of findings.crossWitness) {
    const [a, b] = crossWitnessFactIds(x).map((id) => nodeOfFact.get(id));
    if (a && b) addLink(a, b, 'contradicts');
  }

  // ── Waga: co jest istotne dla zarzutu ── Waga wynika z ustaleń, a nie z etykiet.
  const highFacts = new Set<string>([
    ...findings.admissions.map((a) => a.factId),
    ...findings.lies.filter((l) => l.relevance === 'charge').flatMap((l) => [l.claimId, ...(l.factIds ?? [])]),
    ...findings.confirmations.filter((c) => c.alibi).map((c) => c.claimId),
    ...findings.crossWitness.filter((x) => x.severity === 'high').flatMap((x) => crossWitnessFactIds(x)),
  ]);
  const highEvidence = new Set<string>([
    ...findings.lies.filter((l) => l.relevance === 'charge' && l.evidenceId).map((l) => l.evidenceId),
    ...findings.confirmations.filter((c) => c.alibi).map((c) => c.evidenceId),
  ]);
  const linked = new Set<string>(links.filter((l) => l.type !== 'relates').flatMap((l) => [l.source, l.target]));
  for (const n of nodes) {
    if (n.type === 'person') continue;
    const high = n.admission || highEvidence.has(n.id) || (n.factIds ?? []).some((id) => highFacts.has(id));
    n.weight = high ? 'high' : linked.has(n.id) || n.status !== 'unverified' ? 'normal' : 'low';
  }

  withDistinctLabels(nodes);
  return { nodes, links };
}

/** Węzły faktów z tym samym podpisem dostają godzinę, a gdy to nie wystarcza — początek cytatu. */
export function withDistinctLabels(nodes: TestimonyNode[]): void {
  const byLabel = new Map<string, TestimonyNode[]>();
  for (const n of nodes.filter((x) => x.id.startsWith('fact:'))) {
    byLabel.set(n.label, [...(byLabel.get(n.label) ?? []), n]);
  }
  for (const [label, same] of byLabel) {
    if (same.length < 2) continue;
    same.forEach((n, i) => {
      const ownTime = !!n.time && same.filter((x) => x.time === n.time).length === 1;
      const quote = truncateAtWord(n.quote ?? '', 28);
      n.label = ownTime ? `${label} (${n.time})` : quote ? `${label}: „${quote}”` : `${label} (${i + 1})`;
    });
  }
}
