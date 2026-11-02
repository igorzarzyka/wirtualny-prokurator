/**
 * Fakty atomowe — wspólny zapis zeznań i dowodów. Model zamienia tekst na fakty o zamkniętej strukturze (kto,
 * co, gdzie, kiedy, twierdzi czy przeczy), a relacje między nimi liczy kod w `factRelations.ts`.
 */

import type { CaseData, SuspectId } from '../types';
import { deathWindowMinutes } from './evidenceRelevance';

export type Predicate =
  /** Położenie: pobyt, przyjście, wyjście. */
  | 'presence'
  | 'arrival'
  | 'departure'
  /** Kontakt z osobą (rozmowa, telefon, wiadomość, spotkanie). */
  | 'contact'
  /** Widzenie osoby. */
  | 'sighting'
  /** Posiadanie przedmiotu albo dostęp do niego. */
  | 'possession'
  /** Czynność na przedmiocie (zabranie, zwrot, ukrycie, wysłanie…). */
  | 'action'
  /** Przemoc wobec osoby. */
  | 'violence'
  /** Wiedza o czymś. */
  | 'knowledge'
  /** Relacja z osobą (romans, spór, praca, rodzina) — stan trwały, a nie chwila. */
  | 'relation';

export const PREDICATES: readonly Predicate[] = [
  'presence',
  'arrival',
  'departure',
  'contact',
  'sighting',
  'possession',
  'action',
  'violence',
  'knowledge',
  'relation',
];

export const LOCATION_PREDICATES: ReadonlySet<Predicate> = new Set(['presence', 'arrival', 'departure']);

export type FactOrigin =
  | { kind: 'evidence'; evidenceId: string }
  /** Pozycja odpowiedzi w protokole; mówi, która wersja była wcześniejsza. */
  | { kind: 'testimony'; messageId: string; speakerId: SuspectId; seq: number };

/** Dopełnienie ogólne: „nikogo”, „niczego”. */
export const ANYONE = '*';

/**
 * Rodzaj czynności na przedmiocie. Porównujemy rodzaje, a nie czasowniki — „oddałem” i „zwróciłem” to ta sama
 * czynność.
 */
export type ActionType =
  /** Zabranie, wyniesienie, przywłaszczenie. */
  | 'take'
  /** Zwrot, odłożenie na miejsce. */
  | 'return'
  /** Przekazanie komuś. */
  | 'give'
  /** Ukrycie, zniszczenie, wytarcie, upozorowanie, pozbycie się — zacieranie śladów. */
  | 'conceal'
  /** Wysłanie, przelew, publikacja. */
  | 'send'
  /** Użycie, otwarcie, uruchomienie. */
  | 'use'
  | 'other';

export const ACTION_TYPES: readonly ActionType[] = ['take', 'return', 'give', 'conceal', 'send', 'use', 'other'];

/** Kanał kontaktu. `any` — kontakt w ogóle („nie kontaktowałem się z nim”). */
export type Channel = 'talk' | 'call' | 'message' | 'meet' | 'any';

export const CHANNELS: readonly Channel[] = ['talk', 'call', 'message', 'meet', 'any'];

/** Rodzaj relacji między osobami. */
export type RelationKind = 'romantic' | 'business' | 'family' | 'friendship' | 'conflict' | 'other';

export const RELATION_KINDS: readonly RelationKind[] = ['romantic', 'business', 'family', 'friendship', 'conflict', 'other'];

/**
 * Związek faktu z zarzucanym czynem: sam czyn (`act`), jego element albo ukrycie (`element`) albo brak związku
 * (`none`). Kategorię nadaje model; na niej opiera się rozpoznanie przyznania.
 */
export type CrimeLink = 'act' | 'element' | 'none';

/** Sposób działania przy czynie (do kwalifikacji prawnej). */
export type Manner = 'sudden_emotion' | 'no_intent' | 'planned';

export interface Fact {
  id: string;
  origin: FactOrigin;
  /** 'S1'…'S4' | 'victim' | 'other:<nazwa>' */
  subject: string;
  predicate: Predicate;
  /** Osoba (id / 'victim' / 'other:'), przedmiot (klucz rejestru / 'other:') albo '*'. */
  object?: string;
  /** Czasownik w bezokoliczniku — tylko do wyświetlania. */
  verb?: string;
  /** Rodzaj czynności (przy `action`). */
  actionType?: ActionType;
  /** Kanał (przy `contact`). */
  channel?: Channel;
  /** Właściciel przedmiotu (przy `action` i `possession`): id osoby, 'victim' albo brak. */
  owner?: string;
  /** Rodzaj relacji (przy `relation`). */
  relationKind?: RelationKind;
  /** Związek z czynem (patrz `CrimeLink`). */
  crimeLink?: CrimeLink;
  /** Sposób działania — tylko przy `violence`; `mannerQuote` to słowa, które go opisują. */
  manner?: Manner;
  mannerQuote?: string;
  /** Czas względem czynu, gdy nie padła godzina: przed nim, w jego trakcie albo po nim. */
  relativeToAct?: 'before' | 'during' | 'after';
  /** Klucz rejestru | 'dom:<id>' | 'other:<nazwa>'. */
  place?: string;
  /** Minuty od północy; punkt: from === to; przedział otwarty: brak jednego końca. */
  time?: { from?: number; to?: number };
  polarity: 'affirmed' | 'denied';
  /** Dosłowny, ciągły fragment źródła. */
  quote: string;
  /** Krótka fraza nominalna do grafu i raportu. */
  label?: string;
  /**
   * Zwyczaj, stan ogólny albo przeszłość poza badanym okresem („zwykle”, „mieszkam sama”). Nie jest zdarzeniem
   * z badanego czasu, więc niczemu nie przeczy i nie trafia na oś.
   */
  habitual?: boolean;
  /** Pobyt do końca badanego okresu („resztę wieczoru spędziłem u siebie”). */
  untilEnd?: boolean;
  /** Początek albo koniec pobytu wyliczony przez silnik, a nie podany w zeznaniu. */
  derivedFrom?: boolean;
  derivedTo?: boolean;
  /** Pobyt opisany jako „nie wychodziłam” — wyjście w jego trakcie mu przeczy (zwykłemu pobytowi nie). */
  stayed?: boolean;
  /**
   * Godzina nie pada w zdaniu faktu — model wziął ją z innego zdania albo z pytania. Taka godzina jest
   * wskazówką, a nie granicą.
   */
  timeBorrowed?: boolean;
  /** Godzina pożyczona z pytania („wtedy mnie tam nie było”) należy do faktu. */
  timeFromQuestion?: boolean;
  /** Pozycja cytatu w odpowiedzi — kolejność opowieści w jednej odpowiedzi. */
  pos?: number;
  /** Początek zdania z cytatem — fakty jednego zdania to jedna chwila. */
  sentenceAt?: number;
}

export interface RegistryPlace {
  key: string;
  name: string;
  /** Klucz miejsca, które zawiera to miejsce. */
  within?: string;
  /** Czyj to dom — jedna albo kilka osób ('S2', 'victim'); domownicy mieszkają razem. */
  homeOf?: string[];
  /** Teren (adres) z akt: miejsca spod jednego adresu leżą na jednym terenie. Ustalany w `withPlaceSites`. */
  site?: string;
}

export interface RegistryObject {
  key: string;
  name: string;
  /** Narzędzie czynu albo rzecz ofiary. */
  role?: 'weapon' | 'victim_property';
}

/** Zamknięty słownik miejsc i przedmiotów sprawy — ustalany raz na sprawę. */
export interface CaseRegistry {
  places: RegistryPlace[];
  objects: RegistryObject[];
  /** Klucze miejsc z dowodów `kind: 'scene'`. */
  scenePlaces: string[];
}

export const EMPTY_REGISTRY: CaseRegistry = { places: [], objects: [], scenePlaces: [] };

/* ─── Oś czasu sprawy ─── */

/**
 * Oś czasu sprawy: przesunięcie i długość w minutach. Oś przez północ (18:00–05:00) jest jednym odcinkiem —
 * 00:30 leży po 23:30.
 */
export interface TimeAxis {
  start: number;
  length: number;
}

export function timeAxis(caseData: CaseData | undefined): TimeAxis {
  const cfg = caseData?.timelineConfig;
  if (!cfg || typeof cfg.startHour !== 'number' || typeof cfg.endHour !== 'number') return { start: 0, length: 1440 };
  const start = (((cfg.startHour % 24) + 24) % 24) * 60;
  const end = (((cfg.endHour % 24) + 24) % 24) * 60;
  const length = end > start ? end - start : end + 1440 - start;
  return { start, length };
}

/** Pozycja godziny na osi sprawy (z trzech dób wybieramy tę najbliżej osi). */
export function onAxis(minutes: number, axis: TimeAxis): number {
  const base = minutes - axis.start;
  const distance = (m: number) => (m < 0 ? -m : m > axis.length ? m - axis.length : 0);
  return [base - 1440, base, base + 1440].reduce((best, m) => (distance(m) < distance(best) ? m : best));
}

/**
 * Odcinek czasu na osi: [lo, hi]. `openLo`/`openHi` — ten koniec nie padł, tylko domknęła go granica osi albo
 * okna zgonu.
 */
export interface Span {
  lo: number;
  hi: number;
  openLo?: boolean;
  openHi?: boolean;
}

/**
 * Odcinek faktu na osi. Przedział otwarty domyka granica osi, a fakt umieszczony względem czynu dostaje odcinek
 * względem okna zgonu. `null`, gdy czasu nie ma wcale.
 */
export function spanOf(fact: Pick<Fact, 'time' | 'relativeToAct'>, axis: TimeAxis, deathWindow?: Span | null): Span | null {
  const t = fact.time;
  if (!t || (t.from === undefined && t.to === undefined)) {
    if (!deathWindow || !fact.relativeToAct) return null;
    if (fact.relativeToAct === 'during') return { lo: deathWindow.lo, hi: deathWindow.hi };
    return fact.relativeToAct === 'after'
      ? { lo: deathWindow.lo, hi: Math.max(axis.length, deathWindow.lo), openHi: true }
      : { lo: Math.min(0, deathWindow.hi), hi: deathWindow.hi, openLo: true };
  }
  const lo = t.from !== undefined ? onAxis(t.from, axis) : 0;
  let hi = t.to !== undefined ? onAxis(t.to, axis) : Math.max(axis.length, lo);
  if (hi < lo) hi += 1440;
  return { lo, hi, ...(t.from === undefined ? { openLo: true } : {}), ...(t.to === undefined ? { openHi: true } : {}) };
}

export function isPoint(span: Span): boolean {
  return span.hi - span.lo <= 0;
}

/** Okno zgonu jako odcinek osi; `null`, gdy w sprawie nie ma godzin. */
export function deathWindowSpan(caseData: CaseData, axis: TimeAxis): Span | null {
  const w = deathWindowMinutes(caseData);
  if (!w) return null;
  const lo = onAxis(w.from, axis);
  let hi = onAxis(w.to, axis);
  if (hi < lo) hi += 1440;
  return { lo, hi };
}

/* ─── Miejsca ─── */

const PERSONAL_HOME = /^dom:(S[1-4]|victim)$/;

/** Czy miejsce jest znane: z rejestru albo dom konkretnej osoby. */
export function isKnownPlace(key: string | undefined, registry: CaseRegistry): boolean {
  if (!key) return false;
  if (PERSONAL_HOME.test(key)) return true;
  return registry.places.some((p) => p.key === key);
}

/** Dom osoby, który rejestr zna pod nazwą, sprowadzony do klucza rejestru. */
function canonicalPlace(key: string | undefined, registry: CaseRegistry): string | undefined {
  const home = key ? PERSONAL_HOME.exec(key) : null;
  if (!home) return key;
  return registry.places.find((p) => (p.homeOf ?? []).includes(home[1]))?.key ?? key;
}

/** Łańcuch miejsc zawierających dane miejsce, łącznie z nim samym. */
function containers(key: string, registry: CaseRegistry): string[] {
  const out = [key];
  let current = registry.places.find((p) => p.key === key);
  while (current?.within && !out.includes(current.within)) {
    out.push(current.within);
    current = registry.places.find((p) => p.key === current!.within);
  }
  return out;
}

/** Słowa nazwy swobodnej (`other:<nazwa>`) — od trzech liter albo z cyframi. */
function freeWords(name: string): string[] {
  return normKey(name.replace(/^other:/, '')).split(' ').filter((w) => w.length >= 3 || /\d/.test(w));
}

/** Czy wszystkie słowa krótszej nazwy występują w dłuższej (w dowolnej odmianie). */
function wordsWithin(shorter: string[], longer: string[]): boolean {
  return shorter.length > 0 && shorter.every((w) => longer.some((x) => sameWordForm(w, x)));
}

/** Ta sama rzecz nazwana swobodnie dwa razy — w innej odmianie albo z dodatkowym określeniem. */
export function sameFreeName(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = freeWords(a);
  const y = freeWords(b);
  return x.length <= y.length ? wordsWithin(x, y) : wordsWithin(y, x);
}

/**
 * Ten sam przedmiot w dwóch faktach: ten sam klucz, dwie nazwy tej samej rzeczy albo mniej dokładna nazwa
 * przedmiotu z rejestru. Nazwa z innym określeniem to inny przedmiot.
 */
export function sameObject(a: string | undefined, b: string | undefined, registry: CaseRegistry): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const free = (k: string) => k.startsWith('other:');
  if (free(a) && free(b)) return sameFreeName(a, b);
  const [key, other] = free(a) ? [b, a] : free(b) ? [a, b] : [null, null];
  if (!key || !other) return false;
  const entry = registry.objects.find((o) => o.key === key);
  if (!entry) return false;
  return wordsWithin(freeWords(other), [...freeWords(entry.name), ...freeWords(entry.key.replace(/_/g, ' '))]);
}

export type PlaceRelation = 'same' | 'different' | 'unknown';

/** Czy `inner` jest częścią `outer` (pokój w domu), a nie nim samym. */
export function strictlyWithin(inner: string | undefined, outer: string | undefined, registry: CaseRegistry): boolean {
  const a = canonicalPlace(inner, registry);
  const b = canonicalPlace(outer, registry);
  if (!a || !b || a === b) return false;
  return containers(a, registry).includes(b);
}

function isHome(key: string, registry: CaseRegistry): boolean {
  return (registry.places.find((p) => p.key === key)?.homeOf ?? []).length > 0;
}

/** Czy miejsce to czyjś dom: `dom:<id>` albo miejsce rejestru z właścicielem. */
export function isHomePlace(key: string | undefined, registry: CaseRegistry): boolean {
  if (!key) return false;
  return PERSONAL_HOME.test(key) || isHome(canonicalPlace(key, registry) ?? key, registry);
}

/** Teren miejsca z rejestru — jego własny albo miejsca nadrzędnego. */
function siteOf(key: string, registry: CaseRegistry): string | undefined {
  for (const k of containers(key, registry)) {
    const site = registry.places.find((p) => p.key === k)?.site;
    if (site) return site;
  }
  return undefined;
}

/**
 * Relacja dwóch miejsc: to samo (albo jedno zawiera drugie), różne albo nie wiadomo. Niepewne miejsce nigdy nie
 * daje sprzeczności. Dwa klucze rejestru bez zawierania nie są automatycznie rozłączne — liczy się teren.
 */
export function placeRelation(
  rawA: string | undefined,
  rawB: string | undefined,
  registry: CaseRegistry,
  /**
   * `unknown` — dom bez adresu wobec miejsca z adresem to „nie wiadomo”. Tylko przy porównaniu dwóch zeznań;
   * wobec dowodu zostaje „różne”.
   */
  homeWithoutSite: 'different' | 'unknown' = 'different'
): PlaceRelation {
  const a = canonicalPlace(rawA, registry);
  const b = canonicalPlace(rawB, registry);
  if (!a || !b) return 'unknown';
  if (a === b) return 'same';
  // To samo miejsce spoza rejestru w innej odmianie.
  if (a.startsWith('other:') && b.startsWith('other:') && sameFreeName(a, b)) return 'same';
  if (!isKnownPlace(a, registry) || !isKnownPlace(b, registry)) return 'unknown';
  if (containers(a, registry).includes(b) || containers(b, registry).includes(a)) return 'same';
  const inRegistry = (k: string) => registry.places.some((p) => p.key === k);
  if (inRegistry(a) && inRegistry(b)) {
    const sa = siteOf(a, registry);
    const sb = siteOf(b, registry);
    if (sa && sb) return sa === sb ? 'same' : 'different';
    // Teren zna tylko jedna strona: część budynku bez adresu może leżeć pod adresem drugiej. Dom osoby nie jest
    // częścią cudzego budynku, chyba że rejestr wprost go w nim umieścił.
    if (sa || sb) return isHome(a, registry) || isHome(b, registry) ? homeWithoutSite : 'unknown';
  }
  return 'different';
}

/** Ulica z numerem z adresu („ul. Długa 5, Kraków” → „długa 5”), bez skrótu i miasta. */
export function streetPart(address: string): string {
  const tokens = normKey((address ?? '').split(',')[0] ?? '').split(' ').filter(Boolean);
  // Skrót rodzaju ulicy („ul.”, „al.”, „pl.”, „os.”).
  if (tokens.length > 2 && tokens[0].length <= 3 && !/\d/.test(tokens[0])) tokens.shift();
  return tokens.join(' ');
}

/**
 * Te same słowa w innej odmianie: wspólny początek obejmuje całe krótsze słowo poza najwyżej dwiema ostatnimi
 * literami. Liczby muszą się zgadzać dokładnie.
 */
export function sameWordForm(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i >= 3 && i >= Math.min(a.length, b.length) - 2;
}

/** Czy tekst wymienia ulicę: jej słowa po kolei w dowolnej odmianie, numer dokładnie. */
export function mentionsStreet(text: string, street: string): boolean {
  const want = normKey(street).split(' ').filter(Boolean);
  if (want.length === 0) return false;
  const words = normKey(text).split(' ').filter(Boolean);
  for (let i = 0; i + want.length <= words.length; i++) {
    if (want.every((w, j) => sameWordForm(w, words[i + j]))) return true;
  }
  return false;
}

function namesStreet(text: string, street: string): boolean {
  return !!street && mentionsStreet(text, street);
}

/**
 * Ten sam pobyt pod inną nazwą miejsca: ta sama osoba, miejsca o nieznanej relacji (żadne nie jest domem) i
 * czas, który w większości się pokrywa. Jedna osoba nie jest w dwóch miejscach naraz.
 */
export function sameStayOtherName(a: Fact, b: Fact, registry: CaseRegistry, axis: TimeAxis): boolean {
  if (a.subject !== b.subject || a.polarity !== 'affirmed' || b.polarity !== 'affirmed') return false;
  if (a.predicate !== 'presence' || b.predicate !== 'presence') return false;
  if (!a.place || !b.place || isHomePlace(a.place, registry) || isHomePlace(b.place, registry)) return false;
  if (placeRelation(a.place, b.place, registry) !== 'unknown') return false;
  const sa = spanOf(a, axis);
  const sb = spanOf(b, axis);
  if (!sa || !sb) return false;
  const overlap = Math.min(sa.hi, sb.hi) - Math.max(sa.lo, sb.lo);
  const shorter = Math.min(sa.hi - sa.lo, sb.hi - sb.lo);
  return shorter > 0 && overlap >= 0.8 * shorter;
}

/**
 * Pobyt bez miejsca, który w co najmniej 80% leży w pobycie tej osoby w znanym miejscu, to ten sam pobyt.
 * Zwraca indeks takiego pobytu albo -1.
 */
export function stayHostIndex(span: Span, hosts: Span[]): number {
  const length = span.hi - span.lo;
  if (length <= 0) return -1;
  let best = -1;
  let bestOverlap = 0;
  hosts.forEach((h, i) => {
    const overlap = Math.min(span.hi, h.hi) - Math.max(span.lo, h.lo);
    if (overlap > bestOverlap) {
      best = i;
      bestOverlap = overlap;
    }
  });
  return best >= 0 && bestOverlap >= 0.8 * length ? best : -1;
}

/**
 * Teren (adres) każdego miejsca rejestru, ustalany z adresów w aktach. Głos daje adres wymieniony w nazwie
 * miejsca albo w cytacie faktu, a także adres samego dowodu — o ile opis nie wymienia innego adresu z akt.
 */
export function withPlaceSites(
  registry: CaseRegistry,
  evidenceFacts: Fact[],
  evidence: Array<{ id: string; address?: string; location?: { address?: string }; label?: string; description?: string }>
): CaseRegistry {
  const addresses = evidence
    .map((e) => {
      const raw = e.location?.address ?? e.address ?? '';
      return { id: e.id, site: normKey(raw), street: streetPart(raw), text: `${e.label ?? ''} ${e.description ?? ''}` };
    })
    .filter((a) => a.site.length > 0);
  const named = (text: string) => Array.from(new Set(addresses.filter((a) => namesStreet(text, a.street)).map((a) => a.site)));
  const votes = new Map<string, Map<string, number>>();
  const vote = (place: string, site: string) => {
    const m = votes.get(place) ?? new Map<string, number>();
    m.set(site, (m.get(site) ?? 0) + 1);
    votes.set(place, m);
  };
  for (const p of registry.places) for (const site of named(p.name)) vote(p.key, site);
  for (const f of evidenceFacts) {
    if (f.origin.kind !== 'evidence' || !f.place) continue;
    const explicit = named(f.quote);
    if (explicit.length > 0) {
      explicit.forEach((site) => vote(f.place!, site));
      continue;
    }
    const evidenceId = f.origin.evidenceId;
    const own = addresses.find((a) => a.id === evidenceId);
    if (!own) continue;
    if (addresses.some((a) => a.street !== own.street && namesStreet(own.text, a.street))) continue;
    vote(f.place, own.site);
  }
  return {
    ...registry,
    places: registry.places.map((p) => {
      const { site: _previous, ...rest } = p;
      const ranked = Array.from(votes.get(p.key)?.entries() ?? []).sort((x, y) => y[1] - x[1]);
      if (ranked.length === 0 || (ranked.length > 1 && ranked[0][1] === ranked[1][1])) return rest;
      return { ...rest, site: ranked[0][0] };
    }),
  };
}

/** Tekst do porównań: małe litery, tylko litery i cyfry. */
export function normKey(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
    .trim();
}
