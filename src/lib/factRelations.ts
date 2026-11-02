/**
 * Relacja dwóch faktów: `supports`, `contradicts` albo `unrelated`. Porównanie idzie pole po polu (podmiot,
 * predykat, miejsce, czas, polaryzacja), bez modelu i bez porównywania słów. Gdy czegoś nie wiadomo, wynikiem
 * jest `unrelated`.
 */

import type { CaseData } from '../types';
import {
  ANYONE,
  LOCATION_PREDICATES,
  deathWindowSpan,
  isPoint,
  placeRelation,
  sameObject,
  spanOf,
  timeAxis,
  type CaseRegistry,
  type Fact,
  type Span,
  type TimeAxis,
} from './facts';

export type Relation = 'supports' | 'contradicts' | 'unrelated';

/** Tolerancja, w której dwie godziny to ta sama chwila („około 21:30” i „21:35”). */
export const SAME_MOMENT_MIN = 10;

export interface RelationContext {
  registry: CaseRegistry;
  axis: TimeAxis;
  /** Okno zgonu na osi sprawy. */
  deathWindow: Span | null;
}

export function relationContext(caseData: CaseData, registry: CaseRegistry): RelationContext {
  const axis = timeAxis(caseData);
  return { registry, axis, deathWindow: deathWindowSpan(caseData, axis) };
}

/* ─── Czas ─── */

/** Odcinki mają wspólną chwilę (z tolerancją). */
function overlaps(a: Span, b: Span): boolean {
  return a.lo <= b.hi + SAME_MOMENT_MIN && b.lo <= a.hi + SAME_MOMENT_MIN;
}

/** Ta sama chwila dwóch punktów (albo środków krótkich odcinków). */
function sameMoment(a: Span, b: Span): boolean {
  return Math.abs(a.lo - b.lo) <= SAME_MOMENT_MIN && Math.abs(a.hi - b.hi) <= SAME_MOMENT_MIN;
}

/** Czas tego samego zdarzenia w dwóch wersjach: dwie chwile w granicy tolerancji albo chwila wewnątrz przedziału. */
function sameEventTime(a: Span, b: Span): boolean {
  if (isPoint(a) && isPoint(b)) return sameMoment(a, b);
  return overlaps(a, b);
}

/** Odcinek zwężony o tolerancję. Końca, który nie padł (przedział otwarty), nie zwężamy. */
function core(s: Span): Span {
  const lo = s.openLo ? s.lo : s.lo + SAME_MOMENT_MIN;
  const hi = s.openHi ? s.hi : s.hi - SAME_MOMENT_MIN;
  if (hi < lo) {
    const mid = (s.lo + s.hi) / 2;
    return { lo: mid, hi: mid };
  }
  return { lo, hi };
}

/** `inner` leży na pewno wewnątrz `outer`. */
function surelyInside(inner: Span, outer: Span): boolean {
  const c = core(outer);
  return !isPoint(outer) && inner.lo >= c.lo && inner.hi <= c.hi;
}

/** Oba odcinki na pewno mają wspólną chwilę. Dwa punkty — tylko przy tej samej godzinie. */
function surelySimultaneous(a: Span, b: Span): boolean {
  if (isPoint(a) && isPoint(b)) return a.lo === b.lo;
  if (isPoint(a)) return surelyInside(a, b);
  if (isPoint(b)) return surelyInside(b, a);
  const x = core(a);
  const y = core(b);
  return x.lo <= y.hi && y.lo <= x.hi;
}

/* ─── Relacja ─── */

/** Kontakt i relacja łączą dwie osoby niezależnie od tego, która jest podmiotem. */
const SYMMETRIC: ReadonlySet<Fact['predicate']> = new Set(['contact', 'relation']);

/** Przy kontakcie i relacji zapisanych odwrotnie zamienia podmiot z dopełnieniem; inaczej zwraca `b` bez zmian. */
export function alignedTo(a: Fact, b: Fact): Fact {
  if (a.subject === b.subject || a.predicate !== b.predicate || !SYMMETRIC.has(a.predicate)) return b;
  if (!b.object || b.object !== a.subject || a.object !== b.subject) return b;
  return { ...b, subject: b.object, object: b.subject };
}

/**
 * Zaprzeczenie bez czasu przeczy „w ogóle” tylko wtedy, gdy mówiący mówi o sobie (albo to fakt z akt). O cudzej
 * obecności świadek wie tylko tyle, ile widział.
 */
function deniesAlways(f: Fact): boolean {
  return f.origin.kind !== 'testimony' || f.subject === f.origin.speakerId;
}

/** Chwile, którym godzinę dopisano z innego zdania odpowiedzi. */
const MOMENTS: ReadonlySet<Fact['predicate']> = new Set(['arrival', 'departure', 'action', 'contact', 'sighting', 'violence']);

/**
 * Fakt z czasem, który naprawdę do niego należy. Godzina pożyczona z innego zdania odpowiedzi jest pomijana;
 * godzina z pytania zostaje.
 */
export function withOwnTime(f: Fact): Fact {
  if (f.origin.kind !== 'testimony' || !f.timeBorrowed || f.timeFromQuestion || f.polarity !== 'affirmed' || !MOMENTS.has(f.predicate)) return f;
  const { time: _time, ...rest } = f;
  void _time;
  return rest as Fact;
}

export function relate(rawA: Fact, rawOther: Fact, ctx: RelationContext): Relation {
  const a = withOwnTime(rawA);
  const rawB = withOwnTime(rawOther);
  const b = alignedTo(a, rawB);
  if (!a.subject || a.subject !== b.subject) return 'unrelated';
  // Zwyczaj albo stan ogólny nie jest zdarzeniem z badanego czasu.
  if (a.habitual || b.habitual) return 'unrelated';
  const aLoc = LOCATION_PREDICATES.has(a.predicate);
  const bLoc = LOCATION_PREDICATES.has(b.predicate);
  if (aLoc && bLoc) return relateLocation(a, b, ctx);
  if (aLoc || bLoc || a.predicate !== b.predicate) return 'unrelated';
  switch (a.predicate) {
    case 'action':
    case 'violence':
      return relateEvent(a, b, ctx);
    default:
      return relateState(a, b, ctx);
  }
}

/** „Nie wychodziłem z domu” to twierdzenie o obecności w domu. */
function asLocationClaim(f: Fact): Fact {
  return f.predicate === 'departure' && f.polarity === 'denied' ? { ...f, predicate: 'presence', polarity: 'affirmed' } : f;
}

/** Czy fakt mówi, że osoba nie wyszła z tego miejsca. */
function noLeaving(f: Fact): boolean {
  return !!f.stayed || (f.predicate === 'departure' && f.polarity === 'denied');
}

/** Granica pobytu wyliczona przez silnik przesuwa się o czas drogi — chwila tuż po niej niczemu nie przeczy. */
const DERIVED_MARGIN_MIN = 30;

function stated(f: Fact, s: Span | null): Span | null {
  if (!s) return s;
  let { lo, hi } = s;
  if (f.derivedFrom) lo = Math.min(hi, lo + DERIVED_MARGIN_MIN);
  if (f.derivedTo) hi = Math.max(lo, hi - DERIVED_MARGIN_MIN);
  return { ...s, lo, hi };
}

/** Obecność w miejscu. Wejście i wyjście to chwile, w których osoba na pewno tam była. */
function relateLocation(rawA: Fact, rawB: Fact, ctx: RelationContext): Relation {
  const a = asLocationClaim(rawA);
  const b = asLocationClaim(rawB);
  const bothTestimony = a.origin.kind === 'testimony' && b.origin.kind === 'testimony';
  const place = placeRelation(a.place, b.place, ctx.registry, bothTestimony ? 'unknown' : 'different');
  if (place === 'unknown') return 'unrelated';
  const sa = stated(a, spanOf(a, ctx.axis, ctx.deathWindow));
  const sb = stated(b, spanOf(b, ctx.axis, ctx.deathWindow));

  if (place === 'different') {
    // Dwa różne miejsca w tej samej, pewnej chwili to sprzeczność. Zaprzeczenie obecności tu nic nie mówi o
    // obecności tam.
    if (a.polarity !== 'affirmed' || b.polarity !== 'affirmed' || !sa || !sb) return 'unrelated';
    // Wyjście z A i przyjście do B to podróż, a nie dwie wersje — także o tej samej godzinie.
    const moves = new Set([rawA.predicate, rawB.predicate]);
    if (moves.has('arrival') && moves.has('departure')) return 'unrelated';
    return surelySimultaneous(pointOf(a, sa), pointOf(b, sb)) ? 'contradicts' : 'unrelated';
  }

  // „Nie wychodziłam” wobec wyjścia z tego samego miejsca: bez godziny przeczy każdemu wyjściu (o sobie), z
  // godziną — wyjściu w tym czasie.
  const stayer = noLeaving(rawA) ? rawA : noLeaving(rawB) ? rawB : null;
  const mover = stayer === rawA ? rawB : rawA;
  if (stayer && mover.predicate === 'departure' && mover.polarity === 'affirmed') {
    const ss = stayer === rawA ? sa : sb;
    const sm = stayer === rawA ? sb : sa;
    if (!ss) return deniesAlways(stayer) ? 'contradicts' : 'unrelated';
    if (!sm) return 'unrelated';
    return surelyInside(pointOf(mover, sm), ss) ? 'contradicts' : 'unrelated';
  }

  if (a.polarity !== b.polarity) {
    const denied = a.polarity === 'denied' ? a : b;
    const affirmed = denied === a ? b : a;
    const sd = denied === a ? sa : sb;
    const sf = denied === a ? sb : sa;
    // „Nigdy tam nie byłem” przeczy każdej obecności w tym miejscu, ale tylko o sobie.
    if (!sd) return deniesAlways(denied) ? 'contradicts' : 'unrelated';
    if (!sf) return 'unrelated';
    return surelyInside(pointOf(affirmed, sf), sd) || surelySimultaneous(sd, pointOf(affirmed, sf))
      ? 'contradicts'
      : 'unrelated';
  }

  // Ta sama polaryzacja, to samo miejsce.
  if (!sa || !sb) return 'supports';
  if (a.polarity === 'denied') return overlaps(sa, sb) ? 'supports' : 'unrelated';
  if (a.predicate === b.predicate && a.predicate !== 'presence') {
    if (sameEventTime(sa, sb)) return 'supports';
    // Wejść i wyjść bywa kilka, więc inna godzina nie jest jeszcze sprzecznością. Dwie wersje godziny sprawdza
    // silnik ustaleń, bo potrzebuje pozostałych faktów.
    return a.origin.kind === 'testimony' && b.origin.kind === 'testimony' && a.origin.speakerId === b.origin.speakerId
      ? 'contradicts'
      : 'unrelated';
  }
  if (a.predicate === 'presence' && b.predicate === 'presence') return overlaps(sa, sb) ? 'supports' : 'unrelated';
  if (a.predicate !== 'presence' && b.predicate !== 'presence') return 'unrelated';  // wejście wobec wyjścia
  // Obecność potwierdza wejście na początku pobytu i wyjście na jego końcu. Wejście w środku pobytu niczego nie
  // przesądza.
  const stay = a.predicate === 'presence' ? sa : sb;
  const move = a.predicate === 'presence' ? b : a;
  const at = a.predicate === 'presence' ? sb : sa;
  const edge = move.predicate === 'arrival' ? stay.lo : stay.hi;
  if (Math.abs(at.lo - edge) <= SAME_MOMENT_MIN) return 'supports';
  if (isPoint(stay)) return overlaps(stay, at) ? 'supports' : 'unrelated';
  return 'unrelated';
}

/** Wejście i wyjście to punkty, obecność — cały odcinek. */
function pointOf(fact: Fact, span: Span): Span {
  if (fact.predicate === 'arrival') return { lo: span.lo, hi: span.lo };
  if (fact.predicate === 'departure') return { lo: span.hi, hi: span.hi };
  return span;
}

/** Stany: kontakt, widzenie, posiadanie, wiedza. */
function relateState(a: Fact, b: Fact, ctx: RelationContext): Relation {
  if (!a.object || !b.object) return 'unrelated';
  const sa = spanOf(a, ctx.axis, ctx.deathWindow);
  const sb = spanOf(b, ctx.axis, ctx.deathWindow);

  if (a.object === ANYONE || b.object === ANYONE) return relateUniversal(a, b, sa, sb, ctx);
  if (!sameObject(a.object, b.object, ctx.registry)) return 'unrelated';
  if (!channelsComparable(a, b)) return 'unrelated';
  // Romans i spór z tą samą osobą to dwie różne relacje.
  if (a.predicate === 'relation' && (a.relationKind ?? 'other') !== (b.relationKind ?? 'other')) return 'unrelated';
  if (a.place && b.place && placeRelation(a.place, b.place, ctx.registry) === 'different') return 'unrelated';

  if (a.polarity === b.polarity) {
    if (sa && sb && !overlaps(sa, sb)) return 'unrelated';
    return 'supports';
  }
  return opposedInTime(a, b, sa, sb) ? 'contradicts' : 'unrelated';
}

/**
 * Czynność na przedmiocie i przemoc to zdarzenia. Czynność na przedmiocie z rejestru jest jednorazowa, więc
 * inna godzina to sprzeczność.
 */
function relateEvent(a: Fact, b: Fact, ctx: RelationContext): Relation {
  if (!a.object || !b.object || !sameObject(a.object, b.object, ctx.registry)) return 'unrelated';
  if (a.predicate === 'action' && !sameActionType(a, b)) return 'unrelated';
  const sa = spanOf(a, ctx.axis, ctx.deathWindow);
  const sb = spanOf(b, ctx.axis, ctx.deathWindow);
  const unique =
    a.predicate === 'violence' || ctx.registry.objects.some((o) => o.key === a.object || o.key === b.object);

  if (a.polarity !== b.polarity) return opposedInTime(a, b, sa, sb) ? 'contradicts' : 'unrelated';

  const places = a.place && b.place ? placeRelation(a.place, b.place, ctx.registry) : 'unknown';
  if (!unique) {
    if (places === 'different') return 'unrelated';
    if (sa && sb && !overlaps(sa, sb)) return 'unrelated';
    return 'supports';
  }
  if (places === 'different') return 'contradicts';
  if (sa && sb) return sameEventTime(sa, sb) ? 'supports' : 'contradicts';
  return 'supports';
}

/**
 * Przeciwne polaryzacje: zaprzeczenie bez godziny przeczy zawsze (gdy dotyczy mówiącego), z godziną — tylko
 * twierdzeniu z tego czasu.
 */
function opposedInTime(a: Fact, b: Fact, sa: Span | null, sb: Span | null): boolean {
  const aDenied = a.polarity === 'denied';
  const sd = aDenied ? sa : sb;
  const sf = aDenied ? sb : sa;
  if (!sd) return deniesAlways(aDenied ? a : b);
  if (!sf) return false;
  return surelyInside(sf, sd) || (isPoint(sd) && isPoint(sf) && sd.lo === sf.lo) || surelySimultaneous(sd, sf);
}

/** „Nie widziałam nikogo” przeczy tylko twierdzeniu o konkretnej osobie w tym samym miejscu i czasie. */
function relateUniversal(a: Fact, b: Fact, sa: Span | null, sb: Span | null, ctx: RelationContext): Relation {
  // „Nikogo nie widziałem” obok wymienienia, kogo się widziało, to domyślne „nikogo obcego”. Przeczyć może
  // tylko wypowiedź innego świadka.
  if (
    a.origin.kind === 'testimony' &&
    b.origin.kind === 'testimony' &&
    a.origin.speakerId === b.origin.speakerId
  ) {
    return 'unrelated';
  }
  const universal = a.object === ANYONE ? a : b;
  const specific = universal === a ? b : a;
  if (universal.polarity !== 'denied' || specific.polarity !== 'affirmed' || specific.object === ANYONE) return 'unrelated';
  if (placeRelation(universal.place, specific.place, ctx.registry) !== 'same') return 'unrelated';
  const su = universal === a ? sa : sb;
  const ss = universal === a ? sb : sa;
  if (!su || !ss) return 'unrelated';
  return surelyInside(ss, su) || surelySimultaneous(su, ss) ? 'contradicts' : 'unrelated';
}

/**
 * Kontakt `any` porównujemy z każdym kanałem, ale tylko gdy to on jest zaprzeczony. Zaprzeczone spotkanie
 * obejmuje też rozmowę twarzą w twarz.
 */
function channelsComparable(a: Fact, b: Fact): boolean {
  if (a.predicate !== 'contact') return true;
  const ca = a.channel ?? 'any';
  const cb = b.channel ?? 'any';
  if (ca === cb) return true;
  if (a.polarity === b.polarity) return ca === 'any' || cb === 'any';
  const denied = a.polarity === 'denied' ? ca : cb;
  const affirmed = a.polarity === 'denied' ? cb : ca;
  return denied === 'any' || (denied === 'meet' && affirmed === 'talk');
}

/** Ta sama czynność: ten sam rodzaj. Rodzaj `other` porównujemy po czasowniku. */
function sameActionType(a: Fact, b: Fact): boolean {
  const ta = a.actionType ?? 'other';
  const tb = b.actionType ?? 'other';
  if (ta !== tb) return false;
  if (ta !== 'other') return true;
  return !!a.verb && !!b.verb && a.verb === b.verb;
}

/* ─── Istotność ─── */

/** Czy czynność albo posiadanie dotyczy narzędzia czynu lub rzeczy ofiary. */
export function touchesCrimeObject(fact: Fact, ctx: RelationContext): boolean {
  // Czynność na samej ofierze liczy się tak jak na jej rzeczy.
  if (fact.object === 'victim') return true;
  // Dla przedmiotu z akt rozstrzyga rejestr, a nie pole właściciela z odpowiedzi. Dla przedmiotu spoza akt —
  // pole z odpowiedzi.
  const registered = ctx.registry.objects.find((o) => o.key === fact.object);
  if (registered) return registered.role === 'weapon' || registered.role === 'victim_property';
  return fact.owner === 'victim';
}

/**
 * Istotność faktu dla zarzutu (`charge` albo `side`), liczona z pól faktu: przemoc, obecność w miejscu
 * zdarzenia w oknie zgonu, kontakt z ofiarą w oknie zgonu, czynność na narzędziu albo rzeczy ofiary.
 */
export function chargeRelevance(fact: Fact, ctx: RelationContext): 'charge' | 'side' {
  if (fact.predicate === 'violence') return 'charge';
  const span = spanOf(fact, ctx.axis, ctx.deathWindow);
  const inWindow = !!span && !!ctx.deathWindow && overlaps(span, ctx.deathWindow);
  if (LOCATION_PREDICATES.has(fact.predicate)) {
    const atScene = ctx.registry.scenePlaces.some((p) => placeRelation(fact.place, p, ctx.registry) === 'same');
    return atScene && (!span || inWindow) ? 'charge' : 'side';
  }
  if (fact.predicate === 'contact' || fact.predicate === 'sighting') {
    return fact.object === 'victim' && inWindow ? 'charge' : 'side';
  }
  if (fact.predicate === 'action' || fact.predicate === 'possession') {
    return touchesCrimeObject(fact, ctx) ? 'charge' : 'side';
  }
  return 'side';
}
