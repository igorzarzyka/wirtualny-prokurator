/** Części faktyczne raportu składane z ustaleń silnika: ustalone fakty, tok rozumowania i opisy osób. */

import type { CaseData, SuspectId, VerdictReasoning } from '../types';
import { quotedWithClock } from './findings';
import { inQuotes } from './quoteParts';
import { crimeSceneEvidence } from './caseAccess';
import type { CaseRegistry, Fact } from './facts';
import { factLabel } from './factLabel';
import type { Findings } from './findings';
import { cleanQuote } from './quoteClean';
import { minutesToTime } from './timelineMerge';
import { mentionsPerson } from './personMentions';

type EstablishedFact = VerdictReasoning['establishedFacts'][number];
type Standing = VerdictReasoning['perSuspect'][number]['standing'];
type Admission = NonNullable<VerdictReasoning['admissions']>[number];

const FACT_LIMIT = 6;
const CHAIN_LIMIT = 10;

function endWithDot(text: string): string {
  const t = text.trim();
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function nameOf(id: string, caseData: CaseData): string {
  return caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
}

function isFemale(id: string, caseData: CaseData): boolean {
  return caseData.suspects.find((s) => s.id === id)?.gender === 'F';
}

function evidenceLabel(id: string, caseData: CaseData): string {
  return caseData.keyEvidence.find((e) => e.id === id)?.label ?? id;
}

/** Słowa pory dnia, które same nie opisują zdarzenia. */
const TIME_WORDS = new Set(['o', 'ok', 'około', 'koło', 'godz', 'godzina', 'godzinie', 'godziny', 'godzinę', 'wpół']);

/** Czy cytat mówi coś więcej niż samą godzinę. */
function saysMoreThanTime(text: string): boolean {
  return (text.toLowerCase().match(/[a-ząćęłńóśźż]+/g) ?? []).some((w) => !TIME_WORDS.has(w));
}

/** Ustalone fakty — cytaty z akt w kolejności znaczenia, każdy z dowodem źródłowym. */
export function establishedFactsFrom(
  findings: Findings | undefined,
  evidenceFacts: Fact[] = [],
  limit = FACT_LIMIT,
  /** Godzina początku osi (chronologia przez północ). */
  axisStartHour?: number,
  /** Dane sprawy — do dopisania, kogo dotyczy fakt. */
  caseData?: CaseData,
  /** Rejestr — nazwa zdarzenia, gdy cytat podaje samą godzinę. */
  registry?: CaseRegistry
): EstablishedFact[] {
  const byId = new Map(evidenceFacts.filter((f) => f.origin.kind === 'evidence').map((f) => [f.id, f]));
  const order: string[] = [];
  const push = (id: string) => {
    if (byId.has(id) && !order.includes(id)) order.push(id);
  };
  const lies = (findings?.lies ?? []).filter((l) => l.kind === 'evidence');
  for (const l of lies.filter((l) => l.relevance === 'charge')) push(l.basisFactId);
  for (const l of lies.filter((l) => l.relevance !== 'charge')) push(l.basisFactId);
  for (const c of findings?.confirmations ?? []) push(c.evidenceFactId);
  for (const f of byId.values()) if (/^S[1-4]$/.test(f.subject) || f.subject === 'victim') push(f.id);
  // Wybór według znaczenia, kolejność chronologiczna (bez godziny na końcu).
  const clock = (f: Fact) => f.time?.from ?? f.time?.to;
  const axisStart = (axisStartHour ?? 0) * 60;
  const onTimeline = (m: number) => (m - axisStart + 1440) % 1440;
  return order
    .slice(0, limit)
    .map((id) => byId.get(id)!)
    .sort((a, b) => {
      const ca = clock(a);
      const cb = clock(b);
      if (ca === undefined && cb === undefined) return 0;
      if (ca === undefined) return 1;
      if (cb === undefined) return -1;
      return onTimeline(ca) - onTimeline(cb);
    })
    .map((f) => {
      const evidenceId = f.origin.kind === 'evidence' ? f.origin.evidenceId : '';
      const quote = cleanQuote(f.quote);
      const said = saysMoreThanTime(quote) || !registry || !caseData ? quote : factLabel(f, registry, caseData);
      const text = withClock(capitalize(said), f);
      return { fact: endWithDot(withSubject(text, f, caseData)), sourceEvidenceIds: evidenceId ? [evidenceId] : [] };
    });
}

/** Osoba przed cytatem, gdy cytat jej nie wymienia. */
function withSubject(text: string, f: Fact, caseData: CaseData | undefined): string {
  if (!caseData || !f.subject || f.subject.startsWith('other:')) return text;
  const people = [...caseData.suspects, ...(caseData.victim ? [caseData.victim] : [])];
  const person = f.subject === 'victim' ? caseData.victim : caseData.suspects.find((s) => s.id === f.subject);
  if (!person?.fullName || mentionsPerson(text, person, people)) return text;
  return `${person.fullName} — ${text.charAt(0).toLocaleLowerCase('pl-PL')}${text.slice(1)}`;
}

/** Godzina przed cytatem, gdy cytat jej nie podaje. */
function withClock(text: string, f: Fact): string {
  const from = f.time?.from;
  const to = f.time?.to;
  if (from === undefined && to === undefined) return text;
  const span =
    from !== undefined && to !== undefined && from !== to
      ? `${minutesToTime(from)}–${minutesToTime(to)}`
      : minutesToTime((from ?? to)!);
  const clocks = span.split('–');
  if (clocks.every((c) => text.includes(c) || text.includes(c.replace(/^0/, '')))) return text;
  return `Godz. ${span}: ${text}`;
}

export interface ChainInput {
  findings: Findings | undefined;
  admissions: Admission[];
  accusedId: SuspectId | null;
  caseData: CaseData;
  /** Rejestr sprawy — nazwa miejsca zdarzenia. */
  registry?: CaseRegistry;
  /** Osoby, które złożyły wyjaśnienia. */
  interrogated?: SuspectId[];
  /** Jawne „wcześniej nie mówiłem prawdy”. */
  retractions?: Array<{ suspectId: string; quote: string }>;
}

/** Miejsce zdarzenia: nazwa z rejestru albo adres dowodu miejsca zdarzenia. */
export function scenePlaceName(caseData: CaseData, registry?: CaseRegistry): string {
  const names = (registry?.scenePlaces ?? [])
    .map((key) => registry?.places.find((p) => p.key === key)?.name)
    .filter((n): n is string => !!n);
  if (names.length > 0) return names.join(', ');
  return crimeSceneEvidence(caseData)?.location?.address?.trim() ?? '';
}

/** Tok rozumowania — każdy krok to jedno ustalenie z cytatem. */
export function logicalChainFrom({
  findings,
  admissions,
  accusedId,
  caseData,
  registry,
  interrogated = [],
  retractions = [],
}: ChainInput): string[] {
  const steps: string[] = [];
  const deathTime = caseData.victim?.deathTime?.trim();
  const scene = scenePlaceName(caseData, registry);
  if (deathTime) {
    steps.push(`Zgon: ${caseData.victim.fullName}, okno czasowe ${deathTime}${scene ? `, miejsce: ${scene}` : ''}.`);
  }

  const lies = findings?.lies ?? [];
  // Łańcuch dotyczy tylko wskazanej osoby. Bez wskazania obejmuje każdego z ustaleniami przeciwko sobie.
  const liars = Array.from(
    new Set([...lies.map((l) => l.suspectId), ...retractions.map((r) => r.suspectId as SuspectId)])
  );
  const focus = accusedId ? [accusedId] : liars;
  const mentioned = new Set<string>();
  let accusedMaterial = 0;
  for (const who of focus) {
    const f = isFemale(who, caseData);
    const before = steps.length;
    for (const a of admissions.filter((x) => x.suspectId === who).slice(0, 1)) {
      steps.push(
        `${nameOf(who, caseData)} ${f ? 'przyznała' : 'przyznał'} się ${a.scope === 'element' ? 'do elementu czynu' : 'do czynu'}: „${a.statement}".`
      );
      // Przyznanie potwierdzone niezależnymi dowodami.
      const confirming = Array.from(
        new Set((findings?.corroborations ?? []).filter((c) => c.suspectId === who).map((c) => c.evidenceId))
      );
      if (confirming.length > 0) {
        steps.push(
          `Przyznanie potwierdzają dowody: ${confirming.map((id) => inQuotes(evidenceLabel(id, caseData))).join(', ')}.`
        );
      }
    }
    const own = lies.filter((l) => l.suspectId === who);
    const ordered = [...own.filter((l) => l.relevance === 'charge'), ...own.filter((l) => l.relevance !== 'charge')];
    for (const l of ordered.slice(0, 2)) {
      steps.push(
        l.kind === 'evidence'
          ? `${nameOf(who, caseData)}: ${quotedWithClock(l.statement, l.statementClock)} — wbrew dowodowi ${inQuotes(evidenceLabel(l.evidenceId, caseData))}.`
          : l.kind === 'internal'
            ? `${nameOf(who, caseData)} ${f ? 'zmieniła' : 'zmienił'} wersję: ${quotedWithClock(l.statement, l.statementClock)} → ${quotedWithClock(l.basis, l.basisClock)}.`
            : `${nameOf(who, caseData)} ${f ? 'podała' : 'podał'} dwie wykluczające się wersje: ${quotedWithClock(l.statement, l.statementClock)} oraz ${quotedWithClock(l.basis, l.basisClock)}.`
      );
    }
    for (const r of retractions.filter((x) => x.suspectId === who).slice(0, 1)) {
      steps.push(
        `${nameOf(who, caseData)} ${f ? 'sama przyznała' : 'sam przyznał'}, że wcześniej nie ${f ? 'mówiła' : 'mówił'} prawdy: „${cleanQuote(r.quote)}".`
      );
    }
    if (steps.length > before) mentioned.add(who);
    if (who === accusedId) accusedMaterial = steps.length - before;
  }

  const confirmedOthers = accusedId ? [] : (findings?.confirmations ?? []).filter((c) => !mentioned.has(c.suspectId));
  for (const c of confirmedOthers) {
    if (mentioned.has(c.suspectId)) continue;
    mentioned.add(c.suspectId);
    steps.push(
      c.alibi
        ? `${nameOf(c.suspectId, caseData)}: alibi potwierdza dowód ${inQuotes(evidenceLabel(c.evidenceId, caseData))}.`
        : `${nameOf(c.suspectId, caseData)}: wersję potwierdza dowód ${inQuotes(evidenceLabel(c.evidenceId, caseData))}.`
    );
  }
  for (const w of accusedId ? [] : (findings?.witnessSupport ?? [])) {
    if (mentioned.has(w.suspectId)) continue;
    mentioned.add(w.suspectId);
    steps.push(`${nameOf(w.suspectId, caseData)}: wersję potwierdza zeznanie — ${nameOf(w.confirmedBy, caseData)}.`);
  }

  const cross = (findings?.crossWitness ?? []).find(
    (c) => !accusedId || c.statementA.suspectId === accusedId || c.statementB.suspectId === accusedId
  );
  if (cross) {
    steps.push(
      `Rozbieżność: ${nameOf(cross.statementA.suspectId, caseData)} ${quotedWithClock(cross.statementA.text, cross.statementA.time)} wobec ${nameOf(
        cross.statementB.suspectId,
        caseData
      )} ${quotedWithClock(cross.statementB.text, cross.statementB.time)}.`
    );
  }

  // Każda przesłuchana osoba ma swój krok.
  for (const who of accusedId ? [] : interrogated) {
    if (mentioned.has(who)) continue;
    mentioned.add(who);
    steps.push(`${nameOf(who, caseData)}: w protokole brak ustaleń obciążających i potwierdzających.`);
  }
  if (accusedId && accusedMaterial === 0) {
    steps.push(
      `${nameOf(accusedId, caseData)}: w protokole brak przyznania, twierdzeń obalonych dowodem i sprzeczności.`
    );
  }

  // Wskazanie bez żadnego ustalenia jest nazwane oceną bez podstawy w protokole.
  const conclusion = accusedId
    ? accusedMaterial > 0
      ? `Wniosek: ustalenia powyżej wskazują osobę — ${nameOf(accusedId, caseData)}.`
      : `Wniosek: wskazano osobę — ${nameOf(accusedId, caseData)} — bez ustalenia w protokole, które by to wskazanie uzasadniało.`
    : 'Wniosek: materiał nie wskazuje jednoznacznie sprawcy.';
  return [...steps.slice(0, CHAIN_LIMIT - 1), conclusion];
}

/** Opis osoby z jej materiału. */
export function summaryFor(
  suspectId: SuspectId,
  standing: Standing,
  findings: Findings | undefined,
  admissions: Admission[],
  caseData: CaseData,
  retractions: Array<{ suspectId: string; quote: string }> = []
): string {
  const lies = (findings?.lies ?? []).filter((l) => l.suspectId === suspectId);
  const chargeLies = lies.filter((l) => l.kind === 'evidence' && l.relevance === 'charge').length;
  const sideLies = lies.filter((l) => l.kind === 'evidence' && l.relevance !== 'charge').length;
  const changes = lies.filter((l) => l.kind !== 'evidence').length;
  const cross = (findings?.crossWitness ?? []).filter(
    (c) => c.statementA.suspectId === suspectId || c.statementB.suspectId === suspectId
  ).length;
  const own = admissions.filter((a) => a.suspectId === suspectId);
  const own_confirmations = (findings?.confirmations ?? []).filter((c) => c.suspectId === suspectId);
  const alibiBy = Array.from(
    new Set(own_confirmations.filter((c) => c.alibi).map((c) => `${inQuotes(evidenceLabel(c.evidenceId, caseData))}`))
  );
  const confirmedBy = Array.from(
    new Set(own_confirmations.filter((c) => !c.alibi).map((c) => `${inQuotes(evidenceLabel(c.evidenceId, caseData))}`))
  );
  const witnesses = Array.from(
    new Set(
      (findings?.witnessSupport ?? [])
        .filter((w) => w.suspectId === suspectId)
        .map((w) => nameOf(w.confirmedBy, caseData))
    )
  );

  const against: string[] = [];
  if (own.length > 0)
    against.push(`przyznanie się ${own.some((a) => a.scope !== 'element') ? 'do czynu' : 'do elementu czynu'}`);
  if (chargeLies > 0) against.push(`kłamstwa dotyczące czynu: ${chargeLies}`);
  if (sideLies > 0) against.push(`kłamstwa w sprawach ubocznych: ${sideLies}`);
  if (changes > 0) against.push(`zmiany wersji: ${changes}`);
  if (retractions.some((r) => r.suspectId === suspectId)) {
    against.push(`przyznanie, że wcześniej nie ${isFemale(suspectId, caseData) ? 'mówiła' : 'mówił'} prawdy`);
  }
  if (cross > 0) against.push(`rozbieżności z innymi świadkami: ${cross}`);
  const support: string[] = [];
  if (alibiBy.length > 0) support.push(`alibi — dowód ${alibiBy.join(', ')}`);
  if (confirmedBy.length > 0) support.push(`dowód ${confirmedBy.join(', ')}`);
  if (witnesses.length > 0) support.push(`zeznanie: ${witnesses.join(', ')}`);

  if (standing === 'accused') {
    return against.length > 0
      ? `Wskazanie — ${against.join('; ')}.`
      : 'Wskazanie bez ustalonego materiału obciążającego: brak przyznania, kłamstwa obalonego dowodem, zmiany wersji i rozbieżności z innymi świadkami.';
  }
  if (standing === 'cleared') {
    const base = support.length > 0 ? `Wersję potwierdza ${support.join('; ')}` : 'Brak materiału obciążającego';
    return `${base}${against.length > 0 ? `; ${against.join('; ')}` : ''}.`;
  }
  return against.length > 0 || support.length > 0
    ? `Materiał niejednoznaczny: ${[...against, ...support.map((s) => `potwierdza ${s}`)].join('; ')}.`
    : 'Brak rozstrzygającego materiału.';
}

export interface MaterialInput {
  suspectId: SuspectId;
  findings: Findings | undefined;
  admissions: Admission[];
  /** Jawne „wcześniej nie mówiłem prawdy” tej osoby. */
  retractions?: Array<{ suspectId: string; quote: string }>;
  caseData: CaseData;
}

/** Materiał obciążający osobę — zdania z cytatami, każde z jednego ustalenia. */
export function materialAgainst({ suspectId, findings, admissions, retractions, caseData }: MaterialInput): string[] {
  const name = nameOf(suspectId, caseData);
  const f = isFemale(suspectId, caseData);
  const out: string[] = [];
  const own = admissions.filter((a) => a.suspectId === suspectId);
  const act = own.find((a) => a.scope !== 'element');
  const element = own.find((a) => a.scope === 'element');
  if (act) out.push(`${name} ${f ? 'przyznała' : 'przyznał'} się do czynu: „${cleanQuote(act.statement)}".`);
  if (element)
    out.push(`${name} ${f ? 'przyznała' : 'przyznał'} się do elementu czynu: „${cleanQuote(element.statement)}".`);
  const lies = (findings?.lies ?? []).filter((l) => l.suspectId === suspectId);
  const evidenceLies = [
    ...lies.filter((l) => l.kind === 'evidence' && l.relevance === 'charge'),
    ...lies.filter((l) => l.kind === 'evidence' && l.relevance !== 'charge'),
  ];
  for (const l of evidenceLies.slice(0, 3)) {
    out.push(
      `Twierdzeniu ${quotedWithClock(l.statement, l.statementClock)} przeczy dowód ${inQuotes(evidenceLabel(l.evidenceId, caseData))}${l.relevance === 'charge' ? ' (dotyczy czynu)' : ''}.`
    );
  }
  for (const l of lies.filter((x) => x.kind === 'internal').slice(0, 2)) {
    out.push(
      `Zmiana wersji: ${quotedWithClock(l.statement, l.statementClock)} → ${quotedWithClock(l.basis, l.basisClock)}.`
    );
  }
  for (const l of lies.filter((x) => x.kind === 'inconsistency').slice(0, 2)) {
    out.push(
      `Dwie wykluczające się wersje: ${quotedWithClock(l.statement, l.statementClock)} oraz ${quotedWithClock(l.basis, l.basisClock)}.`
    );
  }
  for (const r of (retractions ?? []).filter((x) => x.suspectId === suspectId).slice(0, 1)) {
    out.push(
      `${name} ${f ? 'sama przyznała' : 'sam przyznał'}, że wcześniej nie ${f ? 'mówiła' : 'mówił'} prawdy: „${cleanQuote(r.quote)}".`
    );
  }
  // Do podstawy wskazania trafiają tylko rozbieżności dotyczące czynu.
  for (const c of (findings?.crossWitness ?? [])
    .filter(
      (x) => (x.statementA.suspectId === suspectId || x.statementB.suspectId === suspectId) && x.severity === 'high'
    )
    .slice(0, 2)) {
    const mine = c.statementA.suspectId === suspectId ? c.statementA : c.statementB;
    const other = c.statementA.suspectId === suspectId ? c.statementB : c.statementA;
    out.push(
      `Rozbieżność z zeznaniem: ${nameOf(other.suspectId, caseData)} — „${cleanQuote(mine.text)}" wobec „${cleanQuote(other.text)}".`
    );
  }
  return out;
}
