/** Ustalenia sprawy liczone z faktów zeznań i dowodów: kłamstwa, rozbieżności, potwierdzenia i przyznania. */

import type { CaseData, CrossWitnessContradiction, SuspectId, VerdictReasoning } from '../types';
import { cleanQuote } from './quoteClean';
import { inQuotes } from './quoteParts';
import {
  ANYONE,
  LOCATION_PREDICATES,
  isHomePlace,
  normKey,
  onAxis,
  placeRelation,
  sameObject,
  sameWordForm,
  spanOf,
  type CaseRegistry,
  type Fact,
  type Span,
  strictlyWithin,
} from './facts';
import {
  SAME_MOMENT_MIN,
  alignedTo,
  chargeRelevance,
  relate,
  touchesCrimeObject,
  withOwnTime,
  type RelationContext,
} from './factRelations';
import { clockMentioned } from './polishClock';
import { encounterKey } from './factNormalize';
import { sharedTokenCount } from './textLabels';
import { ACTION_KIND, factLabel, spokenObjectName } from './factLabel';
import { minutesToTime } from './timelineMerge';

export interface EngineLie {
  /** Osoba, której twierdzenie obalono. */
  suspectId: SuspectId;
  claimId: string;
  /** Odpowiedź z obalonym twierdzeniem. */
  messageId: string;
  /** Odpowiedź z wersją, która mu przeczy (przy sprzeczności z samym sobą). */
  basisMessageId?: string;
  /** Cytat obalonego faktu. */
  statement: string;
  /** Dowód, który przeczy; pusty przy sprzeczności z własną wersją. */
  evidenceId: string;
  /** Cytat faktu, który przeczy. */
  basis: string;
  basisFactId: string;
  relevance: 'charge' | 'side';
  /** Rodzaj kłamstwa: obalone dowodem, odwołane przez osobę albo dwie wykluczające się wersje. */
  kind: 'evidence' | 'internal' | 'inconsistency';
  /** Wszystkie fakty tej sprzeczności po scaleniu powtórzeń. */
  factIds?: string[];
  messageIds?: string[];
  /** Inne wypowiedzi albo fragmenty akt przeczące tej samej wersji. */
  more?: string[];
  /** Godzina faktu, gdy cytat jej nie zawiera — pokazywana obok cytatu. */
  statementClock?: string;
  basisClock?: string;
}

export interface Confirmation {
  suspectId: SuspectId;
  evidenceId: string;
  claimId: string;
  evidenceFactId: string;
  /** Alibi: dowód potwierdza pobyt poza miejscem zdarzenia w oknie zgonu. */
  alibi: boolean;
}

export interface WitnessSupport {
  suspectId: SuspectId;
  confirmedBy: SuspectId;
  claimId: string;
  supportingId: string;
  label: string;
}

export interface EngineAdmission {
  suspectId: SuspectId;
  quote: string;
  scope: 'act' | 'element';
  label: string;
  factId: string;
  messageId: string;
  /** Fakty składające się na przyznanie po scaleniu. */
  memberIds?: string[];
  /** Inne opisy tego samego przyznania. */
  more?: string[];
}

/** Fakt z przyznania potwierdzony niezależnym dowodem. */
export interface Corroboration {
  suspectId: SuspectId;
  evidenceId: string;
  claimId: string;
  evidenceFactId: string;
}

export interface Findings {
  lies: EngineLie[];
  crossWitness: CrossWitnessContradiction[];
  confirmations: Confirmation[];
  witnessSupport: WitnessSupport[];
  admissions: EngineAdmission[];
  /** Fakty z odwołanej albo obalonej wersji pobytu. */
  retracted?: string[];
  /** Wcześniejsze, niepotwierdzone twierdzenia o innych osobach, które osoba porzuciła, przyznając się do czynu. */
  withdrawn?: string[];
  corroborations?: Corroboration[];
}

export const EMPTY_FINDINGS: Findings = {
  lies: [],
  crossWitness: [],
  confirmations: [],
  witnessSupport: [],
  admissions: [],
};

/** Id rozbieżności wyprowadzonej z faktów: `xfact:<id A>|<id B>`. */
const CROSS_PREFIX = 'xfact:';

export function crossWitnessFactIds(c: CrossWitnessContradiction): string[] {
  if (c.factIds && c.factIds.length > 0) return c.factIds;
  return c.id.startsWith(CROSS_PREFIX) ? c.id.slice(CROSS_PREFIX.length).split('|') : [];
}

/** Scala rozbieżności tych samych dwóch osób dotyczące jednej sprawy w jedną pozycję. */
function consolidateCross(
  list: CrossWitnessContradiction[],
  same: (a: string, b: string) => boolean
): CrossWitnessContradiction[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const c of list) {
    const [a, b] = crossWitnessFactIds(c);
    if (a && b) parent.set(find(a), find(b));
  }
  const groups = new Map<string, CrossWitnessContradiction[]>();
  for (const c of list) {
    const [a] = crossWitnessFactIds(c);
    const pair = [c.statementA.suspectId, c.statementB.suspectId].sort().join('|');
    const key = `${pair}|${a ? find(a) : c.id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: CrossWitnessContradiction[] = [];
  for (const group of groups.values()) {
    const rep = group.find((c) => c.severity === 'high') ?? group[0];
    const ids = Array.from(new Set(group.flatMap((c) => crossWitnessFactIds(c))));
    const shown = new Set(crossWitnessFactIds(rep));
    const more: Array<{ suspectId: SuspectId; text: string; id: string }> = [];
    for (const c of group) {
      const [a, b] = crossWitnessFactIds(c);
      for (const [id, st] of [
        [a, c.statementA],
        [b, c.statementB],
      ] as const) {
        if (!id || shown.has(id)) continue;
        // Pomijamy parafrazy już pokazanej wypowiedzi.
        if ([...shown].some((s) => same(s, id)) || more.some((m) => same(m.id, id))) continue;
        more.push({ suspectId: st.suspectId, text: st.text, id });
      }
    }
    out.push({
      ...rep,
      severity: group.some((c) => c.severity === 'high') ? 'high' : rep.severity,
      factIds: ids,
      ...(more.length > 0 ? { more: more.map(({ suspectId, text }) => ({ suspectId, text })) } : {}),
    });
  }
  return out;
}

interface Testimony extends Fact {
  origin: Extract<Fact['origin'], { kind: 'testimony' }>;
}

function isTestimony(f: Fact): f is Testimony {
  return f.origin.kind === 'testimony';
}

function evidenceIdOf(f: Fact): string {
  return f.origin.kind === 'evidence' ? f.origin.evidenceId : '';
}

const byId = (a: Fact, b: Fact) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const chronological = (a: Testimony, b: Testimony) => a.origin.seq - b.origin.seq || byId(a, b);

function nameOf(id: string, caseData: CaseData): string {
  if (id === 'victim') return caseData.victim?.fullName || 'ofiara';
  if (id.startsWith('other:')) return id.slice(6);
  return caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
}

const PREDICATE_TOPIC: Record<Fact['predicate'], string> = {
  presence: 'pobyt',
  arrival: 'przyjście',
  departure: 'wyjście',
  contact: 'kontakt',
  sighting: 'widzenie',
  possession: 'posiadanie',
  action: 'czynność',
  violence: 'przemoc',
  knowledge: 'wiedza',
  relation: 'relacja',
};

/** Temat sporu: podpis faktu albo predykat i podmiot. */
function factTopic(f: Fact, caseData: CaseData): string {
  if (f.label?.trim()) return f.label.trim();
  return `${PREDICATE_TOPIC[f.predicate]} — ${nameOf(f.subject, caseData)}`;
}

/** Istotność kłamstwa z faktu dowodu; kłamstwo odsuwające od miejsca zdarzenia jest sprawą uboczną. */
function evidenceLieRelevance(claim: Fact, evidence: Fact, ctx: RelationContext): 'charge' | 'side' {
  if (claim.predicate === 'violence') return 'charge';
  return chargeRelevance(alignedTo(claim, evidence), ctx);
}

/** Godzina faktu do pokazania przy cytacie, gdy cytat jej nie zawiera. */
function clockOf(f: Fact, ctx?: RelationContext): string | undefined {
  const t = f.time;
  if (!t || (t.from === undefined && t.to === undefined)) return undefined;
  const ends = [t.from, t.to].filter((m): m is number => m !== undefined);
  if (ends.every((m) => clockMentioned(m, f.quote))) return undefined;
  const toEnd = t.to !== undefined && (f.untilEnd || (!!ctx && onAxis(t.to, ctx.axis) >= ctx.axis.length - 1));
  if (t.from !== undefined && (t.to === undefined || toEnd)) return `od ${minutesToTime(t.from)}`;
  if (t.from !== undefined && t.to !== undefined && t.from !== t.to)
    return `${minutesToTime(t.from)}–${minutesToTime(t.to)}`;
  if (t.from === undefined && t.to !== undefined) return `do ${minutesToTime(t.to)}`;
  return minutesToTime((t.from ?? t.to)!);
}

function clocks(a: Fact, b: Fact, ctx?: RelationContext): { statementClock?: string; basisClock?: string } {
  const statementClock = clockOf(a, ctx);
  const basisClock = clockOf(b, ctx);
  return { ...(statementClock ? { statementClock } : {}), ...(basisClock ? { basisClock } : {}) };
}

/** Cytat z godziną faktu w nawiasie, np. „Wyszłam bramą” (ok. 22:10). */
export function quotedWithClock(text: string, clock?: string): string {
  const q = `„${cleanQuote(text)}”`;
  if (!clock) return q;
  return /^(od|do) /.test(clock) || clock.includes('–') ? `${q} (${clock})` : `${q} (ok. ${clock})`;
}

/** Spór jest istotny dla zarzutu, gdy którakolwiek strona dotyczy czynu. */
function disputeRelevance(a: Fact, b: Fact, ctx: RelationContext): 'charge' | 'side' {
  return chargeRelevance(a, ctx) === 'charge' || chargeRelevance(b, ctx) === 'charge' ? 'charge' : 'side';
}

/** Przyznanie wynikające z jednego faktu albo `null`. */
export function admissionFromFact(f: Fact, ctx: RelationContext, actAdmitted = false): EngineAdmission | null {
  return isTestimony(f) ? admissionOf(f, ctx, actAdmitted) : null;
}

/** Czy fakt opisuje sam atak na ofiarę. */
export function describesAttack(f: Fact): boolean {
  return (
    (f.predicate === 'violence' && f.object === 'victim') ||
    (f.crimeLink === 'act' && (f.predicate === 'violence' || f.predicate === 'action'))
  );
}

/** `actAdmitted` — osoba przyznała się do ataku w tej albo innej odpowiedzi. */
function admissionOf(f: Testimony, ctx: RelationContext, actAdmitted = false): EngineAdmission | null {
  if (f.polarity !== 'affirmed' || f.subject !== f.origin.speakerId) return null;
  const base = { suspectId: f.origin.speakerId, quote: f.quote, factId: f.id, messageId: f.origin.messageId };
  if (describesAttack(f)) {
    return { ...base, scope: 'act', label: fittingLabel(f) || 'Atak na ofiarę' };
  }
  if (elementOfAct(f, ctx, actAdmitted)) {
    return { ...base, scope: 'element', label: fittingLabel(f) || 'Element czynu' };
  }
  return null;
}

/** Podpis od modelu, o ile ma wspólny rdzeń z cytatem. */
export function fittingLabel(f: Pick<Fact, 'label' | 'quote'>): string | undefined {
  const label = f.label?.trim();
  return label && sharedTokenCount(label, f.quote, 4) > 0 ? label : undefined;
}

/** Czy czynność jest elementem czynu: zabranie rzeczy ofiary albo narzędzia, ukrycie ciała, zacieranie śladów. */
function elementOfAct(f: Fact, ctx: RelationContext, actAdmitted = false): boolean {
  if (f.predicate !== 'action' || (f.actionType !== 'take' && f.actionType !== 'conceal')) return false;
  const weapon = ctx.registry.objects.find((o) => o.key === f.object)?.role === 'weapon';
  const span = spanOf(f, ctx.axis, ctx.deathWindow);
  const w = ctx.deathWindow;
  const before = f.relativeToAct === 'before' || (!!span && !span.openHi && !!w && span.hi < w.lo - SAME_MOMENT_MIN);
  if (before && !weapon) return false;
  const atOrAfter = f.relativeToAct === 'during' || f.relativeToAct === 'after' || (!!span && !!w && span.hi >= w.lo);
  const crimeObject = touchesCrimeObject(f, ctx);
  if (f.actionType === 'take') return crimeObject && (atOrAfter || f.crimeLink === 'element' || actAdmitted);
  if (crimeObject) return true;
  return actAdmitted ? atOrAfter || f.crimeLink === 'element' : atOrAfter && f.crimeLink === 'element';
}

/** Domyka pobyty podane jednym końcem najbliższą chwilą tej samej osoby w innym miejscu. */
export function closeOpenStays<T extends Fact>(claims: T[], ctx: RelationContext): T[] {
  const ax = (m: number) => onAxis(m, ctx.axis);
  const timeOf = (g: Fact) => g.time?.from ?? g.time?.to;
  return claims.map((f) => {
    if (f.predicate !== 'presence' || f.polarity !== 'affirmed' || !f.time || f.origin.kind !== 'testimony') return f;
    if (f.derivedFrom || f.derivedTo) return f;
    const speaker = f.origin.speakerId;
    const messageId = f.origin.messageId;
    const mine = claims.filter(
      (g) =>
        g !== f &&
        g.origin.kind === 'testimony' &&
        g.origin.speakerId === speaker &&
        g.subject === f.subject &&
        g.polarity === 'affirmed' &&
        !g.habitual
    );
    const sameAnswer = (g: Fact, side: 'before' | 'after') =>
      g.origin.kind === 'testimony' &&
      g.origin.messageId === messageId &&
      f.pos !== undefined &&
      g.pos !== undefined &&
      (side === 'after' ? g.pos > f.pos : g.pos < f.pos);
    const { from } = f.time;
    let { to } = f.time;
    let untilEnd = !!f.untilEnd;
    let derivedTo = false;
    // Pobyt „do końca”, po którym ta sama odpowiedź przenosi osobę gdzie indziej, kończy się w chwili tego ruchu.
    if (untilEnd) {
      const moves = mine.filter(
        (g) =>
          sameAnswer(g, 'after') &&
          !!g.place &&
          ((g.predicate !== 'departure' &&
            LOCATION_PREDICATES.has(g.predicate) &&
            placeRelation(f.place, g.place, ctx.registry) !== 'same') ||
            (g.predicate === 'departure' && placeRelation(f.place, g.place, ctx.registry) === 'same'))
      );
      if (moves.length > 0) {
        untilEnd = false;
        to = moves
          .map(timeOf)
          .filter((m): m is number => m !== undefined && (from === undefined || ax(m) > ax(from)))
          .sort((x, y) => ax(x) - ax(y))[0];
        derivedTo = to !== undefined;
      }
    }
    const changed = untilEnd !== !!f.untilEnd;
    // „Resztę wieczoru” z godziną z innego zdania liczymy od ostatniej chwili opowiedzianej wcześniej.
    const borrowedStart = untilEnd && !!f.timeBorrowed && from !== undefined;
    const reshaped = (
      time: { from?: number; to?: number },
      flags: { derivedFrom?: boolean; derivedTo?: boolean }
    ): T => {
      const { untilEnd: _dropped, time: _old, ...rest } = f;
      void _dropped;
      void _old;
      const hasTime = time.from !== undefined || time.to !== undefined;
      return {
        ...(rest as unknown as T),
        ...(hasTime ? { time } : {}),
        ...(untilEnd ? { untilEnd: true } : {}),
        ...flags,
      };
    };
    if (untilEnd && from !== undefined && !borrowedStart) return f;
    if (from !== undefined && to !== undefined && !borrowedStart)
      return changed ? reshaped({ from, to }, derivedTo ? { derivedTo: true } : {}) : f;
    if (from === undefined && to === undefined) return changed ? reshaped({}, {}) : f;
    // Granice z innych chwil tej osoby: pobyt w innym miejscu, wyjście z tego miejsca albo przyjście do niego.
    const different = (g: Fact) => {
      if (!g.place) return false;
      const relation = placeRelation(f.place, g.place, ctx.registry);
      return (
        relation === 'different' ||
        (relation === 'unknown' && isHomePlace(f.place, ctx.registry) !== isHomePlace(g.place, ctx.registry))
      );
    };
    const same = (g: Fact) => !!g.place && placeRelation(f.place, g.place, ctx.registry) === 'same';
    const elsewhere = mine.filter(different).flatMap((g) => [g.time?.from, g.time?.to]);
    if (from !== undefined && !borrowedStart) {
      const ends = [...elsewhere, ...mine.filter((g) => g.predicate === 'departure' && same(g)).map(timeOf)].filter(
        (m): m is number => m !== undefined && ax(m) > ax(from)
      );
      const next = ends.sort((x, y) => ax(x) - ax(y))[0];
      if (next === undefined) return changed ? reshaped({ from }, {}) : f;
      return reshaped({ from, to: next }, { derivedTo: true });
    }
    // Pobyt do końca wieczoru bez początku zaczyna się po ostatniej wcześniejszej chwili tej odpowiedzi.
    const end = to!;
    const narrated = untilEnd
      ? claims
          .filter(
            (g) =>
              g !== f &&
              g.origin.kind === 'testimony' &&
              g.origin.speakerId === speaker &&
              g.subject === f.subject &&
              g.polarity === 'affirmed' &&
              sameAnswer(g, 'before')
          )
          .flatMap((g) => [g.time?.from, g.time?.to])
      : [];
    const earlierHere = (g: Fact) =>
      g.origin.kind === 'testimony' &&
      g.origin.messageId === messageId &&
      (f.pos === undefined || g.pos === undefined || g.pos < f.pos);
    const starts = (
      untilEnd
        ? [
            ...mine.filter((g) => earlierHere(g) && different(g)).flatMap((g) => [g.time?.from, g.time?.to]),
            ...mine.filter((g) => earlierHere(g) && g.predicate === 'arrival' && same(g)).map(timeOf),
            ...narrated,
            ...(borrowedStart ? [from] : []),
          ]
        : [...elsewhere, ...mine.filter((g) => g.predicate === 'arrival' && same(g)).map(timeOf)]
    ).filter((m): m is number => m !== undefined && ax(m) < ax(end));
    const prev = starts.sort((x, y) => ax(y) - ax(x))[0];
    if (prev === undefined) return changed ? reshaped({ to: end }, derivedTo ? { derivedTo: true } : {}) : f;
    return reshaped({ from: prev, to: end }, { derivedFrom: true, ...(derivedTo ? { derivedTo: true } : {}) });
  });
}

/** „Byliśmy tam sami” wobec cudzej obecności w tym samym miejscu i czasie. */
function absenceConflict(u: Testimony, l: Testimony, ctx: RelationContext, claims: Testimony[]): boolean {
  if (u.predicate !== 'sighting' || u.object !== ANYONE || u.polarity !== 'denied') return false;
  if (!LOCATION_PREDICATES.has(l.predicate) || l.polarity !== 'affirmed') return false;
  if (l.subject === u.subject || l.subject === 'victim' || l.subject === u.origin.speakerId) return false;
  if (placeRelation(u.place, l.place, ctx.registry) !== 'same') return false;
  const su = spanOf(u, ctx.axis, ctx.deathWindow);
  const sl = spanOf(l, ctx.axis, ctx.deathWindow);
  if (!su || !sl) return false;
  if (!(sl.lo <= su.hi && su.lo <= sl.hi)) return false;
  return observedWhile(u, l, claims, ctx);
}

/** Czy obserwator był na miejscu, gdy zaszło to, czemu przeczy. */
function observedWhile(u: Testimony, other: Fact, claims: Testimony[], ctx: RelationContext): boolean {
  const windows = observedWindows(u, claims, ctx);
  const so = spanOf(other, ctx.axis, ctx.deathWindow);
  if (!so) return windows.length > 0;
  return windows.some((w) => so.lo <= w.hi && w.lo <= so.hi);
}

/** Przedziały, w których świadek sam był w miejscu, o którym mówi. */
function observedWindows(u: Testimony, claims: Testimony[], ctx: RelationContext): Span[] {
  const speaker = u.origin.speakerId;
  if (!u.place) return [];
  const su = spanOf(u, ctx.axis, ctx.deathWindow);
  const own = claims.filter(
    (g) =>
      g.origin.speakerId === speaker &&
      g.subject === speaker &&
      g.polarity === 'affirmed' &&
      LOCATION_PREDICATES.has(g.predicate) &&
      placeRelation(g.place, u.place, ctx.registry) === 'same'
  );
  const at = (g: Fact) => spanOf(g, ctx.axis, ctx.deathWindow)?.lo;
  const out: Span[] = [];
  for (const g of own) {
    const sg = spanOf(g, ctx.axis, ctx.deathWindow);
    if (!sg) {
      // Pobyt bez godziny w tej samej odpowiedzi — przez czas wypowiedzi.
      if (g.predicate === 'presence' && g.origin.messageId === u.origin.messageId && su)
        out.push({ lo: su.lo, hi: su.hi });
      continue;
    }
    let w: Span;
    if (g.predicate === 'presence') w = { lo: sg.lo, hi: sg.hi };
    else if (g.predicate === 'arrival') {
      const left = own
        .filter((h) => h.predicate === 'departure')
        .map(at)
        .filter((m): m is number => m !== undefined && m > sg.lo)
        .sort((x, y) => x - y)[0];
      w = { lo: sg.lo, hi: left ?? Math.max(ctx.axis.length, sg.lo) };
    } else {
      const came = own
        .filter((h) => h.predicate === 'arrival')
        .map(at)
        .filter((m): m is number => m !== undefined && m < sg.lo)
        .sort((x, y) => y - x)[0];
      w = { lo: came ?? Math.min(0, sg.lo), hi: sg.lo };
    }
    if (!su) {
      out.push(w);
      continue;
    }
    const lo = Math.max(w.lo, su.lo);
    const hi = Math.min(w.hi, su.hi);
    if (lo > hi) continue;
    // Samo zetknięcie końców nie oznacza obecności.
    if (lo === hi && su.lo !== su.hi && !(g.predicate === 'presence' && sg.lo === sg.hi)) continue;
    out.push({ lo, hi });
  }
  return out;
}

/** Ustala, od kiedy obowiązują zaprzeczenia ruchu i pobyty bez godziny. */
export function anchorStays<T extends Fact>(claims: T[], ctx: RelationContext): T[] {
  const axisEnd = (ctx.axis.start + ctx.axis.length - 1) % 1440;
  const timeOf = (g: Fact) => g.time?.from ?? g.time?.to;
  return claims.map((f) => {
    if (f.origin.kind !== 'testimony' || f.habitual) return f;
    const messageId = f.origin.messageId;
    // Zaprzeczony kontakt obok telefonu z tą osobą w tej samej odpowiedzi dotyczy spotkania.
    if (f.predicate === 'contact' && f.polarity === 'denied' && (f.channel ?? 'any') === 'any' && f.object) {
      const remote = claims.some(
        (g) =>
          g !== f &&
          g.origin.kind === 'testimony' &&
          g.origin.messageId === messageId &&
          g.subject === f.subject &&
          g.predicate === 'contact' &&
          g.polarity === 'affirmed' &&
          g.object === f.object &&
          (g.channel === 'call' || g.channel === 'message') &&
          coversRemote(f, g, ctx)
      );
      if (remote) return { ...f, channel: 'meet' };
    }
    const sameAnswer = (g: Fact) =>
      g !== f &&
      g.origin.kind === 'testimony' &&
      g.origin.messageId === messageId &&
      g.subject === f.subject &&
      g.polarity === 'affirmed' &&
      (!f.place || !g.place || placeRelation(g.place, f.place, ctx.registry) === 'same') &&
      timeOf(g) !== undefined;
    // Zaprzeczony powrót po wyjściu podanym w tej odpowiedzi dotyczy czasu po wyjściu.
    if ((f.predicate === 'arrival' || f.predicate === 'presence') && f.polarity === 'denied') {
      const sameAnswerExit = claims
        .filter((g) => sameAnswer(g) && g.predicate === 'departure')
        .map((g) => timeOf(g)!)
        .sort((x, y) => onAxis(y, ctx.axis) - onAxis(x, ctx.axis))[0];
      // Bez wyjścia w tej odpowiedzi bierzemy ostatnie wyjście z wcześniejszych odpowiedzi.
      const left = sameAnswerExit ?? (!f.time || f.timeBorrowed ? priorExit(f, claims, ctx) : undefined);
      if (left === undefined) return f;
      const start = f.time?.from;
      const end = start === undefined ? f.time?.to : undefined;
      if (!f.timeBorrowed && start !== undefined && f.time?.to !== undefined && start !== f.time.to) return f;
      if (
        !f.timeBorrowed &&
        start !== undefined &&
        Math.abs(onAxis(start, ctx.axis) - onAxis(left, ctx.axis)) > SAME_MOMENT_MIN
      )
        return f;
      if (!f.timeBorrowed && end !== undefined && onAxis(end, ctx.axis) <= onAxis(left, ctx.axis)) return f;
      const keepEnd = !f.timeBorrowed && end !== undefined;
      const { timeBorrowed: _borrowed, ...rest } = f;
      void _borrowed;
      return {
        ...(rest as unknown as T),
        time: { from: left, ...(keepEnd ? { to: end } : {}) },
        relativeToAct: undefined,
      };
    }
    const deniedDeparture = f.predicate === 'departure' && f.polarity === 'denied';
    // Zaprzeczone wyjście po opisanym wcześniej wyjściu z tego miejsca to w praktyce zaprzeczony powrót.
    if (deniedDeparture && f.place && f.pos !== undefined && !(f.time && !f.timeBorrowed)) {
      const here = f.place;
      const atHere = (g: Fact) =>
        !!g.place &&
        placeRelation(g.place, here, ctx.registry) === 'same' &&
        !strictlyWithin(g.place, here, ctx.registry);
      const exit = claims
        .filter(
          (g) => sameAnswer(g) && g.predicate === 'departure' && atHere(g) && g.pos !== undefined && g.pos < f.pos!
        )
        .map((g) => timeOf(g)!)
        .sort((x, y) => onAxis(y, ctx.axis) - onAxis(x, ctx.axis))[0];
      const back =
        exit !== undefined &&
        claims.some(
          (g) =>
            sameAnswer(g) &&
            g.predicate === 'arrival' &&
            atHere(g) &&
            onAxis(timeOf(g)!, ctx.axis) > onAxis(exit, ctx.axis)
        );
      if (exit !== undefined && !back) {
        const { timeBorrowed: _borrowed, untilEnd: _until, relativeToAct: _relative, ...rest } = f;
        void _borrowed;
        void _until;
        void _relative;
        return { ...(rest as unknown as T), predicate: 'arrival', time: { from: exit } };
      }
    }
    const staysPut = deniedDeparture || (f.predicate === 'presence' && f.polarity === 'affirmed');
    // Godzina pożyczona z innego zdania nie jest chwilą wyjścia.
    const borrowedDenial = deniedDeparture && !!f.timeBorrowed;
    // Zaprzeczone wyjście z własną godziną końca, np. „nie oddaliłem się do 22:05”.
    const ownEnd = deniedDeparture && !f.timeBorrowed && f.time?.from === undefined ? f.time?.to : undefined;
    if (!staysPut || (f.time && !borrowedDenial && ownEnd === undefined) || f.relativeToAct) return f;
    // Początkiem pobytu jest przyjście podane w tej odpowiedzi.
    const candidates = claims.filter((g) => sameAnswer(g) && (g.predicate === 'arrival' || g.predicate === 'presence'));
    const startOf = (g: Fact) => (g.predicate === 'arrival' ? timeOf(g) : g.time?.from);
    const latest = (list: Fact[], at: (g: Fact) => number | undefined) =>
      list.filter((g) => at(g) !== undefined).sort((x, y) => onAxis(at(y)!, ctx.axis) - onAxis(at(x)!, ctx.axis))[0];
    const anchor =
      latest(
        candidates.filter((g) => g.predicate === 'arrival'),
        startOf
      ) ??
      latest(candidates, startOf) ??
      latest(candidates, timeOf);
    if (!anchor && ownEnd === undefined) return f;
    const anchorAt = anchor ? (startOf(anchor) ?? timeOf(anchor)) : undefined;
    const since =
      anchorAt !== undefined && (ownEnd === undefined || onAxis(anchorAt, ctx.axis) < onAxis(ownEnd, ctx.axis))
        ? anchorAt
        : undefined;
    // Miejsce bez nazwy w zdaniu bierzemy z wcześniejszego pobytu albo z przyjścia do domu.
    const anchorPlace =
      anchor?.place &&
      (anchor.predicate === 'presence' || isHomePlace(anchor.place, ctx.registry)) &&
      (f.pos === undefined || anchor.pos === undefined || anchor.pos < f.pos)
        ? anchor.place
        : undefined;
    const place = f.place ?? anchorPlace;
    if (deniedDeparture && !place) return f;
    if (deniedDeparture) {
      // „Nie wychodziłam” to pobyt bez wyjścia, do najbliższej znanej granicy.
      const after = (m: number) => since === undefined || onAxis(m, ctx.axis) > onAxis(since, ctx.axis);
      // Wyjście z pokoju nie jest wyjściem z domu.
      const exit = claims
        .filter(
          (g) =>
            sameAnswer(g) &&
            g.predicate === 'departure' &&
            (!place ||
              !g.place ||
              (placeRelation(g.place, place, ctx.registry) === 'same' && !strictlyWithin(g.place, place, ctx.registry)))
        )
        .map((g) => timeOf(g)!)
        .filter(after)
        .sort((x, y) => onAxis(x, ctx.axis) - onAxis(y, ctx.axis))[0];
      const span =
        anchor?.predicate === 'presence' && !anchor.untilEnd && !strictlyWithin(anchor.place, place, ctx.registry)
          ? anchor.time
          : undefined;
      const described =
        span?.from !== undefined && span.to !== undefined && span.from !== span.to && after(span.to)
          ? span.to
          : undefined;
      const end = ownEnd ?? exit ?? described;
      const untilEnd = end === undefined || (!!f.untilEnd && end === ownEnd);
      const { timeBorrowed: _borrowed, untilEnd: _until, ...rest } = f;
      void _borrowed;
      void _until;
      return {
        ...(rest as unknown as T),
        predicate: 'presence',
        polarity: 'affirmed',
        ...(place ? { place } : {}),
        time: { ...(since !== undefined ? { from: since } : {}), to: end ?? axisEnd },
        ...(untilEnd ? { untilEnd: true } : {}),
        stayed: true,
      };
    }
    if (since === undefined) return f;
    return { ...f, ...(place ? { place } : {}), time: { from: since } };
  });
}

/** Czy czas zaprzeczenia obejmuje czas kontaktu na odległość. */
function coversRemote(denial: Fact, remote: Fact, ctx: RelationContext): boolean {
  const sd = spanOf(denial, ctx.axis, ctx.deathWindow);
  if (!sd) return true;
  const sr = spanOf(remote, ctx.axis, ctx.deathWindow);
  if (!sr) return true;
  return Math.min(sd.hi, sr.hi) - Math.max(sd.lo, sr.lo) > 0 || (isPointSpan(sr) && sr.lo > sd.lo && sr.lo < sd.hi);
}

function isPointSpan(s: Span): boolean {
  return s.hi - s.lo <= 0;
}

/** Ta sama chwila dwóch faktów (z tolerancją); samo zetknięcie przedziałów się nie liczy. */
function sameMoment(a: Span, b: Span): boolean {
  const pa = a.hi - a.lo <= 0;
  const pb = b.hi - b.lo <= 0;
  if (pa && pb) return Math.abs(a.lo - b.lo) <= SAME_MOMENT_MIN;
  if (pa || pb) {
    const point = pa ? a : b;
    const range = pa ? b : a;
    return point.lo >= range.lo - SAME_MOMENT_MIN && point.lo <= range.hi + SAME_MOMENT_MIN;
  }
  return Math.min(a.hi, b.hi) > Math.max(a.lo, b.lo);
}

/** Ostatnie wcześniejsze wyjście z miejsca zaprzeczenia, jeśli osoba tam nie wróciła. */
function priorExit(f: Fact, claims: Fact[], ctx: RelationContext): number | undefined {
  if (f.origin.kind !== 'testimony' || !f.place) return undefined;
  const { speakerId, seq } = f.origin;
  const timeOf = (g: Fact) => g.time?.from ?? g.time?.to;
  const here = (g: Fact) =>
    g.origin.kind === 'testimony' &&
    g.origin.speakerId === speakerId &&
    g.origin.seq < seq &&
    g.subject === f.subject &&
    g.polarity === 'affirmed' &&
    !g.habitual &&
    !!g.place &&
    placeRelation(g.place, f.place, ctx.registry) === 'same' &&
    !strictlyWithin(g.place, f.place, ctx.registry) &&
    timeOf(g) !== undefined;
  const exit = claims
    .filter((g) => here(g) && g.predicate === 'departure')
    .map((g) => timeOf(g)!)
    .sort((x, y) => onAxis(y, ctx.axis) - onAxis(x, ctx.axis))[0];
  if (exit === undefined) return undefined;
  const back = claims.some(
    (g) => here(g) && g.predicate === 'arrival' && onAxis(timeOf(g)!, ctx.axis) > onAxis(exit, ctx.axis)
  );
  return back ? undefined : exit;
}

/** Kategorie, w których dopełnieniem jest rzecz, a nie osoba. */
const THING_OBJECT: ReadonlySet<Fact['predicate']> = new Set(['knowledge', 'possession', 'action']);

/** Czy nazwa przedmiotu pada w cytacie. */
function objectNamedInQuote(object: string | undefined, quote: string, registry: CaseRegistry): boolean {
  if (!object || object === ANYONE || object === 'victim' || /^S[1-4]$/.test(object)) return false;
  const name = object.startsWith('other:')
    ? object.slice(6)
    : (registry.objects.find((o) => o.key === object)?.name ?? object.replace(/_/g, ' '));
  const head = normKey(name)
    .split(' ')
    .filter((w) => w.length >= 3);
  const said = normKey(quote).split(' ');
  return head.length > 0 && said.some((x) => sameWordForm(head[0], x));
}

/** Ten sam element czynu opisany dwa razy (ta sama czynność na tym samym przedmiocie). */
function sameElement(prev: Fact, c: Fact, registry: CaseRegistry): boolean {
  if (prev.predicate !== c.predicate || prev.actionType !== c.actionType) return false;
  if (sameObject(prev.object, c.object, registry) || sameFragment(prev, c)) return true;
  if (
    prev.origin.kind === 'testimony' &&
    c.origin.kind === 'testimony' &&
    prev.origin.messageId === c.origin.messageId &&
    sameSentence(prev, c)
  )
    return true;
  return objectNamedInQuote(prev.object, c.quote, registry) || objectNamedInQuote(c.object, prev.quote, registry);
}

export function sameSentence(a: Fact, b: Fact): boolean {
  return a.sentenceAt !== undefined && a.sentenceAt === b.sentenceAt;
}

/** Dwa cytaty tej samej odpowiedzi, które na siebie zachodzą. */
function sameFragment(a: Fact, b: Fact): boolean {
  if (a.origin.kind !== 'testimony' || b.origin.kind !== 'testimony' || a.origin.messageId !== b.origin.messageId)
    return false;
  if (a.pos === undefined || b.pos === undefined) {
    const qa = a.quote.toLowerCase();
    const qb = b.quote.toLowerCase();
    return qa.includes(qb) || qb.includes(qa);
  }
  return a.pos < b.pos + b.quote.length && b.pos < a.pos + a.quote.length;
}

export interface FindingsInput {
  claims: Fact[];
  evidenceFacts: Fact[];
  ctx: RelationContext;
  caseData: CaseData;
}

export function deriveFindings(input: FindingsInput): Findings {
  const { ctx, caseData } = input;
  const claims = closeOpenStays(anchorStays(input.claims.filter(isTestimony), ctx), ctx).sort(chronological);
  const evidence = input.evidenceFacts
    .filter((f) => f.origin.kind === 'evidence')
    .slice()
    .sort(byId);

  const lies: EngineLie[] = [];
  const confirmations: Confirmation[] = [];
  const crossWitness: CrossWitnessContradiction[] = [];
  const witnessSupport: WitnessSupport[] = [];
  const admissions: EngineAdmission[] = [];

  const pushCross = (a: Testimony, b: Testimony, topicFact: Fact) => {
    const nameA = nameOf(a.origin.speakerId, caseData);
    const nameB = nameOf(b.origin.speakerId, caseData);
    const { statementClock, basisClock } = clocks(a, b, ctx);
    crossWitness.push({
      id: `${CROSS_PREFIX}${a.id}|${b.id}`,
      topic: factTopic(topicFact, caseData),
      subject: nameOf(topicFact.subject, caseData),
      statementA: { suspectId: a.origin.speakerId, text: a.quote, ...(statementClock ? { time: statementClock } : {}) },
      statementB: { suspectId: b.origin.speakerId, text: b.quote, ...(basisClock ? { time: basisClock } : {}) },
      severity: disputeRelevance(a, b, ctx) === 'charge' ? 'high' : 'medium',
      reasoning: `${nameA} i ${nameB} podają wykluczające się wersje (${factTopic(topicFact, caseData)}).`,
    });
  };
  const pushOwn = (a: Testimony, b: Testimony, kind: 'internal' | 'inconsistency') =>
    lies.push({
      suspectId: a.origin.speakerId,
      claimId: a.id,
      messageId: a.origin.messageId,
      basisMessageId: b.origin.messageId,
      statement: a.quote,
      evidenceId: '',
      basis: b.quote,
      basisFactId: b.id,
      relevance: disputeRelevance(a, b, ctx),
      kind,
      ...clocks(a, b, ctx),
    });

  // 1. Zeznania wobec dowodów.
  const contradictedBy = new Map<string, Set<string>>();
  for (const c of claims) {
    for (const e of evidence) {
      if (relate(c, e, ctx) !== 'contradicts') continue;
      // Sprostowanie w tej samej odpowiedzi to przytoczenie dawnej wersji, a nie nowe kłamstwo.
      const corrected = claims.some(
        (g) =>
          g !== c &&
          g.origin.messageId === c.origin.messageId &&
          g.polarity !== c.polarity &&
          relate(g, e, ctx) === 'supports' &&
          relate(g, c, ctx) === 'contradicts'
      );
      if (corrected) continue;
      const evidenceId = evidenceIdOf(e);
      lies.push({
        suspectId: c.origin.speakerId,
        claimId: c.id,
        messageId: c.origin.messageId,
        statement: c.quote,
        evidenceId,
        basis: e.quote,
        basisFactId: e.id,
        relevance: evidenceLieRelevance(c, e, ctx),
        kind: 'evidence',
        ...clocks(c, e, ctx),
      });
      const set = contradictedBy.get(c.origin.speakerId) ?? new Set<string>();
      set.add(evidenceId);
      contradictedBy.set(c.origin.speakerId, set);
    }
  }
  // Potwierdzenie dowodem liczymy tylko dla pobytów.
  const scenes = ctx.registry.scenePlaces;
  const refutedByEvidence = new Set(lies.map((l) => l.claimId));
  const supported: Array<{ claim: Testimony; evidenceId: string }> = [];
  for (const c of claims) {
    if (
      c.subject !== c.origin.speakerId ||
      c.polarity !== 'affirmed' ||
      !LOCATION_PREDICATES.has(c.predicate) ||
      c.habitual
    )
      continue;
    if (refutedByEvidence.has(c.id)) continue;
    for (const e of evidence) {
      if (relate(c, e, ctx) !== 'supports') continue;
      const evidenceId = evidenceIdOf(e);
      if (contradictedBy.get(c.origin.speakerId)?.has(evidenceId)) continue;
      supported.push({ claim: c, evidenceId });
      const known = confirmations.find((x) => x.suspectId === c.origin.speakerId && x.evidenceId === evidenceId);
      if (known?.alibi) continue;
      const span = spanOf(c, ctx.axis, ctx.deathWindow);
      const elsewhere =
        scenes.length > 0 && scenes.every((p) => placeRelation(c.place, p, ctx.registry) === 'different');
      // Potwierdzone wyjście z miejsca zdarzenia przed oknem zgonu też daje alibi.
      const leftScene =
        c.predicate === 'departure' &&
        !!span &&
        !!ctx.deathWindow &&
        span.hi < ctx.deathWindow.lo &&
        scenes.some((p) => placeRelation(c.place, p, ctx.registry) === 'same');
      const w = ctx.deathWindow;
      const covers = !!span && !!w && span.lo <= w.lo + SAME_MOMENT_MIN && span.hi >= w.hi - SAME_MOMENT_MIN;
      const backAtScene =
        !!w &&
        claims.some((g) => {
          if (g.origin.speakerId !== c.origin.speakerId || g.subject !== c.subject || g.polarity !== 'affirmed')
            return false;
          if (
            !LOCATION_PREDICATES.has(g.predicate) ||
            !scenes.some((p) => placeRelation(g.place, p, ctx.registry) === 'same')
          )
            return false;
          const sg = spanOf(g, ctx.axis, ctx.deathWindow);
          return !!sg && sg.lo <= w.hi && w.lo <= sg.hi;
        });
      const entry = {
        suspectId: c.origin.speakerId,
        evidenceId,
        claimId: c.id,
        evidenceFactId: e.id,
        alibi: ((elsewhere && covers) || leftScene) && !backAtScene,
      };
      if (known) {
        if (entry.alibi) Object.assign(known, entry);
        continue;
      }
      confirmations.push(entry);
    }
  }

  // Twierdzenia obalone dowodem nie tworzą rozbieżności z innymi świadkami.
  const refutedClaims = new Set(lies.filter((l) => l.kind === 'evidence').map((l) => l.claimId));
  // 2. Zeznania wobec zeznań.
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i];
      const b = claims[j];
      const sameSpeaker = a.origin.speakerId === b.origin.speakerId;
      const refutedPair = !sameSpeaker && (refutedClaims.has(a.id) || refutedClaims.has(b.id));
      const absence = sameSpeaker
        ? null
        : absenceConflict(a, b, ctx, claims)
          ? [a, b]
          : absenceConflict(b, a, ctx, claims)
            ? [b, a]
            : null;
      if (absence) {
        if (!refutedPair) pushCross(a, b, absence[1]);
        continue;
      }
      const rel = relate(a, b, ctx);
      if (rel === 'unrelated') continue;
      if (rel === 'contradicts' && movedBetween(a, b, [...claims, ...evidence], ctx)) continue;
      if (sameSpeaker) {
        // Sprzeczność w jednej odpowiedzi to autokorekta.
        if (rel !== 'contradicts' || a.origin.messageId === b.origin.messageId) continue;
        // Zmiana wersji o rzeczy wymaga, żeby obie wypowiedzi tę rzecz nazywały, a nie tylko do niej nawiązywały.
        if (
          THING_OBJECT.has(a.predicate) &&
          !(objectNamedInQuote(a.object, a.quote, ctx.registry) && objectNamedInQuote(b.object, b.quote, ctx.registry))
        )
          continue;
        pushOwn(a, b, a.polarity !== b.polarity ? 'internal' : 'inconsistency');
        continue;
      }
      if (rel === 'contradicts') {
        // Zaprzeczenie dotyczące innej osoby liczy się tylko, gdy mówiący był wtedy na miejscu.
        const denial = [a, b].find((f) => f.polarity === 'denied' && f.subject !== f.origin.speakerId);
        if (denial && !observedWhile(denial, denial === a ? b : a, claims, ctx)) continue;
        if (refutedPair) continue;
        pushCross(a, b, a);
        continue;
      }
      // Potwierdzenie pobytu przez innego świadka: oba fakty z godziną i ta sama chwila.
      if (!LOCATION_PREDICATES.has(a.predicate) || !LOCATION_PREDICATES.has(b.predicate) || refutedPair) continue;
      if (a.timeBorrowed || b.timeBorrowed) continue;
      const sa = spanOf(a, ctx.axis, ctx.deathWindow);
      const sb = spanOf(b, ctx.axis, ctx.deathWindow);
      if (!sa || !sb || !sameMoment(sa, sb)) continue;
      const owner = [a, b].find((f) => f.subject === f.origin.speakerId);
      if (!owner) continue;
      const other = owner === a ? b : a;
      if (
        witnessSupport.some(
          (w) =>
            w.suspectId === owner.origin.speakerId && w.confirmedBy === other.origin.speakerId && w.claimId === owner.id
        )
      )
        continue;
      witnessSupport.push({
        suspectId: owner.origin.speakerId,
        confirmedBy: other.origin.speakerId,
        claimId: owner.id,
        supportingId: other.id,
        // Potwierdzone jest położenie osoby, więc podpis bierzemy z pól faktu.
        label: factLabel(
          {
            ...owner,
            label: undefined,
            place: strictlyWithin(owner.place, other.place, ctx.registry) ? other.place : owner.place,
          },
          ctx.registry,
          caseData
        ),
      });
    }
  }

  // 3. Przyznania. Ten sam czyn opisany kilka razy to jedno przyznanie.
  const factById = new Map(claims.map((c) => [c.id, c] as const));
  const actBy = new Set(
    claims.filter((c) => !c.habitual && admissionOf(c, ctx)?.scope === 'act').map((c) => c.origin.speakerId)
  );
  const actAnswers = new Set(
    claims.filter((c) => !c.habitual && admissionOf(c, ctx)?.scope === 'act').map((c) => c.origin.messageId)
  );
  for (const c of claims) {
    if (c.habitual) continue;
    const adm = admissionOf(c, ctx, actBy.has(c.origin.speakerId));
    if (!adm) continue;
    const dup = admissions.find((x) => {
      if (x.factId === adm.factId) return true;
      if (x.suspectId !== adm.suspectId || x.scope !== adm.scope) return false;
      if (x.scope === 'act' || x.quote === adm.quote) return true;
      const members = [x.factId, ...(x.memberIds ?? [])]
        .map((id) => factById.get(id))
        .filter((g): g is Testimony => !!g);
      return members.some((prev) => sameElement(prev, c, ctx.registry));
    });
    if (dup) dup.memberIds = Array.from(new Set([...(dup.memberIds ?? []), c.id]));
    if (dup) {
      // Jeśli ten sam element padł wcześniej w wersji obronnej, cytatem głównym zostaje przyznanie.
      if (dup.scope === 'element' && actAnswers.has(adm.messageId) && !actAnswers.has(dup.messageId)) {
        const earlier = dup.quote;
        Object.assign(dup, { quote: adm.quote, factId: adm.factId, messageId: adm.messageId, label: adm.label });
        dup.more = [earlier, ...(dup.more ?? []).filter((q) => q !== adm.quote && q !== earlier)];
        continue;
      }
      if (dup.factId !== adm.factId && dup.quote !== adm.quote && !(dup.more ?? []).includes(adm.quote)) {
        dup.more = [...(dup.more ?? []), adm.quote];
      }
      continue;
    }
    admissions.push(adm);
  }

  // Osoba z kłamstwem o czyn nie ma potwierdzonego alibi.
  const claimById = new Map(claims.map((c) => [c.id, c] as const));
  const same = (x: string, y: string) => {
    const a = claimById.get(x);
    const b = claimById.get(y);
    return !!a && !!b && a.origin.speakerId === b.origin.speakerId && relate(a, b, ctx) === 'supports';
  };
  const supports = witnessSupport.filter(
    (w, i) =>
      !witnessSupport
        .slice(0, i)
        .some(
          (x) =>
            x.suspectId === w.suspectId &&
            x.confirmedBy === w.confirmedBy &&
            (x.claimId === w.claimId || same(x.claimId, w.claimId))
        )
  );
  // Twierdzenia sprzed przyznania o innych osobach nie tworzą już rozbieżności.
  const confessedAt = new Map<string, number>();
  for (const a of admissions) {
    if (a.scope !== 'act') continue;
    const f = factById.get(a.factId);
    if (f?.origin.kind === 'testimony')
      confessedAt.set(a.suspectId, Math.min(confessedAt.get(a.suspectId) ?? Infinity, f.origin.seq));
  }
  const withdrawn = (id: string) => {
    const c = factById.get(id);
    return (
      !!c &&
      c.origin.kind === 'testimony' &&
      c.subject !== c.origin.speakerId &&
      c.origin.seq < (confessedAt.get(c.origin.speakerId) ?? -Infinity)
    );
  };
  const standing = crossWitness.filter((c) => !crossWitnessFactIds(c).some(withdrawn));
  const story = withdrawnStory(claims, evidence, confessedAt, ctx);
  // Zaprzeczenie własnego twierdzenia w odpowiedzi z przyznaniem to odwołanie dawnej wersji, a nie zmiana wersji.
  const keptLies = lies.filter((l) => {
    if (story.has(l.claimId) && l.kind !== 'evidence') return false;
    if (l.kind !== 'internal') return true;
    const earlier = factById.get(l.claimId);
    const later = factById.get(l.basisFactId);
    const since = confessedAt.get(l.suspectId);
    if (!earlier || !later || since === undefined || later.origin.kind !== 'testimony') return true;
    if (earlier.polarity === 'affirmed' && later.polarity === 'denied' && later.origin.seq >= since) {
      story.add(earlier.id);
      return false;
    }
    return true;
  });
  const merged = consolidateLies(keptLies, same);
  const crossMerged = consolidateCross(
    standing.filter((c) => !crossWitnessFactIds(c).some((id) => story.has(id))),
    same
  );
  const chargeLiars = new Set(
    merged.filter((l) => l.kind === 'evidence' && l.relevance === 'charge').map((l) => l.suspectId)
  );
  const settled = alibiFromWhereabouts(confirmations, supported, claims, ctx).map((c) =>
    c.alibi && chargeLiars.has(c.suspectId) ? { ...c, alibi: false } : c
  );
  for (const a of admissions) {
    if (a.scope !== 'element') continue;
    const members = [a.factId, ...(a.memberIds ?? [])].map((id) => factById.get(id)).filter((g): g is Testimony => !!g);
    if (members.length > 1 || a.label === 'Element czynu')
      a.label = elementLabel(members, ctx.registry, caseData) || a.label;
  }
  return {
    lies: merged,
    crossWitness: crossMerged,
    confirmations: settled,
    witnessSupport: supports.filter((w) => !story.has(w.claimId) && !story.has(w.supportingId)),
    admissions,
    retracted: retractedVersion(merged, claims, ctx),
    ...(story.size > 0 ? { withdrawn: Array.from(story).sort() } : {}),
    ...(() => {
      const list = corroborationsOf(claims, evidence, confessedAt, ctx);
      return list.length > 0 ? { corroborations: list } : {};
    })(),
  };
}

/** Alibi z ciągu potwierdzonych pobytów, które razem pokrywają okno zgonu. */
function alibiFromWhereabouts(
  confirmations: Confirmation[],
  supported: Array<{ claim: Testimony; evidenceId: string }>,
  claims: Testimony[],
  ctx: RelationContext
): Confirmation[] {
  const w = ctx.deathWindow;
  const scenes = ctx.registry.scenePlaces;
  if (!w || scenes.length === 0) return confirmations;
  const atScene = (f: Fact) => scenes.some((p) => placeRelation(f.place, p, ctx.registry) === 'same');
  const elsewhere = (f: Fact) =>
    !!f.place && scenes.every((p) => placeRelation(f.place, p, ctx.registry) === 'different');
  const out = confirmations.map((c) => ({ ...c }));
  for (const suspect of new Set(out.map((c) => c.suspectId))) {
    const parts: Array<{ c: string; lo: number; hi: number }> = [];
    const exits: Array<{ c: string; at: number }> = [];
    const entries: Array<{ c: string; at: number }> = [];
    for (const { claim: f, evidenceId: c } of supported.filter((x) => x.claim.origin.speakerId === suspect)) {
      const s = spanOf(f, ctx.axis, ctx.deathWindow);
      if (!s) continue;
      if (f.predicate === 'departure' && atScene(f)) exits.push({ c, at: s.hi });
      if (!elsewhere(f)) continue;
      if (f.predicate === 'presence') parts.push({ c, lo: s.lo, hi: s.hi });
      if (f.predicate === 'arrival' || f.predicate === 'presence') entries.push({ c, at: s.lo });
    }
    for (const e of exits) {
      const next = entries.filter((x) => x.at >= e.at).sort((x, y) => x.at - y.at)[0];
      if (next) parts.push({ c: e.c, lo: e.at, hi: next.at }, { c: next.c, lo: next.at, hi: next.at });
    }
    let reach = w.lo + SAME_MOMENT_MIN;
    const used = new Set<string>();
    for (const p of parts.sort((x, y) => x.lo - y.lo)) {
      if (p.lo > reach + SAME_MOMENT_MIN) break;
      if (p.hi >= reach) {
        reach = Math.max(reach, p.hi);
        used.add(p.c);
      }
    }
    if (reach < w.hi - SAME_MOMENT_MIN) continue;
    const back = claims.some((g) => {
      if (
        g.origin.speakerId !== suspect ||
        g.subject !== suspect ||
        g.polarity !== 'affirmed' ||
        !LOCATION_PREDICATES.has(g.predicate) ||
        !atScene(g)
      )
        return false;
      const sg = spanOf(g, ctx.axis, ctx.deathWindow);
      return (
        !!sg && sg.lo <= w.hi && w.lo <= sg.hi && !(g.predicate === 'departure' && sg.hi <= w.lo + SAME_MOMENT_MIN)
      );
    });
    if (back) continue;
    for (const c of out) if (c.suspectId === suspect && used.has(c.evidenceId)) c.alibi = true;
  }
  return out;
}

/** Rodzaj czynności jako rzeczownik do podpisów. */
export const ACTION_NOUN = ACTION_KIND;

/** Nazwy przedmiotów bez powtórzeń. */
function objectNames(facts: Fact[], registry: CaseRegistry, caseData: CaseData): string[] {
  const out: string[] = [];
  for (const f of facts) {
    if (!f.object || f.object === ANYONE) continue;
    const name =
      f.object === 'victim'
        ? `ciało — ${nameOf('victim', caseData)}`
        : f.object.startsWith('other:')
          ? f.object.slice(6)
          : registry.objects.some((o) => o.key === f.object)
            ? spokenObjectName(f, registry)
            : nameOf(f.object, caseData);
    if (name && !out.some((x) => x === name || sameObject(`other:${x}`, `other:${name}`, registry))) out.push(name);
  }
  return out;
}

/** Podpis grupy czynności, np. „Zacieranie śladów — listy, zdjęcia”. */
export function elementLabel(facts: Fact[], registry: CaseRegistry, caseData: CaseData): string {
  const type = facts[0]?.actionType;
  if (!type || facts[0].predicate !== 'action') return '';
  const names = objectNames(facts, registry, caseData);
  return names.length > 0 ? `${ACTION_NOUN[type]} — ${names.slice(0, 4).join(', ')}` : ACTION_NOUN[type];
}

/** Fakty z porzuconej wersji: wcześniejsze twierdzenia o innych osobach bez potwierdzenia. */
function withdrawnStory(
  claims: Testimony[],
  evidence: Fact[],
  confessedAt: Map<string, number>,
  ctx: RelationContext
): Set<string> {
  const out = new Set<string>();
  const isOther = (id: string | undefined, speaker: string) =>
    !!id && id !== speaker && id !== 'victim' && id !== ANYONE && (/^S[1-4]$/.test(id) || id.startsWith('other:'));
  const near = (a: Fact, b: Fact) => {
    const sa = spanOf(a, ctx.axis, ctx.deathWindow);
    const sb = spanOf(b, ctx.axis, ctx.deathWindow);
    return !!sa && !!sb && Math.abs(sa.lo - sb.lo) <= SAME_MOMENT_MIN;
  };
  for (const c of claims) {
    const since = confessedAt.get(c.origin.speakerId);
    if (since === undefined || c.origin.seq >= since || c.habitual) continue;
    const speaker = c.origin.speakerId;
    const aboutOther =
      isOther(c.subject, speaker) ||
      ((c.predicate === 'violence' || c.predicate === 'sighting') && isOther(c.object, speaker));
    if (!aboutOther) continue;
    const confirmed =
      evidence.some(
        (e) =>
          relate(c, e, ctx) === 'supports' ||
          (c.predicate === 'sighting' && e.subject === c.object && LOCATION_PREDICATES.has(e.predicate) && near(c, e))
      ) ||
      claims.some(
        (g) => g !== c && (g.origin.speakerId !== speaker || g.origin.seq >= since) && relate(c, g, ctx) === 'supports'
      );
    if (!confirmed) out.add(c.id);
  }
  return out;
}

/** Fakty z przyznania potwierdzone dowodem. */
function corroborationsOf(
  claims: Testimony[],
  evidence: Fact[],
  confessedAt: Map<string, number>,
  ctx: RelationContext
): Corroboration[] {
  const out: Corroboration[] = [];
  const handles = new Set<Fact['predicate']>(['action', 'possession']);
  for (const c of claims) {
    const since = confessedAt.get(c.origin.speakerId);
    if (
      since === undefined ||
      c.origin.seq < since ||
      c.habitual ||
      c.polarity !== 'affirmed' ||
      c.subject !== c.origin.speakerId
    )
      continue;
    for (const e of evidence) {
      if (out.some((x) => x.evidenceFactId === e.id || (x.evidenceId === evidenceIdOf(e) && x.claimId === c.id)))
        continue;
      const handled =
        handles.has(c.predicate) &&
        handles.has(e.predicate) &&
        e.subject === c.subject &&
        sameObject(c.object, e.object, ctx.registry) &&
        placeRelation(c.place, e.place, ctx.registry) !== 'different';
      if (!handled && relate(c, e, ctx) !== 'supports') continue;
      // Położenie i kontakt potwierdza tylko zgodna godzina.
      const timed = !!spanOf(withOwnTime(c), ctx.axis, ctx.deathWindow) && !!spanOf(e, ctx.axis, ctx.deathWindow);
      if (!handled && (LOCATION_PREDICATES.has(c.predicate) || c.predicate === 'contact') && !timed) continue;
      out.push({ suspectId: c.origin.speakerId, evidenceId: evidenceIdOf(e), claimId: c.id, evidenceFactId: e.id });
    }
  }
  return out;
}

/** Fakty odwołanej albo obalonej wersji pobytu razem z tym, co osoba powiedziała o tym miejscu. */
function retractedVersion(lies: EngineLie[], claims: Testimony[], ctx: RelationContext): string[] {
  const out = new Set<string>();
  const byId = new Map(claims.map((c) => [c.id, c] as const));
  for (const l of lies) {
    if (l.kind === 'inconsistency') continue;
    const root = byId.get(l.claimId);
    if (!root || root.polarity !== 'affirmed' || !LOCATION_PREDICATES.has(root.predicate)) continue;
    out.add(root.id);
    const span = spanOf(root, ctx.axis, ctx.deathWindow);
    for (const c of claims) {
      if (
        c.id === root.id ||
        c.origin.speakerId !== root.origin.speakerId ||
        c.origin.messageId !== root.origin.messageId
      )
        continue;
      if (c.place && root.place && placeRelation(c.place, root.place, ctx.registry) === 'different') continue;
      const sc = spanOf(c, ctx.axis, ctx.deathWindow);
      const inside = !!span && !!sc && sc.lo >= span.lo - 10 && sc.hi <= span.hi + 10;
      if (inside || (!sc && !!c.place && placeRelation(c.place, root.place, ctx.registry) === 'same')) out.add(c.id);
    }
  }
  return Array.from(out).sort();
}

/** Dwa wejścia (albo wyjścia) o różnych godzinach to dwie wizyty, jeśli między nimi osoba mogła się przemieścić. */
function movedBetween(a: Testimony, b: Testimony, facts: Fact[], ctx: RelationContext): boolean {
  if (a.predicate !== b.predicate || (a.predicate !== 'arrival' && a.predicate !== 'departure')) return false;
  const sa = spanOf(a, ctx.axis, ctx.deathWindow);
  const sb = spanOf(b, ctx.axis, ctx.deathWindow);
  if (!sa || !sb) return false;
  const lo = Math.min(sa.lo, sb.lo);
  const hi = Math.max(sa.lo, sb.lo);
  const opposite = a.predicate === 'arrival' ? 'departure' : 'arrival';
  return facts.some((g) => {
    if (
      g === a ||
      g === b ||
      g.subject !== a.subject ||
      g.polarity !== 'affirmed' ||
      !LOCATION_PREDICATES.has(g.predicate)
    )
      return false;
    const sg = spanOf(g, ctx.axis, ctx.deathWindow);
    if (g.predicate === opposite) {
      if (!sg) return placeRelation(g.place, a.place, ctx.registry) !== 'different';
      return sg.lo > lo && sg.lo < hi;
    }
    if (!sg || placeRelation(g.place, a.place, ctx.registry) !== 'different') return false;
    return sg.hi > lo && sg.lo < hi;
  });
}

/** Grupy elementów połączonych wspólnym kluczem. */
function connectedGroups<T>(items: T[], keysOf: (item: T) => string[], linked: (a: T, b: T) => boolean): T[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const join = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  items.forEach((item, i) => {
    const [first, ...rest] = keysOf(item);
    rest.forEach((k) => join(k, first));
    items.slice(0, i).forEach((other) => {
      if (linked(other, item)) join(keysOf(other)[0], first);
    });
  });
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const root = find(keysOf(item)[0]);
    groups.set(root, [...(groups.get(root) ?? []), item]);
  }
  return [...groups.values()];
}

// Zaprzeczenie spotkania i zauważenia tej samej osoby, obalone jednym zapisem, to jedna wersja.
const lieKeys = (l: EngineLie) => [`${l.suspectId}|${l.claimId}`, `${l.suspectId}|${encounterKey(l.basisFactId)}`];
const unique = <T>(xs: T[]) => Array.from(new Set(xs));

/** Kłamstwa obalone dowodami: jedna pozycja na wersję, „Także” to inne wypowiedzi tej wersji. */
function mergeEvidenceLies(lies: EngineLie[], same: (a: string, b: string) => boolean): EngineLie[] {
  const groups = connectedGroups(lies, lieKeys, (a, b) => a.suspectId === b.suspectId && same(a.claimId, b.claimId));
  return groups.map((group) => {
    const rep = group[0];
    const listed = [rep.claimId];
    const more: string[] = [];
    for (const l of group) {
      if (l.statement === rep.statement || more.includes(l.statement)) continue;
      if (listed.some((id) => id === l.claimId || same(id, l.claimId))) continue;
      listed.push(l.claimId);
      more.push(l.statement);
    }
    return {
      ...rep,
      relevance: group.some((l) => l.relevance === 'charge') ? 'charge' : rep.relevance,
      factIds: unique(group.flatMap((l) => [l.claimId, l.basisFactId])),
      messageIds: unique(group.map((l) => l.messageId)),
      more,
    };
  });
}

/** Scala kłamstwa tak, żeby jedna nieprawdziwa wersja była jedną pozycją. */
export function consolidateLies(lies: EngineLie[], same: (a: string, b: string) => boolean = () => false): EngineLie[] {
  const evidenceLies = lies.filter((x) => x.kind === 'evidence');
  const refuted = new Set(evidenceLies.map((x) => x.claimId));
  const own = lies.filter(
    (x) =>
      x.kind !== 'evidence' && !refuted.has(x.claimId) && !(x.kind === 'inconsistency' && refuted.has(x.basisFactId))
  );
  const quoteOf = new Map<string, string>();
  const messageOf = new Map<string, string>();
  for (const l of own) {
    quoteOf.set(l.claimId, l.statement);
    quoteOf.set(l.basisFactId, l.basis);
    messageOf.set(l.claimId, l.messageId);
    if (l.basisMessageId) messageOf.set(l.basisFactId, l.basisMessageId);
  }
  const merged = connectedGroups(own, lieKeys, () => false).map((group): EngineLie => {
    const rep = group.find((l) => l.kind === 'internal') ?? group[0];
    const ids = unique(group.flatMap((l) => [l.claimId, l.basisFactId]));
    const listed: string[] = [rep.claimId, rep.basisFactId];
    const extra = ids.filter((id) => {
      if (listed.includes(id) || listed.some((l) => same(l, id))) return false;
      listed.push(id);
      return true;
    });
    return {
      ...rep,
      relevance: group.some((l) => l.relevance === 'charge') ? 'charge' : rep.relevance,
      factIds: ids,
      messageIds: unique(ids.map((id) => messageOf.get(id)).filter((m): m is string => !!m)),
      more: unique(extra.map((id) => quoteOf.get(id) ?? '')).filter((q) => q && q !== rep.statement && q !== rep.basis),
    };
  });
  return [...mergeEvidenceLies(evidenceLies, same), ...merged];
}

/** Ustalenia dotyczące wskazanych faktów — to, co wniosła ostatnia odpowiedź. */
export function findingsInvolving(findings: Findings, factIds: Iterable<string>): Findings {
  const ids = new Set(factIds);
  return {
    lies: findings.lies.filter(
      (l) => ids.has(l.claimId) || ids.has(l.basisFactId) || (l.factIds ?? []).some((id) => ids.has(id))
    ),
    crossWitness: findings.crossWitness.filter((c) => crossWitnessFactIds(c).some((id) => ids.has(id))),
    confirmations: findings.confirmations.filter((c) => ids.has(c.claimId)),
    witnessSupport: findings.witnessSupport.filter((w) => ids.has(w.claimId) || ids.has(w.supportingId)),
    admissions: findings.admissions.filter((a) => ids.has(a.factId)),
  };
}

/** Nota o kłamstwie do rozmowy i osi czasu. */
export function describeLie(lie: EngineLie, caseData: CaseData): string {
  const who = nameOf(lie.suspectId, caseData);
  const said = quotedWithClock(lie.statement, lie.statementClock);
  const basis = quotedWithClock(lie.basis, lie.basisClock);
  const female = caseData.suspects.find((s) => s.id === lie.suspectId)?.gender === 'F';
  if (lie.kind === 'internal') return `${who} najpierw: ${said}, a później: ${basis}.`;
  if (lie.kind === 'inconsistency')
    return `${who} ${female ? 'podała' : 'podał'} dwie różne wersje: ${said} oraz ${basis}.`;
  const label = caseData.keyEvidence.find((e) => e.id === lie.evidenceId)?.label ?? lie.evidenceId;
  return `${who}: ${said}. Dowód ${inQuotes(label)} wskazuje: ${lie.basis}`;
}

/** Przyznania do werdyktu (po scaleniu powtórzeń). */
export function admissionsForVerdict(
  findings: Findings | undefined
): Array<{ suspectId: SuspectId; quote: string; scope: 'act' | 'element'; label?: string }> {
  return (findings?.admissions ?? []).map((a) => ({
    suspectId: a.suspectId,
    quote: a.quote,
    scope: a.scope,
    ...(a.label ? { label: a.label } : {}),
  }));
}

/** Potwierdzenia przyznania do raportu. */
export function toCorroborations(
  findings: Findings | undefined,
  claims: Fact[],
  evidenceFacts: Fact[]
): NonNullable<VerdictReasoning['corroborations']> {
  // Jedna pozycja na dowód — ta, w której słowa najbardziej się pokrywają.
  const best = new Map<
    string,
    { suspectId: SuspectId; evidenceId: string; said: string; basis: string; score: number }
  >();
  for (const c of findings?.corroborations ?? []) {
    const said = claims.find((f) => f.id === c.claimId);
    const basis = evidenceFacts.find((f) => f.id === c.evidenceFactId);
    if (!said || !basis) continue;
    const score = sharedTokenCount(said.quote, basis.quote, 4);
    const key = `${c.suspectId}|${c.evidenceId}`;
    const known = best.get(key);
    if (known && known.score >= score) continue;
    best.set(key, {
      suspectId: c.suspectId,
      evidenceId: c.evidenceId,
      said: cleanQuote(said.quote),
      basis: cleanQuote(basis.quote),
      score,
    });
  }
  return Array.from(best.values()).map(({ score: _score, ...rest }) => rest);
}

/** Kłamstwa w formacie raportu. */
export function toDetectedLies(findings: Findings | undefined, caseData: CaseData): VerdictReasoning['detectedLies'] {
  const out: VerdictReasoning['detectedLies'] = [];
  for (const l of (findings?.lies ?? []).filter((x) => x.kind !== 'inconsistency')) {
    const statement = cleanQuote(l.statement);
    if (out.some((x) => x.suspectId === l.suspectId && x.evidenceId === l.evidenceId && x.statement === statement))
      continue;
    const label = caseData.keyEvidence.find((e) => e.id === l.evidenceId)?.label ?? '';
    out.push({
      suspectId: l.suspectId,
      statement,
      evidenceContradicting:
        l.kind === 'evidence'
          ? `Dowód ${inQuotes(label)}: ${cleanQuote(l.basis)}`
          : `W dalszej części przesłuchania: ${quotedWithClock(l.basis, l.basisClock)}`,
      evidenceId: l.evidenceId,
      relevance: l.relevance,
      source: 'engine',
    });
  }
  return out;
}

/** Potwierdzenia przez innych świadków, pogrupowane po fakcie. */
export function toWitnessSupport(
  findings: Findings | undefined,
  caseData: CaseData
): VerdictReasoning['crossWitnessSupport'] {
  const out: VerdictReasoning['crossWitnessSupport'] = [];
  const byClaim = new Map<string, WitnessSupport[]>();
  for (const w of findings?.witnessSupport ?? []) byClaim.set(w.claimId, [...(byClaim.get(w.claimId) ?? []), w]);
  for (const list of byClaim.values()) {
    const owner = list[0].suspectId;
    const name = nameOf(owner, caseData);
    const label =
      list[0].label
        .split(name)
        .join(' ')
        .replace(/^[\s—–,-]+|[\s—–,-]+$/g, '')
        .replace(/\s{2,}/g, ' ') || 'pobyt';
    const fact = `${name} — ${label.charAt(0).toLocaleLowerCase('pl-PL')}${label.slice(1)}`;
    const confirmedBy = Array.from(new Set(list.map((w) => w.confirmedBy)));
    const same = out.find((x) => x.about === owner && x.fact === fact);
    if (same) {
      same.confirmedBy = Array.from(new Set([...same.confirmedBy, ...confirmedBy]));
      continue;
    }
    out.push({ fact, confirmedBy, about: owner });
  }
  return out;
}
