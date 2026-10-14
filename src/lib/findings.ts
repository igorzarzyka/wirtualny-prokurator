/** Ustalenia sprawy — JEDEN producent dla całego silnika.
 *
 *  Kłamstwa w raporcie, kolory dowodów w grafie, licznik sprzeczności na karcie osoby i rozbieżności
 *  między świadkami czytają z tej samej listy, wyprowadzonej deterministycznie z faktów (`facts.ts`)
 *  regułami relacji (`factRelations.ts`). Gdyby każde z tych miejsc liczyło po swojemu, graf mógłby
 *  pokazać dowód na zielono, a raport ten sam dowód jako obalający.
 *
 *  Ta sama lista faktów w dowolnej kolejności daje identyczny wynik. */

import type { CaseData, CrossWitnessContradiction, SuspectId, VerdictReasoning } from '../types';
import { cleanQuote } from './quoteClean';
import { inQuotes } from './quoteParts';
import { ANYONE, LOCATION_PREDICATES, isHomePlace, normKey, onAxis, placeRelation, sameObject, sameWordForm, spanOf, type CaseRegistry, type Fact, type Span, strictlyWithin } from './facts';
import { SAME_MOMENT_MIN, alignedTo, chargeRelevance, relate, touchesCrimeObject, type RelationContext } from './factRelations';
import { clockMentioned } from './polishClock';
import { sharedTokenCount } from './textLabels';
import { ACTION_KIND, factLabel } from './factLabel';
import { minutesToTime } from './timelineMerge';

export interface EngineLie {
  /** Kto wypowiedział obalone twierdzenie. */
  suspectId: SuspectId;
  claimId: string;
  /** Odpowiedź, w której padło obalone twierdzenie. */
  messageId: string;
  /** Odpowiedź, w której padła wersja przecząca (tylko przy sprzeczności z samym sobą). */
  basisMessageId?: string;
  /** Cytat obalonego FAKTU — tylko ta część wypowiedzi, której dotyczy sprzeczność. */
  statement: string;
  /** Dowód obalający; pusty przy sprzeczności z własną późniejszą wersją. */
  evidenceId: string;
  /** Cytat faktu, który przeczy (z opisu dowodu albo z późniejszej odpowiedzi). */
  basis: string;
  basisFactId: string;
  relevance: 'charge' | 'side';
  /** `evidence` — twierdzenie obalone dowodem (kłamstwo); `internal` — osoba najpierw przeczyła,
   *  potem twierdziła to samo (odwołana wersja — kłamstwo); `inconsistency` — dwie TWIERDZĄCE
   *  wersje tej samej osoby, które się wykluczają (sprzeczność do wyjaśnienia; nie wiadomo, która
   *  jest nieprawdziwa, więc to nie jest kłamstwo). */
  kind: 'evidence' | 'internal' | 'inconsistency';
  /** Wszystkie fakty składające się na tę sprzeczność po scaleniu powtórzeń (zeznania i akt). */
  factIds?: string[];
  /** Odpowiedzi, w których padły fakty tej sprzeczności. */
  messageIds?: string[];
  /** Inne wypowiedzi (albo fragmenty akt), które przeczą TEJ SAMEJ wersji — po scaleniu. */
  more?: string[];
  /** Godzina faktu, gdy cytat jej nie zawiera („Wyszłam bramą" → 22:10). Bez niej dwie wypowiedzi
   *  o różnych porach wyglądałyby jak dwie wersje jednej chwili. Pokazywana obok cytatu, nie w nim. */
  statementClock?: string;
  basisClock?: string;
}

export interface Confirmation {
  suspectId: SuspectId;
  evidenceId: string;
  claimId: string;
  evidenceFactId: string;
  /** Alibi: dowód potwierdza pobyt osoby GDZIE INDZIEJ niż miejsce zdarzenia, w oknie zgonu.
   *  Potwierdzenie pobytu na miejscu zdarzenia albo poza oknem zgonu alibi nie jest. */
  alibi: boolean;
}

export interface WitnessSupport {
  /** Osoba, której wersję potwierdzono. */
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
  /** Wszystkie fakty składające się na to przyznanie po scaleniu (ta sama czynność opisana kilka razy). */
  memberIds?: string[];
  /** Inne opisy TEGO SAMEGO przyznania (ten sam czyn opowiedziany jeszcze raz) — po scaleniu. */
  more?: string[];
}

/** Fakt z przyznania, który potwierdza niezależny dowód — godzina, miejsce, czynność albo kontakt opisane
 *  w przyznaniu zgadzają się z aktami. Przyznanie potwierdzone dowodami to najmocniejszy materiał sprawy. */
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
  /** Fakty z wersji, którą osoba odwołała albo którą obalił dowód — cała ta relacja z jednej
   *  odpowiedzi (np. „rozmowa z Henrykiem o 20:00" w odwołanym pobycie 20:00–20:45). */
  retracted?: string[];
  /** Fakty wersji, którą osoba porzuciła, przyznając się do czynu: jej wcześniejsze twierdzenia o INNYCH osobach
   *  (napastnik, którego „widziała", cudzy atak), których nic w materiale nie potwierdza. */
  withdrawn?: string[];
  /** Fakty z przyznania potwierdzone niezależnym dowodem. */
  corroborations?: Corroboration[];
}

export const EMPTY_FINDINGS: Findings = { lies: [], crossWitness: [], confirmations: [], witnessSupport: [], admissions: [] };

/** Rozbieżność wyprowadzona z faktów ma w id obie składowe: `xfact:<id A>|<id B>`. */
const CROSS_PREFIX = 'xfact:';

export function crossWitnessFactIds(c: CrossWitnessContradiction): string[] {
  if (c.factIds && c.factIds.length > 0) return c.factIds;
  return c.id.startsWith(CROSS_PREFIX) ? c.id.slice(CROSS_PREFIX.length).split('|') : [];
}

/** Jedna rozbieżność między dwiema osobami = jedna pozycja, choćby padła w kilku cytatach.
 *  Pary tych samych dwóch osób, połączone wspólnymi wypowiedziami, scalamy w jedną; parafrazy tej
 *  samej wypowiedzi (fakty, które się wzajemnie potwierdzają) nie są wypisywane osobno. */
function consolidateCross(list: CrossWitnessContradiction[], same: (a: string, b: string) => boolean): CrossWitnessContradiction[] {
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
      for (const [id, st] of [[a, c.statementA], [b, c.statementB]] as const) {
        if (!id || shown.has(id)) continue;
        // Parafraza już pokazanej wypowiedzi tej samej osoby — nie wypisujemy jej drugi raz.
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

/** Temat sporu: podpis faktu, a gdy go nie ma — predykat i podmiot. */
export function factTopic(f: Fact, caseData: CaseData): string {
  if (f.label?.trim()) return f.label.trim();
  return `${PREDICATE_TOPIC[f.predicate]} — ${nameOf(f.subject, caseData)}`;
}

/** Istotność kłamstwa obalonego dowodem: decyduje to, co USTALIŁ dowód (prawda), a nie to, co osoba
 *  twierdziła. „Byłem cały wieczór w mieszkaniu przy hali" wobec płatności w barze 600 m dalej
 *  to kłamstwo, które osobę z miejsca zdarzenia ODSUWA — sprawa uboczna, nie „istotne dla zarzutu".
 *  Fałszywy powrót do domu wobec nagrania z miejsca zdarzenia w oknie zgonu — istotne. Przemoc zawsze. */
function evidenceLieRelevance(claim: Fact, evidence: Fact, ctx: RelationContext): 'charge' | 'side' {
  if (claim.predicate === 'violence') return 'charge';
  return chargeRelevance(alignedTo(claim, evidence), ctx);
}

/** Godzina faktu do pokazania przy cytacie — tylko gdy cytat jej nie zawiera. Pobyt do końca badanego
 *  okresu to „od 20:45", a nie „20:45–00:59" (ostatnia minuta osi nie jest godziną z zeznania). */
function clockOf(f: Fact, ctx?: RelationContext): string | undefined {
  const t = f.time;
  if (!t || (t.from === undefined && t.to === undefined)) return undefined;
  const ends = [t.from, t.to].filter((m): m is number => m !== undefined);
  if (ends.every((m) => clockMentioned(m, f.quote))) return undefined;
  const toEnd = t.to !== undefined && (f.untilEnd || (!!ctx && onAxis(t.to, ctx.axis) >= ctx.axis.length - 1));
  if (t.from !== undefined && (t.to === undefined || toEnd)) return `od ${minutesToTime(t.from)}`;
  if (t.from !== undefined && t.to !== undefined && t.from !== t.to) return `${minutesToTime(t.from)}–${minutesToTime(t.to)}`;
  if (t.from === undefined && t.to !== undefined) return `do ${minutesToTime(t.to)}`;
  return minutesToTime((t.from ?? t.to)!);
}

function clocks(a: Fact, b: Fact, ctx?: RelationContext): { statementClock?: string; basisClock?: string } {
  const statementClock = clockOf(a, ctx);
  const basisClock = clockOf(b, ctx);
  return { ...(statementClock ? { statementClock } : {}), ...(basisClock ? { basisClock } : {}) };
}

/** Cytat z godziną faktu obok — „„Wyszłam bramą” (ok. 22:10)" — gdy cytat jej nie zawiera. Godzina
 *  stoi POZA cudzysłowem: w cudzysłowie są wyłącznie słowa, które padły. */
export function quotedWithClock(text: string, clock?: string): string {
  const q = `„${cleanQuote(text)}”`;
  if (!clock) return q;
  return /^(od|do) /.test(clock) || clock.includes('–') ? `${q} (${clock})` : `${q} (ok. ${clock})`;
}

/** Istotność sporu: istotny dla zarzutu jest spór, w którym KTÓRAKOLWIEK strona dotyczy czynu.
 *  Fałszywa godzina powrotu do domu jest kłamstwem o czynie, gdy dowód, który jej przeczy,
 *  umieszcza tę osobę na miejscu zdarzenia w oknie zgonu. */
function disputeRelevance(a: Fact, b: Fact, ctx: RelationContext): 'charge' | 'side' {
  return chargeRelevance(a, ctx) === 'charge' || chargeRelevance(b, ctx) === 'charge' ? 'charge' : 'side';
}

/** Przyznanie wynikające z JEDNEGO faktu — albo `null`.
 *
 *  Przyznanie to fakt TWIERDZĄCY, o SOBIE, który — gdyby był prawdą — jest częścią zarzucanego
 *  przestępstwa: przemoc wobec ofiary (czyn) albo fakt, któremu model nadał kategorię związku
 *  z przestępstwem (element: zabranie rzeczy ofiary, zacieranie śladów, pozbycie się narzędzia).
 *  Zwykła czynność („pomogłem coś przenieść") i sprawa prywatna („bałam się powiedzieć prawdę
 *  o romansie") mają kategorię „brak związku" i przyznaniem nie są — niezależnie od słów.
 *  Zaprzeczenie nigdy nie jest przyznaniem; Parser dodatkowo potwierdza każde przyznanie drugim,
 *  niezależnym odczytaniem zdania. */
export function admissionFromFact(f: Fact, ctx: RelationContext, actAdmitted = false): EngineAdmission | null {
  return isTestimony(f) ? admissionOf(f, ctx, actAdmitted) : null;
}

/** Czy fakt opisuje SAM atak na ofiarę: przemoc wobec ofiary albo CZYN (przemoc, czynność), któremu model nadał
 *  kategorię „act". Kategoria „act" przy wiedzy, relacji czy pobycie atakiem nie jest — inaczej zdanie o zamiarze
 *  („nie chciałem jej skrzywdzić") zapisane jako wiedza z tą kategorią stałoby się przyznaniem do czynu z cytatem
 *  o braku zamiaru, a sam brak zamiaru zniknąłby z okoliczności jako „powtórzony opis ataku". */
export function describesAttack(f: Fact): boolean {
  return (f.predicate === 'violence' && f.object === 'victim') || (f.crimeLink === 'act' && (f.predicate === 'violence' || f.predicate === 'action'));
}

/** `actAdmitted` — ta osoba przyznała się do samego ataku (w tej albo innej odpowiedzi). */
function admissionOf(f: Testimony, ctx: RelationContext, actAdmitted = false): EngineAdmission | null {
  if (f.polarity !== 'affirmed' || f.subject !== f.origin.speakerId) return null;
  const base = { suspectId: f.origin.speakerId, quote: f.quote, factId: f.id, messageId: f.origin.messageId };
  // Kategoria „act" przy czynie to z definicji sam atak na ofiarę — przyznanie DO CZYNU, nie do elementu.
  if (describesAttack(f)) {
    return { ...base, scope: 'act', label: fittingLabel(f) || 'Atak na ofiarę' };
  }
  if (elementOfAct(f, ctx, actAdmitted)) {
    return { ...base, scope: 'element', label: fittingLabel(f) || 'Element czynu' };
  }
  return null;
}

/** Podpis od modelu — tylko gdy dotyczy tego, co padło: ma wspólny rdzeń z cytatem. Model potrafił
 *  nazwać odepchnięcie „popychaczką", a wyjście kobiety „Wyszedł z domu"; taki podpis nie przechodzi. */
export function fittingLabel(f: Pick<Fact, 'label' | 'quote'>): string | undefined {
  const label = f.label?.trim();
  return label && sharedTokenCount(label, f.quote, 4) > 0 ? label : undefined;
}

/** Czy fakt jest elementem TEGO czynu (zabranie rzeczy ofiary, zacieranie śladów, ukrycie ciała,
 *  pozbycie się narzędzia) — reguła na kategoriach i czasie, bez słów:
 *  - elementem może być WYŁĄCZNIE zabranie albo ukrycie (zamknięte kategorie czynności). Próba ratowania,
 *    wezwanie pomocy czy zwykła czynność nie są elementem — choćby model nadał im kategorię „element";
 *  - czynność, która na pewno odbyła się PRZED oknem zgonu, na czymś, co nie jest narzędziem, nie jest
 *    elementem czynu: ofiara wtedy żyła;
 *  - zabranie — tylko rzeczy ofiary, narzędzia albo samej ofiary, w czasie zdarzenia albo po nim (albo
 *    z kategorią „element" od modelu, albo u osoby, która przyznała się do ataku). Czy przedmiot z akt jest
 *    rzeczą ofiary, mówi rejestr akt (`touchesCrimeObject`), a nie domysł modelu w jednej odpowiedzi;
 *  - ukrycie rzeczy ofiary, narzędzia albo ciała — zawsze; ukrycie czegokolwiek innego (wiadomości,
 *    ubranie, klamka) — u osoby, która przyznała się do ataku: w czasie zdarzenia albo po nim, albo
 *    z kategorią „element"; u pozostałych — tylko gdy WIADOMO, że zaszło w czasie zdarzenia albo po nim,
 *    i model nadał kategorię „element". Teczka schowana do szafy (bez osadzenia w czasie) przez
 *    osobę, która ataku nie przyznała, to inna sprawa, a nie zacieranie śladów tej śmierci. */
export function elementOfAct(f: Fact, ctx: RelationContext, actAdmitted = false): boolean {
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

/** Pobyt podany jednym końcem („od siedemnastej byłem w domu", „do 19:30 byłem w biurze") trwa do
 *  NAJBLIŻSZEJ podanej przez tę samą osobę chwili w INNYM miejscu (albo od niej). Bez tego otwarty
 *  koniec sięgał granicy osi i dwa zeznania o tym samym czasie w dwóch miejscach albo się nie
 *  spotykały, albo wszystko ze wszystkim się nakładało. Fakty wejściowe się nie zmieniają. */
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
    // Kolejność opowieści w TEJ SAMEJ odpowiedzi (pozycja cytatu).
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
    // „Posiedziałam w parku i wróciłam do domu": pobyt „do końca", po którym ta sama odpowiedź
    // przenosi osobę gdzie indziej (przyjście w inne miejsce albo wyjście z tego), do końca nie trwał.
    // Koniec to godzina tego ruchu, a gdy jej nie podano — koniec nieznany (dalej domyka go reguła niżej).
    if (untilEnd) {
      const moves = mine.filter(
        (g) =>
          sameAnswer(g, 'after') &&
          !!g.place &&
          ((g.predicate !== 'departure' && LOCATION_PREDICATES.has(g.predicate) && placeRelation(f.place, g.place, ctx.registry) !== 'same') ||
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
    // „Resztę wieczoru byłem u siebie" z godziną, której zdanie nie podaje (model wziął ją z wcześniejszego
    // zdania) — początek liczony jak przy pobycie bez godziny: od ostatniej chwili opowiedzianej wcześniej.
    const borrowedStart = untilEnd && !!f.timeBorrowed && from !== undefined;
    const reshaped = (time: { from?: number; to?: number }, flags: { derivedFrom?: boolean; derivedTo?: boolean }): T => {
      const { untilEnd: _dropped, time: _old, ...rest } = f;
      void _dropped;
      void _old;
      const hasTime = time.from !== undefined || time.to !== undefined;
      return { ...(rest as unknown as T), ...(hasTime ? { time } : {}), ...(untilEnd ? { untilEnd: true } : {}), ...flags };
    };
    // „Resztę wieczoru spędziłem u siebie" — koniec jest podany; późniejsza INNA odpowiedź
    // („byłem w galerii o 21:35") to zmiana wersji, a nie dalszy ciąg tej samej relacji.
    if (untilEnd && from !== undefined && !borrowedStart) return f;
    if (from !== undefined && to !== undefined && !borrowedStart) return changed ? reshaped({ from, to }, derivedTo ? { derivedTo: true } : {}) : f;
    if (from === undefined && to === undefined) return changed ? reshaped({}, {}) : f;
    // Granice z chwil tej osoby:
    // - w INNYM miejscu: położenie, ale też każda czynność z miejscem i godziną — była wtedy tam;
    // - WYJŚCIE z tego samego miejsca kończy pobyt, PRZYJŚCIE do niego go zaczyna (pobyt „od 18:30
    //   w pracy" kończy się o podanej godzinie wyjazdu, a nie dopiero w następnym miejscu).
    // Dom wobec miejsca nazwanego swobodnie („ławka w parku") to też INNE miejsce — przy domykaniu pobytu
    // powrót do domu kończy pobyt gdzie indziej (relacja „nie wiadomo" nie jest tu powodem, by pobyt trwał
    // do końca osi). Sprzeczności liczy się dalej ostrożnie, w `relate`.
    const different = (g: Fact) => {
      if (!g.place) return false;
      const relation = placeRelation(f.place, g.place, ctx.registry);
      return relation === 'different' || (relation === 'unknown' && isHomePlace(f.place, ctx.registry) !== isHomePlace(g.place, ctx.registry));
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
    // Pobyt „do końca wieczoru" bez początku zaczyna się po ostatniej chwili, którą ta sama odpowiedź
    // opowiedziała WCZEŚNIEJ („o dziewiątej zamknąłem sklep. Resztę wieczoru byłem u siebie") —
    // także gdy ta chwila nie ma miejsca: „resztę" liczy się od tego, co już opowiedziano. WYŁĄCZNIE z tej
    // odpowiedzi: chwila z późniejszej odpowiedzi („o 19:40 wyszedłem do sklepu") to inna wersja wieczoru —
    // gdyby przesuwała początek „reszty wieczoru", pierwsza wersja przestawałaby przeczyć dowodom.
    const end = to!;
    // Także czynność opisana „jak zawsze" — z konkretną godziną to wciąż chwila tego wieczoru, po której
    // zaczęła się „reszta wieczoru".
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
    // Wcześniej w tej odpowiedzi; fakt bez pozycji cytatu (zapis sprzed jej wprowadzenia) — cała odpowiedź.
    const earlierHere = (g: Fact) =>
      g.origin.kind === 'testimony' && g.origin.messageId === messageId && (f.pos === undefined || g.pos === undefined || g.pos < f.pos);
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

/** „Byliśmy tam sami", „nikogo poza nami nie było" wobec twierdzenia, że INNA osoba była w tym
 *  samym miejscu w tym samym czasie. Ofiara nie jest „kimś trzecim" — zaprzeczenie dotyczy innych. */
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

/** Czy obserwator był na miejscu, gdy zaszło to, czemu przeczy: jego okna obecności (`observedWindows`)
 *  nakładają się na czas faktu drugiej strony. Fakt bez czasu — wystarczy jakakolwiek obecność. */
function observedWhile(u: Testimony, other: Fact, claims: Testimony[], ctx: RelationContext): boolean {
  const windows = observedWindows(u, claims, ctx);
  const so = spanOf(other, ctx.axis, ctx.deathWindow);
  if (!so) return windows.length > 0;
  return windows.some((w) => so.lo <= w.hi && w.lo <= so.hi);
}

/** Kiedy świadek, który mówi o CUDZEJ obecności albo o tym, że czegoś nie widział / nie słyszał, sam był w tym
 *  miejscu w czasie, o którym mówi — odcinki osi (pusto: nie był). Z kierunkiem ruchu: przyjście o T to obecność OD T
 *  (do jego wyjścia), wyjście o T — obecność DO T, pobyt — w jego przedziale. */
export function observedWindows(u: Testimony, claims: Testimony[], ctx: RelationContext): Span[] {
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
      // Pobyt bez godziny w tej samej odpowiedzi („byłem tam i nikogo nie widziałem") — przez czas wypowiedzi.
      if (g.predicate === 'presence' && g.origin.messageId === u.origin.messageId && su) out.push({ lo: su.lo, hi: su.hi });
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
    // Samo zetknięcie końców to nie obecność: wyjazd dokładnie w chwili, od której świadek „nikogo
    // nie widział", znaczy, że go tam już nie było. Wyjątek — zaprzeczenie dotyczące jednej chwili
    // albo pobyt podany jako jedna chwila.
    if (lo === hi && su.lo !== su.hi && !(g.predicate === 'presence' && sg.lo === sg.hi)) continue;
    out.push({ lo, hi });
  }
  return out;
}

/** Pobyty i zaprzeczenia ruchu, którym odpowiedź nie dała godziny, choć z tej samej odpowiedzi wynika,
 *  OD KIEDY obowiązują — reguła na strukturze odpowiedzi, bez słów:
 *  - zaprzeczone przyjście w odpowiedzi, w której ta osoba podała wyjście z tego miejsca („wyjechałem
 *    o 20:30 i już tam nie wracałem") dotyczy czasu PO wyjeździe, a nie chwili wyjazdu —
 *    „nie wracałem" nie przeczy nagraniu wyjazdu o 20:30;
 *  - zaprzeczone wyjście albo pobyt bez godziny („do rana nie ruszałem się z domu") w odpowiedzi,
 *    w której ta osoba podała godzinę przyjścia, to pobyt od tej godziny (do końca okresu — przy
 *    zaprzeczonym wyjściu). Bez godziny taki pobyt niczemu by nie przeczył, a „byłam cały czas w domu"
 *    przechodziłoby obok przejazdu w zupełnie innym miejscu. */
export function anchorStays<T extends Fact>(claims: T[], ctx: RelationContext): T[] {
  const axisEnd = (ctx.axis.start + ctx.axis.length - 1) % 1440;
  const timeOf = (g: Fact) => g.time?.from ?? g.time?.to;
  return claims.map((f) => {
    if (f.origin.kind !== 'testimony' || f.habitual) return f;
    const messageId = f.origin.messageId;
    // „Tego dnia się z nią nie widziałem, rozmawialiśmy tylko przez telefon": zaprzeczony kontakt „w ogóle" obok
    // kontaktu z tą samą osobą na odległość (telefon, wiadomość) w tej samej odpowiedzi dotyczy SPOTKANIA. Jako
    // „żadnego kontaktu" przeczyłby własnemu telefonowi podanemu w innej odpowiedzi — fałszywa zmiana wersji.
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
          (g.channel === 'call' || g.channel === 'message')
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
    // Zaprzeczony powrót albo pobyt („już tam nie wróciłem", „potem mnie tam nie było") w odpowiedzi, w której ta
    // osoba podała wyjście z tego miejsca, dotyczy czasu PO wyjściu — także gdy model dał mu godzinę z innego
    // zdania (najczęściej właśnie godzinę wyjazdu). Pobyt zaprzeczony „o 20:30" przeczyłby wtedy własnemu
    // wyjazdowi o 20:30 — fałszywa zmiana wersji. Własny przedział zaprzeczenia zostaje.
    if ((f.predicate === 'arrival' || f.predicate === 'presence') && f.polarity === 'denied') {
      // Ostatnie wyjście z tego miejsca podane w tej odpowiedzi — „już nie wróciłem" mówi o czasie po nim.
      const sameAnswerExit = claims
        .filter((g) => sameAnswer(g) && g.predicate === 'departure')
        .map((g) => timeOf(g)!)
        .sort((x, y) => onAxis(y, ctx.axis) - onAxis(x, ctx.axis))[0];
      // Bez wyjścia w tej odpowiedzi: „na Lipowej tego wieczoru już nie byłem" po tym, jak osoba WCZEŚNIEJSZĄ
      // odpowiedzią podała wyjście stamtąd (i powrotu nie podała) — zaprzeczenie bez własnej godziny dotyczy czasu po
      // tamtym wyjściu; jako „w ogóle tam nie byłem" przeczyłoby jej własnej wizycie sprzed wyjścia. W drugą stronę
      // reguła nie działa: zaprzeczenie sprzed przyznania („w ogóle tam nie byłem", potem „byłem do 18:52") zostaje
      // zmianą wersji.
      const left = sameAnswerExit ?? (!f.time || f.timeBorrowed ? priorExit(f, claims, ctx) : undefined);
      if (left === undefined) return f;
      const start = f.time?.from;
      // Zaprzeczenie podane samym końcem („tego wieczoru już tam nie wróciłem" → do końca okresu) obowiązuje od
      // wyjścia do tego końca.
      const end = start === undefined ? f.time?.to : undefined;
      if (!f.timeBorrowed && start !== undefined && f.time?.to !== undefined && start !== f.time.to) return f;
      if (!f.timeBorrowed && start !== undefined && Math.abs(onAxis(start, ctx.axis) - onAxis(left, ctx.axis)) > SAME_MOMENT_MIN) return f;
      // Koniec sprzed wyjścia dotyczy czasu przed nim — takie zaprzeczenie zostaje bez zmian.
      if (!f.timeBorrowed && end !== undefined && onAxis(end, ctx.axis) <= onAxis(left, ctx.axis)) return f;
      const keepEnd = !f.timeBorrowed && end !== undefined;
      const { timeBorrowed: _borrowed, ...rest } = f;
      void _borrowed;
      return { ...(rest as unknown as T), time: { from: left, ...(keepEnd ? { to: end } : {}) }, relativeToAct: undefined };
    }
    const deniedDeparture = f.predicate === 'departure' && f.polarity === 'denied';
    // „O 18:52 wyszedłem… tego wieczoru już tam nie wracałem" zapisane jako zaprzeczone WYJŚCIE. Osoba opisała w tej
    // odpowiedzi WCZEŚNIEJ wyjście z tego miejsca i do niego nie wróciła, więc zaprzeczone wyjście nie znaczy, że tam
    // została — to zaprzeczony POWRÓT po tym wyjściu. Pobyt „bez wyjścia" z takiego zdania postawiłby osobę
    // w miejscu, które właśnie opuściła, i przeczyłby jej pobytowi tam, dokąd naprawdę pojechała.
    if (deniedDeparture && f.place && f.pos !== undefined && !(f.time && !f.timeBorrowed)) {
      const here = f.place;
      const atHere = (g: Fact) => !!g.place && placeRelation(g.place, here, ctx.registry) === 'same' && !strictlyWithin(g.place, here, ctx.registry);
      const exit = claims
        .filter((g) => sameAnswer(g) && g.predicate === 'departure' && atHere(g) && g.pos !== undefined && g.pos < f.pos!)
        .map((g) => timeOf(g)!)
        .sort((x, y) => onAxis(y, ctx.axis) - onAxis(x, ctx.axis))[0];
      const back =
        exit !== undefined &&
        claims.some((g) => sameAnswer(g) && g.predicate === 'arrival' && atHere(g) && onAxis(timeOf(g)!, ctx.axis) > onAxis(exit, ctx.axis));
      if (exit !== undefined && !back) {
        const { timeBorrowed: _borrowed, untilEnd: _until, relativeToAct: _relative, ...rest } = f;
        void _borrowed;
        void _until;
        void _relative;
        return { ...(rest as unknown as T), predicate: 'arrival', time: { from: exit } };
      }
    }
    const staysPut = deniedDeparture || (f.predicate === 'presence' && f.polarity === 'affirmed');
    // „O wpół do dwunastej zgasiłem światło. Do rana nie ruszałem się z domu" — model dał zaprzeczonemu wyjściu
    // godzinę z poprzedniego zdania (23:30). To nie chwila wyjścia: „nie ruszałem się" mówi o całym czasie od
    // przyjścia, więc taka godzina liczy się jak jej brak.
    const borrowedDenial = deniedDeparture && !!f.timeBorrowed;
    // „Nie oddaliłem się od stoiska do 22:05" — zaprzeczone wyjście z WŁASNĄ godziną końca: pobyt bez wyjścia
    // do tej godziny.
    const ownEnd = deniedDeparture && !f.timeBorrowed && f.time?.from === undefined ? f.time?.to : undefined;
    if (!staysPut || (f.time && !borrowedDenial && ownEnd === undefined) || f.relativeToAct) return f;
    // Początek pobytu „bez wyjścia" to PRZYJŚCIE do tego miejsca podane w tej odpowiedzi („wróciłem pięć po szóstej …
    // do rana nigdzie nie wychodziłem"); bez przyjścia — początek pobytu. Ostatnia chwila opowieści
    // („siedziałem przy biurku do 21:10") nie jest początkiem: pobyt „bez wyjścia" zaczynał się wtedy od niej i nie
    // obejmował wyjazdu sprzed tej chwili.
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
    const anchorAt = anchor ? startOf(anchor) ?? timeOf(anchor) : undefined;
    const since = anchorAt !== undefined && (ownEnd === undefined || onAxis(anchorAt, ctx.axis) < onAxis(ownEnd, ctx.axis)) ? anchorAt : undefined;
    const place = f.place ?? anchor?.place;
    if (deniedDeparture) {
      // „Nie wychodziłam" — pobyt z zaznaczeniem, że osoba stąd NIE wyszła (wyjście w środku mu przeczy). Godzina
      // pochodzi z przyjścia podanego w tej odpowiedzi, więc nie jest pożyczona. Koniec pobytu: własna godzina
      // („do 22:05"); inaczej najbliższe wyjście z tego miejsca podane w tej samej odpowiedzi (sprostowanie w tej
      // samej odpowiedzi nie jest drugą wersją); inaczej koniec pobytu, od którego liczy się początek, gdy odpowiedź
      // podała go godzinami („od 20:00 do 22:30 siedzieliśmy w sali… nikt nie wychodził" — zaprzeczenie dotyczy TEGO
      // pobytu). Dopiero bez żadnej z nich — do końca okresu.
      const after = (m: number) => since === undefined || onAxis(m, ctx.axis) > onAxis(since, ctx.axis);
      // Wyjście z POKOJU w tym miejscu („zszedłem z gabinetu na dół") nie jest wyjściem z domu — nie kończy pobytu.
      const exit = claims
        .filter(
          (g) =>
            sameAnswer(g) &&
            g.predicate === 'departure' &&
            (!place || !g.place || (placeRelation(g.place, place, ctx.registry) === 'same' && !strictlyWithin(g.place, place, ctx.registry)))
        )
        .map((g) => timeOf(g)!)
        .filter(after)
        .sort((x, y) => onAxis(x, ctx.axis) - onAxis(y, ctx.axis))[0];
      const span =
        anchor?.predicate === 'presence' && !anchor.untilEnd && !strictlyWithin(anchor.place, place, ctx.registry) ? anchor.time : undefined;
      const described = span?.from !== undefined && span.to !== undefined && span.from !== span.to && after(span.to) ? span.to : undefined;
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

/** Ta sama chwila dwóch faktów: dwa punkty w granicach tolerancji, punkt w przedziale (z tolerancją) albo dwa
 *  przedziały, które naprawdę na siebie zachodzą — samo zetknięcie końców to dwie kolejne chwile. */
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

/** Ostatnie wyjście osoby z miejsca zaprzeczenia, podane we WCZEŚNIEJSZYCH odpowiedziach — o ile po nim nie podała
 *  powrotu w to miejsce. */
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
  const back = claims.some((g) => here(g) && g.predicate === 'arrival' && onAxis(timeOf(g)!, ctx.axis) > onAxis(exit, ctx.axis));
  return back ? undefined : exit;
}

/** Czy nazwa przedmiotu (klucz rejestru albo nazwa swobodna) pada w cytacie — w dowolnej odmianie. */
function objectNamedInQuote(object: string | undefined, quote: string, registry: CaseRegistry): boolean {
  if (!object || object === ANYONE || object === 'victim' || /^S[1-4]$/.test(object)) return false;
  const name = object.startsWith('other:') ? object.slice(6) : registry.objects.find((o) => o.key === object)?.name ?? object.replace(/_/g, ' ');
  const head = normKey(name).split(' ').filter((w) => w.length >= 3);
  const said = normKey(quote).split(' ');
  return head.length > 0 && said.some((x) => sameWordForm(head[0], x));
}

/** Ten sam element czynu opowiedziany dwa razy: ta sama czynność (rodzaj) na tym samym przedmiocie, w tym samym
 *  fragmencie albo zdaniu odpowiedzi („wyłączyłem czujnik, wybiłem szybę"), albo przedmiot jednej wypowiedzi
 *  nazwany w drugiej („wrzuciłem worek z przewodem i rękawiczkami" wobec „ukryłem przewód"). */
function sameElement(prev: Fact, c: Fact, registry: CaseRegistry): boolean {
  if (prev.predicate !== c.predicate || prev.actionType !== c.actionType) return false;
  if (sameObject(prev.object, c.object, registry) || sameFragment(prev, c)) return true;
  if (prev.origin.kind === 'testimony' && c.origin.kind === 'testimony' && prev.origin.messageId === c.origin.messageId && sameSentence(prev, c)) return true;
  return objectNamedInQuote(prev.object, c.quote, registry) || objectNamedInQuote(c.object, prev.quote, registry);
}

/** Dwa fakty z tego samego zdania odpowiedzi. */
export function sameSentence(a: Fact, b: Fact): boolean {
  return a.sentenceAt !== undefined && a.sentenceAt === b.sentenceAt;
}

/** Dwa cytaty tej samej odpowiedzi, które zachodzą na siebie w jej tekście (pozycja i długość cytatu). */
function sameFragment(a: Fact, b: Fact): boolean {
  if (a.origin.kind !== 'testimony' || b.origin.kind !== 'testimony' || a.origin.messageId !== b.origin.messageId) return false;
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
  const evidence = input.evidenceFacts.filter((f) => f.origin.kind === 'evidence').slice().sort(byId);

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

  // 1. Zeznanie wobec dowodu.
  const contradictedBy = new Map<string, Set<string>>(); // osoba → dowody, które jej przeczą
  for (const c of claims) {
    for (const e of evidence) {
      if (relate(c, e, ctx) !== 'contradicts') continue;
      // Sprostowanie w tej samej odpowiedzi: osoba w tej samej wypowiedzi mówi to, co ustala dowód, i to
      // przeczy twierdzeniu („Rzeczywiście, dzwonił do mnie … dlatego powiedziałem, że rozmawialiśmy tylko
      // na zebraniu"). Twierdzenie to przytoczenie dawnej wersji, a nie nowe kłamstwo — kłamstwem jest ta
      // wersja tam, gdzie padła pierwotnie.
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
  // Potwierdzenie wersji dowodem — wyłącznie dla POBYTU osoby (gdzie była i kiedy). Zgodność
  // w sprawie drugorzędnej (np. że w ogóle się kontaktowali) nie jest „potwierdzeniem wersji" —
  // SMS, który zdemaskował ukrywaną relację, figurował w raporcie jako potwierdzenie.
  const scenes = ctx.registry.scenePlaces;
  // Każda para wypowiedź–dowód, która się potwierdza (przed wyborem jednej na dowód) — do alibi z ciągu pobytów.
  const supported: Array<{ claim: Testimony; evidenceId: string }> = [];
  for (const c of claims) {
    if (c.subject !== c.origin.speakerId || c.polarity !== 'affirmed' || !LOCATION_PREDICATES.has(c.predicate) || c.habitual) continue;
    for (const e of evidence) {
      if (relate(c, e, ctx) !== 'supports') continue;
      const evidenceId = evidenceIdOf(e);
      if (contradictedBy.get(c.origin.speakerId)?.has(evidenceId)) continue;
      supported.push({ claim: c, evidenceId });
      const known = confirmations.find((x) => x.suspectId === c.origin.speakerId && x.evidenceId === evidenceId);
      if (known?.alibi) continue;
      const span = spanOf(c, ctx.axis, ctx.deathWindow);
      const elsewhere = scenes.length > 0 && scenes.every((p) => placeRelation(c.place, p, ctx.registry) === 'different');
      // Potwierdzone dowodem WYJŚCIE z miejsca zdarzenia przed oknem zgonu też jest alibi (o ile nic
      // nie stawia tej osoby z powrotem na miejscu w oknie — wtedy ustala to kłamstwo o czyn niżej).
      const leftScene =
        c.predicate === 'departure' &&
        !!span &&
        !!ctx.deathWindow &&
        span.hi < ctx.deathWindow.lo &&
        scenes.some((p) => placeRelation(c.place, p, ctx.registry) === 'same');
      // Alibi to pobyt gdzie indziej przez CAŁE okno zgonu — pub do 21:44 przy oknie 21:30–22:30 to
      // tylko jego część. I nie ma alibi ten, kto sam mówi, że w oknie wrócił na miejsce zdarzenia.
      const w = ctx.deathWindow;
      const covers = !!span && !!w && span.lo <= w.lo + SAME_MOMENT_MIN && span.hi >= w.hi - SAME_MOMENT_MIN;
      const backAtScene =
        !!w &&
        claims.some((g) => {
          if (g.origin.speakerId !== c.origin.speakerId || g.subject !== c.subject || g.polarity !== 'affirmed') return false;
          if (!LOCATION_PREDICATES.has(g.predicate) || !scenes.some((p) => placeRelation(g.place, p, ctx.registry) === 'same')) return false;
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
      // Ten sam dowód potwierdza kilka wypowiedzi — liczy się ta, z której wynika alibi.
      if (known) {
        if (entry.alibi) Object.assign(known, entry);
        continue;
      }
      confirmations.push(entry);
    }
  }

  // Twierdzenia już obalone dowodem nie tworzą rozbieżności ani potwierdzeń z innymi świadkami — ich
  // fałsz jest ustalony, a zestawianie ich z cudzymi zeznaniami dawałoby rozbieżności bez treści
  // („przy bramie był dozorca" wobec obalonego „resztę wieczoru byłem u siebie").
  const refutedClaims = new Set(lies.filter((l) => l.kind === 'evidence').map((l) => l.claimId));
  // 2. Zeznanie wobec zeznania — ta sama osoba albo dwie różne.
  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i];
      const b = claims[j];
      const sameSpeaker = a.origin.speakerId === b.origin.speakerId;
      const refutedPair = !sameSpeaker && (refutedClaims.has(a.id) || refutedClaims.has(b.id));
      // „Byliśmy tam sami" wobec cudzej obecności w tym samym miejscu i czasie — tylko między RÓŻNYMI
      // osobami. Własne „nikogo" ma domyślne zastrzeżenie wobec osób, które ta sama osoba wymienia.
      const absence = sameSpeaker ? null : absenceConflict(a, b, ctx, claims) ? [a, b] : absenceConflict(b, a, ctx, claims) ? [b, a] : null;
      if (absence) {
        if (!refutedPair) pushCross(a, b, absence[1]);
        continue;
      }
      const rel = relate(a, b, ctx);
      if (rel === 'unrelated') continue;
      if (rel === 'contradicts' && movedBetween(a, b, [...claims, ...evidence], ctx)) continue;
      if (sameSpeaker) {
        // Sprzeczność w obrębie jednej odpowiedzi to autokorekta w toku mówienia, nie dwie wersje.
        if (rel !== 'contradicts' || a.origin.messageId === b.origin.messageId) continue;
        pushOwn(a, b, a.polarity !== b.polarity ? 'internal' : 'inconsistency');
        continue;
      }
      if (rel === 'contradicts') {
        // Zaprzeczenie dotyczące CUDZEJ osoby („nikt nie wychodził", „jej tam nie było") jest
        // rozbieżnością tylko wtedy, gdy mówiący sam był wtedy na miejscu.
        const denial = [a, b].find((f) => f.polarity === 'denied' && f.subject !== f.origin.speakerId);
        if (denial && !observedWhile(denial, denial === a ? b : a, claims, ctx)) continue;
        if (refutedPair) continue;
        pushCross(a, b, a);
        continue;
      }
      // Potwierdzenie POBYTU osoby przez innego świadka — tylko gdy jedno z nich mówi o sobie, oba
      // podają czas i to ta sama chwila. Bez czasu „widziałem go przy bramie" (o 20:30) „potwierdzało"
      // jego powrót o 21:40; obalone twierdzenie nie ma czego potwierdzać. Godzina pożyczona z innego zdania
      // nie jest chwilą tego faktu, a dwa pobyty, które się tylko stykają (19:00–19:10 i od 19:10), to dwie
      // kolejne chwile, nie ta sama — „w gabinecie do 19:10" nie potwierdza „w salonie od 19:10".
      if (!LOCATION_PREDICATES.has(a.predicate) || !LOCATION_PREDICATES.has(b.predicate) || refutedPair) continue;
      if (a.timeBorrowed || b.timeBorrowed) continue;
      const sa = spanOf(a, ctx.axis, ctx.deathWindow);
      const sb = spanOf(b, ctx.axis, ctx.deathWindow);
      if (!sa || !sb || !sameMoment(sa, sb)) continue;
      const owner = [a, b].find((f) => f.subject === f.origin.speakerId);
      if (!owner) continue;
      const other = owner === a ? b : a;
      if (witnessSupport.some((w) => w.suspectId === owner.origin.speakerId && w.confirmedBy === other.origin.speakerId && w.claimId === owner.id)) continue;
      witnessSupport.push({
        suspectId: owner.origin.speakerId,
        confirmedBy: other.origin.speakerId,
        claimId: owner.id,
        supportingId: other.id,
        // Podpis z pól faktu (pobyt, miejsce) — potwierdzone jest POŁOŻENIE osoby, a nie to, co model
        // napisał w podpisie jej wypowiedzi („zamykanie bramy" potwierdzone tym, że „dozorca tam był").
        // Gdy jedno miejsce leży w drugim, potwierdzone jest tylko to OGÓLNIEJSZE („salon" wobec „dom").
        label: factLabel(
          { ...owner, label: undefined, place: strictlyWithin(owner.place, other.place, ctx.registry) ? other.place : owner.place },
          ctx.registry,
          caseData
        ),
      });
    }
  }

  // 3. Przyznania — wyłącznie z faktów twierdzących o sobie, związanych z przestępstwem. Ten sam czyn
  // opowiedziany drugi raz („popchnąłem go", potem „popchnąłem go z całej siły na regał") to JEDNO
  // przyznanie — śmierć jest jedna, więc przyznania do czynu jednej osoby scalamy zawsze, a elementy —
  // gdy to ta sama czynność na tym samym przedmiocie.
  const factById = new Map(claims.map((c) => [c.id, c] as const));
  // Kto przyznał się do samego ataku — od tego zależy, czy ukrycie zwykłej rzeczy jest zacieraniem śladów.
  const actBy = new Set(claims.filter((c) => !c.habitual && admissionOf(c, ctx)?.scope === 'act').map((c) => c.origin.speakerId));
  // Odpowiedzi, w których osoba przyznała się do samego ataku — tam pada pełna, ostateczna wersja.
  const actAnswers = new Set(claims.filter((c) => !c.habitual && admissionOf(c, ctx)?.scope === 'act').map((c) => c.origin.messageId));
  for (const c of claims) {
    if (c.habitual) continue;
    const adm = admissionOf(c, ctx, actBy.has(c.origin.speakerId));
    if (!adm) continue;
    const dup = admissions.find((x) => {
      if (x.factId === adm.factId) return true;
      if (x.suspectId !== adm.suspectId || x.scope !== adm.scope) return false;
      if (x.scope === 'act' || x.quote === adm.quote) return true;
      const members = [x.factId, ...(x.memberIds ?? [])].map((id) => factById.get(id)).filter((g): g is Testimony => !!g);
      return members.some((prev) => sameElement(prev, c, ctx.registry));
    });
    if (dup) dup.memberIds = Array.from(new Set([...(dup.memberIds ?? []), c.id]));
    if (dup) {
      // Ten sam element opowiedziany najpierw w wersji obronnej („musiałem przypadkiem usunąć historię"), a potem
      // w odpowiedzi z przyznaniem do ataku („skasowałem historię") — cytatem głównym jest pełne przyznanie,
      // wcześniejsza wersja zostaje obok.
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

  // Alibi to potwierdzenie pobytu gdzie indziej w oknie zgonu. Gdy ta sama osoba ma kłamstwo
  // obalone dowodem, istotne dla zarzutu, alibi NIE jest potwierdzone — materiał się wyklucza.
  // Karta pisała wtedy „alibi potwierdzone" obok „kłamstwa: 1 (istotne dla zarzutu: 1)".
  const claimById = new Map(claims.map((c) => [c.id, c] as const));
  const same = (x: string, y: string) => {
    const a = claimById.get(x);
    const b = claimById.get(y);
    return !!a && !!b && a.origin.speakerId === b.origin.speakerId && relate(a, b, ctx) === 'supports';
  };
  // Potwierdzenia tej samej rzeczy (parafrazy: „wyjazd" i „wyjazd z parkingu") przez tę samą osobę — raz.
  const supports = witnessSupport.filter(
    (w, i) =>
      !witnessSupport
        .slice(0, i)
        .some((x) => x.suspectId === w.suspectId && x.confirmedBy === w.confirmedBy && (x.claimId === w.claimId || same(x.claimId, w.claimId)))
  );
  // Przyznanie do czynu odwołuje wcześniejszą wersję tej osoby: jej twierdzenia sprzed przyznania o INNYCH osobach
  // („widziałam, jak Nowak uciekał tylnym wyjściem" — o osobie, którą wskazała jako sprawcę) nie tworzą już
  // rozbieżności z tymi osobami.
  const confessedAt = new Map<string, number>();
  for (const a of admissions) {
    if (a.scope !== 'act') continue;
    const f = factById.get(a.factId);
    if (f?.origin.kind === 'testimony') confessedAt.set(a.suspectId, Math.min(confessedAt.get(a.suspectId) ?? Infinity, f.origin.seq));
  }
  const withdrawn = (id: string) => {
    const c = factById.get(id);
    return !!c && c.origin.kind === 'testimony' && c.subject !== c.origin.speakerId && c.origin.seq < (confessedAt.get(c.origin.speakerId) ?? -Infinity);
  };
  const standing = crossWitness.filter((c) => !crossWitnessFactIds(c).some(withdrawn));
  const story = withdrawnStory(claims, evidence, confessedAt, ctx);
  // Po przyznaniu się do czynu osoba odwołuje części swojej dawnej opowieści („nie było żadnego napastnika").
  // Zaprzeczenie w odpowiedzi z przyznaniem wcześniejszemu WŁASNEMU twierdzeniu to odwołanie tej opowieści, a nie
  // nowe kłamstwo do wykazania — kłamstwem jest cała dawna wersja, co ustala samo przyznanie. Odwołany fakt
  // znika z ustaleń; za kłamstwo uchodziłby inaczej także prawdziwy fragment, któremu model błędnie przypisał
  // zaprzeczenie. Odwrotny kierunek (najpierw przeczył, potem przyznał) zostaje zmianą wersji.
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
  const chargeLiars = new Set(merged.filter((l) => l.kind === 'evidence' && l.relevance === 'charge').map((l) => l.suspectId));
  const settled = alibiFromWhereabouts(confirmations, supported, claims, ctx).map((c) => (c.alibi && chargeLiars.has(c.suspectId) ? { ...c, alibi: false } : c));
  for (const a of admissions) {
    if (a.scope !== 'element') continue;
    const members = [a.factId, ...(a.memberIds ?? [])].map((id) => factById.get(id)).filter((g): g is Testimony => !!g);
    // Kilka opisów jednego elementu („wyłączyłem alarm, wybiłem okno") — podpis z rodzaju czynności i przedmiotów.
    if (members.length > 1 || a.label === 'Element czynu') a.label = elementLabel(members, ctx.registry, caseData) || a.label;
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

/** Alibi z ciągu potwierdzonych miejsc pobytu. Osoba, której dowód potwierdza WYJŚCIE z miejsca zdarzenia przed
 *  oknem zgonu i przyjście gdzie indziej (a potem pobyt tam), była przez cały ten czas poza miejscem zdarzenia —
 *  w drodze, a potem na miejscu. Samo wyjście albo sam pobyt od połowy okna alibi nie dają; razem, gdy pokrywają
 *  całe okno, tak. Alibi dostają wszystkie potwierdzenia, które się na to złożyły. */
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
  const elsewhere = (f: Fact) => !!f.place && scenes.every((p) => placeRelation(f.place, p, ctx.registry) === 'different');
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
    // Pokrycie okna sumą odcinków (z tolerancją chwili na stykach).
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
      if (g.origin.speakerId !== suspect || g.subject !== suspect || g.polarity !== 'affirmed' || !LOCATION_PREDICATES.has(g.predicate) || !atScene(g)) return false;
      const sg = spanOf(g, ctx.axis, ctx.deathWindow);
      // Wyjście z miejsca zdarzenia przed oknem to część alibi, nie powrót.
      return !!sg && sg.lo <= w.hi && w.lo <= sg.hi && !(g.predicate === 'departure' && sg.hi <= w.lo + SAME_MOMENT_MIN);
    });
    if (back) continue;
    for (const c of out) if (c.suspectId === suspect && used.has(c.evidenceId)) c.alibi = true;
  }
  return out;
}

/** Rodzaj czynności jako rzeczownik — podpis przyznania i wpisu osi („Zacieranie śladów — alarm, okno"). */
export const ACTION_NOUN = ACTION_KIND;

/** Nazwy przedmiotów faktów — bez powtórzeń, w kolejności opowieści. */
function objectNames(facts: Fact[], registry: CaseRegistry, caseData: CaseData): string[] {
  const out: string[] = [];
  for (const f of facts) {
    if (!f.object || f.object === ANYONE) continue;
    const name =
      f.object === 'victim'
        ? `ciało — ${nameOf('victim', caseData)}`
        : f.object.startsWith('other:')
          ? f.object.slice(6)
          : registry.objects.find((o) => o.key === f.object)?.name ?? nameOf(f.object, caseData);
    if (name && !out.some((x) => x === name || sameObject(`other:${x}`, `other:${name}`, registry))) out.push(name);
  }
  return out;
}

/** Podpis zgrupowanej czynności: rodzaj i przedmioty — „Zacieranie śladów — alarm, okno". */
export function elementLabel(facts: Fact[], registry: CaseRegistry, caseData: CaseData): string {
  const type = facts[0]?.actionType;
  if (!type || facts[0].predicate !== 'action') return '';
  const names = objectNames(facts, registry, caseData);
  return names.length > 0 ? `${ACTION_NOUN[type]} — ${names.slice(0, 4).join(', ')}` : ACTION_NOUN[type];
}

/** Dawna wersja osoby, która przyznała się do czynu: jej wcześniejsze twierdzenia o INNYCH osobach (kto ją
 *  zaatakował, kogo widziała, co zrobiła osoba trzecia), których nic w materiale nie potwierdza — ani dowód, ani
 *  inny świadek, ani ona sama po przyznaniu. Potwierdzone fragmenty (np. że ktoś naprawdę przyszedł o 18:30)
 *  zostają: przyznanie nie czyni nieprawdą wszystkiego, co osoba wcześniej powiedziała. */
function withdrawnStory(claims: Testimony[], evidence: Fact[], confessedAt: Map<string, number>, ctx: RelationContext): Set<string> {
  const out = new Set<string>();
  const isOther = (id: string | undefined, speaker: string) => !!id && id !== speaker && id !== 'victim' && id !== ANYONE && (/^S[1-4]$/.test(id) || id.startsWith('other:'));
  const near = (a: Fact, b: Fact) => {
    const sa = spanOf(a, ctx.axis, ctx.deathWindow);
    const sb = spanOf(b, ctx.axis, ctx.deathWindow);
    return !!sa && !!sb && Math.abs(sa.lo - sb.lo) <= SAME_MOMENT_MIN;
  };
  for (const c of claims) {
    const since = confessedAt.get(c.origin.speakerId);
    if (since === undefined || c.origin.seq >= since || c.habitual) continue;
    const speaker = c.origin.speakerId;
    const aboutOther = isOther(c.subject, speaker) || ((c.predicate === 'violence' || c.predicate === 'sighting') && isOther(c.object, speaker));
    if (!aboutOther) continue;
    const confirmed =
      evidence.some(
        (e) =>
          relate(c, e, ctx) === 'supports' ||
          // „Widziałem go, jak podchodził do drzwi" o 18:30 — dowód stawia tę osobę w tej chwili przy domu.
          (c.predicate === 'sighting' && e.subject === c.object && LOCATION_PREDICATES.has(e.predicate) && near(c, e))
      ) ||
      claims.some((g) => g !== c && (g.origin.speakerId !== speaker || g.origin.seq >= since) && relate(c, g, ctx) === 'supports');
    if (!confirmed) out.add(c.id);
  }
  return out;
}

/** Fakty z przyznania (odpowiedzi od pierwszego przyznania do czynu), które potwierdza niezależny dowód: ta sama
 *  chwila, miejsce, kontakt albo czynność — albo ślad osoby na przedmiocie, o którym mówi przyznanie. */
function corroborationsOf(claims: Testimony[], evidence: Fact[], confessedAt: Map<string, number>, ctx: RelationContext): Corroboration[] {
  const out: Corroboration[] = [];
  const handles = new Set<Fact['predicate']>(['action', 'possession']);
  for (const c of claims) {
    const since = confessedAt.get(c.origin.speakerId);
    if (since === undefined || c.origin.seq < since || c.habitual || c.polarity !== 'affirmed' || c.subject !== c.origin.speakerId) continue;
    for (const e of evidence) {
      if (out.some((x) => x.evidenceFactId === e.id)) continue;
      const handled =
        handles.has(c.predicate) &&
        handles.has(e.predicate) &&
        e.subject === c.subject &&
        sameObject(c.object, e.object, ctx.registry) &&
        placeRelation(c.place, e.place, ctx.registry) !== 'different';
      if (!handled && relate(c, e, ctx) !== 'supports') continue;
      out.push({ suspectId: c.origin.speakerId, evidenceId: evidenceIdOf(e), claimId: c.id, evidenceFactId: e.id });
    }
  }
  return out;
}

/** Fakty odwołanej (albo obalonej dowodem) wersji POBYTU: pobyt, którego osoba się wyparła albo któremu przeczy
 *  dowód, oraz wszystko, co ta sama osoba opowiedziała w TEJ SAMEJ odpowiedzi o tym miejscu i czasie. */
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
      if (c.id === root.id || c.origin.speakerId !== root.origin.speakerId || c.origin.messageId !== root.origin.messageId) continue;
      if (c.place && root.place && placeRelation(c.place, root.place, ctx.registry) === 'different') continue;
      const sc = spanOf(c, ctx.axis, ctx.deathWindow);
      const inside = !!span && !!sc && sc.lo >= span.lo - 10 && sc.hi <= span.hi + 10;
      if (inside || (!sc && !!c.place && placeRelation(c.place, root.place, ctx.registry) === 'same')) out.add(c.id);
    }
  }
  return Array.from(out).sort();
}

/** Dwa wejścia (albo dwa wyjścia) tej samej osoby o różnych godzinach to dwie WIZYTY, a nie dwie
 *  wersje, gdy pomiędzy nimi ta osoba mogła się ruszyć:
 *  - ruch przeciwny podany z godziną pomiędzy nimi (wyjście między wejściami);
 *  - ruch przeciwny w tym miejscu podany BEZ godziny („przyjechałam pod halę, kierownik mnie
 *    wpuścił") — nie da się go umieścić w czasie, a niepewność nie może dawać sprzeczności;
 *  - pobyt tej osoby gdzie indziej pomiędzy nimi (była w domu, więc musiała wrócić).
 *  Liczą się zeznania i fakty z akt (nagranie wejścia, przejazd) o tej osobie. */
function movedBetween(a: Testimony, b: Testimony, facts: Fact[], ctx: RelationContext): boolean {
  if (a.predicate !== b.predicate || (a.predicate !== 'arrival' && a.predicate !== 'departure')) return false;
  const sa = spanOf(a, ctx.axis, ctx.deathWindow);
  const sb = spanOf(b, ctx.axis, ctx.deathWindow);
  if (!sa || !sb) return false;
  const lo = Math.min(sa.lo, sb.lo);
  const hi = Math.max(sa.lo, sb.lo);
  const opposite = a.predicate === 'arrival' ? 'departure' : 'arrival';
  return facts.some((g) => {
    if (g === a || g === b || g.subject !== a.subject || g.polarity !== 'affirmed' || !LOCATION_PREDICATES.has(g.predicate)) return false;
    const sg = spanOf(g, ctx.axis, ctx.deathWindow);
    if (g.predicate === opposite) {
      if (!sg) return placeRelation(g.place, a.place, ctx.registry) !== 'different';
      return sg.lo > lo && sg.lo < hi;
    }
    if (!sg || placeRelation(g.place, a.place, ctx.registry) !== 'different') return false;
    return sg.hi > lo && sg.lo < hi;
  });
}

/** Jedna nieprawdziwa wersja to JEDNA sprzeczność — niezależnie od tego, z iloma zdaniami ją zestawiono.
 *  - Kłamstwo wobec dowodu: jeden wpis na twierdzenie (pozostałe podstawy — w `more`).
 *  - Twierdzenie obalone dowodem nie wraca jako „zmiana wersji" ani „niespójność" — jego fałsz już
 *    ustalono; niespójność, której stroną jest obalone twierdzenie, tłumaczy właśnie to kłamstwo.
 *  - Zmiany i niespójności wersji jednej osoby: jeden wpis na grupę powiązanych ze sobą zdań. */
export function consolidateLies(lies: EngineLie[], same: (a: string, b: string) => boolean = () => false): EngineLie[] {
  const evidence = new Map<string, EngineLie>();
  for (const l of lies.filter((x) => x.kind === 'evidence')) {
    // Ta sama nieprawdziwa wersja powtórzona w kolejnej odpowiedzi („nigdzie nie wychodziłem z domu", potem
    // „nigdzie nie wychodziłem") to jedno kłamstwo — liczone raz, z obiema wypowiedziami w jego faktach.
    const hit = evidence.get(l.claimId) ?? [...evidence.values()].find((e) => e.suspectId === l.suspectId && same(e.claimId, l.claimId));
    if (!hit) {
      evidence.set(l.claimId, { ...l, factIds: [l.claimId, l.basisFactId], messageIds: [l.messageId], more: [] });
      continue;
    }
    if (l.relevance === 'charge') hit.relevance = 'charge';
    if (!hit.factIds!.includes(l.claimId)) hit.factIds!.push(l.claimId);
    if (!hit.messageIds!.includes(l.messageId)) hit.messageIds!.push(l.messageId);
    if (!hit.factIds!.includes(l.basisFactId)) hit.factIds!.push(l.basisFactId);
    if (l.basis !== hit.basis && !hit.more!.includes(l.basis)) hit.more!.push(l.basis);
  }
  const refuted = new Set(lies.filter((x) => x.kind === 'evidence').map((x) => x.claimId));

  const own = lies.filter((x) => x.kind !== 'evidence' && !refuted.has(x.claimId) && !(x.kind === 'inconsistency' && refuted.has(x.basisFactId)));
  // Grupy powiązanych zdań jednej osoby (spójne składowe par sprzeczności).
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const l of own) parent.set(find(l.claimId), find(l.basisFactId));
  const groups = new Map<string, EngineLie[]>();
  for (const l of own) {
    const key = `${l.suspectId}|${find(l.claimId)}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const quoteOf = new Map<string, string>();
  const messageOf = new Map<string, string>();
  for (const l of own) {
    quoteOf.set(l.claimId, l.statement);
    quoteOf.set(l.basisFactId, l.basis);
    messageOf.set(l.claimId, l.messageId);
    if (l.basisMessageId) messageOf.set(l.basisFactId, l.basisMessageId);
  }
  const merged: EngineLie[] = [];
  for (const group of groups.values()) {
    // Odwołana wersja (zaprzeczenie → twierdzenie) ma pierwszeństwo przed niespójnością.
    const rep = group.find((l) => l.kind === 'internal') ?? group[0];
    const ids = Array.from(new Set(group.flatMap((l) => [l.claimId, l.basisFactId])));
    // Parafrazy tej samej wypowiedzi („wyszłam koło 20:10", „wyszłam o 20:10") to jedna wypowiedź.
    const listed: string[] = [rep.claimId, rep.basisFactId];
    const extra = ids.filter((id) => {
      if (listed.includes(id) || listed.some((l) => same(l, id))) return false;
      listed.push(id);
      return true;
    });
    merged.push({
      ...rep,
      relevance: group.some((l) => l.relevance === 'charge') ? 'charge' : rep.relevance,
      factIds: ids,
      messageIds: Array.from(new Set(ids.map((id) => messageOf.get(id)).filter((m): m is string => !!m))),
      more: Array.from(new Set(extra.map((id) => quoteOf.get(id) ?? ''))).filter((q) => q && q !== rep.statement && q !== rep.basis),
    });
  }
  return [...evidence.values(), ...merged];
}

/** Ustalenia, w których bierze udział którykolwiek ze wskazanych faktów — to, co odsłoniła
 *  właśnie udzielona odpowiedź. */
export function findingsInvolving(findings: Findings, factIds: Iterable<string>): Findings {
  const ids = new Set(factIds);
  return {
    lies: findings.lies.filter((l) => ids.has(l.claimId) || ids.has(l.basisFactId) || (l.factIds ?? []).some((id) => ids.has(id))),
    crossWitness: findings.crossWitness.filter((c) => crossWitnessFactIds(c).some((id) => ids.has(id))),
    confirmations: findings.confirmations.filter((c) => ids.has(c.claimId)),
    witnessSupport: findings.witnessSupport.filter((w) => ids.has(w.claimId) || ids.has(w.supportingId)),
    admissions: findings.admissions.filter((a) => ids.has(a.factId)),
  };
}

/** Nota o kłamstwie dla rozmowy i osi czasu — złożona z ustalenia, a nie z opisu modelu. */
export function describeLie(lie: EngineLie, caseData: CaseData): string {
  const who = nameOf(lie.suspectId, caseData);
  const said = quotedWithClock(lie.statement, lie.statementClock);
  const basis = quotedWithClock(lie.basis, lie.basisClock);
  const female = caseData.suspects.find((s) => s.id === lie.suspectId)?.gender === 'F';
  if (lie.kind === 'internal') return `${who} najpierw: ${said}, a później: ${basis}.`;
  if (lie.kind === 'inconsistency') return `${who} ${female ? 'podała' : 'podał'} dwie różne wersje: ${said} oraz ${basis}.`;
  const label = caseData.keyEvidence.find((e) => e.id === lie.evidenceId)?.label ?? lie.evidenceId;
  return `${who}: ${said}. Dowód ${inQuotes(label)} wskazuje: ${lie.basis}`;
}

/** Przyznania do werdyktu — wyłącznie ustalenia silnika (po scaleniu powtórzeń tego samego czynu).
 *  Lista zbierana w trakcie rozmowy zawierała każde przyznanie z każdej odpowiedzi osobno, więc ten sam
 *  czyn opowiedziany dwa razy stał w raporcie dwa razy, a reguły dodane później jej nie obejmowały. */
export function admissionsForVerdict(findings: Findings | undefined): Array<{ suspectId: SuspectId; quote: string; scope: 'act' | 'element' }> {
  return (findings?.admissions ?? []).map((a) => ({ suspectId: a.suspectId, quote: a.quote, scope: a.scope }));
}

/** Kłamstwa silnika w kształcie raportu. Jedyne źródło `detectedLies` — model niczego tu nie dodaje. */
export function toDetectedLies(findings: Findings | undefined, caseData: CaseData): VerdictReasoning['detectedLies'] {
  const out: VerdictReasoning['detectedLies'] = [];
  for (const l of (findings?.lies ?? []).filter((x) => x.kind !== 'inconsistency')) {
    const statement = cleanQuote(l.statement);
    if (out.some((x) => x.suspectId === l.suspectId && x.evidenceId === l.evidenceId && x.statement === statement)) continue;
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

/** Potwierdzenia wersji osoby przez innych świadków — pogrupowane po potwierdzanym fakcie. */
export function toWitnessSupport(findings: Findings | undefined, caseData: CaseData): VerdictReasoning['crossWitnessSupport'] {
  const out: VerdictReasoning['crossWitnessSupport'] = [];
  const byClaim = new Map<string, WitnessSupport[]>();
  for (const w of findings?.witnessSupport ?? []) byClaim.set(w.claimId, [...(byClaim.get(w.claimId) ?? []), w]);
  for (const list of byClaim.values()) {
    const owner = list[0].suspectId;
    const name = nameOf(owner, caseData);
    // Podpis faktu nie powtarza nazwiska właściciela („Jan Nowak — Jan Nowak przy bramie").
    const label = list[0].label.split(name).join(' ').replace(/^[\s—–,-]+|[\s—–,-]+$/g, '').replace(/\s{2,}/g, ' ') || 'pobyt';
    const fact = `${name} — ${label.charAt(0).toLocaleLowerCase('pl-PL')}${label.slice(1)}`;
    const confirmedBy = Array.from(new Set(list.map((w) => w.confirmedBy)));
    // Dwie wypowiedzi tej samej osoby o tym samym (ten sam podpis) to jedna pozycja w raporcie.
    const same = out.find((x) => x.about === owner && x.fact === fact);
    if (same) {
      same.confirmedBy = Array.from(new Set([...same.confirmedBy, ...confirmedBy]));
      continue;
    }
    out.push({ fact, confirmedBy, about: owner });
  }
  return out;
}
