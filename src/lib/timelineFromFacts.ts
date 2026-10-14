/** Oś czasu jako RZUT faktów — bez wyrażeń regularnych na tekście odpowiedzi i bez scalania po
 *  etykietach.
 *
 *  Oś powstaje z faktów, które mają zamknięte pola: kto (podmiot), gdzie (klucz miejsca z rejestru;
 *  dom każdej osoby to inny klucz), kiedy (przedział na osi sprawy). Scalenie jest decyzją na tych
 *  polach — ta sama osoba, to samo miejsce, nakładający się czas — i nie zależy od tego, jak ktoś
 *  pobyt nazwał. Scalanie po podobieństwie etykiet zlewałoby pobyty „w domu" dwóch osób w jeden
 *  pasek, a pobyt nazwany inaczej rozbijałoby na dwa.
 *
 *  CO trafia na oś, też decydują pola faktu (`onTimeline`): gdzie była i co robiła osoba sprawy
 *  (albo ofiara). Wiedza, posiadanie, relacje i czynności osób trzecich („ochroniarz widział…",
 *  „sąsiadka widziała światło") zaśmiecałyby oś wpisami bez znaczenia dla przebiegu zdarzeń. */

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
import { sameObject, strictlyWithin } from './facts';
import { relationContext } from './factRelations';
import { factLabel, personName } from './factLabel';
import { minutesToTime, suspectColor, timeToMinutes, TIME_DISCREPANCY_MIN } from './timelineMerge';

/** Tolerancja chwili: dwie wzmianki w odstępie do pół godziny to ta sama chwila na osi. */
const SAME_EVENT_MIN = 30;
/** Punkt leżący w paśmie tej samej osoby w tym samym miejscu jest już przez pasmo opowiedziany. */
const COVER_TOLERANCE_MIN = 10;
/** Wejście i wyjście w odstępie do tylu minut uznajemy za „tę samą porę". */
const SAME_MOMENT_TOL = 10;
/** Chwila z zeznania potwierdzona dowodem z akt o tej samej porze to JEDNA kropka (dowodu). */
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

/** Czy fakt należy do przebiegu zdarzeń — decyzja na polach faktu, nie na słowach.
 *  - podmiotem jest osoba sprawy albo ofiara (czynności osób trzecich to materiał, nie przebieg);
 *  - położenie, kontakt i przemoc — zawsze;
 *  - widzenie — tylko osoby sprawy (to umieszcza ją w czasie i miejscu);
 *  - czynność — tylko związana z przestępstwem albo na przedmiocie lub osobie sprawy;
 *  - wiedza, posiadanie i relacja nie są zdarzeniami w czasie. */
export function onTimeline(f: Fact, caseData: CaseData, registry: CaseRegistry): boolean {
  if (!isCasePerson(f.subject, caseData)) return false;
  // Zwyczaj („zwykle dzwonił wieczorem", „mieszkam sama") nie jest zdarzeniem tego wieczoru.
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

/** Kierunek ruchu na osi — wejście i wyjście o tej samej godzinie muszą się różnić na pierwszy rzut oka. */
const MOVE_MARK: Partial<Record<Fact['predicate'], string>> = { arrival: '→ ', departure: '← ' };

/** Podpis wpisu osi. Położenie zawsze z pól faktu („Przyjście — galeria"): model nazywa to samo
 *  wejście raz „Galeria", raz „Przyjazd do galerii", a oś wyglądałaby na pełną duplikatów. Gdy podmiot
 *  nie jest osobą, która to zeznała („Henryk został sam, żywy"), podpis mówi, o kim jest wpis —
 *  inaczej kolor świadka sugerowałby jego własny pobyt. */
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

/** Dla kropek: brak miejsca po jednej stronie nie rozdziela tej samej chwili („przyjazd do galerii"
 *  i „przyjście" o tej samej godzinie to jedno wejście). Dwa znane, różne miejsca — rozdzielają. */
function compatiblePlace(a: Fact, b: Fact, registry: CaseRegistry): boolean {
  if (!a.place || !b.place) return true;
  return placeRelation(a.place, b.place, registry) === 'same';
}

/** Brak obiektu po jednej stronie nie rozdziela tej samej chwili („rozmowa w galerii" i „rozmowa
 *  z Henrykiem" o tej samej godzinie to jedna rozmowa). Dwa znane, różne obiekty — rozdzielają. */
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
  /** Ustalenia silnika: wersja porzucona po przyznaniu znika z osi, a obalony pobyt nie zlewa się z prawdziwym. */
  findings?: Findings;
  /** Fakty z akt — czynność bez godziny w miejscu, w którym akta stawiają tę osobę, dostaje czas tego pobytu. */
  evidenceFacts?: Fact[];
}

export function timelineFromFacts(rawClaims: Fact[], caseData: CaseData, registry: CaseRegistry, options: TimelineOptions = {}): FactTimeline {
  const axis = timeAxis(caseData);
  const toClock = (m: number) => minutesToTime(axis.start + m);
  const hidden = new Set(options.findings?.withdrawn ?? []);
  const claims = rawClaims.filter((f) => !hidden.has(f.id));
  // Twierdzenia obalone dowodem albo odwołane — ich pasmo stoi osobno, przekreślone, a nie zlewa się z pobytem,
  // który naprawdę miał miejsce („cały wieczór w domu" wobec pobytu w domu do wyjazdu o 19:31).
  const refuted = new Set<string>([
    ...(options.findings?.lies ?? []).filter((l) => l.kind !== 'inconsistency').flatMap((l) => [l.claimId, ...(l.kind === 'evidence' ? l.factIds ?? [] : [])]),
    ...(options.findings?.retracted ?? []),
  ]);
  // Te same reguły pobytu co w silniku ustaleń: „do rana nie ruszałem się z domu" po godzinie przyjścia
  // to pobyt od tej godziny — oś i raport nie mogą liczyć tego inaczej.
  const anchored = anchorStays(claims, relationContext(caseData, registry));
  // Pobyt podany jednym końcem trwa do najbliższej chwili tej samej osoby w innym miejscu — ta sama
  // reguła, której używa silnik ustaleń. Bez niej „praca w biurze do 19:30" stałaby jako punkt 19:30.
  // Granice liczone z PEŁNEJ listy faktów, tak jak w silniku ustaleń: czynność opisana „jak zawsze" nie trafia na
  // oś, ale wyznacza początek „reszty wieczoru" — oś liczona z samych wpisów osi zaczynałaby ją wcześniej niż raport.
  const closed = closeOpenStays(
    anchored.filter((f): f is Testimony => f.origin.kind === 'testimony'),
    relationContext(caseData, registry)
  );
  const placed = placeUntimedActions(closed, options.evidenceFacts ?? [], registry, axis);
  const facts = placed
    .filter((f) => f.polarity === 'affirmed' && !!spanOf(f, axis) && onTimeline(f, caseData, registry))
    .sort((a, b) => a.origin.seq - b.origin.seq || (a.id < b.id ? -1 : 1));
  // Wejście i wyjście tej samej osoby z tego samego miejsca, podane przez tego samego świadka,
  // to przedział pobytu — a nie dwie osobne kropki.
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

  // ── pasma: pobyt trwający w czasie ────────────────────────────────────────
  // Także pobyt podany jednym końcem („do 22:05 byłem w kawiarni"), którego nie domknęła żadna inna
  // chwila tej osoby — rysowany jako pasmo z OTWARTYM końcem (`openStart`/`openEnd`), a nie z
  // początkiem dopisanym z granicy osi, którego nikt nie podał.
  const stays = [...facts.filter((f) => f.predicate === 'presence' && !isPoint(spanOf(f, axis)!)), ...visits];
  const clusters: Cluster[] = [];
  // Najpierw pobyty z miejscem, potem pobyty bez miejsca — te dołączają do pobytu tej samej osoby, który
  // w tym czasie ma miejsce (`stayHostIndex`), zamiast stać obok jako osobny pasek „Pobyt".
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
  // Godziny PODANE w zeznaniach — bez granic wyliczonych przez silnik. Początek pobytu „do 23:00"
  // dopisany z wyjazdu o 20:30 nie jest „inną wersją godzin" tego pobytu (fałszywe ⚠). Wersje to
  // godziny z RÓŻNYCH odpowiedzi — w jednej odpowiedzi „wyjechałem o 20:30 … od 20:50 siedziałem"
  // to jedna opowieść, nie dwie wersje (ta sama reguła, co autokorekta w silniku ustaleń).
  // Początek pobytu równy godzinie WYJAZDU tej osoby z innego miejsca („o 20:30 wyjechałem i do 23:00
  // siedziałem w restauracji") to godzina wyjazdu, nie przyjścia — bez drogi. W KAŻDEJ odpowiedzi tej osoby:
  // wyjazd podany w innej odpowiedzi też nie jest godziną przyjścia (fałszywe „⚠ różne godziny" restauracji).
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
    // Wizyta (wejście i wyjście z budynku) i pobyt w jego pomieszczeniu („pływałem do 20:30" w hali, „wyszedłem
    // 20:41" z obiektu) to dwie różne granice, a nie dwie wersje godzin jednego pobytu.
    const outer = all.filter((f) => !all.some((g) => g !== f && strictlyWithin(f.place, g.place, registry)));
    const list = outer.filter((f) => !visitIds.has(f.id) || outer.every((g) => visitIds.has(g.id)));
    const values = list
      // Godzina pożyczona z innego zdania (`timeBorrowed`) nie jest podaną wersją godzin tego pobytu.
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
    // Rozbieżność godzin liczymy WYŁĄCZNIE z końców, które ktoś podał. Koniec dopisany z granicy
    // osi (pobyt „do 22:05") dawał fałszywe „⚠ ta sama osoba podała różne godziny".
    const differ = versionsDiffer(c.facts, 'from') || versionsDiffer(c.facts, 'to');
    const openStart = given(c.facts, 'from').length === 0;
    const openEnd = given(c.facts, 'to').length === 0;
    // Krawędź pasma z godziny PODANEJ przy pobycie. Granica wyliczona z innej chwili, godzina pożyczona z innego
    // zdania albo równa wyjazdowi z innego miejsca rysuje pasmo tylko wtedy, gdy podanej brak — pobyt podany
    // „od 21:00" nie zaczyna się o 20:30 tylko dlatego, że inne zdanie podało godzinę wyjazdu.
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
      // Pobyt sięgający ostatniej minuty osi kończy się na końcu osi (01:00), a nie minutę wcześniej (00:59).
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

  // ── kropki: chwile ────────────────────────────────────────────────────────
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
  // Czynności tej samej osoby w tej samej chwili — z jednego opowiedzianego zdania albo o tej samej porze — to jeden
  // wpis osi („ukrycie biżuterii" i „ukrycie rękawiczek" nie stoją osobno). Ta sama czynność (rodzaj i przedmiot)
  // opowiedziana jeszcze raz w innej odpowiedzi też do niego dołącza; inna czynność z innej wersji — nie.
  const sameActionMoment = (g: { facts: Testimony[]; at: number }, f: Testimony, at: number) =>
    g.facts.every((x) => x.predicate === 'action') &&
    g.facts[0].subject === f.subject &&
    Math.abs(g.at - at) <= SAME_MOMENT_TOL &&
    g.facts.some(
      (x) =>
        x.origin.messageId === f.origin.messageId ||
        sameSentence(x, f) ||
        // Ten sam rodzaj czynności (ukrycie, zabranie) o tej samej porze — także na innych przedmiotach.
        (x.actionType === f.actionType && (x.actionType !== 'other' || (x.verb === f.verb && sameObject(x.object, f.object, registry))))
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

  // Wejście i wyjście tej samej osoby z tego samego miejsca o tej samej porze pochodzą z różnych
  // wypowiedzi — dymek mówi to wprost, żeby nie wyglądało na błąd danych.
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

/** Odległość dwóch godzin na tarczy zegara w minutach (23:50 i 00:10 dzieli 20 minut). */
function clockDistance(a: string, b: string): number | null {
  const x = timeToMinutes(a);
  const y = timeToMinutes(b);
  if (x === null || y === null) return null;
  const d = Math.abs(x - y) % 1440;
  return Math.min(d, 1440 - d);
}

/** Chwila z zeznania, którą POTWIERDZA dowód z akt o tej samej porze, to jedna kropka — dowodu, z dopisanym
 *  zeznaniem. Potwierdzenie to ustalenie silnika (`findings.confirmations`), nie podobieństwo etykiet. */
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

/** Status wpisu osi: obalony (któryś z jego faktów jest kłamstwem ustalonym przez silnik), sporny
 *  (któryś jest stroną rozbieżności między świadkami) albo `null`. Po identyfikatorach faktów —
 *  nie po podobieństwie etykiety wpisu do treści kłamstwa. Rozbieżność to „sporne", nie „obalone":
 *  z samego konfliktu dwóch wersji nie wynika, która jest nieprawdziwa. */
export function refutationOf(factIds: string[] | undefined, findings: Findings, caseData: CaseData): Refutation | null {
  const ids = new Set(factIds ?? []);
  if (ids.size === 0) return null;
  // Obalone: twierdzenie, któremu przeczy dowód, albo wersja, którą osoba sama odwołała.
  const lie = findings.lies.find((l) => l.kind !== 'inconsistency' && ids.has(l.claimId));
  if (!lie && (findings.retracted ?? []).some((id) => ids.has(id))) {
    return { kind: 'refuted', reason: 'z odwołanej albo obalonej wersji tej osoby' };
  }
  if (lie) {
    const label = caseData.keyEvidence.find((e) => e.id === lie.evidenceId)?.label;
    return { kind: 'refuted', reason: lie.kind === 'evidence' && label ? `obalone: dowód ${inQuotes(label)}` : 'odwołane przez samą osobę' };
  }
  // Dwie wykluczające się wersje tej samej osoby — sporne (nie wiadomo, która jest nieprawdziwa).
  const versions = findings.lies.find(
    (l) => l.kind === 'inconsistency' && [l.claimId, l.basisFactId, ...(l.factIds ?? [])].some((id) => ids.has(id))
  );
  if (versions) return { kind: 'disputed', reason: 'ta sama osoba podała wykluczające się wersje' };
  const cross = findings.crossWitness.find((c) => crossWitnessFactIds(c).some((id) => ids.has(id)));
  if (cross) return { kind: 'disputed', reason: `rozbieżne z zeznaniem innego świadka (${cross.topic})` };
  return null;
}

/** Podpis kilku czynności jednej chwili: rodzaje w kolejności opowieści, przy każdym przedmioty —
 *  „Zacieranie śladów — alarm, okno; zabranie — zegarek". */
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
  return registry.objects.find((o) => o.key === f.object)?.name ?? personName(f.object, caseData);
}

/** Podpis z nazwiskiem osoby, gdy wpis jest o kimś innym niż świadek, który go zeznał. */
function withSubjectName(label: string, f: Fact, speakers: string[], caseData: CaseData): string {
  if (speakers.includes(f.subject)) return label;
  const who = personName(f.subject, caseData);
  return who ? `${who}: ${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;
}

/** Czynność bez własnej godziny dostaje czas:
 *  - pobytu tej osoby w miejscu czynności — z akt albo z jej zeznań („na parkingu wrzuciłem worek" przy postoju
 *    na tym parkingu 19:44–19:49 z lokalizatora), albo
 *  - chwili podanej w TYM SAMYM zdaniu przy wcześniejszym fakcie („O 19:23 wyłączyłem alarm, wybiłem okno i zabrałem
 *    zegarek" — kolejne czynności tej samej opowiedzianej chwili).
 *  Godzina jest wtedy oznaczona jako pożyczona; poza osią czasu czynność się nie zmienia. */
function placeUntimedActions<T extends Fact>(claims: T[], evidenceFacts: Fact[], registry: CaseRegistry, axis: ReturnType<typeof timeAxis>): T[] {
  const located = [...claims, ...evidenceFacts].filter((g) => LOCATION_PREDICATES.has(g.predicate) && g.polarity === 'affirmed' && !g.habitual && !!g.place);
  return claims.map((f) => {
    if (f.predicate !== 'action' || f.polarity !== 'affirmed' || f.habitual || spanOf(f, axis)) return f;
    if (f.place) {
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
