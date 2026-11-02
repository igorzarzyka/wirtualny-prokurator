/**
 * Ocena każdej przesłuchiwanej osoby osobno: materiał, który jej dotyczy, i stanowisko prokuratora. Bez
 * wskazanego sprawcy każda osoba dostaje stanowisko z własnego materiału. Dowód przypisujemy najpierw osobie,
 * której go przedstawiono, a dopiero potem według danych sprawy. Fakty oczyszczające nie liczą się do
 * sprzeczności.
 */

import type {
  CaseData,
  CharacterBrief,
  CrossWitnessContradiction,
  Message,
  TestimonyNode,
  VerdictReasoning,
} from '../types';
import { countAnswersFrom, countProsecutorQuestionsTo } from '../agents/pipeline';
import { inQuotes } from './quoteParts';
import { quotedWithClock, toDetectedLies, toWitnessSupport, type EngineLie, type Findings } from './findings';
import { contradictionLabel } from './contradictionLabel';
import { cleanQuote } from './quoteClean';
import { CHARGE_UNSETTLED, namesLegalArticle } from './chargeText';
import { countLabel } from './plural';
import { genitiveOf } from './polishNames';
import { sameQuote, sharedTokenCount } from './textLabels';

/**
 * Stanowisko wobec osoby. `not_interrogated` i `not_assessed` wynikają z protokołu i ze stanu analizy, a nie z
 * werdyktu modelu.
 */
export type Standing = 'accused' | 'cleared' | 'unresolved' | 'not_interrogated' | 'not_assessed';

export interface SuspectAssessment {
  suspectId: string;
  standing: Standing;
  summary: string;
  questionsAsked: number;
  answersGiven: number;
  confrontedEvidence: Array<{ id: string; label: string }>;
  unconfrontedEvidence: Array<{ id: string; label: string }>;
  contradictionCount: number;
  liesAgainst: VerdictReasoning['detectedLies'];
  /** Kłamstwa obalone dowodem (część `liesAgainst`). */
  evidenceLies?: number;
  confirmedFacts: VerdictReasoning['crossWitnessSupport'];
  crossWitnessConflicts: CrossWitnessContradiction[];
  /** Kłamstwa obalone dowodem, istotne dla zarzutu (część `evidenceLies`). */
  chargeLies: number;
  /** Odpowiedzi wymijające na pytania o konkret. */
  evasiveAnswers: number;
  /** Cytaty przyznań; przyznanie do czynu pierwsze. */
  admissions: string[];
  /** Czy jest przyznanie do samego czynu. */
  actAdmitted: boolean;
  /** Fakty oczyszczające (potwierdzone alibi, dowód na korzyść). */
  exculpatory: Array<{ id: string; label: string }>;
  /** Dowody potwierdzające alibi (część `exculpatory`). */
  alibi?: Array<{ id: string; label: string }>;
  /** Sprzeczności osoby: co powiedziała i co temu przeczy. */
  contradictions: ContradictionDetail[];
}

/** Sprzeczność w zeznaniach jednej osoby: co powiedziano i co temu przeczy. */
export interface ContradictionDetail {
  /** Czego dotyczy — etykieta węzła. */
  label: string;
  /** Słowa osoby, jeśli węzeł je ma. */
  said?: string;
  /** Co przeczy tej wersji: dowód albo nota z przesłuchania. */
  basis?: string;
  /** Pozostałe wypowiedzi tej sprzeczności. */
  more?: string[];
}

export interface ContradictionTally {
  /** Własne sprzeczności osoby: kłamstwa wobec dowodów, zmiany i niespójności wersji. */
  perSuspect: Record<string, number>;
  /** Suma kart — nagłówek „N sprzeczności”. */
  total: number;
  /** Rozbieżności z innymi świadkami, w których osoba jest stroną. */
  crossPerSuspect: Record<string, number>;
  /** Rozbieżności między świadkami — każda raz na sprawę. */
  crossTotal: number;
}

/**
 * Liczniki z jednej listy (`caseContradictions`). Nagłówek to suma kart; rozbieżność dwóch świadków liczy się w
 * nagłówku raz.
 */
export function contradictionTally(list: CaseContradiction[], suspectIds: string[]): ContradictionTally {
  const perSuspect: Record<string, number> = Object.fromEntries(suspectIds.map((id) => [id, 0]));
  const crossPerSuspect: Record<string, number> = Object.fromEntries(suspectIds.map((id) => [id, 0]));
  let crossTotal = 0;
  for (const c of list) {
    if (c.kind === 'cross') {
      crossTotal++;
      for (const id of new Set(c.suspectIds)) if (id in crossPerSuspect) crossPerSuspect[id]++;
      continue;
    }
    for (const id of new Set(c.suspectIds)) if (id in perSuspect) perSuspect[id]++;
  }
  return { perSuspect, total: Object.values(perSuspect).reduce((a, b) => a + b, 0), crossPerSuspect, crossTotal };
}

export function contradictionDetails(
  nodes: TestimonyNode[],
  messages: Message[],
  caseData: CaseData,
  suspectId: string
): ContradictionDetail[] {
  const evidence = caseData?.keyEvidence ?? [];
  const notes = (messages ?? []).filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !!m.contradictionNote
  );
  return contradictionsFor(nodes, suspectId).map((n) => {
    const fromCase = evidence.find((e) => e.id === n.id);
    // Notę z przesłuchania dopasowujemy po jednym wspólnym rdzeniu, a gdy się nie uda — bierzemy ostatnią notę
    // tej osoby.
    const matched = notes.find((m) => sharedTokenCount(m.contradictionNote ?? '', n.label, 4) >= 1);
    const note = (matched ?? notes[notes.length - 1])?.contradictionNote;
    const basis = fromCase
      ? `Dowód ${inQuotes(fromCase.label)} przeczy tej wersji.`
      : note ??
        ((n.refutesClaimOf ?? []).includes(suspectId)
          ? 'Twierdzenie obalone materiałem sprawy.'
          : 'Wersja niezgodna z pozostałym materiałem.');
    return { label: n.label, ...(n.quote ? { said: n.quote } : {}), basis };
  });
}

/** Węzły oczyszczające osobę: przypisane po `outcomeBy`, a gdy go brak — po podmiocie faktu. */
export function exculpatoryFor(nodes: TestimonyNode[], suspectId: string): TestimonyNode[] {
  return (nodes ?? []).filter(
    (n) =>
      n.polarity === 'exculpatory' &&
      !n.admission &&
      // Dowód, który obalił twierdzenie osoby, nie jest na jej karcie oczyszczający.
      !(n.refutesClaimOf ?? []).includes(suspectId) &&
      (n.outcomeBy && n.outcomeBy.length > 0 ? n.outcomeBy : n.suspects ?? []).includes(suspectId)
  );
}

/** Przyznania osoby z werdyktu i z węzłów przyznania. Wersja ucięta i pełna liczą się raz; czyn stoi pierwszy. */
function admissionsFor(
  suspectId: string,
  nodes: TestimonyNode[],
  reasoning: VerdictReasoning | null
): { quotes: string[]; actAdmitted: boolean } {
  const found: Array<{ quote: string; act: boolean }> = [];
  const push = (quote: string | undefined, act: boolean) => {
    const q = (quote ?? '').trim();
    if (!q) return;
    const i = found.findIndex((x) => sameQuote(x.quote, q));
    if (i >= 0) {
      if (q.length > found[i].quote.length) found[i].quote = q;
      found[i].act = found[i].act || act;
      return;
    }
    found.push({ quote: q, act });
  };
  for (const a of reasoning?.admissions ?? []) if (a.suspectId === suspectId) push(a.statement, a.scope !== 'element');
  for (const n of nodes ?? []) if (n.admission && (n.saidBy ?? []).includes(suspectId)) push(n.quote, n.admissionScope !== 'element');
  found.sort((a, b) => Number(b.act) - Number(a.act));
  return { quotes: found.map((x) => x.quote), actAdmitted: found.some((x) => x.act) };
}

/** Węzły obciążające: sporne i nieoczyszczające. Wspólne dla nagłówka, kart i protokołu. */
export function incriminatingContradictions(nodes: TestimonyNode[]): TestimonyNode[] {
  return (nodes ?? []).filter((n) => n.status === 'contradiction' && n.polarity !== 'exculpatory');
}

/** Sprzeczności osoby: po `outcomeBy`, a gdy go brak — po podmiocie faktu. */
export function contradictionsFor(nodes: TestimonyNode[], suspectId: string): TestimonyNode[] {
  return incriminatingContradictions(nodes).filter((n) =>
    (n.outcomeBy && n.outcomeBy.length > 0 ? n.outcomeBy : n.suspects ?? []).includes(suspectId)
  );
}

/** Jedna sprzeczność sprawy — wpis w sekcji „Wykryte sprzeczności”. */
export interface CaseContradiction {
  id: string;
  kind: EngineLie['kind'] | 'cross';
  /** Czego dotyczy. */
  label: string;
  /** Kogo dotyczy (przy rozbieżności — obie strony). */
  suspectIds: string[];
  /** Co powiedziano. */
  said: string;
  /** Co temu przeczy. */
  basis: string;
  /** Pozostałe wypowiedzi albo fragmenty akt tej sprzeczności. */
  more?: string[];
}

const LIE_LABEL: Record<EngineLie['kind'], string> = {
  evidence: 'Wersja obalona dowodem',
  internal: 'Zmiana wersji',
  inconsistency: 'Dwie wykluczające się wersje',
};

/** Sprzeczności sprawy z ustaleń silnika, każda z treścią i podstawą. */
export function caseContradictions(findings: Findings | undefined, caseData: CaseData): CaseContradiction[] {
  const name = (id: string) => (caseData?.suspects ?? []).find((s) => s.id === id)?.fullName ?? id;
  const out: CaseContradiction[] = [];
  for (const l of findings?.lies ?? []) {
    const evidence = (caseData?.keyEvidence ?? []).find((e) => e.id === l.evidenceId);
    const id = `${l.kind}:${l.claimId}|${l.basisFactId}`;
    if (out.some((x) => x.id === id)) continue;
    out.push({
      id,
      kind: l.kind,
      label: LIE_LABEL[l.kind],
      suspectIds: [l.suspectId],
      said: quotedWithClock(l.statement, l.statementClock),
      basis:
        l.kind === 'evidence'
          ? `Dowód ${inQuotes(evidence?.label ?? l.evidenceId)}: ${cleanQuote(l.basis)}`
          : l.kind === 'internal'
            ? `W dalszej części przesłuchania: ${quotedWithClock(l.basis, l.basisClock)}`
            : `W innej odpowiedzi: ${quotedWithClock(l.basis, l.basisClock)}`,
      ...((l.more ?? []).length > 0 ? { more: (l.more ?? []).map((q) => cleanQuote(q)) } : {}),
    });
  }
  for (const c of findings?.crossWitness ?? []) {
    out.push({
      id: c.id,
      kind: 'cross',
      label: contradictionLabel(c, caseData),
      suspectIds: [c.statementA.suspectId, c.statementB.suspectId],
      said: `${name(c.statementA.suspectId)}: ${quotedWithClock(c.statementA.text, c.statementA.time)}`,
      basis: `${name(c.statementB.suspectId)}: ${quotedWithClock(c.statementB.text, c.statementB.time)}`,
      ...((c.more ?? []).length > 0 ? { more: (c.more ?? []).map((m) => `${name(m.suspectId)}: ${m.text}`) } : {}),
    });
  }
  return out;
}

export interface AssessSuspectsInput {
  caseData: CaseData;
  messages: Message[];
  nodes: TestimonyNode[];
  crossWitness: CrossWitnessContradiction[];
  reasoning: VerdictReasoning | null;
  /** Ustalenia silnika faktów — jeśli są, karta liczy z nich. */
  findings?: Findings;
}

type Evidence = CaseData['keyEvidence'][number];

/** Stanowiska, które model może podać w `perSuspect`. Inna wartość oznacza brak wpisu. */
const MODEL_STANDINGS = new Set<string>(['accused', 'cleared', 'unresolved']);

/** Komu przedstawiono dowód: osoba z pierwszego pytania, które go cytuje. */
function runtimeEvidenceTargets(messages: Message[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of messages ?? []) {
    if (m.sender !== 'prosecutor' || !m.citedEvidenceId || !m.suspectId) continue;
    if (!out.has(m.citedEvidenceId)) out.set(m.citedEvidenceId, m.suspectId);
  }
  return out;
}

/**
 * Przypisanie dowodu do osoby według priorytetu. Dowód przedstawiony konkretnej osobie należy tylko do niej;
 * dane sprawy liczą się dopiero bez tego. Zwraca źródło przypisania albo `null`.
 */
function joinSource(
  e: Evidence,
  suspectId: string,
  runtimeTarget: string | undefined
): 'runtime' | 'declared' | 'scripted' | null {
  if (runtimeTarget !== undefined) return runtimeTarget === suspectId ? 'runtime' : null;
  if ((e.suspectIds ?? []).includes(suspectId)) return 'declared';
  if (e.confrontation?.targetSuspectId === suspectId) return 'scripted';
  return null;
}

/** Czyje jest kłamstwo bez `suspectId`. Przy dowodzie dotyczącym kilku osób nie zgadujemy. */
function lieOwner(
  lie: VerdictReasoning['detectedLies'][number],
  known: Set<string>,
  runtimeTargets: Map<string, string>,
  byId: Map<string, Evidence>
): string | null {
  if (lie.suspectId && known.has(lie.suspectId)) return lie.suspectId;
  const runtime = runtimeTargets.get(lie.evidenceId);
  if (runtime && known.has(runtime)) return runtime;
  const e = byId.get(lie.evidenceId);
  if (!e) return null;
  const declared = e.suspectIds ?? [];
  if (declared.length === 1 && known.has(declared[0])) return declared[0];
  const scripted = e.confrontation?.targetSuspectId;
  if (scripted && known.has(scripted)) return scripted;
  return null;
}

/** Jak nazwać przyznanie w raporcie — wspólne dla wszystkich zdań. */
export function admissionScopePhrase(actAdmitted: boolean): string {
  return actAdmitted ? 'do czynu' : 'do elementu czynu';
}

/** Opis materiału obciążającego frazami przyimkowymi, żeby liczba zgadzała się z każdą formą rzeczownika. */
function incriminatingParts(a: SuspectAssessment): string[] {
  const parts: string[] = [];
  if (a.admissions.length > 0) parts.push(`przyznanie się ${admissionScopePhrase(a.actAdmitted)}`);
  if (a.contradictionCount > 0) {
    parts.push(`${countLabel(a.contradictionCount, 'sprzeczność', 'sprzeczności', 'sprzeczności')} w zeznaniach`);
  }
  const evidenceLies = a.evidenceLies ?? a.liesAgainst.length;
  if (evidenceLies > 0) {
    parts.push(`${countLabel(evidenceLies, 'kłamstwo', 'kłamstwa', 'kłamstw')} w konfrontacji z dowodami`);
  }
  if (a.crossWitnessConflicts.length > 0) {
    parts.push(`${countLabel(a.crossWitnessConflicts.length, 'rozbieżność', 'rozbieżności', 'rozbieżności')} z innymi świadkami`);
  }
  return parts;
}

/** Stanowisko z samych danych, gdy werdykt nie ocenił osoby (albo go jeszcze nie ma). */
function deriveStanding(a: SuspectAssessment): { standing: Standing; summary: string } {
  if (a.answersGiven === 0) {
    const summary =
      a.questionsAsked === 0
        ? 'Nie zadano żadnego pytania — brak zeznań w protokole.'
        : `Zadano ${countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')}, brak odpowiedzi w protokole.`;
    return { standing: 'not_interrogated', summary };
  }

  // Przyznanie do czynu nigdy nie jest „niejednoznaczne”.
  if (a.actAdmitted) {
    return { standing: 'accused', summary: `Przyznanie się do czynu: „${a.admissions[0]}".` };
  }

  const parts = incriminatingParts(a);
  if (parts.length > 0) {
    return { standing: 'unresolved', summary: `Materiał niejednoznaczny: ${parts.join(', ')}.` };
  }

  if (a.confirmedFacts.length > 0 && a.contradictionCount === 0) {
    return {
      standing: 'cleared',
      summary: `Brak materiału obciążającego; potwierdzenie u innych świadków: ${countLabel(
        a.confirmedFacts.length,
        'fakt',
        'fakty',
        'faktów'
      )}.`,
    };
  }

  if ((a.alibi ?? []).length > 0) {
    return { standing: 'cleared', summary: `Alibi potwierdzone dowodem: ${a.alibi!.map((e) => e.label).join(', ')}.` };
  }

  if (a.exculpatory.length > 0) {
    return {
      standing: 'cleared',
      summary: `Brak materiału obciążającego; materiał potwierdza wersję tej osoby: ${a.exculpatory.map((e) => e.label).join(', ')}.`,
    };
  }

  return { standing: 'unresolved', summary: 'Brak materiału obciążającego, brak niezależnego potwierdzenia.' };
}

/**
 * Materiał tylko oczyszcza osobę: jest potwierdzenie, a nie ma sprzeczności obciążających, kłamstw o czyn ani
 * przyznania. Rozbieżność ze wskazanym sprawcą jej nie obciąża.
 */
function onlyExculpatory(a: SuspectAssessment, accusedId: string): boolean {
  if (a.exculpatory.length === 0 && a.confirmedFacts.length === 0) return false;
  if (a.contradictionCount > 0 || a.chargeLies > 0 || a.admissions.length > 0) return false;
  return a.crossWitnessConflicts.every(
    (c) => c.statementA?.suspectId === accusedId || c.statementB?.suspectId === accusedId
  );
}

/**
 * Osoba z przyznaniem do czynu, której werdykt nie wskazał, nie jest „oczyszczona”. Przyznanie do elementu nie
 * zmienia stanowiska, tylko trafia do opisu.
 */
function admissionNotChosen(a: SuspectAssessment): { standing: Standing; summary: string } {
  return {
    standing: 'unresolved',
    summary: `Zarejestrowano przyznanie się ${admissionScopePhrase(a.actAdmitted)} („${a.admissions[0]}"), ale werdykt nie wskazał tej osoby — przyznanie wymaga weryfikacji.`,
  };
}

/** Dopisuje do opisu przyznanie do elementu czynu. */
function withElementAdmission(a: SuspectAssessment, r: { standing: Standing; summary: string }): { standing: Standing; summary: string } {
  if (a.actAdmitted || a.admissions.length === 0 || r.standing === 'accused') return r;
  if (r.summary.includes(a.admissions[0])) return r;
  return { ...r, summary: `${r.summary} Zarejestrowano przyznanie się do elementu czynu: „${a.admissions[0]}".` };
}

/** Zdanie o osobie oczyszczonej wskazaniem kogoś innego — z nazwiskami. */
function clearedByOtherSummary(a: SuspectAssessment, caseData: CaseData, reasoning: VerdictReasoning): string {
  const suspect = (caseData?.suspects ?? []).find((s) => s.id === a.suspectId);
  const name = suspect?.fullName?.trim() || a.suspectId;
  const about = (suspect ? genitiveOf(name, suspect.gender) : null) ?? name;
  return `Prokurator wskazał jako sprawcę: ${accusedDisplayName(caseData, reasoning)}. Materiał zebrany wobec ${about} nie daje podstaw do zarzutu.`;
}

function accusedDisplayName(caseData: CaseData, reasoning: VerdictReasoning): string {
  const fromCase = (caseData?.suspects ?? []).find((s) => s.id === reasoning.accusedId);
  return fromCase?.fullName?.trim() || reasoning.accusedName?.trim() || String(reasoning.accusedId);
}

/** Stanowisko po awarii analizy. Wymienia to, co silnik ustalił bez modelu. */
function notAssessed(a: SuspectAssessment): { standing: Standing; summary: string } {
  const parts = incriminatingParts(a);
  const head = 'Nie zajęto stanowiska: pełna analiza materiału nie powstała (błąd albo przekroczony czas).';
  return {
    standing: 'not_assessed',
    summary:
      parts.length > 0
        ? `${head} Z samego protokołu ustalono: ${parts.join(', ')}. Ocena wymaga ponownego wygenerowania analizy.`
        : `${head} Z samego protokołu nie wynika ani materiał obciążający, ani potwierdzenie wersji tej osoby.`,
  };
}

/**
 * Stanowisko wobec osoby, w kolejności: ocena modelu dla tej osoby, wskazanie jej jako sprawcy, wskazanie kogoś
 * innego, wyprowadzenie z materiału.
 */
function resolveStanding(
  a: SuspectAssessment,
  caseData: CaseData,
  reasoning: VerdictReasoning | null
): { standing: Standing; summary: string } {
  const derived = deriveStanding(a);
  if (!reasoning) return derived;
  const otherAccused = !!reasoning.accusedId && reasoning.accusedId !== a.suspectId;

  // Po awarii analizy zostaje brak wyjaśnień i wskazanie z reguły przyznania; reszta dostaje stan „nie
  // oceniono”.
  if (reasoning.analysisFailed && reasoning.accusedId !== a.suspectId) {
    return derived.standing === 'not_interrogated' ? derived : notAssessed(a);
  }

  const entry = (reasoning.perSuspect ?? []).find((p) => p?.suspectId === a.suspectId);
  if (entry && MODEL_STANDINGS.has(entry.standing)) {
    if (entry.standing === 'cleared' && a.actAdmitted) return admissionNotChosen(a);
    // Model zostawił „nierozstrzygnięte” osobie, którą materiał oczyszcza, a wskazał kogoś innego.
    if (entry.standing === 'unresolved' && otherAccused && onlyExculpatory(a, reasoning.accusedId as string)) {
      return { standing: 'cleared', summary: clearedByOtherSummary(a, caseData, reasoning) };
    }
    return withElementAdmission(a, { standing: entry.standing as Standing, summary: entry.summary?.trim() || derived.summary });
  }

  if (reasoning.accusedId && reasoning.accusedId === a.suspectId) {
    const charge = reasoning.charge?.trim();
    return {
      standing: 'accused',
      summary: namesLegalArticle(charge)
        ? `Prokurator wskazał tę osobę jako sprawcę — ${charge}.`
        : `Prokurator wskazał tę osobę jako sprawcę. ${CHARGE_UNSETTLED}`,
    };
  }

  if (otherAccused) {
    if (a.actAdmitted) return admissionNotChosen(a);
    return withElementAdmission(a, {
      standing: 'cleared',
      summary: `Prokurator wskazał inną osobę (${accusedDisplayName(caseData, reasoning)}); brak podstaw do zarzutu zabójstwa wobec tej osoby.`,
    });
  }

  // Werdykt nikogo nie wskazał — samo przyznanie nie daje tu oskarżenia.
  if (derived.standing === 'accused') return admissionNotChosen(a);
  return derived;
}

/** Ocena wszystkich przesłuchiwanych w kolejności z `caseData.suspects`. */
export function assessSuspects(input: AssessSuspectsInput): SuspectAssessment[] {
  const { caseData, reasoning } = input;
  const messages = input.messages ?? [];
  const nodes = input.nodes ?? [];
  const crossWitness = input.crossWitness ?? [];
  const suspects: CharacterBrief[] = caseData?.suspects ?? [];
  const known = new Set<string>(suspects.map((s) => s.id));

  const evidence = caseData?.keyEvidence ?? [];
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const runtimeTargets = runtimeEvidenceTargets(messages);
  // Dowód sceny trafia na kartę tylko wtedy, gdy komuś go przedstawiono.
  const candidates = evidence.filter((e) => e.kind !== 'scene' || runtimeTargets.has(e.id));

  const findings = input.findings;
  // Przed werdyktem karta pokazuje ustalenia silnika.
  const lieSource = reasoning ? reasoning.detectedLies ?? [] : findings ? toDetectedLies(findings, caseData) : [];
  const lies = lieSource.map((lie) => ({
    lie,
    owner: lieOwner(lie, known, runtimeTargets, byId),
  }));
  const support = reasoning ? reasoning.crossWitnessSupport ?? [] : findings ? toWitnessSupport(findings, caseData) : [];

  return suspects.map((s) => {
    const confrontedEvidence: Array<{ id: string; label: string }> = [];
    const unconfrontedEvidence: Array<{ id: string; label: string }> = [];
    for (const e of candidates) {
      const source = joinSource(e, s.id, runtimeTargets.get(e.id));
      if (!source) continue;
      (source === 'runtime' ? confrontedEvidence : unconfrontedEvidence).push({ id: e.id, label: e.label });
    }

    const ownLies = lies.filter((l) => l.owner === s.id);
    const ownInternal = ownLies.filter((l) => !l.lie.evidenceId);
    // Dwie wykluczające się wersje tej samej osoby — sprzeczność do wyjaśnienia, a nie kłamstwo.
    const ownInconsistencies = (findings?.lies ?? []).filter((l) => l.kind === 'inconsistency' && l.suspectId === s.id);
    const ownConfirmations = (findings?.confirmations ?? []).filter((c) => c.suspectId === s.id);
    const asEvidence = (list: typeof ownConfirmations) =>
      list
        .map((c) => ({ id: c.evidenceId, label: byId.get(c.evidenceId)?.label ?? c.evidenceId }))
        .filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i);
    const confirmedByEvidence = asEvidence(ownConfirmations);
    const alibiEvidence = asEvidence(ownConfirmations.filter((c) => c.alibi));

    const assessment: SuspectAssessment = {
      suspectId: s.id,
      standing: 'unresolved',
      summary: '',
      questionsAsked: countProsecutorQuestionsTo(messages, s.id),
      answersGiven: countAnswersFrom(messages, s.id),
      confrontedEvidence,
      unconfrontedEvidence,
      // Z ustaleniami: wersja obalona późniejszą wersją tej samej osoby. Bez nich — z węzłów grafu.
      contradictionCount: findings ? ownInternal.length + ownInconsistencies.length : contradictionsFor(nodes, s.id).length,
      contradictions: findings
        ? [
            ...ownInternal.map((l) => ({ label: LIE_LABEL.internal, said: l.lie.statement, basis: l.lie.evidenceContradicting })),
            ...ownInconsistencies.map((l) => ({
              label: LIE_LABEL.inconsistency,
              said: quotedWithClock(l.statement, l.statementClock).slice(1, -1),
              basis: `W innej odpowiedzi: ${quotedWithClock(l.basis, l.basisClock)}`,
              ...((l.more ?? []).length > 0 ? { more: (l.more ?? []).map((q) => cleanQuote(q)) } : {}),
            })),
          ]
        : contradictionDetails(nodes, messages, caseData, s.id),
      liesAgainst: ownLies.map((l) => l.lie),
      ...(findings ? { evidenceLies: ownLies.length - ownInternal.length } : {}),
      // Kłamstwa obalone dowodem; liczba istotnych nie obejmuje zmian wersji.
      chargeLies: ownLies.filter((l) => !!l.lie.evidenceId && l.lie.relevance === 'charge').length,
      evasiveAnswers: messages.filter((m) => m.sender === 'suspect' && m.suspectId === s.id && m.isEvasive).length,
      ...(() => {
        const { quotes, actAdmitted } = admissionsFor(s.id, nodes, reasoning ?? null);
        return { admissions: quotes, actAdmitted };
      })(),
      exculpatory: findings ? confirmedByEvidence : exculpatoryFor(nodes, s.id).map((n) => ({ id: n.id, label: n.label })),
      ...(findings && alibiEvidence.length > 0 ? { alibi: alibiEvidence } : {}),
      // Potwierdzenie liczy się osobie, której wersję potwierdzono (`about`).
      confirmedFacts: support.filter((f) => (f.about ? f.about === s.id : (f.confirmedBy ?? []).includes(s.id))),
      crossWitnessConflicts: crossWitness.filter(
        (c) => c.statementA?.suspectId === s.id || c.statementB?.suspectId === s.id
      ),
    };

    const { standing, summary } = resolveStanding(assessment, caseData, reasoning ?? null);
    assessment.standing = standing;
    assessment.summary = summary;
    return assessment;
  });
}

/** Zdanie zamykające dla osoby — stały szablon odmieniony według płci. Bez osoby w sprawie używamy id. */
export function closingStatement(
  a: SuspectAssessment,
  caseData: CaseData,
  reasoning: VerdictReasoning | null
): string {
  const suspect = (caseData?.suspects ?? []).find((s) => s.id === a.suspectId);
  const fullName = suspect?.fullName?.trim() || a.suspectId;
  const f = suspect?.gender === 'F';
  // „Podejrzany” tylko przy wniosku o zarzut; pozostali byli świadkami.
  const osoba = a.standing === 'accused' ? (f ? 'podejrzanej' : 'podejrzanego') : 'świadka';
  // „Wobec” wymaga dopełniacza. Gdy odmiana jest niepewna, piszemy „Jan Kowalski: …”.
  const genitive = suspect ? genitiveOf(fullName, suspect.gender) : null;
  const wobec = (rest: string) => (genitive ? `Wobec ${genitive} ${rest}` : `${fullName}: ${rest}`);

  if (a.standing === 'not_interrogated') {
    const head = `${fullName} nie ${f ? 'złożyła' : 'złożył'} zeznań w tym przesłuchaniu.`;
    return a.questionsAsked > 0
      ? `${head} Zadano ${countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')} bez odpowiedzi.`
      : head;
  }

  if (a.standing === 'not_assessed') {
    const parts = incriminatingParts(a);
    const head = wobec('nie zajęto stanowiska — pełnej analizy materiału nie udało się przeprowadzić z przyczyn technicznych.');
    return parts.length > 0
      ? `${head} Z samego protokołu ustalono: ${parts.join(', ')}.`
      : `${head} Materiał wymaga ponownego wygenerowania analizy.`;
  }

  if (a.standing === 'accused') {
    const byVerdict = reasoning?.accusedId === a.suspectId;
    const charge = byVerdict ? reasoning?.charge?.trim() : undefined;
    // Przed werdyktem oskarżenie wynika tylko z przyznania i zdanie mówi to wprost.
    const head = !byVerdict
      ? wobec('zarejestrowano przyznanie się do czynu; werdykt nie został jeszcze wydany.')
      : namesLegalArticle(charge)
        ? wobec(`prokurator wnosi o postawienie zarzutu — ${charge}.`)
        : wobec('prokurator wnosi o postawienie zarzutu; kwalifikacja czynu pozostaje do ustalenia.');
    const admission =
      a.admissions.length > 0
        ? ` ${f ? 'Podejrzana przyznała' : 'Podejrzany przyznał'} się ${admissionScopePhrase(a.actAdmitted)}: „${a.admissions[0]}".`
        : '';
    const refuting = Array.from(
      new Set(
        a.liesAgainst
          .filter((l) => l.evidenceId)
          .map((l) => (caseData?.keyEvidence ?? []).find((e) => e.id === l.evidenceId)?.label)
          .filter((x): x is string => !!x)
      )
    );
    if (refuting.length > 0) {
      return `${head}${admission} Dowody, które obaliły zeznania ${f ? 'podejrzanej' : 'podejrzanego'}: ${refuting.join(', ')}.`;
    }
    if (admission) return `${head}${admission}`;
    const parts = incriminatingParts(a);
    if (parts.length > 0) return `${head} Podstawa: ${parts.join(', ')}.`;
    // Dowody przedstawiono, ale żaden nie obalił wyjaśnień.
    if (a.confrontedEvidence.length > 0) {
      return `${head} Przedstawione dowody: ${a.confrontedEvidence.map((e) => e.label).join(', ')} — żaden nie obalił zeznań ${osoba}; zarzut opiera się na ocenie prokuratora.`;
    }
    // Oskarżenie bez skonfrontowanego dowodu i bez sprzeczności.
    return `${head} W przesłuchaniu nie przedstawiono ${osoba} żadnego dowodu ani sprzeczności.`;
  }

  if (a.standing === 'cleared') {
    const head = wobec('nie stwierdzono podstaw do postawienia zarzutu.');
    if ((a.alibi ?? []).length > 0) return `${head} Alibi potwierdza dowód: ${a.alibi!.map((e) => e.label).join(', ')}.`;
    return a.confirmedFacts.length > 0
      ? `${head} Wersję ${osoba} potwierdzają inni świadkowie — ${countLabel(
          a.confirmedFacts.length,
          'fakt',
          'fakty',
          'faktów'
        )}.`
      : `${head} Zebrany materiał nie podważył wersji ${osoba}.`;
  }

  const parts = incriminatingParts(a);
  // Gdy wersję osoby potwierdza dowód albo świadek, raport o tym mówi.
  const support = [
    ...((a.alibi ?? []).length > 0 ? [`alibi potwierdza dowód: ${a.alibi!.map((e) => e.label).join(', ')}`] : []),
    ...(a.exculpatory.length > (a.alibi ?? []).length
      ? [`wersję potwierdza dowód: ${a.exculpatory.filter((e) => !(a.alibi ?? []).some((x) => x.id === e.id)).map((e) => e.label).join(', ')}`]
      : []),
    ...(a.confirmedFacts.length > 0 ? [`wersję potwierdzają inni świadkowie (${countLabel(a.confirmedFacts.length, 'fakt', 'fakty', 'faktów')})`] : []),
  ];
  if (parts.length === 0 && support.length > 0) {
    return wobec(`brak materiału obciążającego; ${support.join('; ')}. Prokurator nie uznał tego za wystarczające do oczyszczenia.`);
  }
  const head =
    parts.length > 0
      ? wobec(`materiał pozostaje niejednoznaczny: ${parts.join(', ')}${support.length > 0 ? `; zarazem ${support.join('; ')}` : ''}.`)
      : wobec('materiał pozostaje niejednoznaczny — brak materiału obciążającego i brak niezależnego potwierdzenia.');
  return `${head} Nie pozwala on ani obciążyć, ani oczyścić ${osoba}.`;
}
