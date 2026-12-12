/** Sprawdzanie faktów zwróconych przez model. */

import type { CaseData, SuspectId, UntrustedJson } from '../types';
import { anchorQuote } from './quoteAnchor';
import { contentTokens } from './textLabels';
import { sentencesOf, sourceSentenceOf } from './sentences';
import { mentionsPerson, mentionsRole } from './personMentions';
import { outsidePeriod } from './polishCalendar';
import { clockMentioned, clockMentions, mentionedClockMinutes } from './polishClock';
import { resolveSuspectRef } from './suspectIds';
import { deniesOwnStay, isPastVerb, narrowedNegation, negationOutsideComplement, settleMove } from './quoteGrammar';
import {
  ACTION_TYPES,
  ANYONE,
  CHANNELS,
  LOCATION_PREDICATES,
  PREDICATES,
  RELATION_KINDS,
  type CrimeLink,
  type Manner,
  type RelationKind,
  mentionsStreet,
  normKey,
  sameWordForm,
  streetPart,
  type ActionType,
  type CaseRegistry,
  type Channel,
  type RegistryPlace,
  type Fact,
  type FactOrigin,
  type Predicate,
  placeRelation,
  timeAxis,
} from './facts';

export interface RawFactContext {
  origin: FactOrigin;
  /** Tekst, w którym musi stać cytat. */
  source: string;
  /** Tekst, w którym muszą paść godziny. */
  timeSource: string;
  /** Tekst, w którym musi paść nazwa miejsca spoza rejestru. */
  placeSource: string;
  /** Mówiący (dla „self”). */
  speakerId?: SuspectId;
  caseData: CaseData;
  registry: CaseRegistry;
  /** Prefiks id faktów. */
  idPrefix: string;
  /** Tekst, w którym musi paść osoba trzecia będąca podmiotem faktu. */
  groundingText?: string;
  /** Pytanie, na które odpowiada zeznanie. */
  question?: string;
  /** Opis dowodu — osoba sprawy w fakcie z akt musi być w nim wymieniona. */
  personSource?: string;
  /** Przesunięcie części w całej odpowiedzi (przy czytaniu częściami). */
  posOffset?: number;
  /** Cytaty pozostałych faktów tej odpowiedzi. */
  otherQuotes?: string[];
}

const QUOTE_LIMIT = 220;
/** Umówione wartości pól w odpowiedzi modelu. */
const SELF = 'self';
const VICTIM = 'victim';
const FROM_START = 'start';
const TO_END = 'end';
const PERSON_OBJECT: ReadonlySet<Predicate> = new Set(['contact', 'sighting', 'violence', 'relation']);
const CRIME_LINKS: readonly CrimeLink[] = ['act', 'element', 'none'];
const MANNERS: readonly Manner[] = ['sudden_emotion', 'no_intent', 'planned'];

/** Wartości oznaczające brak (model czasem wpisuje je zamiast pustego pola). */
const EMPTY_MARKERS = new Set(['null', 'none', 'nil', 'undefined', 'n/a']);

function str(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  return EMPTY_MARKERS.has(s.toLowerCase()) ? '' : s;
}

/** „21:35” → minuty; `undefined` dla pustego pola, `null` dla złego formatu. */
function parseClock(v: unknown): number | undefined | null {
  const s = str(v);
  if (!s) return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h > 24 || min > 59) return null;
  return (h % 24) * 60 + min;
}

/** Osoba: id ze sprawy, ofiara, mówiący albo osoba spoza listy. */
function resolvePerson(raw: string, ctx: Pick<RawFactContext, 'caseData' | 'speakerId'>): string | null {
  const s = raw.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === SELF) return ctx.speakerId ?? null;
  if (lower === VICTIM) return 'victim';
  const suspects = ctx.caseData?.suspects ?? [];
  if (suspects.some((p) => p.id === s)) return s;
  const victim = normKey(ctx.caseData?.victim?.fullName ?? '');
  const n = normKey(s);
  if (victim && (n === victim || victim.split(' ').slice(-1)[0] === n)) return 'victim';
  const { id } = resolveSuspectRef(s, suspects);
  if (id) return id;
  const cleaned = n.slice(0, 40);
  return cleaned ? `other:${cleaned}` : null;
}

/** Klucz z rejestru — tylko przy dokładnej zgodności klucza albo nazwy. */
function registryKey(raw: string, list: Array<{ key: string; name: string }>): string | null {
  const n = normKey(raw);
  const hit = list.find((x) => x.key === raw.trim() || normKey(x.key) === n || normKey(x.name) === n);
  return hit ? hit.key : null;
}

/** Miejsce nazwane ulicą z adresu w aktach, jeśli tę ulicę ma dokładnie jedno miejsce rejestru. */
function placeByStreet(raw: string, registry: CaseRegistry): string | null {
  const hits = registry.places.filter((p) => {
    const street = streetPart(p.site ?? '')
      .replace(/(?:\s+\d+[a-z]?)+(?:\s+.*)?$/, '')
      .trim();
    return street.length >= 4 && mentionsStreet(raw, street);
  });
  return hits.length === 1 ? hits[0].key : null;
}

/** Czy nazwa miejsca spoza rejestru padła w źródle. */
function nameAppears(name: string, source: string): boolean {
  const words = normKey(name)
    .split(' ')
    .filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const text = normKey(source);
  return words.some((w) => text.includes(w.slice(0, Math.min(w.length, 5))));
}

function resolvePlace(raw: string, ctx: RawFactContext): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  const home = /^dom:(.+)$/i.exec(s);
  if (home) {
    const who = resolvePerson(home[1], ctx);
    return who && (who === 'victim' || /^S[1-4]$/.test(who)) ? `dom:${who}` : undefined;
  }
  const key = registryKey(s, ctx.registry.places) ?? placeByStreet(s, ctx.registry);
  if (key) return key;
  const name = s.replace(/^other:/i, '');
  return nameAppears(name, ctx.placeSource) ? `other:${normKey(name).slice(0, 40)}` : undefined;
}

function resolveThing(raw: string, ctx: RawFactContext): string | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  if (s === ANYONE) return ANYONE;
  if (s.toLowerCase() === VICTIM) return 'victim';
  const key = registryKey(s, ctx.registry.objects);
  if (key) return key;
  const n = normKey(s.replace(/^other:/i, '')).slice(0, 40);
  return n ? `other:${n}` : undefined;
}

/** Zamienia nazwy `other:` na klucze rejestru, gdy fakt powstał przed wczytaniem rejestru. */
export function canonicalizeFact(f: Fact, registry: CaseRegistry): Fact {
  const toKey = (value: string | undefined, list: Array<{ key: string; name: string }>) =>
    value?.startsWith('other:') ? (registryKey(value.slice(6), list) ?? value) : value;
  const placeKey = toKey(f.place, registry.places);
  const place = placeKey?.startsWith('other:') ? (placeByStreet(placeKey.slice(6), registry) ?? placeKey) : placeKey;
  const object = PERSON_OBJECT.has(f.predicate) ? f.object : toKey(f.object, registry.objects);
  return place === f.place && object === f.object
    ? f
    : { ...f, ...(place ? { place } : {}), ...(object ? { object } : {}) };
}

/** Sprawdza jeden fakt. `reason` mówi, dlaczego fakt odpadł. */
export function normalizeRawFact(
  raw: UntrustedJson,
  index: number,
  ctx: RawFactContext
): { fact: Fact } | { reason: string } {
  if (!raw || typeof raw !== 'object') return { reason: 'nie obiekt' };
  const rawPredicate = str(raw.predicate) as Predicate;
  if (!PREDICATES.includes(rawPredicate)) return { reason: `nieznany predykat ${str(raw.predicate)}` };
  // „Nie było mnie tam” to zaprzeczony pobyt, a nie zaprzeczony ruch.
  const basePredicate: Predicate =
    (rawPredicate === 'departure' || rawPredicate === 'arrival') &&
    str(raw.polarity) === 'denied' &&
    ABSENCE.test(str(raw.quote))
      ? 'presence'
      : rawPredicate;
  // Brak polaryzacji: cytat bez przeczenia to twierdzenie, z przeczeniem — fakt odpada.
  const polarityRaw = str(raw.polarity);
  // Ruch, którego każdy czasownik stoi po „nie”, jest zaprzeczeniem, nawet jeśli model wpisał „affirmed”.
  const negatedMove =
    ctx.origin.kind === 'testimony' &&
    polarityRaw === 'affirmed' &&
    (rawPredicate === 'departure' || rawPredicate === 'arrival') &&
    !ABSENCE.test(str(raw.quote)) &&
    onlyNegatedVerbs(str(raw.quote));
  const polarity = negatedMove ? 'denied' : polarityRaw || (NEGATION.test(str(raw.quote)) ? '' : 'affirmed');
  if (polarity !== 'affirmed' && polarity !== 'denied') return { reason: `nieznana polaryzacja ${polarity}` };

  // Cytat musi paść w źródle; przy lekkim przeformułowaniu kotwicą jest najbardziej podobne zdanie.
  const anchored =
    anchorQuote(str(raw.quote), ctx.source) ??
    fragmentAnchor(str(raw.quote), ctx) ??
    closestSentence(str(raw.quote), ctx.source);
  if (!anchored) return { reason: 'cytat nie padł w źródle' };
  const quote = anchored.text.slice(0, QUOTE_LIMIT);
  // Zaprzeczenie musi mieć przeczenie w cytacie.
  if (ctx.origin.kind === 'testimony' && polarity === 'denied' && !NEGATION.test(quote))
    return { reason: 'zaprzeczenie bez przeczenia w cytacie' };
  // „Nie wiem, czy…”, „nie pamiętam, kiedy…” to niepewność, a nie zaprzeczenie.
  if (
    ctx.origin.kind === 'testimony' &&
    polarity === 'denied' &&
    UNCERTAINTY.test(sourceSentenceOf(quote, ctx.source) ?? quote) &&
    !negatedOutsideUncertainty(quote)
  ) {
    return { reason: 'niepewność („nie wiem, czy…"), nie zaprzeczenie' };
  }
  // „Nie byłam cały czas w pracy” znaczy „nie zawsze”, a nie „nigdy”.
  if (ctx.origin.kind === 'testimony' && polarity === 'denied' && PARTIAL_NEGATION.test(quote)) {
    return { reason: 'przeczenie częściowe („nie cały czas"), nie zaprzeczenie' };
  }
  // Zaprzeczenie w przytoczeniu własnych słów („wtedy powiedziałam, że…”) nie jest obecnym twierdzeniem.
  if (
    ctx.origin.kind === 'testimony' &&
    polarity === 'denied' &&
    insideOwnReportedClause(quote, sourceSentenceOf(quote, ctx.source) ?? quote)
  ) {
    return { reason: 'przytoczone własne słowa albo przekonanie' };
  }
  const quoteAt = ctx.origin.kind === 'testimony' ? ctx.source.indexOf(anchored.text) : -1;
  const pos = quoteAt >= 0 ? quoteAt + (ctx.posOffset ?? 0) : undefined;
  const quoteSentence = ctx.origin.kind === 'testimony' ? sourceSentenceOf(anchored.text, ctx.source) : null;
  const sentenceStart = quoteSentence ? ctx.source.indexOf(quoteSentence) : -1;
  const sentenceAt = sentenceStart >= 0 ? sentenceStart + (ctx.posOffset ?? 0) : undefined;

  const resolved = resolvePerson(str(raw.subject) || (ctx.speakerId ?? ''), ctx);
  if (!resolved) return { reason: 'brak podmiotu' };
  // Osoba inna niż mówiący musi paść w odpowiedzi albo w pytaniu.
  const subject = groundedPerson(resolved, ctx);

  let object: string | undefined;
  // Przy położeniu model czasem wpisuje miejsce w pole dopełnienia.
  const locationFact = LOCATION_PREDICATES.has(basePredicate);
  const rawObject = locationFact ? '' : str(raw.object);
  if (rawObject) {
    object = PERSON_OBJECT.has(basePredicate)
      ? rawObject === ANYONE
        ? ANYONE
        : (resolvePerson(rawObject, ctx) ?? undefined)
      : resolveThing(rawObject, ctx);
  }
  // Osoba w dopełnieniu też musi być wymieniona.
  if (object && (ctx.personSource || ctx.groundingText) && PERSON_OBJECT.has(basePredicate) && object !== ANYONE) {
    object = groundedPerson(object, ctx);
  }
  if (
    (PERSON_OBJECT.has(basePredicate) ||
      basePredicate === 'possession' ||
      basePredicate === 'action' ||
      basePredicate === 'knowledge') &&
    !object
  ) {
    return { reason: 'brak dopełnienia' };
  }
  // Przemoc wobec samego siebie to zamienione strony zdania.
  if (basePredicate === 'violence' && object === subject)
    return { reason: 'przemoc wobec samego siebie — zamienione strony' };
  // Przedmiot z rejestru musi paść w źródle faktu.
  const differentThing =
    object && !PERSON_OBJECT.has(basePredicate)
      ? qualifierConflict(object, sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text, ctx.registry)
      : null;
  if (differentThing) object = `other:${normKey(differentThing).slice(0, 40)}`;
  // W fakcie z akt przedmiot musi paść w zdaniu cytatu.
  const objectSource =
    ctx.origin.kind === 'evidence'
      ? (sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text)
      : (ctx.personSource ?? ctx.groundingText ?? ctx.source);
  if (object && !PERSON_OBJECT.has(basePredicate) && !objectNamedIn(object, objectSource, ctx)) {
    return { reason: 'przedmiot z rejestru nie padł w źródle' };
  }
  // „Nikogo poza nim”, „niczego, co…” albo „żadnych ważnych spotkań” nie przeczą całej kategorii.
  // Przy konkretnej osobie zawężenie musi stać w samym cytacie.
  if (
    ctx.origin.kind === 'testimony' &&
    polarity === 'denied' &&
    ((object === ANYONE && narrowedNegation(quote, sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text)) ||
      (!!object && object !== ANYONE && PERSON_OBJECT.has(basePredicate) && narrowedNegation(quote, quote)))
  ) {
    return { reason: 'zawężone przeczenie („nikogo poza…", „żadnych ważnych…")' };
  }
  // „Nie widziałem powodu, aby…”, „nie sądzę, żeby…” — przeczenie zdania nadrzędnego nie przeczy treści faktu.
  if (
    ctx.origin.kind === 'testimony' &&
    polarity === 'denied' &&
    basePredicate !== 'knowledge' &&
    basePredicate !== 'sighting' &&
    negationOutsideComplement(quote)
  ) {
    return { reason: 'przeczenie w zdaniu nadrzędnym („nie sądzę, żeby…")' };
  }

  const verb =
    str(raw.verb)
      .toLowerCase()
      .replace(/[^a-ząćęłńóśźż ]+/g, '')
      .trim()
      .slice(0, 30) || undefined;
  // Nieznane kategorie zamieniamy na najmniej zobowiązujące.
  const actionType: ActionType | undefined =
    basePredicate === 'action'
      ? ACTION_TYPES.includes(str(raw.actionType) as ActionType)
        ? (str(raw.actionType) as ActionType)
        : 'other'
      : undefined;
  const channel: Channel | undefined =
    basePredicate === 'contact'
      ? CHANNELS.includes(str(raw.channel) as Channel)
        ? (str(raw.channel) as Channel)
        : 'any'
      : undefined;
  const ownerRaw = str(raw.owner);
  const ownerResolved =
    ownerRaw && (basePredicate === 'action' || basePredicate === 'possession') ? resolvePerson(ownerRaw, ctx) : null;
  const ownerGrounded = ownerResolved ? groundedPerson(ownerResolved, ctx) : null;
  const owner = ownerGrounded && !ownerGrounded.startsWith('other:') ? ownerGrounded : undefined;

  const placeText = str(raw.place) || (locationFact && str(raw.object) !== ANYONE ? str(raw.object) : '');
  const resolvedPlace = placeText ? resolvePlace(placeText, ctx) : undefined;
  // Miejsce musi wynikać z odpowiedzi: nazwa w zdaniu, „tam” albo dom mówiącego.
  const factSentence = sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text;
  const placeCheck = { question: ctx.question, strict: polarity === 'denied' };
  const named = (key: string) => placeNamedIn(key, factSentence, ctx.source, ctx.registry, ctx.speakerId, placeCheck);
  // Pobyt opisany samym „tam” dostaje miejsce, do którego „tam” odsyła.
  const place = !ctx.groundingText
    ? resolvedPlace
    : resolvedPlace
      ? named(resolvedPlace)
        ? resolvedPlace
        : deicticReferent(factSentence, ctx.source, ctx.question, ctx.registry)
      : locationFact
        ? deicticReferent(factSentence, ctx.source, ctx.question, ctx.registry)
        : undefined;
  const predicate = grammarPredicate(basePredicate, { polarity, quote, subject, place }, ctx);
  if (!predicate) return { reason: 'ruch w cytacie ma przeciwną polaryzację niż fakt' };
  if (predicate !== basePredicate && !PERSON_OBJECT.has(predicate)) object = undefined;

  const relationKind: RelationKind | undefined =
    predicate === 'relation'
      ? RELATION_KINDS.includes(str(raw.relationKind) as RelationKind)
        ? (str(raw.relationKind) as RelationKind)
        : 'other'
      : undefined;
  const crimeLink: CrimeLink = CRIME_LINKS.includes(str(raw.crimeLink) as CrimeLink)
    ? (str(raw.crimeLink) as CrimeLink)
    : 'none';
  const mannerRaw = str(raw.manner) as Manner;
  const manner = predicate === 'violence' && MANNERS.includes(mannerRaw) ? mannerRaw : undefined;
  // Sposób działania przyjmujemy tylko z dosłownym cytatem.
  const mannerQuote = manner ? anchorQuote(str(raw.mannerQuote), ctx.source)?.text.slice(0, QUOTE_LIMIT) : undefined;
  const relativeRaw = str(raw.relativeToAct);
  const relativeToAct =
    relativeRaw === 'before' || relativeRaw === 'during' || relativeRaw === 'after' ? relativeRaw : undefined;

  // „end” oznacza pobyt do końca badanego okresu.
  const axis = timeAxis(ctx.caseData);
  const bound = (v: unknown, token: string, minutes: number) => (str(v) === token ? minutes : undefined);
  // Ostatnia minuta osi.
  const axisEnd = (axis.start + axis.length - 1) % 1440;
  // „start” ignorujemy (model go nadużywa), a „end” przy przyjściu i wyjściu nie ma sensu.
  const moment = polarity === 'affirmed' && (predicate === 'arrival' || predicate === 'departure');
  const toField = moment && str(raw.to) === TO_END ? undefined : raw.to;
  const at = parseClock(raw.at);
  const toBound = bound(toField, TO_END, axisEnd);
  const fromRaw = str(raw.from) === FROM_START ? undefined : parseClock(raw.from);
  const toRaw = toBound ?? parseClock(toField);
  const wrongFormat = at === null || fromRaw === null || toRaw === null;
  let from = at !== undefined && at !== null ? at : (fromRaw ?? undefined);
  let to = at !== undefined && at !== null ? at : (toRaw ?? undefined);
  // Godzinę z pytania bierzemy tylko wtedy, gdy zdanie odpowiedzi nie podaje własnej.
  const sentenceClocks = mentionedClockMinutes(sourceSentenceOf(quote, ctx.source) ?? quote);
  const fromSentence = (m: number | undefined, isBound: boolean) =>
    m === undefined || isBound || sentenceClocks.length === 0 || sentenceClocks.some((c) => c % 720 === m % 720);
  if (!fromSentence(from, false) || !fromSentence(to, toBound !== undefined && at === undefined)) {
    const single = sentenceClocks.length === 1 ? sentenceClocks[0] : undefined;
    const point = from !== undefined && from === to;
    const openToEnd = toBound !== undefined && at === undefined && from !== undefined && fromSentence(to, true);
    // Zaprzeczenie z cudzą godziną odpada; przy przedziale zostaje tylko granica ze zdania.
    const ownFrom = from !== undefined && !point && fromSentence(from, false);
    const ownTo = to !== undefined && !point && fromSentence(to, toBound !== undefined && at === undefined);
    if (single !== undefined && (point || openToEnd) && polarity === 'affirmed') {
      const near = [single % 720, (single % 720) + 720].sort((x, y) => circular(x, from!) - circular(y, from!))[0];
      from = near;
      if (point) to = near;
    } else if (polarity === 'affirmed' && ownFrom !== ownTo) {
      if (!ownFrom) from = undefined;
      if (!ownTo) to = undefined;
    } else {
      if (polarity === 'denied') return { reason: 'godzina z pytania, choć zdanie podaje inną' };
      from = undefined;
      to = undefined;
    }
  }
  const unverified = (m: number | undefined, isBound: boolean) =>
    m !== undefined && !isBound && !clockMentioned(m, ctx.timeSource);
  if (wrongFormat || unverified(from, false) || unverified(to, toBound !== undefined && at === undefined)) {
    // Zaprzeczenie z niesprawdzalną godziną odpada; twierdzenie zostaje bez godziny.
    if (polarity === 'denied')
      return { reason: wrongFormat ? 'godzina w złym formacie' : 'godzina nie padła w źródle' };
    from = undefined;
    to = undefined;
  }
  // Godzina po „po”/„przed” to granica, a nie chwila zdarzenia (poza wyjazdem „po …”).
  if (ctx.origin.kind === 'testimony' && polarity === 'affirmed' && from !== undefined && from === to) {
    const sentence = sourceSentenceOf(quote, ctx.source) ?? quote;
    const point = from;
    const bound = predicate === 'departure' ? BEFORE_PREPOSITION : BOUND_PREPOSITION;
    const hits = clockMentions(sentence).filter((m) => m.minutes % 720 === point % 720);
    if (hits.length > 0 && hits.every((m) => bound.test(sentence.slice(0, m.index)))) {
      from = undefined;
      to = undefined;
    }
  }
  // Twierdzący ruch z przedziałem godzin zostaje bez godziny.
  if (
    polarity === 'affirmed' &&
    (predicate === 'arrival' || predicate === 'departure') &&
    from !== undefined &&
    to !== undefined &&
    from !== to
  ) {
    from = undefined;
    to = undefined;
  }
  // Przedział „od X do Y” / „między X a Y” ze zdania, a gdy zdanie nie podaje godziny — z pytania.
  // Dostaje go zaprzeczenie bez godziny i fakt, któremu model podał tylko jeden koniec tego przedziału.
  // Koniec podany w zdaniu („do północy”) wygrywa też z końcem badanego okresu wpisanym przez model.
  const toPeriodEnd = toBound !== undefined && at === undefined && to === toBound;
  if (ctx.origin.kind === 'testimony' && !moment && (from === undefined || to === undefined || toPeriodEnd)) {
    const given = from ?? (toPeriodEnd ? undefined : to);
    const ranges = [
      sentenceRange(sourceSentenceOf(quote, ctx.source) ?? quote, ctx.caseData),
      sentenceClocks.length === 0 && ctx.question ? sentenceRange(ctx.question, ctx.caseData) : null,
    ];
    const range = ranges.find(
      (r) =>
        !!r &&
        (given === undefined ? polarity === 'denied' : r.from % 720 === given % 720 || r.to % 720 === given % 720)
    );
    if (range) {
      from = range.from;
      to = range.to;
    }
  }
  const time =
    from !== undefined || to !== undefined
      ? { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }
      : undefined;
  const untilEnd = toBound !== undefined && at === undefined && to === toBound;
  // Zdarzenie z innej pory albo innego dnia traktujemy jak zwyczaj.
  const habitual =
    raw.habitual === true || (ctx.origin.kind === 'testimony' && outsidePeriod(quote, factSentence, ctx.caseData));
  // Godzina, której zdanie faktu nie podaje.
  const timeBorrowed =
    ctx.origin.kind === 'testimony' &&
    sentenceClocks.length === 0 &&
    (from !== undefined || (to !== undefined && !untilEnd));
  // Godzina z pytania należy do faktu, z innego zdania odpowiedzi — nie.
  const timeFromQuestion =
    timeBorrowed && [from, untilEnd ? undefined : to].every((m) => m === undefined || !clockMentioned(m, ctx.source));

  const label = str(raw.label).slice(0, 60) || undefined;
  return {
    fact: {
      id: `${ctx.idPrefix}#${index}`,
      origin: ctx.origin,
      subject,
      predicate,
      ...(object ? { object } : {}),
      ...(verb ? { verb } : {}),
      ...(actionType ? { actionType } : {}),
      ...(channel ? { channel } : {}),
      ...(owner ? { owner } : {}),
      ...(relationKind ? { relationKind } : {}),
      ...(crimeLink !== 'none' ? { crimeLink } : {}),
      ...(manner && mannerQuote ? { manner, mannerQuote } : {}),
      ...(!time && relativeToAct ? { relativeToAct } : {}),
      ...(place ? { place } : {}),
      ...(time ? { time } : {}),
      polarity,
      quote,
      ...(label ? { label } : {}),
      ...(habitual ? { habitual: true } : {}),
      ...(untilEnd ? { untilEnd: true } : {}),
      ...(timeBorrowed ? { timeBorrowed: true } : {}),
      ...(timeFromQuestion ? { timeFromQuestion: true } : {}),
      ...(pos !== undefined ? { pos } : {}),
      ...(sentenceAt !== undefined ? { sentenceAt } : {}),
    },
  };
}

/** Predykat zgodny z gramatyką cytatu albo `null`, gdy ruch pada w nim z przeciwną polaryzacją. */
function grammarPredicate(
  base: Predicate,
  fact: { polarity: 'affirmed' | 'denied'; quote: string; subject: string; place?: string },
  ctx: RawFactContext
): Predicate | null {
  const names = fact.place ? placeNames(fact.place, ctx.registry).map(placeWords) : [];
  const denied = fact.polarity === 'denied';
  if (base === 'arrival' || base === 'departure') {
    const settled = settleMove(base, denied, fact.quote, names);
    return settled === null && ctx.origin.kind !== 'testimony' ? base : settled;
  }
  const ownDenial = ctx.origin.kind === 'testimony' && denied && fact.subject === ctx.speakerId;
  return base === 'sighting' && ownDenial && deniesOwnStay(fact.quote, names) ? 'presence' : base;
}

/** Czy przedmiot z rejestru padł w tekście (bez słów z nazwisk osób). */
function objectNamedIn(object: string, text: string, ctx: RawFactContext): boolean {
  const entry = ctx.registry.objects.find((o) => o.key === object);
  if (!entry) return true;
  const people = [...(ctx.caseData?.suspects ?? []), ...(ctx.caseData?.victim ? [ctx.caseData.victim] : [])];
  const personWords = people.flatMap((p) => normKey(p.fullName).split(' ').filter(Boolean));
  const words = [...normKey(entry.key.replace(/_/g, ' ')).split(' '), ...normKey(entry.name).split(' ')].filter(
    (w) => w.length >= 4 && !personWords.some((p) => sameWordForm(p, w))
  );
  if (words.length === 0) return true;
  const said = normKey(text).split(' ').filter(Boolean);
  return words.some((w) => said.some((x) => sameWordForm(w, x)));
}

/** Zaimki względne nie są określeniem przedmiotu. */
const RELATIVE = /^któr/;
/** Końcówki przymiotnika i dopełniacza. */
const MODIFIER_ENDING = /(?:y|i|a|e|ą|ej|ego|emu|ym|im|ymi|imi|ych|ich|ie|ia|iej)$/;

/** Nazwa przedmiotu z innym określeniem niż w rejestrze, np. „pasek parciany” wobec „pasek skórzany”. */
function qualifierConflict(object: string, sentence: string, registry: CaseRegistry): string | null {
  const entry = registry.objects.find((o) => o.key === object);
  if (!entry) return null;
  const nameWords = normKey(entry.name)
    .split(' ')
    .filter((w) => w.length >= 3);
  const said = (sentence ?? '').split(/\s+/);
  const plain = said.map((w) => normKey(w));
  const missing = nameWords.filter((w) => !plain.some((x) => sameWordForm(w, x)));
  if (missing.length === 0) return null;
  for (let i = 0; i + 1 < said.length; i++) {
    if (!nameWords.some((w) => sameWordForm(w, plain[i]))) continue;
    // Interpunkcja zamyka frazę.
    if (/[,.;:!?—–)]$/.test(said[i])) continue;
    const next = plain[i + 1];
    if (!next || next.length < 4 || RELATIVE.test(next) || !MODIFIER_ENDING.test(next)) continue;
    if (nameWords.some((w) => sameWordForm(w, next))) continue;
    return `${said[i]} ${said[i + 1]}`.replace(/[^a-ząćęłńóśźż0-9 ]+/gi, '');
  }
  return null;
}

/** Cytat sklejony z niesąsiednich zdań — fakt dostaje zdanie, którego nie zajmuje inny fakt. */
function fragmentAnchor(quote: string, ctx: RawFactContext): { text: string } | null {
  const parts = quote
    .split(/(?<=[.!?…])\s+/)
    .map((p) => p.trim())
    .filter((p) => p.replace(/[^a-ząćęłńóśźż0-9]/gi, '').length >= 3);
  if (parts.length < 2) return null;
  const anchored = parts.map((p) => anchorQuote(p, ctx.source));
  if (anchored.some((a) => !a)) return null;
  const others = (ctx.otherQuotes ?? [])
    .filter((q) => q !== quote)
    .map((q) => anchorQuote(q, ctx.source)?.text.toLowerCase())
    .filter((q): q is string => !!q);
  const taken = (text: string) => others.some((o) => o.includes(text.toLowerCase()) || text.toLowerCase().includes(o));
  const free = anchored.filter((a) => !taken(a!.text) && a!.text.trim().split(/\s+/).length >= 3);
  return free.length === 1 ? { text: free[0]!.text } : { text: anchored[anchored.length - 1]!.text };
}

/** Niepewność: „nie wiem / nie pamiętam” z pytaniem zależnym. */
const UNCERTAINTY = new RegExp(
  `(?<![a-ząćęłńóśźż])nie\\s+[a-ząćęłńóśźż]+(?:m|em|am)(?:\\s+(?:pewien|pewna|pewny))?\\s*,?\\s*(?:czy|kiedy|gdzie|kto|kogo|co|czego|jak|dlaczego|ile|o\\s+której|o\\s+jakiej|który|która|które|skąd|dokąd)(?![a-ząćęłńóśźż])`,
  'i'
);
/** Czy cytat ma przeczenie poza konstrukcją niepewności. */
function negatedOutsideUncertainty(quote: string): boolean {
  return NEGATION.test(quote.replace(new RegExp(UNCERTAINTY.source, 'gi'), ' '));
}
/** Przeczenie przed „cały czas”, „zawsze”, „ciągle”. */
const PARTIAL_NEGATION =
  /(?<![a-ząćęłńóśźż])nie\s+(?:[a-ząćęłńóśźż]+\s+)?(?:cały\s+czas|całego\s+czasu|przez\s+cał[a-ząćęłńóśźż]*|zawsze|ciągle|stale|bez\s+przerwy)(?![a-ząćęłńóśźż])/i;
/** Nieobecność: „nie było mnie”, „nie byłem”. */
const ABSENCE = /(?<![a-ząćęłńóśźż])nie\s+(?:był[oa]?|byłem|byłam|byliśmy|byłyśmy)(?![a-ząćęłńóśźż])/i;
/** Czasownik w 1. osobie czasu przeszłego albo imiesłów „-ąc”. */
const OWN_PAST = /(?:łem|łam|liśmy|łyśmy|ąc)$/;

/** Czy każdy czasownik w cytacie stoi tuż po „nie”. */
function onlyNegatedVerbs(quote: string): boolean {
  const words = (quote ?? '').toLowerCase().match(/[a-ząćęłńóśźż]+/g) ?? [];
  const verbs = words.map((w, i) => ({ w, i })).filter((x) => x.w.length >= 4 && isPastVerb(x.w));
  if (verbs.length === 0) return false;
  return verbs.every((v) => words.slice(Math.max(0, v.i - 2), v.i).includes('nie'));
}

/** Czy cytat stoi w zdaniu „że…” po czasowniku w 1. osobie (przytoczenie albo przekonanie). */
function insideOwnReportedClause(quote: string, sentence: string): boolean {
  const lower = sentence.toLowerCase();
  const at = lower.indexOf((quote ?? '').toLowerCase());
  if (at < 0) return false;
  const before = lower.slice(0, at);
  let conj = -1;
  for (const m of before.matchAll(/(?<![a-ząćęłńóśźż])(?:że|iż)(?![a-ząćęłńóśźż])/g)) conj = m.index ?? -1;
  if (conj < 0) return false;
  const head = before.slice(0, conj).replace(/[\s,]+$/, '');
  const clause = head.split(/[,;:.!?—–]|(?<![a-ząćęłńóśźż])(?:i|a|ale|więc|lecz|oraz)(?![a-ząćęłńóśźż])/).pop() ?? '';
  const words = clause.match(/[a-ząćęłńóśźż]+/g) ?? [];
  return words.some((w) => OWN_PAST.test(w));
}

/** Słowo „godzina” między przyimkiem a godziną: „od godziny 19:00”, „między godz. 20 a 21”. */
const HOUR_WORD = '(?:godz(?:\\.|in[aąy])?\\s*)?';
const RANGE_OPEN = new RegExp(`(?:^|[^a-ząćęłńóśźż])(od|między|pomiędzy)\\s+${HOUR_WORD}$`);
const RANGE_CLOSE = new RegExp(`^\\s*(do|a)\\s+${HOUR_WORD}$`);

/** Przedział „między X a Y” / „od X do Y” ze zdania, na osi sprawy. */
function sentenceRange(sentence: string, caseData: CaseData): { from: number; to: number } | null {
  const marks = clockMentions(sentence);
  if (marks.length !== 2) return null;
  const lower = sentence.toLowerCase();
  const head = RANGE_OPEN.exec(lower.slice(Math.max(0, marks[0].index - 25), marks[0].index));
  const mid = RANGE_CLOSE.exec(lower.slice(marks[0].end, marks[1].index));
  // „od” łączy się z „do”, a „między” z „a”.
  if (!head || !mid || (head[1] === 'od') !== (mid[1] === 'do')) return null;
  const axis = timeAxis(caseData);
  const onIt = (m: number) => {
    const later = m < 720 ? m + 720 : m;
    const off = (x: number) => (((x - axis.start) % 1440) + 1440) % 1440;
    return off(m) <= axis.length ? m : off(later) <= axis.length ? later : m;
  };
  return { from: onIt(marks[0].minutes), to: onIt(marks[1].minutes) };
}

/** Przyimek granicy czasu przed godziną. */
const BOUND_PREPOSITION = /(?:^|[^a-ząćęłńóśźż])(?:po|przed)\s+$/i;
const BEFORE_PREPOSITION = /(?:^|[^a-ząćęłńóśźż])przed\s+$/i;
/** Przeczenie. */
const NEGATION =
  /(?<![a-ząćęłńóśźż])(?:nie|ani|nigdy|nigdzie|nikt|nikogo|nikomu|nikim|nic|niczego|niczym)(?![a-ząćęłńóśźż])/i;

/** Przysłówki odsyłające do miejsca („tam”, „stamtąd”). */
const DEICTIC_PLACE = /(?<![a-ząćęłńóśźż])(?:tam|tu|tutaj|stamtąd|stąd|tamtędy|tędy|tamże)(?![a-ząćęłńóśźż])/i;
/** Przyimki i krótkie słowa funkcyjne, które nie są nazwą miejsca. */
const PLACE_PREPOSITIONS = new Set([
  'przy',
  'obok',
  'koło',
  'około',
  'przed',
  'przez',
  'poza',
  'wśród',
  'między',
  'wobec',
  'naprzeciw',
  'dookoła',
  'wokół',
  'pod',
  'nad',
  'dla',
  'bez',
  'ale',
  'nie',
  'się',
  'jak',
  'tak',
  'już',
  'był',
  'ten',
  'też',
  'czy',
  'pan',
  'ich',
  'jej',
  'nim',
]);

/** Słowa bez przyimków — do porównania nazwy miejsca ze zdaniem. */
function placeWords(text: string): string[] {
  return (text ?? '')
    .toLowerCase()
    .split(/[^a-ząćęłńóśźż]+/)
    .filter((w) => w.length >= 3 && !PLACE_PREPOSITIONS.has(w));
}

/** Czy odpowiedź wskazuje to miejsce: nazwą w zdaniu, przez „tam” albo jako dom mówiącego. */
function placeNamedIn(
  key: string,
  sentence: string,
  answer: string,
  registry: CaseRegistry,
  speakerId: string | undefined,
  opts: { question?: string; strict?: boolean } = {}
): boolean {
  if (/^dom:/.test(key)) return true;
  if (speakerId && (registry.places.find((p) => p.key === key)?.homeOf ?? []).includes(speakerId)) return true;
  const named = (text: string) =>
    placeNames(key, registry).some((n) => placeWords(n).some((w) => placeWords(text).some((x) => sameWordForm(w, x))));
  if (named(sentence)) return true;
  // Gdy zdanie nazywa inne miejsce sprawy, „tam” odnosi się do niego.
  const otherHere = registry.places.some(
    (p) =>
      p.key !== key &&
      placeRelation(p.key, key, registry) !== 'same' &&
      [p.name, ...(p.site ? [streetPart(p.site)] : [])].some((n) =>
        placeWords(n).some((w) => placeWords(sentence).some((x) => sameWordForm(w, x)))
      )
  );
  if (otherHere) return false;
  // „Tam” odsyła do pytania albo wcześniejszego zdania, nigdy do późniejszego.
  if (DEICTIC_PLACE.test(sentence)) return named(opts.question ?? '') || named(earlierSentences(sentence, answer));
  if (opts.strict) return false;
  return named(answer || sentence);
}

/** Zdania odpowiedzi przed zdaniem faktu. */
function earlierSentences(sentence: string, answer: string): string {
  const all = sentencesOf(answer);
  const i = all.findIndex((s) => s === sentence || s.includes(sentence) || sentence.includes(s));
  return i > 0 ? all.slice(0, i).join(' ') : '';
}

/** Miejsce, do którego odsyła „tam”: nazwane w pytaniu albo w najbliższym wcześniejszym zdaniu. */
function deicticReferent(
  sentence: string,
  answer: string,
  question: string | undefined,
  registry: CaseRegistry
): string | undefined {
  if (!DEICTIC_PLACE.test(sentence)) return undefined;
  const fullyNamed = (p: RegistryPlace, text: string) => {
    const said = placeWords(text);
    const names = [p.name, ...(p.site ? [streetPart(p.site)] : [])];
    return names.some((n) => {
      const want = placeWords(n);
      return want.length > 0 && want.every((w) => said.some((x) => sameWordForm(w, x)));
    });
  };
  const pick = (text: string): string | undefined => {
    const hits = registry.places.filter((p) => fullyNamed(p, text));
    if (hits.length === 0) return undefined;
    if (!hits.every((h) => placeRelation(h.key, hits[0].key, registry) === 'same')) return undefined;
    return (hits.find((h) => !h.within) ?? hits[0]).key;
  };
  const fromQuestion = question ? pick(question) : undefined;
  if (fromQuestion) return fromQuestion;
  const before = sentencesOf(earlierSentences(sentence, answer));
  for (let i = before.length - 1; i >= 0; i--) {
    const hit = pick(before[i]);
    if (hit) return hit;
  }
  return undefined;
}

/** Nazwy miejsca (z adresem i miejscami nadrzędnymi). */
function placeNames(key: string, registry: CaseRegistry): string[] {
  const names: string[] = [];
  if (key.startsWith('other:')) names.push(key.slice(6));
  else {
    const seen = new Set<string>();
    let current = registry.places.find((p) => p.key === key);
    while (current && !seen.has(current.key)) {
      seen.add(current.key);
      names.push(current.name);
      if (current.site) names.push(streetPart(current.site));
      current = current.within ? registry.places.find((p) => p.key === current!.within) : undefined;
    }
    if (names.length === 0) names.push(key.replace(/[_-]+/g, ' '));
  }
  return names;
}

/** Odległość dwóch godzin na tarczy zegara. */
function circular(a: number, b: number): number {
  const d = Math.abs((((a - b) % 1440) + 1440) % 1440);
  return Math.min(d, 1440 - d);
}

/** Zdanie źródła z większością treści cytatu. */
function closestSentence(quote: string, source: string): { text: string } | null {
  const own = contentTokens(quote, 5);
  if (own.size < 3) return null;
  let best: { text: string; shared: number } | null = null;
  for (const s of sentencesOf(source)) {
    const other = contentTokens(s, 5);
    let shared = 0;
    for (const t of own) if (other.has(t)) shared++;
    if (shared >= 3 && shared >= Math.ceil(own.size * 0.6) && (!best || shared > best.shared))
      best = { text: s, shared };
  }
  return best ? { text: best.text } : null;
}

/** Osoba sprawy tylko wtedy, gdy padła w tekście; inaczej osoba nieustalona. */
function groundedPerson(
  id: string,
  ctx: Pick<RawFactContext, 'caseData' | 'speakerId' | 'groundingText' | 'personSource'>
): string {
  const text = ctx.personSource ?? ctx.groundingText;
  if (!text || id === ctx.speakerId || id === 'victim' || id.startsWith('other:')) return id;
  const people = ctx.caseData?.suspects ?? [];
  const person = people.find((p) => p.id === id);
  if (!person) return id;
  const all = [...people, ...(ctx.caseData?.victim ? [ctx.caseData.victim] : [])];
  // W zeznaniu osobę można wymienić także rolą z akt.
  const byRole = !ctx.personSource && mentionsRole(text, person.role);
  return mentionsPerson(text, person, all) || byRole ? id : UNKNOWN_PERSON;
}

const UNKNOWN_PERSON = 'other:osoba nieustalona';

/** Sprawdza osoby w faktach z akt odczytanych z pamięci. */
export function groundEvidencePersons(facts: Fact[], caseData: CaseData): Fact[] {
  const evidence = new Map(
    (caseData?.keyEvidence ?? []).map((e) => [e.id, `${e.label ?? ''}. ${e.description ?? ''}`] as const)
  );
  return facts.map((f) => {
    if (f.origin.kind !== 'evidence') return f;
    const personSource = evidence.get(f.origin.evidenceId);
    if (personSource === undefined) return f;
    const ctx = { caseData, personSource };
    const subject = groundedPerson(f.subject, ctx);
    const object =
      f.object && PERSON_OBJECT.has(f.predicate) && f.object !== ANYONE ? groundedPerson(f.object, ctx) : f.object;
    return subject === f.subject && object === f.object ? f : { ...f, subject, ...(object ? { object } : {}) };
  });
}

/** Sprawdza listę faktów; odrzucone trafiają do konsoli. */
export function normalizeRawFacts(raw: unknown, ctx: RawFactContext, limit: number): Fact[] {
  if (!Array.isArray(raw)) return [];
  const out: Fact[] = [];
  const list = raw.slice(0, limit);
  const otherQuotes = list.map((r) => (typeof r?.quote === 'string' ? r.quote : '')).filter(Boolean);
  list.forEach((r, i) => {
    const result = normalizeRawFact(r, i, { ...ctx, otherQuotes });
    if ('fact' in result) out.push(result.fact);
    else console.warn(`[facts] odrzucono fakt (${result.reason}):`, typeof r?.quote === 'string' ? r.quote : r);
  });
  return out;
}

/** Wspólny klucz wariantów jednego spotkania z dowodu: kontaktu i zauważenia tej samej osoby. */
export function encounterKey(factId: string): string {
  const m = /^(.*)~(?:meet|saw)~([^~]+)$/.exec(factId);
  return m ? `${m[1]}~${m[2]}` : factId;
}

/** Spotkanie z jednego dowodu: dwie osoby w tym samym miejscu i chwili. */
export function withEvidenceMeetings(facts: Fact[], registry: CaseRegistry, caseData?: CaseData): Fact[] {
  const people = [...(caseData?.suspects ?? []), ...(caseData?.victim ? [{ ...caseData.victim, id: 'victim' }] : [])];
  const namedIn = (id: string, text: string) => {
    const person = people.find((p) => p.id === id);
    return !!person && mentionsPerson(text, person, people);
  };
  const isPerson = (id: string) => id === 'victim' || /^S[1-4]$/.test(id);
  const out = [...facts];
  const byEvidence = new Map<string, Fact[]>();
  for (const f of facts) {
    if (
      f.origin.kind !== 'evidence' ||
      f.polarity !== 'affirmed' ||
      !LOCATION_PREDICATES.has(f.predicate) ||
      !isPerson(f.subject)
    )
      continue;
    if (!f.place || f.time?.from === undefined) continue;
    byEvidence.set(f.origin.evidenceId, [...(byEvidence.get(f.origin.evidenceId) ?? []), f]);
  }
  const has = (subject: string, predicate: Fact['predicate'], object: string, evidenceId: string) =>
    out.some(
      (g) =>
        g.origin.kind === 'evidence' &&
        g.origin.evidenceId === evidenceId &&
        g.subject === subject &&
        g.predicate === predicate &&
        g.object === object &&
        g.polarity === 'affirmed'
    );
  // Wizyta w domu osoby wymienionej w nagraniu też jest spotkaniem.
  for (const f of facts) {
    if (
      f.origin.kind !== 'evidence' ||
      f.polarity !== 'affirmed' ||
      !LOCATION_PREDICATES.has(f.predicate) ||
      !isPerson(f.subject)
    )
      continue;
    if (!f.place || f.time?.from === undefined) continue;
    const hosts = (
      registry.places.find((p) => placeRelation(p.key, f.place, registry) === 'same' && (p.homeOf ?? []).length > 0)
        ?.homeOf ?? []
    ).filter((h) => h !== f.subject && namedIn(h, f.quote));
    for (const host of hosts) {
      const others = byEvidence.get(f.origin.evidenceId) ?? [];
      if (others.some((g) => g.subject === host)) continue;
      byEvidence.set(f.origin.evidenceId, [...others, { ...f, id: `${f.id}~host`, subject: host }]);
    }
  }
  for (const [evidenceId, list] of byEvidence) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.subject === b.subject || placeRelation(a.place, b.place, registry) !== 'same') continue;
        if (Math.abs(a.time!.from! - b.time!.from!) > 10) continue;
        const time = { from: Math.min(a.time!.from!, b.time!.from!), to: Math.min(a.time!.from!, b.time!.from!) };
        const base = {
          origin: a.origin,
          place: a.place,
          time,
          polarity: 'affirmed' as const,
          quote: a.quote.length >= b.quote.length ? a.quote : b.quote,
        };
        if (!has(a.subject, 'contact', b.subject, evidenceId) && !has(b.subject, 'contact', a.subject, evidenceId)) {
          out.push({
            ...base,
            id: `${a.id}~meet~${b.subject}`,
            subject: a.subject,
            predicate: 'contact',
            object: b.subject,
            channel: 'meet',
            label: 'spotkanie',
          });
        }
        if (!has(a.subject, 'sighting', b.subject, evidenceId))
          out.push({
            ...base,
            id: `${a.id}~saw~${b.subject}`,
            subject: a.subject,
            predicate: 'sighting',
            object: b.subject,
            label: 'spotkanie',
          });
        if (!has(b.subject, 'sighting', a.subject, evidenceId))
          out.push({
            ...base,
            id: `${b.id}~saw~${a.subject}`,
            subject: b.subject,
            predicate: 'sighting',
            object: a.subject,
            label: 'spotkanie',
          });
      }
    }
  }
  return out;
}

/** Godziny z opisu dowodu, których nie podaje żaden fakt tego dowodu. */
export function uncoveredEvidenceClocks(
  evidence: Array<{ id: string; label?: string; description?: string; time?: string }>,
  facts: Fact[]
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const e of evidence) {
    const said = mentionedClockMinutes(`${e.time ?? ''} ${e.label ?? ''}. ${e.description ?? ''}`);
    const covered = facts
      .filter((f) => f.origin.kind === 'evidence' && f.origin.evidenceId === e.id)
      .flatMap((f) => [f.time?.from, f.time?.to])
      .filter((m): m is number => m !== undefined)
      .map((m) => m % 720);
    const missing = Array.from(new Set(said.filter((m) => !covered.includes(m % 720))));
    if (missing.length > 0)
      out.set(
        e.id,
        missing.sort((x, y) => x - y)
      );
  }
  return out;
}
