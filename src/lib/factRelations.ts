/** Relacja dwóch faktów — logika slot po slocie, bez modelu i bez porównywania słów.
 *
 *  To jest jedyny komponent silnika, który odpowiada na pytanie „czy to przeczy temu".
 *
 *  Zasady:
 *  1. Ten sam podmiot. Wspólna osoba wymieniona w obu zdaniach nie czyni ich zdaniami o tym samym.
 *  2. Zgodny predykat: rodzina POŁOŻENIE albo ten sam predykat, a przy czynności — ten sam RODZAJ
 *     czynności (zamknięta kategoria, nie czasownik) na tym samym przedmiocie.
 *  3. Miejsce z rejestru sprawy: to samo / różne / nie wiadomo. „Nie wiadomo" nigdy nie obala.
 *  4. Czas na osi sprawy z tolerancją. Stany (przebywanie, kontakt, posiadanie) w rozłącznych
 *     chwilach to dwie różne sytuacje, nie dwie wersje jednej. Zdarzenie jednorazowe (wejście,
 *     wyjście, czynność na konkretnym przedmiocie) o innej godzinie — to już sprzeczność.
 *  5. Bez implikatur: „wyszedłem o 20:30" nie przeczy kamerze o 21:35, bo można było wrócić.
 *     Przeczy dopiero wypowiedziane „potem byłem w domu" — osobny fakt. */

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

/** Tolerancja, w której dwie godziny to ta sama chwila — „około 21:30" i „21:35". */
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

/* ─────────────────────────── czas ─────────────────────────── */

/** Odcinki mają wspólną chwilę (z tolerancją). */
function overlaps(a: Span, b: Span): boolean {
  return a.lo <= b.hi + SAME_MOMENT_MIN && b.lo <= a.hi + SAME_MOMENT_MIN;
}

/** Ta sama chwila dwóch punktów (albo środków krótkich odcinków). */
function sameMoment(a: Span, b: Span): boolean {
  return Math.abs(a.lo - b.lo) <= SAME_MOMENT_MIN && Math.abs(a.hi - b.hi) <= SAME_MOMENT_MIN;
}

/** Czas tego samego zdarzenia jednorazowego w dwóch wersjach: dwie chwile — ta sama chwila
 *  z tolerancją; chwila wobec przedziału (np. „po tym, co się stało") — chwila mieści się w przedziale. */
function sameEventTime(a: Span, b: Span): boolean {
  if (isPoint(a) && isPoint(b)) return sameMoment(a, b);
  return overlaps(a, b);
}

/** Odcinek zwężony o tolerancję — „na pewno w środku", a nie „na granicy". Koniec, który NIE padł
 *  (otwarty: „przed spotkaniem", „od 20:30") nie jest godziną z tolerancją, więc go nie zwężamy —
 *  inaczej telefon o 16:05 nie mieścił się w „przed spotkaniem" przy osi od 16:00. */
function core(s: Span): Span {
  const lo = s.openLo ? s.lo : s.lo + SAME_MOMENT_MIN;
  const hi = s.openHi ? s.hi : s.hi - SAME_MOMENT_MIN;
  if (hi < lo) {
    const mid = (s.lo + s.hi) / 2;
    return { lo: mid, hi: mid };
  }
  return { lo, hi };
}

/** Punkt/odcinek `inner` leży na pewno wewnątrz odcinka `outer`. */
function surelyInside(inner: Span, outer: Span): boolean {
  const c = core(outer);
  return !isPoint(outer) && inner.lo >= c.lo && inner.hi <= c.hi;
}

/** Oba odcinki na pewno obejmują wspólną chwilę. Dwa punkty — tylko gdy to dokładnie ta sama
 *  wypowiedziana godzina; różne minuty przy różnych miejscach da się pogodzić przejściem. */
function surelySimultaneous(a: Span, b: Span): boolean {
  if (isPoint(a) && isPoint(b)) return a.lo === b.lo;
  if (isPoint(a)) return surelyInside(a, b);
  if (isPoint(b)) return surelyInside(b, a);
  const x = core(a);
  const y = core(b);
  return x.lo <= y.hi && y.lo <= x.hi;
}

/* ─────────────────────────── relacja ─────────────────────────── */

/** Predykaty symetryczne: kontakt i relacja łączą dwie osoby niezależnie od tego, kto jest podmiotem —
 *  „Jan dzwonił do Adama" (billing ofiary) to ten sam kontakt co „rozmawiałem z Janem". */
const SYMMETRIC: ReadonlySet<Fact['predicate']> = new Set(['contact', 'relation']);

/** `b` widziany od strony podmiotu `a` — przy kontakcie i relacji zamienia podmiot z dopełnieniem,
 *  gdy to ta sama para osób zapisana odwrotnie. Inaczej zwraca `b` bez zmian. */
export function alignedTo(a: Fact, b: Fact): Fact {
  if (a.subject === b.subject || a.predicate !== b.predicate || !SYMMETRIC.has(a.predicate)) return b;
  if (!b.object || b.object !== a.subject || a.object !== b.subject) return b;
  return { ...b, subject: b.object, object: b.subject };
}

/** Zaprzeczenie bez czasu przeczy „w ogóle" tylko wtedy, gdy mówiący zaprzecza czemuś o SOBIE (albo gdy
 *  to fakt z akt). O cudzej obecności świadek wie tylko tyle, ile sam widział — w jakiejś chwili; bez
 *  tej chwili jego „prezesa tam nie było" nie przeczy temu, że prezes był tam o innej porze. */
function deniesAlways(f: Fact): boolean {
  return f.origin.kind !== 'testimony' || f.subject === f.origin.speakerId;
}

/** Chwile (ruch, czynność, kontakt), którym godzinę dopisano z INNEGO zdania odpowiedzi. */
const MOMENTS: ReadonlySet<Fact['predicate']> = new Set(['arrival', 'departure', 'action', 'contact', 'sighting', 'violence']);

/** Fakt z czasem, który naprawdę do niego należy. Twierdzenie o chwili z godziną pożyczoną z innego zdania
 *  odpowiedzi („Uciekł przez drzwi tarasowe" z godziną, o której mówiący się uwolnił) liczy się jak fakt bez
 *  godziny — domysł modelu nie może tworzyć sprzeczności z cudzym pobytem. Godzina z pytania („wtedy") zostaje,
 *  a pobyty mają własne reguły domykania (`anchorStays`, `closeOpenStays`). */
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
  // Zwyczaj albo stan ogólny („zwykle", „czasem dzwonił") nie jest zdarzeniem tego wieczoru.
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

/** „Nie wychodziłem z domu" to twierdzenie o OBECNOŚCI w domu, nie zaprzeczenie jej. */
function asLocationClaim(f: Fact): Fact {
  return f.predicate === 'departure' && f.polarity === 'denied' ? { ...f, predicate: 'presence', polarity: 'affirmed' } : f;
}

/** Czy fakt mówi, że osoba z tego miejsca NIE wyszła („nie wychodziłam" — także po zakotwiczeniu w pobyt). */
function noLeaving(f: Fact): boolean {
  return !!f.stayed || (f.predicate === 'departure' && f.polarity === 'denied');
}

/** Obecność w miejscu. Wejście i wyjście to chwile, w których osoba NA PEWNO była w danym miejscu. */
function relateLocation(rawA: Fact, rawB: Fact, ctx: RelationContext): Relation {
  const a = asLocationClaim(rawA);
  const b = asLocationClaim(rawB);
  const bothTestimony = a.origin.kind === 'testimony' && b.origin.kind === 'testimony';
  const place = placeRelation(a.place, b.place, ctx.registry, bothTestimony ? 'unknown' : 'different');
  if (place === 'unknown') return 'unrelated';
  const sa = spanOf(a, ctx.axis, ctx.deathWindow);
  const sb = spanOf(b, ctx.axis, ctx.deathWindow);

  if (place === 'different') {
    // W dwóch miejscach naraz nie da się być — ale tylko wtedy, gdy obie wersje twierdzą obecność
    // w tej samej, pewnej chwili. Zaprzeczenie obecności tu nic nie mówi o obecności tam.
    if (a.polarity !== 'affirmed' || b.polarity !== 'affirmed' || !sa || !sb) return 'unrelated';
    // Wyjście z A i przyjście do B to PODRÓŻ, nie dwie wersje — także o tej samej godzinie („wyszłam
    // około 20:10 i pojechałam do domu": godzina zdania trafia do obu ruchów).
    const moves = new Set([rawA.predicate, rawB.predicate]);
    if (moves.has('arrival') && moves.has('departure')) return 'unrelated';
    return surelySimultaneous(pointOf(a, sa), pointOf(b, sb)) ? 'contradicts' : 'unrelated';
  }

  // „Nie wychodziłam" wobec wyjścia z tego samego miejsca: zaprzeczenie tego samego ruchu. Bez godziny —
  // „w ogóle nie wyszłam" (o sobie); z godziną albo zakotwiczone w pobyt — wyjście w środku tego czasu.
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
    // „Nigdy tam nie byłem" przeczy każdej obecności w tym miejscu — o sobie; o kimś innym — nie.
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
    // Wejście (wyjście) o innej godzinie. Wejść i wyjść bywa kilka — nagranie wejścia o 21:35 nie
    // przeczy przyjściu o 20:00 (można było wyjść i wrócić). Sprzecznością są tylko DWIE WERSJE
    // godziny u tej samej osoby — i to dopiero wtedy, gdy między nimi nie ma ruchu przeciwnego
    // (tę część sprawdza silnik ustaleń, bo wymaga pozostałych faktów).
    return a.origin.kind === 'testimony' && b.origin.kind === 'testimony' && a.origin.speakerId === b.origin.speakerId
      ? 'contradicts'
      : 'unrelated';
  }
  if (a.predicate === 'presence' && b.predicate === 'presence') return overlaps(sa, sb) ? 'supports' : 'unrelated';
  if (a.predicate !== 'presence' && b.predicate !== 'presence') return 'unrelated'; // wejście wobec wyjścia
  // Obecność wobec wejścia/wyjścia: potwierdza, gdy wejście wypada na początek pobytu, a wyjście
  // na jego koniec. Wejście W ŚRODKU zadeklarowanego pobytu niczego nie przesądza — można było
  // wyjść i wrócić — więc nie jest ani potwierdzeniem, ani obaleniem.
  const stay = a.predicate === 'presence' ? sa : sb;
  const move = a.predicate === 'presence' ? b : a;
  const at = a.predicate === 'presence' ? sb : sa;
  const edge = move.predicate === 'arrival' ? stay.lo : stay.hi;
  if (Math.abs(at.lo - edge) <= SAME_MOMENT_MIN) return 'supports';
  if (isPoint(stay)) return overlaps(stay, at) ? 'supports' : 'unrelated';
  return 'unrelated';
}

/** Wejście i wyjście to punkty; obecność — cały odcinek. */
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
  // Relacja „romans" i relacja „spór" z tą samą osobą to dwie różne rzeczy, nie dwie wersje jednej.
  if (a.predicate === 'relation' && (a.relationKind ?? 'other') !== (b.relationKind ?? 'other')) return 'unrelated';
  if (a.place && b.place && placeRelation(a.place, b.place, ctx.registry) === 'different') return 'unrelated';

  if (a.polarity === b.polarity) {
    if (sa && sb && !overlaps(sa, sb)) return 'unrelated';
    return 'supports';
  }
  return opposedInTime(a, b, sa, sb) ? 'contradicts' : 'unrelated';
}

/** Czynność na przedmiocie i przemoc — zdarzenia. Czynność na przedmiocie z rejestru (ten klucz,
 *  ten laptop) jest jednorazowa, więc inna godzina tej samej czynności to sprzeczność. */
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

/** Przeciwne polaryzacje: zaprzeczenie bez godziny przeczy zawsze (o ile dotyczy samego mówiącego);
 *  z godziną — tylko twierdzeniu, które na pewno wypada w zaprzeczonym czasie. */
function opposedInTime(a: Fact, b: Fact, sa: Span | null, sb: Span | null): boolean {
  const aDenied = a.polarity === 'denied';
  const sd = aDenied ? sa : sb;
  const sf = aDenied ? sb : sa;
  if (!sd) return deniesAlways(aDenied ? a : b);
  if (!sf) return false;
  return surelyInside(sf, sd) || (isPoint(sd) && isPoint(sf) && sd.lo === sf.lo) || surelySimultaneous(sd, sf);
}

/** „Nie widziałam nikogo" — zaprzeczenie uniwersalne. Przeczy tylko twierdzeniu o konkretnej osobie
 *  w tym samym miejscu i na pewno w tym samym czasie. Bez miejsca i czasu nie przeczy niczemu —
 *  inaczej przeczyłoby każdej rozmowie, jaką świadek odbył tego wieczoru. */
function relateUniversal(a: Fact, b: Fact, sa: Span | null, sb: Span | null, ctx: RelationContext): Relation {
  // „Nikogo nie widziałem" tej samej osoby, która w innym miejscu wymienia, kogo widziała, ma domyślne
  // zastrzeżenie („nikogo obcego", „nikogo poza nim") — to nie dwie wersje. Przeczyć może tylko
  // wypowiedzi INNEGO świadka (i to wtedy, gdy mówiący był na miejscu — `observerPresent`).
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

/** Kontakt „w ogóle" (`any`) jest porównywalny z każdym kanałem — ale jako zaprzeczenie tylko
 *  wtedy, gdy to on jest ZAPRZECZONY: „nie kontaktowałem się z nim" obejmuje SMS-y, a „nie
 *  dzwoniłem" już nie. Zaprzeczone SPOTKANIE („nie widziałem się z nią") obejmuje też rozmowę twarzą
 *  w twarz — kto z kimś rozmawiał w cztery oczy, ten się z nim spotkał (w drugą stronę nie: spotkanie
 *  nie musi być rozmową). */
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

/** Ta sama czynność: ten sam rodzaj z zamkniętej listy. Rodzaj `other` porównujemy dosłownie po
 *  czasowniku, który model podał — gdy któregoś brak, nie wiadomo, czy to ta sama czynność. */
function sameActionType(a: Fact, b: Fact): boolean {
  const ta = a.actionType ?? 'other';
  const tb = b.actionType ?? 'other';
  if (ta !== tb) return false;
  if (ta !== 'other') return true;
  return !!a.verb && !!b.verb && a.verb === b.verb;
}

/* ─────────────────────────── istotność ─────────────────────────── */

/** Czy czynność albo posiadanie dotyczy przedmiotu związanego z czynem: narzędzia albo rzeczy
 *  ofiary (z rejestru akt) albo przedmiotu, którego właścicielem jest ofiara (z faktu zeznania). */
export function touchesCrimeObject(fact: Fact, ctx: RelationContext): boolean {
  // Czynność na samej ofierze (przeciągnięcie ciała) — tak samo jak na jej rzeczy.
  if (fact.object === 'victim') return true;
  // Przedmiot z akt: czy to rzecz ofiary albo narzędzie, mówi REJESTR akt — nie pole „czyja rzecz", które model
  // wpisuje w pojedynczej odpowiedzi. Model potrafi uznać za rzecz ofiary dokumenty, które akta przypisują komu
  // innemu, a zabranie ich przed zdarzeniem stałoby się „przyznaniem do elementu czynu". Przedmiot spoza akt
  // („zabrałem mu portfel") — z pola odpowiedzi, bo innego źródła nie ma.
  const registered = ctx.registry.objects.find((o) => o.key === fact.object);
  if (registered) return registered.role === 'weapon' || registered.role === 'victim_property';
  return fact.owner === 'victim';
}

/** Istotność faktu dla zarzutu — ze slotów, nie ze słów.
 *
 *  `charge`: przemoc; obecność w miejscu zdarzenia w oknie zgonu (albo bez godziny — zaprzeczenie
 *  „nigdy tam nie byłem" dotyczy czynu wprost); kontakt z ofiarą w oknie zgonu; czynność albo
 *  posiadanie narzędzia czynu lub rzeczy ofiary. Wszystko inne — sprawa uboczna. Pomyłka w stronę
 *  „uboczne" kosztuje mniej niż odwrotna, więc brak danych to `side`. */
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
