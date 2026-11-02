/**
 * Oś czasu budowana z faktów. Pobyty scalamy po polach faktu (ta sama osoba, to samo miejsce, nakładający się
 * czas), a nie po nazwach. Na oś trafia tylko to, gdzie była i co robiła osoba sprawy albo ofiara.
 */

import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import { inQuotes } from './quoteParts';
import type { CaseData, SuspectId, TimelineRange } from '../types';
import {
  isPoint,
  sameStayOtherName,
  stayHostIndex,
  LOCATION_PREDICATES,
  onAxis,
  placeRelation,
  spanOf,
  timeAxis,
  type CaseRegistry,
  type Fact,
  type Span,
} from './facts';
import { ACTION_NOUN, anchorStays, sameSentence, type Findings } from './findings';
import { closeOpenStays, crossWitnessFactIds } from './findings';
import { isHomePlace, sameObject, strictlyWithin } from './facts';
import { relationContext } from './factRelations';
import { factLabel, personName, spokenObjectName } from './factLabel';
import { minutesToTime, suspectColor, timeToMinutes, TIME_DISCREPANCY_MIN } from './timelineMerge';

/** Dwie wzmianki w odstępie do pół godziny to ta sama chwila na osi. */
const SAME_EVENT_MIN = 30;
/** Punkt leżący w paśmie tej samej osoby w tym samym miejscu jest już pokazany przez pasmo. */
const COVER_TOLERANCE_MIN = 10;
/** Wejście i wyjście w takim odstępie to ta sama pora. */
const SAME_MOMENT_TOL = 10;
/** Ta sama minuta (z dokładnością do zaokrąglenia w mowie). */
const SAME_MINUTE = 2;
/** Najdłuższy pobyt, którego czas może dostać czynność bez godziny w tym miejscu. */
const SHORT_STAY_MIN = 60;
/** Chwila z zeznania potwierdzona dowodem o tej samej porze to jedna kropka dowodu. */
const CONFIRMED_SAME_MOMENT_MIN = 15;

type Testimony = Fact & { origin: Extract<Fact['origin'], { kind: 'testimony' }> };

export interface FactTimeline {
  ranges: TimelineRange[];
  events: TimelineEvent[];
}

function isSuspect(id: string, caseData: CaseData): id is SuspectId {
  return caseData.suspects.some((s) => s.id === id);
}

function isCasePerson(id: string | undefined, caseData: CaseData): boolean {
  return !!id && (id === 'victim' || isSuspect(id, caseData));
}

/**
 * Czy fakt należy do przebiegu zdarzeń: podmiotem jest osoba sprawy albo ofiara; położenie, kontakt i przemoc
 * zawsze; widzenie — tylko osoby sprawy; czynność — gdy dotyczy czynu albo przedmiotu lub osoby sprawy. Wiedza,
 * posiadanie i relacja nie są zdarzeniami.
 */
export function onTimeline(f: Fact, caseData: CaseData, registry: CaseRegistry): boolean {
  if (!isCasePerson(f.subject, caseData)) return false;
  // Zwyczaj nie jest zdarzeniem z badanego czasu.
  if (f.habitual) return false;
  if (LOCATION_PREDICATES.has(f.predicate) || f.predicate === 'contact' || f.predicate === 'violence') return true;
  if (f.predicate === 'sighting') return isCasePerson(f.object, caseData);
  if (f.predicate === 'action') {
    return (
      (f.crimeLink ?? 'none') !== 'none' ||
      isCasePerson(f.object, caseData) ||
      registry.objects.some((o) => o.key === f.object)
    );
  }
  return false;
}

/** Kierunek ruchu — wejście i wyjście o tej samej godzinie muszą się różnić. */
const MOVE_MARK: Partial<Record<Fact['predicate'], string>> = { arrival: '→ ', departure: '← ' };

/**
 * Podpis wpisu osi. Położenie zawsze z pól faktu („Przyjście — biuro”). Gdy wpis dotyczy kogoś innego niż
 * świadek, podpis mówi o kim.
 */
function entryLabel(f: Fact, speakers: string[], registry: CaseRegistry, caseData: CaseData): string {
  const slots = LOCATION_PREDICATES.has(f.predicate) ? factLabel({ ...f, label: undefined }, registry, caseData) : factLabel(f, registry, caseData);
  const base = `${MOVE_MARK[f.predicate] ?? ''}${slots}`;
  if (speakers.includes(f.subject)) return base;
  const who = personName(f.subject, caseData);
  return who ? `${who}: ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
}

function colorFor(subject: string, speakers: string[], caseData: CaseData): TimelineEvent['color'] {
  return suspectColor(isSuspect(subject, caseData) ? [subject] : speakers, caseData);
}

function samePlace(a: Fact, b: Fact, registry: CaseRegistry): boolean {
  if (!a.place && !b.place) return true;
  return placeRelation(a.place, b.place, registry) === 'same';
}

/** Dla kropek: brak miejsca po jednej stronie nie rozdziela tej samej chwili, dwa różne znane miejsca — tak. */
function compatiblePlace(a: Fact, b: Fact, registry: CaseRegistry): boolean {
  if (!a.place || !b.place) return true;
  return placeRelation(a.place, b.place, registry) === 'same';
}

/** Brak obiektu po jednej stronie nie rozdziela tej samej chwili, dwa różne znane obiekty — tak. */
function compatibleObject(a: Fact, b: Fact): boolean {
  if (!a.object || !b.object) return true;
  return a.object === b.object;
}

const unique = <T,>(items: T[]) => Array.from(new Set(items));

interface Cluster {
  facts: Testimony[];
  span: Span;
}

export interface TimelineOptions {
  /** Ustalenia silnika: porzucona wersja znika z osi, a obalony pobyt nie łączy się z prawdziwym. */
  findings?: Findings;
  /** Fakty z akt — czynność bez godziny dostaje czas pobytu tej osoby w tym miejscu. */
  evidenceFacts?: Fact[];
}

export function timelineFromFacts(rawClaims: Fact[], caseData: CaseData, registry: CaseRegistry, options: TimelineOptions = {}): FactTimeline {
  const axis = timeAxis(caseData);
  const toClock = (m: number) => minutesToTime(axis.start + m);
  const hidden = new Set(options.findings?.withdrawn ?? []);
  const claims = rawClaims.filter((f) => !hidden.has(f.id));
  // Obalone albo odwołane pobyty stoją osobno, przekreślone.
  const refuted = new Set<string>([
    ...(options.findings?.lies ?? []).filter((l) => l.kind !== 'inconsistency').flatMap((l) => [l.claimId, ...(l.kind === 'evidence' ? l.factIds ?? [] : [])]),
    ...(options.findings?.retracted ?? []),
  ]);
  // Te same reguły pobytu co w silniku ustaleń.
  const anchored = anchorStays(claims, relationContext(caseData, registry));
  // Pobyt podany jednym końcem trwa do najbliższej chwili tej osoby w innym miejscu. Granice liczymy z pełnej
  // listy faktów, tak jak silnik ustaleń.
  const closed = closeOpenStays(
    anchored.filter((f): f is Testimony => f.origin.kind === 'testimony'),
    relationContext(caseData, registry)
  );
  const placed = placeUntimedActions(closed, options.evidenceFacts ?? [], registry, axis);
  const facts = placed
    .filter((f) => f.polarity === 'affirmed' && !!spanOf(f, axis) && onTimeline(f, caseData, registry))
    .sort((a, b) => a.origin.seq - b.origin.seq || (a.id < b.id ? -1 : 1));
  // Wejście i wyjście tej samej osoby z tego samego miejsca (od jednego świadka) to przedział pobytu.
  const paired = new Set<string>();
  const visits: Testimony[] = [];
  for (const arr of facts.filter((f) => f.predicate === 'arrival' && f.place)) {
    const t0 = spanOf(arr, axis)!.lo;
    const dep = facts
      .filter(
        (d) =>
          d.predicate === 'departure' &&
          !paired.has(d.id) &&
          d.subject === arr.subject &&
          d.origin.speakerId === arr.origin.speakerId &&
          samePlace(arr, d, registry) &&
          spanOf(d, axis)!.lo > t0
      )
      .sort((x, y) => spanOf(x, axis)!.lo - spanOf(y, axis)!.lo)[0];
    if (!dep) continue;
    paired.add(arr.id).add(dep.id);
    visits.push({ ...arr, predicate: 'presence', time: { from: arr.time!.from, to: dep.time!.from ?? dep.time!.to } });
  }

  // ── Pasma: pobyty ── Pobyt podany jednym końcem, którego nic nie domknęło, rysujemy z otwartym końcem
  // (`openStart`/`openEnd`).
  const stays = [...facts.filter((f) => f.predicate === 'presence' && !isPoint(spanOf(f, axis)!)), ...visits];
  const clusters: Cluster[] = [];
  // Najpierw pobyty z miejscem, potem bez miejsca — te dołączają do pobytu tej osoby w tym czasie
  // (`stayHostIndex`).
  for (const f of [...stays.filter((x) => !!x.place), ...stays.filter((x) => !x.place)]) {
    const span = spanOf(f, axis)!;
    if (!f.place) {
      const hosts = clusters.filter((c) => c.facts[0].subject === f.subject && !!c.facts[0].place && refuted.has(c.facts[0].id) === refuted.has(f.id));
      const i = stayHostIndex(span, hosts.map((c) => c.span));
      if (i >= 0) {
        hosts[i].facts.push(f);
        hosts[i].span = { lo: Math.min(hosts[i].span.lo, span.lo), hi: Math.max(hosts[i].span.hi, span.hi) };
        continue;
      }
    }
    const hit = clusters.find(
      (c) =>
        c.facts[0].subject === f.subject &&
        refuted.has(c.facts[0].id) === refuted.has(f.id) &&
        !!f.place &&
        (samePlace(c.facts[0], f, registry) || sameStayOtherName(c.facts[0], f, registry, axis)) &&
        span.lo <= c.span.hi &&
        c.span.lo <= span.hi
    );
    if (hit) {
      hit.facts.push(f);
      hit.span = { lo: Math.min(hit.span.lo, span.lo), hi: Math.max(hit.span.hi, span.hi) };
    } else {
      clusters.push({ facts: [f], span });
    }
  }

  const given = (list: Testimony[], end: 'from' | 'to') =>
    list.map((f) => f.time?.[end]).filter((m): m is number => m !== undefined).map((m) => onAxis(m, axis));
  // Wersje godzin to tylko godziny podane w różnych odpowiedziach. Granice wyliczone przez silnik i godzina
  // wyjazdu z innego miejsca nie są godziną przyjścia.
  const departureTimeElsewhere = (f: Testimony) =>
    f.time?.from !== undefined &&
    anchored.some(
      (g) =>
        g.origin.kind === 'testimony' &&
        g.origin.speakerId === f.origin.speakerId &&
        g.subject === f.subject &&
        g.predicate === 'departure' &&
        g.polarity === 'affirmed' &&
        !!g.place &&
        placeRelation(g.place, f.place, registry) !== 'same' &&
        g.time?.from !== undefined &&
        Math.abs(onAxis(g.time.from, axis) - onAxis(f.time!.from!, axis)) <= SAME_MOMENT_TOL
    );
  const visitIds = new Set(visits.map((v) => v.id));
  const versionsDiffer = (all: Testimony[], end: 'from' | 'to') => {
    // Wizyta w budynku i pobyt w jego pomieszczeniu to różne granice, a nie dwie wersje godzin.
    const outer = all.filter((f) => !all.some((g) => g !== f && strictlyWithin(f.place, g.place, registry)));
    const list = outer.filter((f) => !visitIds.has(f.id) || outer.every((g) => visitIds.has(g.id)));
    const values = list
      // Godzina pożyczona z innego zdania (`timeBorrowed`) nie jest wersją godzin pobytu.
      .filter((f) => !f.timeBorrowed && !(end === 'from' ? f.derivedFrom || departureTimeElsewhere(f) : f.derivedTo) && f.time?.[end] !== undefined)
      .map((f) => ({ at: onAxis(f.time![end]!, axis), answer: f.origin.messageId }));
    return values.some((a, i) => values.some((b, j) => j > i && a.answer !== b.answer && Math.abs(a.at - b.at) > TIME_DISCREPANCY_MIN));
  };

  const ranges: TimelineRange[] = clusters.map((c) => {
    const first = c.facts[0];
    const speakers = unique(c.facts.map((f) => f.origin.speakerId));
    const perSpeaker = speakers.map((sp) => {
      const own = c.facts.filter((f) => f.origin.speakerId === sp).map((f) => spanOf(f, axis)!);
      return { suspectId: sp, lo: Math.min(...own.map((s) => s.lo)), hi: Math.max(...own.map((s) => s.hi)) };
    });
    // Rozbieżność godzin liczymy tylko z końców, które ktoś podał.
    const differ = versionsDiffer(c.facts, 'from') || versionsDiffer(c.facts, 'to');
    const openStart = given(c.facts, 'from').length === 0;
    const openEnd = given(c.facts, 'to').length === 0;
    // Krawędź pasma z godziny podanej przy pobycie; godzina wyliczona albo pożyczona tylko wtedy, gdy podanej
    // brak.
    const statedFrom = c.facts
      .filter((f) => f.time?.from !== undefined && !f.timeBorrowed && !f.derivedFrom && !departureTimeElsewhere(f))
      .map((f) => spanOf(f, axis)!.lo);
    const statedTo = c.facts.filter((f) => f.time?.to !== undefined && !f.timeBorrowed && !f.derivedTo).map((f) => spanOf(f, axis)!.hi);
    const lo = statedFrom.length > 0 ? Math.min(...statedFrom) : c.span.lo;
    const hi = statedTo.length > 0 ? Math.max(...statedTo) : c.span.hi;
    const band = lo < hi ? { lo, hi } : c.span;
    return {
      id: `fr:${first.id}`,
      startTime: toClock(band.lo),
      // Pobyt do ostatniej minuty osi kończy się na końcu osi.
      endTime: toClock(band.hi >= axis.length - 1 ? axis.length : band.hi),
      label: entryLabel(first, speakers, registry, caseData),
      color: colorFor(first.subject, speakers, caseData),
      description: unique(c.facts.map((f) => f.quote)).join(' / '),
      suspectId: (isSuspect(first.subject, caseData) ? first.subject : speakers[0]) as SuspectId,
      witnesses: speakers as SuspectId[],
      ...(speakers.length > 1
        ? { variants: perSpeaker.map((p) => ({ suspectId: p.suspectId as SuspectId, startTime: toClock(p.lo), endTime: toClock(p.hi) })) }
        : {}),
      ...(differ ? { selfTimesDiffer: true } : {}),
      ...(openStart ? { openStart: true } : {}),
      ...(openEnd ? { openEnd: true } : {}),
      factIds: c.facts.map((f) => f.id),
    };
  });

  // ── Kropki: chwile ──
  const moments = facts.filter((f) => !stays.includes(f) && !paired.has(f.id));
  const covered = (f: Testimony, at: number) =>
    LOCATION_PREDICATES.has(f.predicate) &&
    clusters.some(
      (c) =>
        c.facts[0].subject === f.subject &&
        !!f.place &&
        samePlace(c.facts[0], f, registry) &&
        at >= c.span.lo - COVER_TOLERANCE_MIN &&
        at <= c.span.hi + COVER_TOLERANCE_MIN
    );
  const groups: Array<{ facts: Testimony[]; at: number }> = [];
  // Czynności tej samej osoby w tej samej chwili (to samo zdanie albo ta sama pora) to jeden wpis osi. Ta sama
  // czynność opowiedziana w innej odpowiedzi też do niego dołącza.
  const sameActionMoment = (g: { facts: Testimony[]; at: number }, f: Testimony, at: number) =>
    g.facts.every((x) => x.predicate === 'action') &&
    g.facts[0].subject === f.subject &&
    g.facts.some(
      (x) =>
        // Jedna chwila — to samo zdanie odpowiedzi.
        (sameSentence(x, f) && Math.abs(g.at - at) <= SAME_MOMENT_TOL) ||
        // Ten sam rodzaj czynności związanej z czynem w tej samej chwili — także na innych przedmiotach.
        (x.actionType === f.actionType &&
          x.actionType !== 'other' &&
          (x.crimeLink ?? 'none') !== 'none' &&
          (f.crimeLink ?? 'none') !== 'none' &&
          Math.abs(g.at - at) <= SAME_MINUTE) ||
        // Ta sama czynność na tym samym przedmiocie, opowiedziana jeszcze raz.
        (x.actionType === f.actionType && (x.actionType !== 'other' || x.verb === f.verb) && sameObject(x.object, f.object, registry) && Math.abs(g.at - at) <= SAME_MOMENT_TOL)
    );
  for (const f of moments) {
    const s = spanOf(f, axis)!;
    const at = f.time?.from !== undefined ? s.lo : s.hi;
    if (covered(f, at)) continue;
    const hit = groups.find((g) =>
      f.predicate === 'action'
        ? sameActionMoment(g, f, at)
        : g.facts[0].subject === f.subject &&
          g.facts[0].predicate === f.predicate &&
          compatibleObject(g.facts[0], f) &&
          compatiblePlace(g.facts[0], f, registry) &&
          Math.abs(g.at - at) <= SAME_EVENT_MIN
    );
    if (hit) hit.facts.push(f);
    else groups.push({ facts: [f], at });
  }

  const events: TimelineEvent[] = groups.map((g) => {
    const first = g.facts[0];
    const speakers = unique(g.facts.map((f) => f.origin.speakerId));
    const at = (f: Testimony) => {
      const s = spanOf(f, axis)!;
      return f.time?.from !== undefined ? s.lo : s.hi;
    };
    const actions = g.facts.every((f) => f.predicate === 'action') && g.facts.length > 1;
    return {
      id: `fe:${first.id}`,
      time: toClock(g.at),
      label: actions ? withSubjectName(actionGroupLabel(g.facts, registry, caseData), first, speakers, caseData) : entryLabel(first, speakers, registry, caseData),
      color: colorFor(first.subject, speakers, caseData),
      description: unique(g.facts.map((f) => f.quote)).join(' / '),
      witnesses: speakers,
      ...(isSuspect(first.subject, caseData) && !speakers.includes(first.subject) ? { people: [first.subject] } : {}),
      ...(speakers.length > 1
        ? { variants: speakers.map((sp) => ({ witness: sp, time: toClock(at(g.facts.find((f) => f.origin.speakerId === sp)!)) })) }
        : {}),
      source: 'testimony' as const,
      factIds: g.facts.map((f) => f.id),
    };
  });

  // Wejście i wyjście o tej samej porze pochodzą z różnych wypowiedzi — dymek o tym mówi.
  for (const g of groups) {
    const f = g.facts[0];
    if (f.predicate !== 'arrival' && f.predicate !== 'departure') continue;
    const opposite = groups.find(
      (h) =>
        h !== g &&
        h.facts[0].subject === f.subject &&
        h.facts[0].predicate === (f.predicate === 'arrival' ? 'departure' : 'arrival') &&
        compatiblePlace(h.facts[0], f, registry) &&
        Math.abs(h.at - g.at) <= SAME_MOMENT_TOL
    );
    if (!opposite) continue;
    const ev = events.find((e) => e.id === `fe:${f.id}`);
    if (ev) {
      ev.description = `${ev.description ?? ''}\n${
        f.predicate === 'arrival' ? 'Wyjście' : 'Wejście'
      } tej samej osoby o tej samej porze pochodzi z innej wypowiedzi — to dwie różne wersje albo dwa ruchy.`;
    }
  }

  return { ranges, events };
}

/** Odległość dwóch godzin na tarczy zegara (23:50 i 00:10 dzieli 20 minut). */
function clockDistance(a: string, b: string): number | null {
  const x = timeToMinutes(a);
  const y = timeToMinutes(b);
  if (x === null || y === null) return null;
  const d = Math.abs(x - y) % 1440;
  return Math.min(d, 1440 - d);
}

/**
 * Chwila z zeznania potwierdzona dowodem o tej samej porze to jedna kropka dowodu z dopisanym zeznaniem
 * (`findings.confirmations`).
 */
export function mergeConfirmedMoments(
  factEvents: TimelineEvent[],
  evidenceEvents: TimelineEvent[],
  findings: Findings
): TimelineEvent[] {
  const byEvidence = new Map(evidenceEvents.map((e) => [e.id, { ...e }]));
  const kept: TimelineEvent[] = [];
  for (const fe of factEvents) {
    const ids = new Set(fe.factIds ?? []);
    const target = findings.confirmations
      .filter((c) => ids.has(c.claimId))
      .map((c) => byEvidence.get(c.evidenceId))
      .find((ev): ev is TimelineEvent => {
        if (!ev) return false;
        const d = clockDistance(ev.time, fe.time);
        return d !== null && d <= CONFIRMED_SAME_MOMENT_MIN;
      });
    if (!target) {
      kept.push(fe);
      continue;
    }
    target.witnesses = unique([...(target.witnesses ?? []), ...(fe.witnesses ?? [])]);
    target.factIds = unique([...(target.factIds ?? []), ...(fe.factIds ?? [])]);
    target.description = `${target.description ?? ''}${target.description ? '\n' : ''}Potwierdza zeznanie: ${fe.label}${fe.description ? ` („${fe.description}")` : ''}`;
  }
  return [...kept, ...evidenceEvents.map((e) => byEvidence.get(e.id)!)];
}

export interface Refutation {
  kind: 'refuted' | 'disputed';
  reason: string;
}

/** Status wpisu osi po id faktów: obalony (kłamstwo), sporny (rozbieżność między świadkami) albo `null`. */
export function refutationOf(factIds: string[] | undefined, findings: Findings, caseData: CaseData): Refutation | null {
  const ids = new Set(factIds ?? []);
  if (ids.size === 0) return null;
  // Obalone: twierdzenie, któremu przeczy dowód, albo wersja odwołana.
  const lie = findings.lies.find((l) => l.kind !== 'inconsistency' && ids.has(l.claimId));
  if (!lie && (findings.retracted ?? []).some((id) => ids.has(id))) {
    return { kind: 'refuted', reason: 'z odwołanej albo obalonej wersji tej osoby' };
  }
  if (lie) {
    const label = caseData.keyEvidence.find((e) => e.id === lie.evidenceId)?.label;
    return { kind: 'refuted', reason: lie.kind === 'evidence' && label ? `obalone: dowód ${inQuotes(label)}` : 'odwołane przez samą osobę' };
  }
  // Dwie wykluczające się wersje tej samej osoby — sporne.
  const versions = findings.lies.find(
    (l) => l.kind === 'inconsistency' && [l.claimId, l.basisFactId, ...(l.factIds ?? [])].some((id) => ids.has(id))
  );
  if (versions) return { kind: 'disputed', reason: 'ta sama osoba podała wykluczające się wersje' };
  const cross = findings.crossWitness.find((c) => crossWitnessFactIds(c).some((id) => ids.has(id)));
  if (cross) return { kind: 'disputed', reason: `rozbieżne z zeznaniem innego świadka (${cross.topic})` };
  return null;
}

/** Podpis kilku czynności jednej chwili, np. „Zacieranie śladów — listy, zdjęcia; zabranie — teczka”. */
function actionGroupLabel(facts: Fact[], registry: CaseRegistry, caseData: CaseData): string {
  const order: Array<NonNullable<Fact['actionType']>> = [];
  for (const f of facts) if (f.actionType && !order.includes(f.actionType)) order.push(f.actionType);
  const parts = order.map((type, i) => {
    const names: string[] = [];
    for (const f of facts.filter((x) => x.actionType === type)) {
      const name = factObjectName(f, registry, caseData);
      if (name && !names.some((n) => sameObject(`other:${n}`, `other:${name}`, registry))) names.push(name);
    }
    const noun = i === 0 ? ACTION_NOUN[type] : ACTION_NOUN[type].charAt(0).toLocaleLowerCase('pl-PL') + ACTION_NOUN[type].slice(1);
    return names.length > 0 ? `${noun} — ${names.slice(0, 3).join(', ')}` : noun;
  });
  return parts.join('; ');
}

function factObjectName(f: Fact, registry: CaseRegistry, caseData: CaseData): string {
  if (!f.object || f.object === '*') return '';
  if (f.object === 'victim') return personName('victim', caseData);
  if (f.object.startsWith('other:')) return f.object.slice(6);
  return registry.objects.some((o) => o.key === f.object) ? spokenObjectName(f, registry) : personName(f.object, caseData);
}

/** Podpis z nazwiskiem, gdy wpis dotyczy kogoś innego niż świadek. */
function withSubjectName(label: string, f: Fact, speakers: string[], caseData: CaseData): string {
  if (speakers.includes(f.subject)) return label;
  const who = personName(f.subject, caseData);
  return who ? `${who}: ${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;
}

/**
 * Czynność bez godziny dostaje czas pobytu tej osoby w miejscu czynności albo chwilę z tego samego zdania. Taka
 * godzina jest oznaczona jako pożyczona.
 */
function placeUntimedActions<T extends Fact>(claims: T[], evidenceFacts: Fact[], registry: CaseRegistry, axis: ReturnType<typeof timeAxis>): T[] {
  const located = [...claims, ...evidenceFacts].filter((g) => {
    if (g.predicate !== 'presence' || g.polarity !== 'affirmed' || g.habitual || !g.place || isHomePlace(g.place, registry)) return false;
    const s = spanOf(g, axis);
    return !!s && s.hi > s.lo && s.hi - s.lo <= SHORT_STAY_MIN;
  });
  return claims.map((f) => {
    if (f.predicate !== 'action' || f.polarity !== 'affirmed' || f.habitual || spanOf(f, axis)) return f;
    if (f.place && !isHomePlace(f.place, registry)) {
      const stay = located
        .filter((g) => g.subject === f.subject && placeRelation(g.place, f.place, registry) === 'same')
        .map((g) => ({ g, s: spanOf(g, axis) }))
        .filter((x): x is { g: Fact; s: Span } => !!x.s)
        .sort((x, y) => (x.g.origin.kind === 'evidence' ? 0 : 1) - (y.g.origin.kind === 'evidence' ? 0 : 1) || x.s.lo - y.s.lo)[0];
      const at = stay?.g.time?.from ?? stay?.g.time?.to;
      if (at !== undefined) return { ...f, time: { from: at, to: at }, timeBorrowed: true };
    }
    const anchor = claims
      .filter((g) => g !== f && g.origin.kind === 'testimony' && f.origin.kind === 'testimony' && g.origin.messageId === f.origin.messageId && sameSentence(g, f))
      .filter((g) => g.time?.from !== undefined && (g.pos ?? 0) <= (f.pos ?? 0))
      .sort((x, y) => (y.pos ?? 0) - (x.pos ?? 0))[0];
    if (anchor) return { ...f, time: { from: anchor.time!.from, to: anchor.time!.from }, timeBorrowed: true };
    return f;
  });
}
