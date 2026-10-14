/** Surowy fakt od modelu → fakt, któremu silnik może zaufać — albo nic.
 *
 *  Model zamienia tekst na fakty, ale każdy slot jest tu sprawdzany kodem, zanim fakt wejdzie do
 *  rozumowania:
 *  - cytat musi być CIĄGŁYM fragmentem źródła (odpowiedzi albo opisu dowodu);
 *  - każda godzina musi w źródle PAŚĆ (cyframi, słowami, „o 21", „północ");
 *  - osoby muszą być osobami sprawy (albo jawnie „inną osobą"), miejsca i przedmioty — kluczami
 *    rejestru sprawy (albo jawnie „innym miejscem", którego nazwa padła);
 *  - predykat i polaryzacja — wyłącznie z zamkniętego słownika.
 *  Fakt, który nie przejdzie, odpada w całości. Fakt bez godziny byłby groźniejszy niż brak faktu:
 *  zaprzeczenie bez czasu przeczy każdej wersji. */

import type { CaseData, SuspectId } from '../types';
import { anchorQuote } from './quoteAnchor';
import { contentTokens } from './textLabels';
import { sentencesOf, sourceSentenceOf } from './sentences';
import { mentionsPerson, mentionsRole } from './personMentions';
import { outsidePeriod } from './polishCalendar';
import { clockMentioned, clockMentions, mentionedClockMinutes } from './polishClock';
import { resolveSuspectRef } from './suspectIds';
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
  type Predicate, placeRelation, timeAxis } from './facts';

export interface RawFactContext {
  origin: FactOrigin;
  /** Tekst, w którym musi stać cytat. */
  source: string;
  /** Tekst, w którym muszą paść godziny. */
  timeSource: string;
  /** Tekst, w którym musi paść nazwa miejsca spoza rejestru (odpowiedź + pytanie). */
  placeSource: string;
  /** Mówiący — dla „self" / „ja". */
  speakerId?: SuspectId;
  caseData: CaseData;
  registry: CaseRegistry;
  /** Prefiks id faktów tego źródła. */
  idPrefix: string;
  /** Tekst, w którym musi być wymieniona osoba trzecia, gdy jest podmiotem faktu (odpowiedź +
   *  pytanie). Brak — sprawdzenia nie ma (np. opisy dowodów). */
  groundingText?: string;
  /** Pytanie, na które odpowiada zeznanie — „tam" i „wtedy" odsyłają do niego (albo do wcześniejszego zdania). */
  question?: string;
  /** Tekst, w którym musi być wymieniona osoba sprawy będąca podmiotem albo dopełnieniem faktu z AKT
   *  (etykieta i opis dowodu). Nagranie osoby nieznanej, opisanej wyglądem, nie jest nagraniem konkretnej osoby, póki
   *  akta jej nie wymieniają — model sam łączył je z podejrzaną. */
  personSource?: string;
  /** Przesunięcie źródła w całej odpowiedzi (odpowiedź czytana częściami) — do pozycji cytatu. */
  posOffset?: number;
  /** Cytaty pozostałych faktów tej samej odpowiedzi — przy cytacie złożonym z kilku zdań fakt dostaje
   *  zdanie, którego nie zajmuje inny fakt. */
  otherQuotes?: string[];
}

const QUOTE_LIMIT = 220;
/** Znaczniki schematu odpowiedzi modelu — nie słowa języka, tylko umówione wartości pól. */
const SELF = 'self';
const VICTIM = 'victim';
const FROM_START = 'start';
const TO_END = 'end';
const PERSON_OBJECT: ReadonlySet<Predicate> = new Set(['contact', 'sighting', 'violence', 'relation']);
const CRIME_LINKS: readonly CrimeLink[] = ['act', 'element', 'none'];
const MANNERS: readonly Manner[] = ['sudden_emotion', 'no_intent', 'planned'];

/** Brak wartości zapisany przez model SŁOWEM zamiast pustym polem („null", „none"). Taki „null" w polu
 *  „from" unieważniał całą godzinę faktu (zły format), choć „at" podawało ją poprawnie, a w polu przedmiotu
 *  dawał przedmiot „other:null". Znaczniki schematu, nie słowa zeznań. */
const EMPTY_MARKERS = new Set(['null', 'none', 'nil', 'undefined', 'n/a']);

function str(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  return EMPTY_MARKERS.has(s.toLowerCase()) ? '' : s;
}

/** „21:35" / „9:05" → minuty; `undefined` dla pustego pola, `null` dla złego formatu. */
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

/** Osoba: id sprawy, ofiara, mówiący albo jawnie „inna osoba". */
export function resolvePerson(raw: string, ctx: Pick<RawFactContext, 'caseData' | 'speakerId'>): string | null {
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

/** Klucz z rejestru: dokładny klucz albo dokładna nazwa (po normalizacji). Bez dopasowań „po trochu". */
function registryKey(raw: string, list: Array<{ key: string; name: string }>): string | null {
  const n = normKey(raw);
  const hit = list.find((x) => x.key === raw.trim() || normKey(x.key) === n || normKey(x.name) === n);
  return hit ? hit.key : null;
}

/** Miejsce nazwane ulicą z adresu w aktach („przy Długiej") to miejsce rejestru spod tego adresu —
 *  o ile tę ulicę ma dokładnie jedno miejsce rejestru. Dane z akt, nie lista słów: jedna restauracja
 *  opisana raz nazwą, raz ulicą, rozpadała się na trzy osobne pobyty tej samej osoby w tym samym czasie. */
function placeByStreet(raw: string, registry: CaseRegistry): string | null {
  const hits = registry.places.filter((p) => {
    const street = streetPart(p.site ?? '').replace(/(?:\s+\d+[a-z]?)+(?:\s+.*)?$/, '').trim();
    return street.length >= 4 && mentionsStreet(raw, street);
  });
  return hits.length === 1 ? hits[0].key : null;
}

/** Czy nazwa miejsca spoza rejestru naprawdę padła — pierwsze znaczące słowo w źródle. */
function nameAppears(name: string, source: string): boolean {
  const words = normKey(name).split(' ').filter((w) => w.length >= 4);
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
  // Czynność na samej ofierze (przeciągnięcie, ukrycie ciała) — ofiara, nie „przedmiot o nazwie victim".
  if (s.toLowerCase() === VICTIM) return 'victim';
  const key = registryKey(s, ctx.registry.objects);
  if (key) return key;
  const n = normKey(s.replace(/^other:/i, '')).slice(0, 40);
  return n ? `other:${n}` : undefined;
}

/** Fakt sparsowany, zanim rejestr sprawy był gotowy, ma miejsca i przedmioty jako `other:<nazwa>`.
 *  Gdy rejestr już jest, taka nazwa zamienia się w klucz rejestru — wyłącznie przy DOKŁADNEJ
 *  zgodności nazwy (po normalizacji), bez dopasowań „po trochu". Idempotentne. */
export function canonicalizeFact(f: Fact, registry: CaseRegistry): Fact {
  const toKey = (value: string | undefined, list: Array<{ key: string; name: string }>) =>
    value?.startsWith('other:') ? registryKey(value.slice(6), list) ?? value : value;
  const placeKey = toKey(f.place, registry.places);
  const place = placeKey?.startsWith('other:') ? placeByStreet(placeKey.slice(6), registry) ?? placeKey : placeKey;
  const object = PERSON_OBJECT.has(f.predicate) ? f.object : toKey(f.object, registry.objects);
  return place === f.place && object === f.object ? f : { ...f, ...(place ? { place } : {}), ...(object ? { object } : {}) };
}

/** Normalizacja jednego faktu. `reason` mówi, dlaczego fakt odpadł — do konsoli. */
export function normalizeRawFact(raw: any, index: number, ctx: RawFactContext): { fact: Fact } | { reason: string } {
  if (!raw || typeof raw !== 'object') return { reason: 'nie obiekt' };
  const predicate = str(raw.predicate) as Predicate;
  if (!PREDICATES.includes(predicate)) return { reason: `nieznany predykat ${str(raw.predicate)}` };
  // Model bywa, że pomija pole polaryzacji (w długiej odpowiedzi — w większości faktów). Cytat bez przeczenia to
  // wtedy twierdzenie; z przeczeniem nie zgadujemy — fakt odpada.
  const polarityRaw = str(raw.polarity);
  const polarity = polarityRaw || (NEGATION.test(str(raw.quote)) ? '' : 'affirmed');
  if (polarity !== 'affirmed' && polarity !== 'denied') return { reason: `nieznana polaryzacja ${polarity}` };

  // Cytat musi paść dosłownie; gdy model lekko go przeformułował, kotwicą jest zdanie źródła, które
  // zawiera większość jego treści (zgubiony fakt — np. przyznanie — jest groźniejszy niż zdanie
  // przytoczone w pełnym brzmieniu).
  const anchored =
    anchorQuote(str(raw.quote), ctx.source) ?? fragmentAnchor(str(raw.quote), ctx) ?? closestSentence(str(raw.quote), ctx.source);
  if (!anchored) return { reason: 'cytat nie padł w źródle' };
  const quote = anchored.text.slice(0, QUOTE_LIMIT);
  // Pozycja cytatu w odpowiedzi — kolejność opowieści (zeznania; opis dowodu jej nie potrzebuje).
  const quoteAt = ctx.origin.kind === 'testimony' ? ctx.source.indexOf(anchored.text) : -1;
  const pos = quoteAt >= 0 ? quoteAt + (ctx.posOffset ?? 0) : undefined;
  const quoteSentence = ctx.origin.kind === 'testimony' ? sourceSentenceOf(anchored.text, ctx.source) : null;
  const sentenceStart = quoteSentence ? ctx.source.indexOf(quoteSentence) : -1;
  const sentenceAt = sentenceStart >= 0 ? sentenceStart + (ctx.posOffset ?? 0) : undefined;

  const resolved = resolvePerson(str(raw.subject) || (ctx.speakerId ?? ''), ctx);
  if (!resolved) return { reason: 'brak podmiotu' };
  // Osoba sprawy inna niż mówiący jest podmiotem tylko wtedy, gdy padła w odpowiedzi albo w pytaniu.
  // Model przypisywał „żonę" mówiącego jedynej żonie w sprawie — i z cudzego domu robił rozbieżność.
  const subject = groundedPerson(resolved, ctx);

  let object: string | undefined;
  // Pobyt, przyjście i wyjście nie mają dopełnienia — model czasem wpisuje tam MIEJSCE („object": „dom:self"),
  // a pole miejsca zostawia puste. Taki fakt położenia nie miałby miejsca, więc niczemu by nie przeczył i nie
  // trafiłby na oś.
  const locationFact = LOCATION_PREDICATES.has(predicate);
  const rawObject = locationFact ? '' : str(raw.object);
  if (rawObject) {
    object = PERSON_OBJECT.has(predicate)
      ? rawObject === ANYONE
        ? ANYONE
        : resolvePerson(rawObject, ctx) ?? undefined
      : resolveThing(rawObject, ctx);
  }
  // Osoba sprawy jako dopełnienie faktu też musi być wymieniona — w dowodzie (fakt z akt) albo w odpowiedzi
  // lub pytaniu (zeznanie). Model zapisał „popchnąłem go" (o ofierze nazwanej rolą) jako atak na inną osobę
  // sprawy, której w tej rozmowie nikt nie wymienił.
  if (object && (ctx.personSource || ctx.groundingText) && PERSON_OBJECT.has(predicate) && object !== ANYONE) {
    object = groundedPerson(object, ctx);
  }
  if ((PERSON_OBJECT.has(predicate) || predicate === 'possession' || predicate === 'action' || predicate === 'knowledge') && !object) {
    return { reason: 'brak dopełnienia' };
  }
  // Przemoc, w której sprawca i pokrzywdzony to ta sama osoba, to zamienione strony zdania („uderzył mnie"
  // zapisane jako atak mówiącego na samego siebie) — w grafie stanąłby węzeł „X zaatakował X".
  if (predicate === 'violence' && object === subject) return { reason: 'przemoc wobec samego siebie — zamienione strony' };
  // Przedmiot z rejestru musi być w źródle faktu NAZWANY (w dowolnej odmianie) — tak jak osoba i miejsce. Model,
  // który dla czynności nie znajdzie pasującego przedmiotu na liście, potrafi podstawić klucz innego przedmiotu
  // („skasowano nagrania z rejestratora" zapisane jako czynność na narzędziu czynu) — powstałoby fałszywe kłamstwo.
  // Inny przedmiot o podobnej nazwie: zdanie nazywa rzecz z INNYM określeniem niż przedmiot z akt („opaski zaciskowe"
  // wobec „opaska sportowa ofiary") — to nie ten przedmiot, choć model dał jego klucz. Fakt zostaje, z nazwą tak, jak padła.
  const differentThing = object && !PERSON_OBJECT.has(predicate) ? qualifierConflict(object, sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text, ctx.registry) : null;
  if (differentThing) object = `other:${normKey(differentThing).slice(0, 40)}`;
  if (object && !PERSON_OBJECT.has(predicate) && !objectNamedIn(object, ctx.personSource ?? ctx.groundingText ?? ctx.source, ctx)) {
    return { reason: 'przedmiot z rejestru nie padł w źródle' };
  }

  const verb = str(raw.verb).toLowerCase().replace(/[^a-ząćęłńóśźż ]+/g, '').trim().slice(0, 30) || undefined;
  // Kategorie spoza słownika schodzą do wartości najmniej zobowiązującej — `other` nigdy nie
  // czyni czynności elementem czynu, `any` przy kontakcie twierdzącym niczemu nie przeczy.
  const actionType: ActionType | undefined =
    predicate === 'action' ? (ACTION_TYPES.includes(str(raw.actionType) as ActionType) ? (str(raw.actionType) as ActionType) : 'other') : undefined;
  const channel: Channel | undefined =
    predicate === 'contact' ? (CHANNELS.includes(str(raw.channel) as Channel) ? (str(raw.channel) as Channel) : 'any') : undefined;
  const ownerRaw = str(raw.owner);
  const ownerResolved = ownerRaw && (predicate === 'action' || predicate === 'possession') ? resolvePerson(ownerRaw, ctx) : null;
  const ownerGrounded = ownerResolved ? groundedPerson(ownerResolved, ctx) : null;
  const owner = ownerGrounded && !ownerGrounded.startsWith('other:') ? ownerGrounded : undefined;

  const placeText = str(raw.place) || (locationFact && str(raw.object) !== ANYONE ? str(raw.object) : '');
  const resolvedPlace = placeText ? resolvePlace(placeText, ctx) : undefined;
  // Miejsce zeznania musi wynikać z ODPOWIEDZI (nazwa w którymkolwiek jej zdaniu, „tam" w zdaniu faktu
  // odsyłające do pytania, albo własny dom mówiącego). Fakty z akt (bez `groundingText`) tej reguły nie
  // potrzebują — opis dowodu jest jego jedynym źródłem.
  // Zaprzeczenie z miejscem wziętym z INNEGO zdania odpowiedzi jest najgroźniejszym błędem odczytu: „po drodze
  // nigdzie się nie zatrzymywałem" z miejscem docelowym podróży przeczyłoby każdemu dowodowi pobytu w tym miejscu.
  // Miejsce zaprzeczenia musi więc paść w jego własnym zdaniu (albo przez „tam" w pytaniu lub wcześniej).
  const factSentence = sourceSentenceOf(anchored.text, ctx.source) ?? anchored.text;
  const placeCheck = { question: ctx.question, strict: polarity === 'denied' };
  const named = (key: string) => placeNamedIn(key, factSentence, ctx.source, ctx.registry, ctx.speakerId, placeCheck);
  // Pobyt opisany samym „tam" („mnie tam wtedy nie było"), któremu model nie dał miejsca, dostaje miejsce,
  // do którego „tam" odsyła.
  const place = !ctx.groundingText
    ? resolvedPlace
    : resolvedPlace
      ? named(resolvedPlace)
        ? resolvedPlace
        : deicticReferent(factSentence, ctx.source, ctx.question, ctx.registry)
      : locationFact
        ? deicticReferent(factSentence, ctx.source, ctx.question, ctx.registry)
        : undefined;

  // Kategorie spoza słownika spadają do wartości najmniej zobowiązującej: relacja „inna", brak
  // związku z przestępstwem, brak sposobu działania, brak osadzenia względem czynu.
  const relationKind: RelationKind | undefined =
    predicate === 'relation' ? (RELATION_KINDS.includes(str(raw.relationKind) as RelationKind) ? (str(raw.relationKind) as RelationKind) : 'other') : undefined;
  const crimeLink: CrimeLink = CRIME_LINKS.includes(str(raw.crimeLink) as CrimeLink) ? (str(raw.crimeLink) as CrimeLink) : 'none';
  const mannerRaw = str(raw.manner) as Manner;
  const manner = predicate === 'violence' && MANNERS.includes(mannerRaw) ? mannerRaw : undefined;
  // Słowa o sposobie działania muszą paść dosłownie; bez nich sam sposób nie przechodzi.
  const mannerQuote = manner ? anchorQuote(str(raw.mannerQuote), ctx.source)?.text.slice(0, QUOTE_LIMIT) : undefined;
  const relativeRaw = str(raw.relativeToAct);
  const relativeToAct = relativeRaw === 'before' || relativeRaw === 'during' || relativeRaw === 'after' ? relativeRaw : undefined;

  // „start" / „end" — umówione wartości schematu: pobyt od początku albo do końca badanego okresu
  // („przez cały wieczór", „resztę wieczoru spędziłem u siebie"). Bez nich taki pobyt byłby OTWARTY
  // i silnik domykałby go najbliższą późniejszą wypowiedzią — a wtedy przyznanie „byłem w galerii
  // o 21:35" po „resztę wieczoru spędziłem u siebie" przestałoby być zmianą wersji.
  const axis = timeAxis(ctx.caseData);
  const bound = (v: unknown, token: string, minutes: number) => (str(v) === token ? minutes : undefined);
  // Minuta przed końcem osi — przy osi całodobowej koniec pokrywałby się z początkiem (pobyt-punkt).
  const axisEnd = (axis.start + axis.length - 1) % 1440;
  // „start" (cały wieczór od początku) NIE jest przyjmowany: model nadużywa go dla pobytów, które
  // zaczęły się w trakcie wieczoru, a to daje fałszywe „dwie wersje" (dom „od 19:00" wobec
  // galerii o 19:45). Początek takiego pobytu domyka poprzednia chwila tej osoby.
  // „Do końca okresu" to granica POBYTU. Przyjście i wyjście to chwile — model potrafi dopisać im „end"
  // („wróciłam do domu" → wyjście „o końcu wieczoru"), a wtedy ruch ląduje na samym końcu osi i pobyt
  // przed nim trwa do tej chwili.
  const moment = polarity === 'affirmed' && (predicate === 'arrival' || predicate === 'departure');
  const toField = moment && str(raw.to) === TO_END ? undefined : raw.to;
  const at = parseClock(raw.at);
  const toBound = bound(toField, TO_END, axisEnd);
  const fromRaw = str(raw.from) === FROM_START ? undefined : parseClock(raw.from);
  const toRaw = toBound ?? parseClock(toField);
  const wrongFormat = at === null || fromRaw === null || toRaw === null;
  let from = at !== undefined && at !== null ? at : fromRaw ?? undefined;
  let to = at !== undefined && at !== null ? at : toRaw ?? undefined;
  // Godzina z PYTANIA wolno wziąć tylko wtedy, gdy zdanie odpowiedzi samo żadnej nie podaje („mnie tam
  // wtedy nie było"). Gdy zdanie ma własną godzinę („około wpół do dziesiątej wyszłam z domu"), fakt
  // dostaje TĘ godzinę — model potrafi przepisać 21:45 z pytania, co dałoby sprzeczność z dowodem o 21:45.
  const sentenceClocks = mentionedClockMinutes(sourceSentenceOf(quote, ctx.source) ?? quote);
  const fromSentence = (m: number | undefined, isBound: boolean) =>
    m === undefined || isBound || sentenceClocks.length === 0 || sentenceClocks.some((c) => c % 720 === m % 720);
  if (!fromSentence(from, false) || !fromSentence(to, toBound !== undefined && at === undefined)) {
    const single = sentenceClocks.length === 1 ? sentenceClocks[0] : undefined;
    const point = from !== undefined && from === to;
    // Pobyt „od … do końca", któremu model wpisał początek inny niż godzina zdania („W domu byłem za dziesięć ósma" →
    // „od 19:20 do końca") — początek ze zdania, koniec zostaje.
    const openToEnd = toBound !== undefined && at === undefined && from !== undefined && fromSentence(to, true);
    // Tylko twierdzenie dostaje godzinę zdania; zaprzeczenie z cudzą godziną odpada w całości. Przedział, w którym
    // JEDNA granica padła w zdaniu, a druga nie („od 19:10" z innego zdania, „do 19:55" z tego): zostaje granica ze
    // zdania, odpada tylko cudza.
    const ownFrom = from !== undefined && !point && fromSentence(from, false);
    const ownTo = to !== undefined && !point && fromSentence(to, toBound !== undefined && at === undefined);
    if (single !== undefined && (point || openToEnd) && polarity === 'affirmed') {
      // Ta sama godzina tarczy co w zdaniu, w porze doby najbliższej tej, którą wskazał model.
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
  const unverified = (m: number | undefined, isBound: boolean) => m !== undefined && !isBound && !clockMentioned(m, ctx.timeSource);
  if (wrongFormat || unverified(from, false) || unverified(to, toBound !== undefined && at === undefined)) {
    // Zaprzeczenie bez czasu przeczyłoby każdej wersji — takie odpada w całości. Twierdzenie z
    // godziną, której nie da się sprawdzić, zostaje BEZ godziny (fakt jest, chwili nie znamy).
    if (polarity === 'denied') return { reason: wrongFormat ? 'godzina w złym formacie' : 'godzina nie padła w źródle' };
    from = undefined;
    to = undefined;
  }
  // „Po 20:41 pojechałem do domu", „przed 19:00 wyszedłem" — godzina po przyimku „po"/„przed" to GRANICA, a nie chwila
  // zdarzenia. Model potrafi wpisać ją jako chwilę przyjazdu, co daje „dwie wersje" z godziną podaną w innej odpowiedzi
  // („w domu byłem około dziewiątej"). Twierdzenie o jednej chwili traci wtedy godzinę (fakt jest, chwili nie znamy).
  // Wyjazd „po 18:52" to wyjazd zaraz po tej chwili — godzina zostaje; „przed" i przyjazd „po" — to granice.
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
  const time = from !== undefined || to !== undefined ? { ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) } : undefined;
  const untilEnd = toBound !== undefined && at === undefined && to === toBound;
  // Zdarzenie z innej pory niż badany okres („rano pojechałem do pracy", „w sobotę usunęłam rozmowę") niczemu
  // tego okresu nie przeczy i nie trafia na jego oś — tak samo jak zwyczaj.
  const habitual = raw.habitual === true || (ctx.origin.kind === 'testimony' && outsidePeriod(quote, factSentence, ctx.caseData));
  // Godzina, której zdanie faktu nie podaje — z innego zdania odpowiedzi albo z pytania. Koniec „do końca
  // okresu" to umówiona wartość schematu, nie godzina.
  const timeBorrowed =
    ctx.origin.kind === 'testimony' && sentenceClocks.length === 0 && (from !== undefined || (to !== undefined && !untilEnd));
  // Godzina wzięta z PYTANIA („wtedy mnie tam nie było") odsyła do czasu, o który pytano — jest częścią faktu.
  // Godzina z INNEGO zdania odpowiedzi to tylko domysł modelu („uciekł" z godziną, o której mówiący się uwolnił).
  const timeFromQuestion =
    timeBorrowed &&
    [from, untilEnd ? undefined : to].every((m) => m === undefined || !clockMentioned(m, ctx.source));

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

/** Czy przedmiot z rejestru padł w tekście: wyraz z jego klucza albo nazwy w dowolnej odmianie, z pominięciem słów
 *  z imion i nazwisk osób sprawy („telefon Jana Ofiary" nie jest nazwany samym nazwiskiem). Przedmiot spoza rejestru
 *  (`other:`), ofiara i „nikt / nic" — bez sprawdzania. */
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

/** Zaimki względne — po nazwie przedmiotu zaczynają zdanie podrzędne, nie są jego określeniem (klasa zamknięta). */
const RELATIVE = /^któr/;
/** Końcówki przymiotnika i dopełniacza określającego („zaciskowe", „sportową", „Karoliny") — morfologia, nie słownik. */
const MODIFIER_ENDING = /(?:y|i|a|e|ą|ej|ego|emu|ym|im|ymi|imi|ych|ich|ie|ia|iej)$/;

/** Nazwa przedmiotu w zdaniu z określeniem INNYM niż w nazwie przedmiotu z rejestru — np. „opaskami zaciskowymi"
 *  wobec „opaska sportowa". Zwraca frazę tak, jak padła (rzeczownik i określenie), albo `null`. Sprawdzane tylko,
 *  gdy nazwa z rejestru ma określenie, którego zdanie nie podaje — sama „opaska" nie przeczy niczemu. */
function qualifierConflict(object: string, sentence: string, registry: CaseRegistry): string | null {
  const entry = registry.objects.find((o) => o.key === object);
  if (!entry) return null;
  const nameWords = normKey(entry.name).split(' ').filter((w) => w.length >= 3);
  const said = (sentence ?? '').split(/\s+/);
  const plain = said.map((w) => normKey(w));
  const missing = nameWords.filter((w) => !plain.some((x) => sameWordForm(w, x)));
  if (missing.length === 0) return null;
  for (let i = 0; i + 1 < said.length; i++) {
    if (!nameWords.some((w) => sameWordForm(w, plain[i]))) continue;
    // Interpunkcja po rzeczowniku zamyka frazę („przewodem, który…").
    if (/[,.;:!?—–)]$/.test(said[i])) continue;
    const next = plain[i + 1];
    if (!next || next.length < 4 || RELATIVE.test(next) || !MODIFIER_ENDING.test(next)) continue;
    if (nameWords.some((w) => sameWordForm(w, next))) continue;
    return `${said[i]} ${said[i + 1]}`.replace(/[^a-ząćęłńóśźż0-9 ]+/gi, '');
  }
  return null;
}

/** Cytat złożony z kilku zdań odpowiedzi, które nie stoją obok siebie („Nakarmiłem psa. Do rana nie ruszałem się
 *  z domu" — między nimi inne zdanie). Każda część musi paść dosłownie; fakt dostaje zdanie, którego nie zajmuje
 *  inny fakt tej odpowiedzi (pozostałe części to kontekst innych faktów), a gdy takich jest kilka albo żadnego —
 *  ostatnie. */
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
  // Wybrane zdanie musi coś mówić — co najmniej trzy wyrazy („Tak." nie jest cytatem faktu).
  const free = anchored.filter((a) => !taken(a!.text) && a!.text.trim().split(/\s+/).length >= 3);
  return free.length === 1 ? { text: free[0]!.text } : { text: anchored[anchored.length - 1]!.text };
}

/** Przyimek granicy czasu tuż przed godziną („po 20:41", „przed 19:00") — gramatyka, nie lista słów treściowych. */
const BOUND_PREPOSITION = /(?:^|[^a-ząćęłńóśźż])(?:po|przed)\s+$/i;
const BEFORE_PREPOSITION = /(?:^|[^a-ząćęłńóśźż])przed\s+$/i;
/** Przeczenie: partykuła „nie" i zaimki przeczące (klasa zamknięta). */
const NEGATION = /(?<![a-ząćęłńóśźż])(?:nie|ani|nigdy|nigdzie|nikt|nikogo|nikomu|nikim|nic|niczego|niczym)(?![a-ząćęłńóśźż])/i;

/** Przysłówki, którymi zdanie odsyła do miejsca z kontekstu („byłem tam", „wyszedłem stamtąd") —
 *  zamknięta klasa gramatyczna (jak zaimki), nie słownik treści zeznań. */
const DEICTIC_PLACE = /(?<![a-ząćęłńóśźż])(?:tam|tu|tutaj|stamtąd|stąd|tamtędy|tędy|tamże)(?![a-ząćęłńóśźż])/i;
/** Przyimki czterolitrowe i dłuższe — nie są nazwą miejsca, choć dzielą rdzeń z nazwami („przy" / „przystanek"). */
const PLACE_PREPOSITIONS = new Set([
  'przy', 'obok', 'koło', 'około', 'przed', 'przez', 'poza', 'wśród', 'między', 'wobec', 'naprzeciw', 'dookoła', 'wokół',
  // Trzyliterowe słowa funkcyjne (przyimki, spójniki, zaimki) — nie są nazwą miejsca („Bar Pod Lipą").
  'pod', 'nad', 'dla', 'bez', 'ale', 'nie', 'się', 'jak', 'tak', 'już', 'był', 'ten', 'też', 'czy', 'pan', 'ich', 'jej', 'nim',
]);

/** Słowa (od 3 liter) bez przyimków — do porównania nazwy miejsca ze zdaniem. */
function placeWords(text: string): string[] {
  return (text ?? '')
    .toLowerCase()
    .split(/[^a-ząćęłńóśźż]+/)
    .filter((w) => w.length >= 3 && !PLACE_PREPOSITIONS.has(w));
}

/** Czy odpowiedź sama wskazuje to miejsce: nazwą (miejsca, miejsca, które je zawiera, albo ulicy jego
 *  adresu) w którymkolwiek zdaniu ODPOWIEDZI, przysłówkiem w zdaniu faktu odsyłającym do miejsca z pytania
 *  („tam"), albo jest to dom mówiącego (`dom:…` albo miejsce rejestru, którego mówiący jest mieszkańcem —
 *  „wróciłam", „u siebie" nie nazywają domu, a to on). Bez tej reguły miejsce brałoby się z PYTANIA, które
 *  przytacza cały opis dowodu: „nic nie wiem o telefonie po 22:10" stałoby się pobytem mówiącego na stacji
 *  od 22:10. Za ciasna reguła (tylko zdanie faktu) zdjęłaby jednak dom z „Wróciłem za dziesięć ósma",
 *  a pobyt bez miejsca niczemu nie przeczy — i kłamstwo „nie ruszałem się z domu" by przepadło. */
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
  const named = (text: string) => placeNames(key, registry).some((n) => placeWords(n).some((w) => placeWords(text).some((x) => sameWordForm(w, x))));
  if (named(sentence)) return true;
  // Zdanie faktu nazywa INNE miejsce sprawy — „tam" i nazwa padła w innym zdaniu odnoszą się wtedy do tamtego
  // miejsca: „pływam na basenie przy Głównej, więc pojechałem prosto tam" to nie wyjazd z miejsca, które ta sama
  // odpowiedź wymienia dalej („u Nowaków w ogóle nie byłem") — takie miejsce dałoby fałszywą rozbieżność.
  const otherHere = registry.places.some(
    (p) =>
      p.key !== key &&
      placeRelation(p.key, key, registry) !== 'same' &&
      [p.name, ...(p.site ? [streetPart(p.site)] : [])].some((n) => placeWords(n).some((w) => placeWords(sentence).some((x) => sameWordForm(w, x))))
  );
  if (otherHere) return false;
  // „Tam" odsyła WSTECZ — do pytania albo do wcześniejszego zdania odpowiedzi, nigdy do zdania, które pada
  // dopiero potem: „mnie tam wtedy nie było… od 19:12 byłem na basenie" nie mówi o basenie.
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

/** Miejsce, do którego odsyła „tam" w zdaniu faktu: miejsce rejestru nazwane w pytaniu (wszystkimi słowami
 *  nazwy albo ulicą adresu), a gdy pytanie żadnego nie nazywa — w najbliższym wcześniejszym zdaniu odpowiedzi.
 *  Kilka nazwanych miejsc to jedno miejsce tylko wtedy, gdy wszystkie leżą na tym samym terenie; inaczej
 *  odniesienie jest niejednoznaczne i fakt zostaje bez miejsca. */
function deicticReferent(sentence: string, answer: string, question: string | undefined, registry: CaseRegistry): string | undefined {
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

/** Nazwy miejsca do sprawdzenia, czy padło w tekście: nazwa, ulica z adresu i to samo dla miejsc, w których leży. */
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

/** Odległość dwóch godzin na tarczy doby (minuty), z zawijaniem przez północ. */
function circular(a: number, b: number): number {
  const d = Math.abs((((a - b) % 1440) + 1440) % 1440);
  return Math.min(d, 1440 - d);
}

/** Zdanie źródła, które zawiera większość treści cytatu — kotwica dla lekko przeformułowanego
 *  cytatu. Próg wysoki (co najmniej trzy wspólne rdzenie i 60% rdzeni cytatu), żeby nie przypiąć
 *  faktu do zdania o czymś innym. */
function closestSentence(quote: string, source: string): { text: string } | null {
  const own = contentTokens(quote, 5);
  if (own.size < 3) return null;
  let best: { text: string; shared: number } | null = null;
  for (const s of sentencesOf(source)) {
    const other = contentTokens(s, 5);
    let shared = 0;
    for (const t of own) if (other.has(t)) shared++;
    if (shared >= 3 && shared >= Math.ceil(own.size * 0.6) && (!best || shared > best.shared)) best = { text: s, shared };
  }
  return best ? { text: best.text } : null;
}

/** Osoba sprawy inna niż mówiący — tylko gdy padła w tekście; inaczej osoba nieustalona. */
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
  // Zeznanie wymienia osobę także rolą z akt („kierownik", „sąsiadka") — w dowolnej odmianie. Opis dowodu musi
  // osobę nazwać: rola w aktach bywa wspólna dla wielu ludzi spoza sprawy.
  const byRole = !ctx.personSource && mentionsRole(text, person.role);
  return mentionsPerson(text, person, all) || byRole ? id : UNKNOWN_PERSON;
}

const UNKNOWN_PERSON = 'other:osoba nieustalona';

/** Fakty z akt zapisane wcześniej (pamięć podręczna) — ta sama reguła osoby co przy odczycie: osoba
 *  sprawy jest podmiotem albo dopełnieniem faktu dowodu tylko wtedy, gdy etykieta lub opis tego dowodu
 *  ją wymienia. Reguła działa bez ponownego (płatnego) odczytu akt przez model. */
export function groundEvidencePersons(facts: Fact[], caseData: CaseData): Fact[] {
  const evidence = new Map((caseData?.keyEvidence ?? []).map((e) => [e.id, `${e.label ?? ''}. ${e.description ?? ''}`] as const));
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

/** Lista faktów z jednego źródła. Odrzucone trafiają do konsoli z powodem — to jedyny ślad, że
 *  model coś zaproponował, a silnik tego nie przyjął. */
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

/** Spotkanie dwóch osób zapisane w JEDNYM dowodzie: nagranie (rejestr, protokół) stawia obie osoby w tym samym
 *  miejscu w tej samej chwili — „otwiera drzwi Pawłowi, Paweł wchodzi do domu". Taki dowód ustala, że się widziały
 *  i spotkały, choć model zapisał tylko ich położenie — a zaprzeczenie spotkania („tego dnia się z nią nie
 *  widziałem") może mu przeczyć wyłącznie przez fakt spotkania. Reguła na polach faktów jednego dowodu: osoby
 *  sprawy (albo ofiara), położenie w miejscu tej samej relacji, chwile odległe najwyżej o 10 minut. */
export function withEvidenceMeetings(facts: Fact[], registry: CaseRegistry): Fact[] {
  const isPerson = (id: string) => id === 'victim' || /^S[1-4]$/.test(id);
  const out = [...facts];
  const byEvidence = new Map<string, Fact[]>();
  for (const f of facts) {
    if (f.origin.kind !== 'evidence' || f.polarity !== 'affirmed' || !LOCATION_PREDICATES.has(f.predicate) || !isPerson(f.subject)) continue;
    if (!f.place || f.time?.from === undefined) continue;
    byEvidence.set(f.origin.evidenceId, [...(byEvidence.get(f.origin.evidenceId) ?? []), f]);
  }
  const has = (subject: string, predicate: Fact['predicate'], object: string, evidenceId: string) =>
    out.some((g) => g.origin.kind === 'evidence' && g.origin.evidenceId === evidenceId && g.subject === subject && g.predicate === predicate && g.object === object && g.polarity === 'affirmed');
  for (const [evidenceId, list] of byEvidence) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a.subject === b.subject || placeRelation(a.place, b.place, registry) !== 'same') continue;
        if (Math.abs(a.time!.from! - b.time!.from!) > 10) continue;
        const time = { from: Math.min(a.time!.from!, b.time!.from!), to: Math.min(a.time!.from!, b.time!.from!) };
        const base = { origin: a.origin, place: a.place, time, polarity: 'affirmed' as const, quote: a.quote.length >= b.quote.length ? a.quote : b.quote };
        if (!has(a.subject, 'contact', b.subject, evidenceId) && !has(b.subject, 'contact', a.subject, evidenceId)) {
          out.push({ ...base, id: `${a.id}~meet~${b.subject}`, subject: a.subject, predicate: 'contact', object: b.subject, channel: 'meet', label: 'spotkanie' });
        }
        if (!has(a.subject, 'sighting', b.subject, evidenceId)) out.push({ ...base, id: `${a.id}~saw~${b.subject}`, subject: a.subject, predicate: 'sighting', object: b.subject, label: 'spotkanie' });
        if (!has(b.subject, 'sighting', a.subject, evidenceId)) out.push({ ...base, id: `${b.id}~saw~${a.subject}`, subject: b.subject, predicate: 'sighting', object: a.subject, label: 'spotkanie' });
      }
    }
  }
  return out;
}

/** Godziny z opisu dowodu (i z jego pola godziny), których nie podaje żaden fakt tego dowodu — odczyt jest wtedy
 *  niepełny: „wejście o 19:12, wyjście o 20:41" dało samo wejście, a pobytu i wyjścia silnik nie znał. */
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
    if (missing.length > 0) out.set(e.id, missing.sort((x, y) => x - y));
  }
  return out;
}
