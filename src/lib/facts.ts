/** Fakty atomowe — wspólny język zeznań i dowodów.
 *
 *  Powód istnienia: relacji „dowód obala / potwierdza twierdzenie" nie da się liczyć z tekstu — ze
 *  wspólnych słów, osób, miejsc i bliskości godzin. Tak można ustalić, że dwa zdania mówią o tym
 *  samym TEMACIE, ale nie to, czy jedno PRZECZY drugiemu: alibi wyszłoby „obalone" dowodem, który je
 *  buduje, zwrot klucza „obalałby" obecność w sali, a zaprzeczenie w wypowiedzi złożonej zostałoby
 *  zapisane jako przyznanie.
 *
 *  Podział pracy: model zamienia tekst na fakty o zamkniętej strukturze (kto, co, gdzie, kiedy,
 *  twierdzi czy przeczy — z dosłownym cytatem), a kod porównuje je slot po slocie
 *  (`factRelations.ts`). Tu mieszkają typy i narzędzia, z których korzystają obie strony: oś czasu
 *  sprawy i relacja miejsc z rejestru. Nic tu nie zna żadnej konkretnej sprawy. */

import type { CaseData, SuspectId } from '../types';
import { deathWindowMinutes } from './evidenceRelevance';

export type Predicate =
  /** Rodzina POŁOŻENIE: przebywanie w miejscu, przyjście, wyjście. */
  | 'presence'
  | 'arrival'
  | 'departure'
  /** Kontakt z osobą (rozmowa, telefon, wiadomość, spotkanie). */
  | 'contact'
  /** Widzenie osoby. */
  | 'sighting'
  /** Posiadanie przedmiotu / dostęp do niego. */
  | 'possession'
  /** Czynność na przedmiocie (zabranie, zwrot, ukrycie, wysłanie…). */
  | 'action'
  /** Przemoc wobec osoby. */
  | 'violence'
  /** Wiedza o czymś. */
  | 'knowledge'
  /** Relacja z osobą (romans, spór, więź zawodowa, rodzinna) — trwały stan, nie chwila. */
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
  /** `seq` — pozycja odpowiedzi w protokole; wyznacza, która wersja była wcześniejsza. */
  | { kind: 'testimony'; messageId: string; speakerId: SuspectId; seq: number };

/** Uniwersalne dopełnienie: „nikogo", „niczego". */
export const ANYONE = '*';

/** Rodzaj czynności na przedmiocie — ZAMKNIĘTA kategoria nadawana przez model. Porównujemy
 *  kategorie, nie czasowniki: „oddałem klucz" i „zwróciłem klucz" to ta sama czynność, a lista
 *  czasowników, którymi da się ją opisać, nie ma końca. */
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

/** Kanał kontaktu. `any` — kontakt w ogóle („nie kontaktowałem się z nim"). */
export type Channel = 'talk' | 'call' | 'message' | 'meet' | 'any';

export const CHANNELS: readonly Channel[] = ['talk', 'call', 'message', 'meet', 'any'];

/** Rodzaj relacji między osobami. */
export type RelationKind = 'romantic' | 'business' | 'family' | 'friendship' | 'conflict' | 'other';

export const RELATION_KINDS: readonly RelationKind[] = ['romantic', 'business', 'family', 'friendship', 'conflict', 'other'];

/** Czy fakt — gdyby był prawdą — jest częścią zarzucanego przestępstwa: sam czyn (`act`), jego
 *  element albo ukrycie (`element`: zabranie rzeczy ofiary, zacieranie śladów, pozbycie się
 *  narzędzia), czy zwykłą czynnością lub sprawą prywatną (`none`). Kategorię nadaje model po SENSIE;
 *  to na niej, a nie na czasownikach, opiera się rozpoznanie przyznania. */
export type CrimeLink = 'act' | 'element' | 'none';

/** Sposób działania przy czynie — materiał do kwalifikacji prawnej. */
export type Manner = 'sudden_emotion' | 'no_intent' | 'planned';

export interface Fact {
  id: string;
  origin: FactOrigin;
  /** 'S1'…'S4' | 'victim' | 'other:<nazwa>' */
  subject: string;
  predicate: Predicate;
  /** Osoba (id / 'victim' / 'other:'), przedmiot (klucz rejestru / 'other:') albo '*'. */
  object?: string;
  /** Czasownik w bezokoliczniku — tylko do wyświetlania; porównania idą po kategoriach. */
  verb?: string;
  /** Rodzaj czynności (przy `action`). */
  actionType?: ActionType;
  /** Kanał (przy `contact`). */
  channel?: Channel;
  /** Czyj jest przedmiot (przy `action` i `possession`): id osoby, 'victim' albo brak. */
  owner?: string;
  /** Rodzaj relacji (przy `relation`). */
  relationKind?: RelationKind;
  /** Związek z przestępstwem (patrz `CrimeLink`). */
  crimeLink?: CrimeLink;
  /** Sposób działania — tylko przy `violence`; `mannerQuote` to słowa, które go opisują. */
  manner?: Manner;
  mannerQuote?: string;
  /** Czas podany względem czynu, gdy nie padła godzina: przed nim („zanim to się stało"), w jego
   *  trakcie („kiedy mnie złapał", „wtedy w biurze") albo po nim („po tym, co się stało"). */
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
  /** Zwyczaj, stan ogólny albo przeszłość poza badanym okresem („zwykle", „mieszkam sama",
   *  „czasem dzwonił") — nie jest zdarzeniem tego wieczoru, więc niczemu nie przeczy i nie
   *  trafia na oś czasu. Kategorię nadaje model. */
  habitual?: boolean;
  /** Pobyt trwał do końca badanego okresu („resztę wieczoru spędziłem u siebie"). */
  untilEnd?: boolean;
  /** Początek / koniec pobytu WYLICZONY przez silnik (z najbliższej chwili tej osoby w innym miejscu),
   *  a nie podany w zeznaniu. Liczy się do rysowania, ale nie do „różnych godzin tego samego pobytu". */
  derivedFrom?: boolean;
  derivedTo?: boolean;
  /** Pobyt, który osoba opisała jako „nie wychodziłam" — twierdzi, że w tym czasie stąd NIE wyszła, więc
   *  wyjście z tego miejsca w środku pobytu mu przeczy (zwykłemu pobytowi — nie: można wyjść i wrócić). */
  stayed?: boolean;
  /** Godzina faktu NIE pada w jego zdaniu — model wziął ją z innego zdania odpowiedzi albo z pytania
   *  („O wpół do dwunastej zgasiłem światło. Do rana nie ruszałem się z domu" → „nie wychodziłem o 23:30").
   *  Taka godzina jest wskazówką, nie granicą: pobyt „do końca" i „nie wychodziłam" liczą początek z tego,
   *  co odpowiedź opowiedziała wcześniej, a oś nie traktuje jej jako innej wersji godzin. */
  timeBorrowed?: boolean;
  /** Pożyczona godzina pochodzi z PYTANIA („wtedy mnie tam nie było") — odsyła do czasu, o który pytano, więc
   *  należy do faktu. Godzina pożyczona z innego zdania odpowiedzi jest tylko domysłem. */
  timeFromQuestion?: boolean;
  /** Pozycja cytatu w odpowiedzi (indeks znaku) — kolejność opowieści w JEDNEJ odpowiedzi
   *  („posiedziałam w parku i wróciłam do domu": pobyt w parku skończył się przed powrotem). */
  pos?: number;
  /** Początek zdania z cytatem w odpowiedzi (indeks znaku) — fakty jednego zdania to jedna opowiedziana chwila
   *  („O 19:23 wyłączyłem alarm, wybiłem okno i zabrałem zegarek"). */
  sentenceAt?: number;
}

export interface RegistryPlace {
  key: string;
  name: string;
  /** Klucz miejsca, które to miejsce zawiera („sala główna" w „galerii"). */
  within?: string;
  /** Czyj to dom — jedna albo kilka osób ('S2', 'victim'); małżonkowie mieszkają razem. Zeznanie
   *  „byłam w domu" (`dom:S4`) i dowód o dostawie do domu ofiary mówią wtedy o tym samym miejscu. */
  homeOf?: string[];
  /** Teren (adres) z akt: miejsca opisane w dowodach spod tego samego adresu leżą na jednym terenie
   *  („zaplecze", „wejście służbowe", „magazyn" galerii). Ustalany kodem (`withPlaceSites`). */
  site?: string;
}

export interface RegistryObject {
  key: string;
  name: string;
  /** Narzędzie czynu albo rzecz ofiary — z tego bierze się istotność czynności na przedmiocie. */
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

/* ─────────────────────────── oś czasu sprawy ─────────────────────────── */

/** Oś czasu sprawy: przesunięcie i długość w minutach. Oś przechodząca przez północ (18:00–05:00)
 *  jest jednym ciągłym odcinkiem — 00:30 leży PO 23:30, a nie przed 18:00. */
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

/** Pozycja godziny (minuty od północy) na osi sprawy — ta z trzech reprezentacji (ta doba, poprzednia, następna),
 *  która leży NAJBLIŻEJ okna osi. */
export function onAxis(minutes: number, axis: TimeAxis): number {
  const base = minutes - axis.start;
  const distance = (m: number) => (m < 0 ? -m : m > axis.length ? m - axis.length : 0);
  return [base - 1440, base, base + 1440].reduce((best, m) => (distance(m) < distance(best) ? m : best));
}

/** Odcinek czasu na osi: [lo, hi]. `openLo`/`openHi` — ten koniec NIE padł (domknięto go granicą
 *  osi albo okna zgonu), więc nie wolno go traktować jak podanej godziny z tolerancją. */
export interface Span {
  lo: number;
  hi: number;
  openLo?: boolean;
  openHi?: boolean;
}

/** Odcinek faktu na osi — przedział otwarty domyka się granicą osi („od 20:30 byłem w domu"
 *  znaczy: do końca badanego wieczoru). Fakt bez godziny, ale umieszczony względem czynu („po tym,
 *  co się stało"), dostaje odcinek względem okna zgonu. `null`, gdy czasu nie ma wcale. */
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

/** Okno zgonu jako odcinek osi — `null`, gdy w danych sprawy nie ma godzin. */
export function deathWindowSpan(caseData: CaseData, axis: TimeAxis): Span | null {
  const w = deathWindowMinutes(caseData);
  if (!w) return null;
  const lo = onAxis(w.from, axis);
  let hi = onAxis(w.to, axis);
  if (hi < lo) hi += 1440;
  return { lo, hi };
}

/* ─────────────────────────── miejsca ─────────────────────────── */

const PERSONAL_HOME = /^dom:(S[1-4]|victim)$/;

/** Czy klucz miejsca jest ZNANY — z rejestru albo dom konkretnej osoby. `other:` to miejsce
 *  nazwane swobodnie, o którego relacji do innych nic nie wiadomo. */
export function isKnownPlace(key: string | undefined, registry: CaseRegistry): boolean {
  if (!key) return false;
  if (PERSONAL_HOME.test(key)) return true;
  return registry.places.some((p) => p.key === key);
}

/** Dom osoby, który rejestr zna pod nazwą („willa przy Lipowej"), sprowadzony do klucza rejestru. */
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

/** Czy wszystkie słowa krótszej nazwy występują w dłuższej, w dowolnej odmianie. */
function wordsWithin(shorter: string[], longer: string[]): boolean {
  return shorter.length > 0 && shorter.every((w) => longer.some((x) => sameWordForm(w, x)));
}

/** Ta sama rzecz nazwana swobodnie dwa razy — w innej odmianie albo z dodatkowym określeniem: „gabinet" i „gabinecie",
 *  „czujnik drzwi tarasowych" i „czujnik otwarcia drzwi tarasowych". Reguła odmiany i zawierania słów, nie lista. */
export function sameFreeName(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const x = freeWords(a);
  const y = freeWords(b);
  return x.length <= y.length ? wordsWithin(x, y) : wordsWithin(y, x);
}

/** Ten sam przedmiot w dwóch faktach: ten sam klucz, dwie swobodne nazwy tej samej rzeczy, albo nazwa swobodna,
 *  która jest MNIEJ dokładną nazwą przedmiotu z rejestru („przewód" wobec „przewód zasilający"). Nazwa z innym
 *  określeniem („opaski zaciskowe" wobec „opaska sportowa") to inny przedmiot. */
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

/** Czy miejsce `inner` jest CZĘŚCIĄ miejsca `outer` (pokój w domu, hala w obiekcie), a nie nim samym. */
export function strictlyWithin(inner: string | undefined, outer: string | undefined, registry: CaseRegistry): boolean {
  const a = canonicalPlace(inner, registry);
  const b = canonicalPlace(outer, registry);
  if (!a || !b || a === b) return false;
  return containers(a, registry).includes(b);
}

function isHome(key: string, registry: CaseRegistry): boolean {
  return (registry.places.find((p) => p.key === key)?.homeOf ?? []).length > 0;
}

/** Czy miejsce to czyjś dom — `dom:<id>` albo miejsce rejestru z właścicielem domu. */
export function isHomePlace(key: string | undefined, registry: CaseRegistry): boolean {
  if (!key) return false;
  return PERSONAL_HOME.test(key) || isHome(canonicalPlace(key, registry) ?? key, registry);
}

/** Teren miejsca z rejestru — jego własny albo miejsca, które je zawiera. */
function siteOf(key: string, registry: CaseRegistry): string | undefined {
  for (const k of containers(key, registry)) {
    const site = registry.places.find((p) => p.key === k)?.site;
    if (site) return site;
  }
  return undefined;
}

/** Relacja dwóch miejsc: to samo (albo jedno zawiera drugie), różne (oba znane i rozłączne),
 *  nie wiadomo (brak miejsca albo miejsce spoza rejestru). Niepewność kosztuje zero — dalej
 *  daje „brak relacji", nigdy „obala".
 *
 *  Dwa różne klucze rejestru bez zaznaczonego zawierania NIE są automatycznie rozłączne: model
 *  rzadko oznacza, że „zaplecze", „wejście służbowe" i „magazyn" leżą w galerii, a wtedy
 *  „byłem tam o 21:35" i nagranie z wejścia o 21:35 wyszłyby jako „dwa miejsca naraz". Gdy akta
 *  podają adresy, decyduje TEREN (adres): ten sam — to samo miejsce, różne — rozłączne, a gdy teren
 *  zna tylko jedna strona — nie wiadomo. Dom osoby wobec innego miejsca pozostaje rozłączny. */
export function placeRelation(
  rawA: string | undefined,
  rawB: string | undefined,
  registry: CaseRegistry,
  /** `unknown` — dom bez adresu wobec miejsca z adresem to „nie wiadomo". Używane przy porównaniu DWÓCH
   *  ZEZNAŃ: mieszkanie dozorcy bywa na terenie obiektu, choć akta nie podają jego adresu. Przy
   *  zeznaniu wobec dowodu zostaje „różne" — inaczej „byłem w domu" nigdy niczemu by nie przeczyło. */
  homeWithoutSite: 'different' | 'unknown' = 'different'
): PlaceRelation {
  const a = canonicalPlace(rawA, registry);
  const b = canonicalPlace(rawB, registry);
  if (!a || !b) return 'unknown';
  if (a === b) return 'same';
  // To samo miejsce spoza rejestru w innej odmianie („gabinet" / „gabinecie").
  if (a.startsWith('other:') && b.startsWith('other:') && sameFreeName(a, b)) return 'same';
  if (!isKnownPlace(a, registry) || !isKnownPlace(b, registry)) return 'unknown';
  if (containers(a, registry).includes(b) || containers(b, registry).includes(a)) return 'same';
  const inRegistry = (k: string) => registry.places.some((p) => p.key === k);
  if (inRegistry(a) && inRegistry(b)) {
    const sa = siteOf(a, registry);
    const sb = siteOf(b, registry);
    if (sa && sb) return sa === sb ? 'same' : 'different';
    // Teren zna tylko jedna strona: część budynku bez adresu („zaplecze") może leżeć pod adresem drugiej.
    // Dom osoby nie jest jednak częścią cudzego budynku — chyba że rejestr wprost go w nim umieścił
    // (to rozstrzygnęło zawieranie wyżej). Inaczej „byłam w domu" wobec dowodu z innego adresu nigdy
    // nie dałoby sprzeczności.
    if (sa || sb) return isHome(a, registry) || isHome(b, registry) ? homeWithoutSite : 'unknown';
  }
  return 'different';
}

/** Ulica z numerem z adresu („ul. Długa 5, Kraków" → „długa 5") — bez skrótu rodzaju ulicy
 *  i bez miasta: to ta część adresu, którą przytaczają opisy dowodów i nazwy miejsc. */
export function streetPart(address: string): string {
  const tokens = normKey((address ?? '').split(',')[0] ?? '').split(' ').filter(Boolean);
  // Skrót rodzaju ulicy („ul.", „al.", „pl.", „os.") — krótkie słowo bez cyfr przed nazwą.
  if (tokens.length > 2 && tokens[0].length <= 3 && !/\d/.test(tokens[0])) tokens.shift();
  return tokens.join(' ');
}

/** Te same słowa w innej odmianie: wspólny początek obejmuje całe krótsze słowo poza najwyżej dwiema
 *  ostatnimi literami (końcówka) — „sala"/„sali", „brama"/„bramie", „Lipowa"/„Lipowej" — a „przystanku"/
 *  „przyszedł" już nie. Liczby muszą się zgadzać dokładnie. Reguła odmiany, nie lista słów. */
export function sameWordForm(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i >= 3 && i >= Math.min(a.length, b.length) - 2;
}

/** Czy tekst wymienia ulicę: jej słowa po kolei, w DOWOLNEJ odmianie („ul. Lipowa 8" w „przy Lipowej 8", „Plac
 *  Grunwaldzki" w „na placu Grunwaldzkim"), numer — dokładnie. */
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

/** Ten sam pobyt opisany inną nazwą miejsca („restauracja", nazwa lokalu, ulica): ta sama osoba,
 *  pobyt w obu faktach, miejsca o NIEZNANEJ relacji (żadne nie jest czyimś domem — dom to zawsze
 *  konkretne miejsce) i czas, który w większości się pokrywa. Jedna osoba nie przebywa w dwóch miejscach
 *  naraz, więc to jeden pobyt — jeden pasek na osi i jeden węzeł w grafie. */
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

/** Pobyt BEZ miejsca („siedzieliśmy razem od 21:00 do 23:00") w czasie, który ta sama osoba spędziła
 *  w znanym miejscu, to ten sam pobyt: odcinek bez miejsca leży w co najmniej 80% w odcinku pobytu
 *  z miejscem. Zwraca indeks takiego pobytu (największe pokrycie) albo -1. Miejsce bywa pominięte w zdaniu
 *  („siedzieliśmy razem"), a osoba nie przebywa w dwóch miejscach naraz — bez tej reguły jeden wieczór
 *  w restauracji rozpadał się na trzy paski, w tym dwa „Pobyt" bez miejsca. */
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

/** Teren (adres) każdego miejsca rejestru — z adresów w aktach. Czysta funkcja na danych akt: bez
 *  modelu i bez słów. Głos na teren miejsca daje:
 *  - adres wymieniony WPROST w nazwie miejsca albo w cytacie faktu o tym miejscu;
 *  - adres samego dowodu — ale tylko wtedy, gdy opis dowodu nie wymienia żadnego INNEGO adresu z akt.
 *    Przejazd „z ul. Lipowej 2 na ul. Długą 3" ma adres końca trasy, a to nie jest adres jego
 *    początku — inaczej mieszkanie dostałoby dwa adresy, straciło teren i „byłam w domu" wobec
 *    przejazdu w innym miejscu przestałoby być sprzecznością.
 *  Teren to adres z największą liczbą głosów; remis — brak terenu. Liczone od nowa przy każdym
 *  odczycie, więc zmiana reguły działa także dla faktów zapisanych wcześniej. */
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

/** Tekst do porównań kluczy i nazw: małe litery, bez znaków spoza liter i cyfr. */
export function normKey(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
    .trim();
}
