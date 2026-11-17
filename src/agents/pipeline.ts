import {
  Message,
  LLMResponse,
  CaseData,
  InterrogationPhase,
  CharacterBrief,
  FactSpec,
  CrossWitnessContradiction,
  FocusKind,
  ParseResult,
  SuspectId,
  AdmissionScope,
  InsultCheckResult,
} from '../types';
import { inQuotes } from '../lib/quoteParts';
import { LOCATION_PREDICATES, placeRelation } from '../lib/facts';
import { mentionsPerson } from '../lib/personMentions';
import { sentencesOf } from '../lib/sentences';
import { runParser } from './Parser';
import { generateProsecutorQuestion, generateVerificationQuestion } from './Prosecutor';
import { checkAnswerRelevance } from './InsultCheck';
import { evidenceFactsNow } from './EvidenceFacts';
import { recordClaims, resetSessionFacts, sessionClaims, sessionEvidence, sessionFindings } from './sessionFacts';
import { EMPTY_FINDINGS, describeLie, quotedWithClock, type Findings } from '../lib/findings';
import { confrontableEvidence } from '../lib/caseAccess';
import { hasRelationshipContext } from './caseContext';
import { suspectLink } from '../lib/suspectLinks';
import { formalAddress } from '../lib/personNames';
import { contentTokens, sharedTokenCount } from '../lib/textLabels';

export { suspectLink };

/** Limit pytań doprecyzowujących na osobę. */
export const MAX_FOLLOW_UPS_PER_SUSPECT = 2;

/** Rozbieżności między świadkami — liczone przez silnik po każdej odpowiedzi. */
export function resetCrossWitnessCache() {
  resetSessionFacts();
}

export function getCrossWitnessCache(): CrossWitnessContradiction[] {
  return sessionFindings().crossWitness;
}

export { getSessionUsage, resetSessionUsage } from './llmClient';

export type AgentStep = 'analyst' | 'strategist' | 'questioner' | 'parser';

// ─── Zwroty do świadka ───

/** Formy zależne od płci świadka (Pan/Pani, Pana/Pani, zeznał/zeznała). */
function genderedForms(suspect: CharacterBrief) {
  return suspect.gender === 'F'
    ? {
        panPani: 'Pani',
        panuPani: 'Pani',
        panaPani: 'Pani',
        robil: 'robiła',
        zeznal: 'zeznała',
        kontaktowal: 'kontaktowała',
      }
    : {
        panPani: 'Pan',
        panuPani: 'Panu',
        panaPani: 'Pana',
        robil: 'robił',
        zeznal: 'zeznał',
        kontaktowal: 'kontaktował',
      };
}

function composeQuestion(addressing: string, body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return `${addressing}.`;
  const firstChar = trimmed.charAt(0);
  const lowered = firstChar.toLocaleLowerCase('pl-PL') + trimmed.slice(1);
  return `${addressing}, ${lowered}`;
}

/** Czy dowód potwierdza wersję tej osoby i niczemu, co powiedziała, nie przeczy. */
function confirmsVersionOf(targetId: string, evidenceId: string, caseData: CaseData): boolean {
  const cited = caseData.keyEvidence.find((e) => e.id === evidenceId);
  if (!cited || cited.confrontation) return false;
  const findings = sessionFindings();
  return (
    findings.confirmations.some((c) => c.suspectId === targetId && c.evidenceId === evidenceId) &&
    !findings.lies.some((l) => l.suspectId === targetId && l.evidenceId === evidenceId)
  );
}

/** Ustalenia z akt, których pytanie nie może podważać: potwierdzone pobyty osoby i dowody z osobą nieustaloną. */
function establishedFor(targetId: string, caseData: CaseData): string {
  const findings = sessionFindings();
  const claims = new Map(sessionClaims().map((c) => [c.id, c] as const));
  const label = (id: string) => caseData.keyEvidence.find((e) => e.id === id)?.label ?? id;
  const name = caseData.suspects.find((s) => s.id === targetId)?.fullName ?? targetId;
  const lines: string[] = [];
  for (const c of findings.confirmations.filter((x) => x.suspectId === targetId)) {
    const claim = claims.get(c.claimId);
    if (!claim) continue;
    lines.push(
      `  • ${name}: dowód ${inQuotes(label(c.evidenceId))} potwierdza ${quotedWithClock(claim.quote)}${
        c.alibi ? ' — to ALIBI na czas zdarzenia: nie zakładaj, że ta osoba była wtedy na miejscu zdarzenia' : ''
      }.`
    );
  }
  // Osoba nieustalona widziana na miejscu zdarzenia.
  const { facts: evidenceFacts, registry } = sessionEvidence();
  const unidentified = new Map<string, string>();
  for (const f of evidenceFacts) {
    if (f.origin.kind !== 'evidence' || !f.subject.startsWith('other:') || !LOCATION_PREDICATES.has(f.predicate))
      continue;
    if (!registry.scenePlaces.some((p) => placeRelation(f.place, p, registry) === 'same')) continue;
    if (!unidentified.has(f.origin.evidenceId)) unidentified.set(f.origin.evidenceId, f.subject.slice(6));
  }
  for (const [id, who] of unidentified) {
    lines.push(
      `  • Dowód ${inQuotes(label(id))}: „${who}" — osoba, której akta NIE identyfikują. Nie przypisuj jej czynności przesłuchiwanemu; możesz zapytać, czy to był(a) on(a).`
    );
  }
  if (lines.length === 0) return '';
  return `═══ USTALONE W AKTACH — pytanie NIE MOŻE temu przeczyć ani zakładać czegoś więcej ═══\n${lines.slice(0, 8).join('\n')}`;
}

// ─── Maszyna stanów ───

interface ProsecutorAction {
  phase: InterrogationPhase;
  targetSuspectId: SuspectId;
  questionText: string;
  citedEvidenceId?: string;
  verdict?: string;
  /** Fakty, które prokurator próbuje ustalić w tej turze. */
  expectedFacts?: FactSpec[];
  /** Pytania pogłębiające, gdy wszystkie fakty są już znane. */
  deepeningTemplates?: string[];
  /** Tematy jeszcze nieporuszane przy tym świadku. */
  availableTopics?: string[];
  /** Indeks pytania weryfikacyjnego. */
  verificationIdx?: number;
  /** Weryfikacja generowana przez model (bez skryptu). */
  dynamicVerification?: boolean;
  /** Wątek podjęty przez to pytanie. */
  focusKind?: FocusKind;
  focusRef?: string;
  /** Co w materiale łączy obie osoby (przy weryfikacji dynamicznej). */
  linkReason?: string;
}

/** Ostatnia osoba, do której skierowano pytanie (bez napomnień). */
export function lastProsecutorTargetId(messages: Message[]): SuspectId | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId) return m.suspectId as SuspectId;
  }
  return undefined;
}

export function countProsecutorQuestionsTo(messages: Message[], suspectId: string): number {
  // Napomnienia i komunikat zamykający nie są pytaniami.
  return messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition && m.phase !== 'werdykt'
  ).length;
}

/** Odpowiedzi osoby, po których nie było napomnienia. */
export function countAnswersFrom(messages: Message[], suspectId: string): number {
  let count = 0;
  messages.forEach((m, i) => {
    if (m.sender !== 'suspect' || m.suspectId !== suspectId) return;
    const next = messages[i + 1];
    if (next && next.sender === 'prosecutor' && next.isAdmonition && next.suspectId === suspectId) return;
    count++;
  });
  return count;
}

/** Czy odpowiedź wymaga napomnienia. Odmowa odpowiedzi to prawo świadka, więc za nią nie napominamy. */
export function needsAdmonition(category: InsultCheckResult['category']): boolean {
  return category === 'insult' || category === 'gibberish' || category === 'irrelevant';
}

/** Kolejność konfrontacji: ze skryptu, a gdy go brak — zbudowana z dowodów. */
export function effectiveConfrontationSequence(caseData: CaseData): string[] {
  const candidates = confrontableEvidence(caseData);
  // Najpierw dowody dotyczące kilku osób, potem dotyczące jednej, na końcu nieprzypisane.
  const broad = candidates.filter((e) => e.suspectIds.length > 1);
  const narrow = candidates.filter((e) => e.suspectIds.length === 1);
  const unassigned = candidates.filter((e) => e.suspectIds.length === 0);
  const derived = [...broad, ...narrow, ...unassigned].map((e) => e.id);

  // Skrypt ustala kolejność; dowody, których w nim nie ma, dopisujemy na koniec, a nieistniejące id pomijamy.
  const scripted = (caseData.confrontationSequence ?? []).filter((id) => derived.includes(id));
  return [...scripted, ...derived.filter((id) => !scripted.includes(id))];
}

/** Ile dowodów przedstawiono już danej osobie. */
function confrontationCountTo(messages: Message[], suspectId: string): number {
  return messages.filter(
    (m) => m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === suspectId && m.citedEvidenceId
  ).length;
}

/** Osoba z najmniejszą liczbą konfrontacji (remis rozstrzyga kolejność w sprawie). */
export function leastConfrontedSuspectId(
  candidateIds: string[],
  messages: Message[],
  caseData: CaseData
): SuspectId | undefined {
  const order = caseData.suspects.map((s) => s.id as string);
  const pool = candidateIds.filter((id) => order.includes(id));
  if (pool.length === 0) return undefined;
  let best = pool[0];
  let bestCount = confrontationCountTo(messages, best);
  for (const id of pool.slice(1)) {
    const count = confrontationCountTo(messages, id);
    if (count < bestCount || (count === bestCount && order.indexOf(id) < order.indexOf(best))) {
      best = id;
      bestCount = count;
    }
  }
  return best as SuspectId;
}

/** Zdania opisu dowodu, które dotyczą przesłuchiwanej osoby albo nikogo z pozostałych. */
export function evidenceAboutTarget(description: string, targetId: string, caseData: CaseData): string {
  const people = [...caseData.suspects, ...(caseData.victim ? [caseData.victim] : [])];
  const target = caseData.suspects.find((s) => s.id === targetId);
  const others = caseData.suspects.filter((s) => s.id !== targetId);
  const kept = sentencesOf(description ?? '').filter(
    (sentence) =>
      (!!target && mentionsPerson(sentence, target, people)) || !others.some((o) => mentionsPerson(sentence, o, people))
  );
  return kept.join(' ').trim();
}

/** Domyślna konfrontacja dla dowodu bez skryptu. */
function defaultConfrontation(
  evidence: CaseData['keyEvidence'][number],
  caseData: CaseData,
  messages: Message[]
): { targetSuspectId: SuspectId; text: string } {
  const target =
    (evidence.suspectIds[0] as SuspectId) ??
    leastConfrontedSuspectId(
      caseData.suspects.map((s) => s.id),
      messages,
      caseData
    ) ??
    caseData.suspects[0].id;
  const about = evidenceAboutTarget(evidence.description, target, caseData);
  return {
    targetSuspectId: target,
    text: `w aktach sprawy znajduje się dowód: ${evidence.label}${evidence.time ? ` (godz. ${evidence.time})` : ''}.${about ? ` ${about}` : ''} Proszę się do tego odnieść.`,
  };
}

/** Wątek do wyjaśnienia po konfrontacjach. */
export interface OpenThread {
  suspectId: string;
  kind: 'unconfronted_evidence' | 'cross_witness' | 'evasive' | 'motive' | 'admission_gap';
  ref: string;
}

/** Przyznania zebrane w sesji. */
export interface AdmissionSummary {
  suspectId: string;
  scope?: AdmissionScope;
}

/** Otwarte wątki w kolejności priorytetu. */
export function openThreads(
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  admissions: AdmissionSummary[] = []
): OpenThread[] {
  const cited = alreadyConfrontedEvidence(messages);
  // Rozbieżność jest podjęta, jeśli pytano o nią którąkolwiek ze stron.
  const raisedCross = new Set<string>();
  const motiveRaised = new Set<string>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || m.isAdmonition) continue;
    if (m.focusKind === 'cross_witness' && m.focusRef) raisedCross.add(m.focusRef);
    if (m.focusKind === 'motive') motiveRaised.add(m.suspectId);
  }
  const allIds = caseData.suspects.map((s) => s.id);
  const followUpsTo = (id: string) =>
    messages.filter(
      (m) => m.sender === 'prosecutor' && !m.isAdmonition && m.phase === 'doprecyzowanie' && m.suspectId === id
    ).length;
  // Adresatem jest strona z mniejszą liczbą doprecyzowań.
  const crossThread = (c: CrossWitnessContradiction): OpenThread[] => {
    const parties: string[] = [c.statementA.suspectId, c.statementB.suspectId];
    const fewest = Math.min(...parties.map(followUpsTo));
    const owner = leastConfrontedSuspectId(
      parties.filter((p) => followUpsTo(p) === fewest),
      messages,
      caseData
    );
    return owner ? [{ suspectId: owner, kind: 'cross_witness', ref: c.id }] : [];
  };
  const pendingCross = crossWitness.filter((c) => !raisedCross.has(c.id));

  const threads: OpenThread[] = [];

  // Osoba przyznała się tylko do elementu czynu — trzeba zapytać o przebieg zdarzenia.
  const askedAboutAct = new Set<string>();
  for (const m of messages) {
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.focusKind === 'admission_gap') askedAboutAct.add(m.suspectId);
  }
  for (const s of caseData.suspects) {
    const own = admissions.filter((a) => a.suspectId === s.id);
    const admittedElementOnly = own.length > 0 && own.every((a) => a.scope === 'element');
    if (admittedElementOnly && !askedAboutAct.has(s.id)) {
      threads.push({ suspectId: s.id, kind: 'admission_gap', ref: s.id });
    }
  }

  for (const c of pendingCross.filter((c) => c.severity === 'high')) threads.push(...crossThread(c));

  for (const e of confrontableEvidence(caseData)) {
    if (cited.has(e.id)) continue;
    // Dowód bez wskazanej osoby trafia do osoby z najmniejszą liczbą konfrontacji.
    const owner =
      e.confrontation?.targetSuspectId ?? e.suspectIds[0] ?? leastConfrontedSuspectId(allIds, messages, caseData);
    if (!owner) continue;
    threads.push({ suspectId: owner, kind: 'unconfronted_evidence', ref: e.id });
  }

  // Do odpowiedzi wymijającej wracamy raz — nie do odpowiedzi na sam powrót ani na okazanie dowodu.
  const pressedEvasive = new Set<string>();
  for (const m of messages) {
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.focusKind === 'evasive' && m.focusRef) {
      pressedEvasive.add(m.focusRef);
    }
  }
  // Po przyznaniu do czynu nie wracamy do wcześniejszych ogólników.
  const confessed = new Set(admissions.filter((a) => a.scope === 'act').map((a) => a.suspectId));
  messages.forEach((m, i) => {
    if (m.sender !== 'suspect' || !m.isEvasive || pressedEvasive.has(m.id) || confessed.has(m.suspectId)) return;
    const asked = questionBefore(messages, i);
    if (asked && (asked.focusKind === 'evasive' || asked.citedEvidenceId)) return;
    threads.push({ suspectId: m.suspectId, kind: 'evasive', ref: m.id });
  });

  // Pytanie o motyw: raz na osobę i tylko wtedy, gdy dane sprawy opisują jakąś relację z ofiarą.
  for (const s of caseData.suspects) {
    if (motiveRaised.has(s.id)) continue;
    if (!hasRelationshipContext(caseData, s)) continue;
    threads.push({ suspectId: s.id, kind: 'motive', ref: s.id });
  }

  for (const c of pendingCross.filter((c) => c.severity !== 'high')) threads.push(...crossThread(c));
  return threads;
}

/** Pytanie prokuratora, na które odpowiada wiadomość o tym indeksie. */
function questionBefore(messages: Message[], index: number): Message | undefined {
  const answer = messages[index];
  if (!answer) return undefined;
  for (let i = index - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === answer.suspectId) return m;
  }
  return undefined;
}

/** Pierwotne pytanie: przy powrocie do odpowiedzi wymijającej — pytanie, do którego wracano. */
function originalQuestion(messages: Message[], answerId: string, depth = 0): Message | undefined {
  const asked = questionBefore(
    messages,
    messages.findIndex((m) => m.id === answerId)
  );
  if (asked?.focusKind === 'evasive' && asked.focusRef && depth < 5) {
    return originalQuestion(messages, asked.focusRef, depth + 1) ?? asked;
  }
  return asked;
}

/** Tekst awaryjny dla wątku wymijającego — przytacza pytanie, do którego wracamy. */
export function evasiveFallback(messages: Message[], answerId: string): string {
  const core = (originalQuestion(messages, answerId)?.text ?? '')
    .replace(/^\s*(?:Panie|Pani|Panowie|Państwo)(?:\s+[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż-]+){1,2}\s*,\s*/, '')
    .trim();
  if (!core) return 'proszę odpowiedzieć wprost na wcześniejsze pytanie — dotychczasowa odpowiedź go nie dotyczyła.';
  const clipped = core.length > 220 ? `${core.slice(0, 220).replace(/\s+\S*$/, '')}…` : core;
  return `wracam do pytania: „${clipped}". Proszę odpowiedzieć na nie wprost.`;
}

/** Ile ostatnich pytań z rzędu poszło do tej samej osoby. */
export function consecutiveQuestionRun(messages: Message[]): { suspectId: string | null; length: number } {
  const targets = (messages ?? []).filter((m) => m.sender === 'prosecutor' && !m.isAdmonition).map((m) => m.suspectId);
  const who = targets[targets.length - 1];
  if (!who) return { suspectId: null, length: 0 };
  let length = 0;
  for (let i = targets.length - 1; i >= 0 && targets[i] === who; i--) length++;
  return { suspectId: who, length };
}

export function alreadyConfrontedEvidence(messages: Message[]): Set<string> {
  const used = new Set<string>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor') continue;
    if (m.isAdmonition) continue;
    if (!m.citedEvidenceId) continue;
    used.add(m.citedEvidenceId);
  }
  return used;
}

/** Najwięcej pytań z rzędu do jednej osoby. */
const MAX_PRESS_RUN = 3;
/** Ile razy można docisnąć osobę o zmianę wersji bez dowodu. */
const MAX_VERSION_PRESSES = 2;

/** Dociśnięcie po ostatniej odpowiedzi: sprzeczność albo przyznanie do dopytania. */
export function freshCrack(
  messages: Message[],
  caseData: CaseData,
  findings: Findings = sessionFindings()
): ProsecutorAction | null {
  const last = (messages ?? [])[(messages ?? []).length - 1];
  if (!last || last.sender !== 'suspect') return null;
  const pressed = messages.some(
    (m) =>
      m.sender === 'prosecutor' &&
      (m.focusKind === 'contradiction' || m.focusKind === 'admission_gap') &&
      m.focusRef === last.id
  );
  if (pressed) return null;
  const run = consecutiveQuestionRun(messages);
  if (run.suspectId === last.suspectId && run.length >= MAX_PRESS_RUN) return null;
  const target = caseData.suspects.find((s) => s.id === last.suspectId);
  if (!target) return null;
  const g = genderedForms(target);
  const versionPresses = messages.filter(
    (m) =>
      m.sender === 'prosecutor' && m.suspectId === target.id && m.focusKind === 'contradiction' && !m.citedEvidenceId
  ).length;

  // O tę samą sprzeczność ani tym samym dowodem nie dociskamy drugi raz.
  const bare = (q: string) => quotedWithClock(q).slice(1, -1);
  const askedTo = messages.filter((m) => m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === target.id);
  const alreadyPressed = (l: Findings['lies'][number]) =>
    askedTo.some(
      (m) =>
        m.focusKind === 'contradiction' &&
        ((!!l.evidenceId && m.citedEvidenceId === l.evidenceId) ||
          (m.text.includes(bare(l.statement)) && (!!l.evidenceId || m.text.includes(bare(l.basis)))))
    );
  const lie = findings.lies.find(
    (l) =>
      l.suspectId === last.suspectId &&
      (l.messageId === last.id || l.basisMessageId === last.id || (l.messageIds ?? []).includes(last.id)) &&
      !alreadyPressed(l)
  );
  if (lie && (lie.kind === 'evidence' || versionPresses < MAX_VERSION_PRESSES)) {
    const evidence = lie.evidenceId ? caseData.keyEvidence.find((e) => e.id === lie.evidenceId) : undefined;
    const said = quotedWithClock(lie.statement, lie.statementClock);
    return {
      phase: 'konfrontacja',
      targetSuspectId: target.id,
      questionText: composeQuestion(
        formalAddress(target),
        evidence
          ? `proszę wyjaśnić sprzeczność — ${g.panPani} powiedział${g.panPani === 'Pani' ? 'a' : ''}: ${said}, a dowód ${inQuotes(evidence.label)} wskazuje co innego.`
          : `proszę wyjaśnić rozbieżność w ${g.panaPani} zeznaniach: ${said} oraz ${quotedWithClock(lie.basis, lie.basisClock)}.`
      ),
      ...(evidence ? { citedEvidenceId: evidence.id } : {}),
      focusKind: 'contradiction',
      focusRef: last.id,
      expectedFacts: [],
    };
  }
  const admission = findings.admissions.find(
    (a) =>
      a.suspectId === last.suspectId &&
      a.messageId === last.id &&
      // O przebieg tego samego przyznania pytamy raz.
      !askedTo.some((m) => m.focusKind === 'admission_gap' && m.text.includes(a.quote))
  );
  if (admission) {
    return {
      phase: 'konfrontacja',
      targetSuspectId: target.id,
      questionText: composeQuestion(
        formalAddress(target),
        `powiedział${g.panPani === 'Pani' ? 'a' : ''} ${g.panPani}: „${admission.quote}". Proszę dokładnie opisać, kiedy i jak do tego doszło oraz co działo się bezpośrednio przedtem i potem.`
      ),
      focusKind: 'admission_gap',
      focusRef: last.id,
      expectedFacts: [],
    };
  }
  return null;
}

export function pickProsecutorAction(
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  admissions: AdmissionSummary[] = [],
  findings: Findings = sessionFindings()
): ProsecutorAction {
  const allSuspectIds = caseData.suspects.map((s) => s.id);
  const qPerSuspect: Record<string, number> = {};
  for (const id of allSuspectIds) {
    qPerSuspect[id] = countProsecutorQuestionsTo(messages, id);
  }

  // ── Faza 1: pouczenie (przesłuchiwani są świadkami) ──
  const needsPouczenie = allSuspectIds.find((id) => qPerSuspect[id] === 0);
  if (needsPouczenie) {
    const target = caseData.suspects.find((s) => s.id === needsPouczenie)!;
    const g = genderedForms(target);
    // Samo pouczenie, bez prośby o swobodną wypowiedź (to faza 2).
    const body = `jest ${g.panPani} przesłuchiwan${g.panPani === 'Pani' ? 'a' : 'y'} w charakterze świadka. Uprzedzam o odpowiedzialności karnej za składanie fałszywych zeznań lub zatajenie prawdy (art. 233 § 1 Kodeksu karnego). Może ${g.panPani} uchylić się od odpowiedzi na pytanie, jeżeli udzielenie odpowiedzi mogłoby narazić ${g.panPani === 'Pani' ? 'Panią' : 'Pana'} lub osobę dla ${g.panaPani} najbliższą na odpowiedzialność za przestępstwo (art. 183 § 1 Kodeksu postępowania karnego), a osoba najbliższa dla osoby podejrzanej może odmówić zeznań (art. 182 § 1 KPK). Proszę potwierdzić, że rozumie ${g.panPani} to pouczenie.`;
    return {
      phase: 'pouczenie',
      targetSuspectId: needsPouczenie,
      questionText: composeQuestion(formalAddress(target), body),
    };
  }

  // ── Faza 2: swobodna wypowiedź ──
  const needsOpening = allSuspectIds.find((id) => qPerSuspect[id] === 1);
  if (needsOpening) {
    const target = caseData.suspects.find((s) => s.id === needsOpening)!;
    const g = genderedForms(target);
    const body = `proszę opisać własnymi słowami, co ${g.panPani} ${g.robil} wieczorem ${caseData.crimeDate} od godziny 19:00 do północy. Proszę nie pomijać żadnych szczegółów dotyczących miejsc, osób i godzin.`;
    return {
      phase: 'swobodna_wypowiedz',
      targetSuspectId: needsOpening,
      questionText: composeQuestion(formalAddress(target), body),
    };
  }

  // ── Dociśnięcie po ostatniej odpowiedzi ──
  const crack = freshCrack(messages, caseData, findings);
  if (crack) return crack;

  // ── Faza 3: pytania szczegółowe — jedno na osobę; bez skryptu pytanie powstaje ze swobodnej wypowiedzi ──
  const needsSzczegolowe = allSuspectIds.find((id) => qPerSuspect[id] === 2);
  if (needsSzczegolowe) {
    const target = caseData.suspects.find((s) => s.id === needsSzczegolowe)!;
    const entry = caseData.szczegolowePerSuspect[needsSzczegolowe] ?? {
      text: 'proszę opisać szczegółowo przebieg wieczoru — konkretne miejsca, godziny oraz osoby, które mogą to potwierdzić.',
      expectedFacts: [],
    };
    return {
      phase: 'pytania_szczegolowe',
      targetSuspectId: needsSzczegolowe,
      questionText: composeQuestion(formalAddress(target), entry.text),
      expectedFacts: entry.expectedFacts,
      deepeningTemplates: entry.deepeningTemplates,
      availableTopics: entry.availableTopics,
    };
  }

  // ── Faza 4: konfrontacja z dowodami, przeplatana pytaniami weryfikacyjnymi ──
  const used = alreadyConfrontedEvidence(messages);
  const nextEvidenceId = effectiveConfrontationSequence(caseData).find((id) => !used.has(id));

  const usedVerificationIdx = new Set<number>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || m.isAdmonition) continue;
    if (typeof m.verificationIdx === 'number') usedVerificationIdx.add(m.verificationIdx);
  }

  const last2ProsecutorTargets = messages
    .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
    .slice(-2)
    .map((m) => m.suspectId);
  const consecutiveAccusedConfrontations =
    last2ProsecutorTargets.length === 2 &&
    last2ProsecutorTargets[0] === last2ProsecutorTargets[1] &&
    last2ProsecutorTargets[0] != null;

  // Po dwóch konfrontacjach z tą samą osobą pytanie weryfikacyjne do kogoś innego.
  if (consecutiveAccusedConfrontations) {
    const nextVerification = caseData.verificationQuestions.findIndex((_, idx) => !usedVerificationIdx.has(idx));
    if (nextVerification >= 0) {
      const vq = caseData.verificationQuestions[nextVerification];
      const target = caseData.suspects.find((s) => s.id === vq.targetSuspectId);
      if (target) {
        return {
          phase: 'konfrontacja',
          targetSuspectId: vq.targetSuspectId,
          questionText: composeQuestion(formalAddress(target), vq.text),
          expectedFacts: vq.expectedFacts,
          deepeningTemplates: vq.deepeningTemplates,
          availableTopics: vq.availableTopics,
          verificationIdx: nextVerification,
        };
      }
    }

    // Bez skryptowych weryfikacji — najwyżej 3 pytania generowane przez model.
    const dynamicUsed = [...usedVerificationIdx].filter((i) => i >= 1000).length;
    const focusId = last2ProsecutorTargets[1];
    // Weryfikacja tylko u osoby, którą coś w materiale łączy z przesłuchiwanym.
    const linked = caseData.suspects
      .filter((s) => s.id !== focusId)
      .map((s) => ({ s, reason: suspectLink(focusId, s.id, messages, caseData, crossWitness) }))
      .filter((x): x is { s: CharacterBrief; reason: string } => x.reason !== null);
    if (nextVerification < 0 && dynamicUsed < 3 && linked.length > 0 && nextEvidenceId) {
      const { s: target, reason } = linked[dynamicUsed % linked.length];
      const g = genderedForms(target);
      return {
        phase: 'konfrontacja',
        targetSuspectId: target.id,
        questionText: composeQuestion(
          formalAddress(target),
          `czy może się ${g.panPani} odnieść do wersji wydarzeń przedstawianej przez pozostałych przesłuchiwanych — czy coś z ${g.panaPani} wiedzy ją potwierdza lub podważa?`
        ),
        verificationIdx: 1000 + dynamicUsed,
        dynamicVerification: true,
        linkReason: reason,
        expectedFacts: [],
      };
    }
  }

  if (nextEvidenceId) {
    const evidence = caseData.keyEvidence.find((e) => e.id === nextEvidenceId);
    if (evidence) {
      // Konfrontacja ze skryptu albo domyślna z opisu dowodu.
      const conf = evidence.confrontation ?? defaultConfrontation(evidence, caseData, messages);
      // Nieznany adresat — dowód dostaje osoba z najmniejszą liczbą konfrontacji.
      const fallbackId = leastConfrontedSuspectId(
        caseData.suspects.map((s) => s.id),
        messages,
        caseData
      );
      const target =
        caseData.suspects.find((s) => s.id === conf.targetSuspectId) ??
        caseData.suspects.find((s) => s.id === fallbackId);
      if (target) {
        return {
          phase: 'konfrontacja',
          targetSuspectId: target.id,
          questionText: composeQuestion(formalAddress(target), conf.text),
          citedEvidenceId: nextEvidenceId,
          expectedFacts: evidence.confrontation?.expectedFacts ?? [],
          deepeningTemplates: evidence.confrontation?.deepeningTemplates,
          availableTopics: evidence.confrontation?.availableTopics,
        };
      }
    }
  }

  // ── Faza 5: doprecyzowanie otwartych wątków ──
  const threads = openThreads(messages, caseData, crossWitness, admissions);
  if (threads.length > 0) {
    // Limit liczy tylko pytania tej fazy.
    const perSuspectUsed = new Map<string, number>();
    for (const m of messages) {
      if (m.sender !== 'prosecutor' || m.isAdmonition || m.phase !== 'doprecyzowanie') continue;
      perSuspectUsed.set(m.suspectId, (perSuspectUsed.get(m.suspectId) ?? 0) + 1);
    }
    const severityOf = new Map(crossWitness.map((c) => [c.id, c.severity]));
    const rank = (t: OpenThread) =>
      t.kind === 'admission_gap'
        ? -1
        : t.kind === 'cross_witness'
          ? severityOf.get(t.ref) === 'high'
            ? 0
            : 4
          : t.kind === 'unconfronted_evidence'
            ? 1
            : t.kind === 'evasive'
              ? 2
              : 3;
    const usedBy = (t: OpenThread) => perSuspectUsed.get(t.suspectId) ?? 0;
    // Najpierw waga wątku, potem osoba z najmniejszą liczbą doprecyzowań.
    const thread = threads
      .map((t, order) => ({ t, order }))
      // Każda rozbieżność między świadkami jest podejmowana raz, niezależnie od limitu.
      .filter(
        ({ t }) =>
          usedBy(t) < MAX_FOLLOW_UPS_PER_SUSPECT ||
          (t.kind === 'cross_witness' && severityOf.get(t.ref) === 'high' && usedBy(t) < MAX_FOLLOW_UPS_PER_SUSPECT + 1)
      )
      .sort((a, b) => rank(a.t) - rank(b.t) || usedBy(a.t) - usedBy(b.t) || a.order - b.order)[0]?.t;
    if (thread) {
      const target = caseData.suspects.find((s) => s.id === thread.suspectId);
      if (target) {
        const g = genderedForms(target);
        const evidence =
          thread.kind === 'unconfronted_evidence' ? caseData.keyEvidence.find((e) => e.id === thread.ref) : undefined;
        const conflict = thread.kind === 'cross_witness' ? crossWitness.find((c) => c.id === thread.ref) : undefined;
        // Tekst awaryjny, gdy model nie sformułuje pytania.
        const fallback = evidence
          ? defaultConfrontation(evidence, caseData, messages).text
          : conflict
            ? // Rozbieżność zawsze z oboma cytatami i osobami.
              (() => {
                const mine = conflict.statementA.suspectId === target.id ? conflict.statementA : conflict.statementB;
                const other = conflict.statementA.suspectId === target.id ? conflict.statementB : conflict.statementA;
                const otherName = caseData.suspects.find((s) => s.id === other.suspectId)?.fullName ?? 'inna osoba';
                return `${g.panPani} zeznał${g.panPani === 'Pani' ? 'a' : ''}: „${mine.text}", a ${otherName} zeznał${
                  caseData.suspects.find((s) => s.id === other.suspectId)?.gender === 'F' ? 'a' : ''
                }: „${other.text}". Jak ${g.panPani} to wyjaśnia?`;
              })()
            : thread.kind === 'evasive'
              ? evasiveFallback(messages, thread.ref)
              : thread.kind === 'admission_gap'
                ? 'proszę opisać dokładnie przebieg samego zdarzenia — co się wydarzyło bezpośrednio przed nim, w jego trakcie i co było jego powodem.'
                : `proszę opisać, na czym polegała ${g.panaPani} relacja z osobą pokrzywdzoną (${caseData.victim.fullName}), kiedy ostatnio ${g.panPani} się z nią ${g.kontaktowal} i czy w ostatnim czasie dochodziło do jakichkolwiek sporów lub rozliczeń.`;
        return {
          phase: 'doprecyzowanie',
          targetSuspectId: target.id,
          questionText: composeQuestion(formalAddress(target), fallback),
          // Dowód omówiony w doprecyzowaniu liczy się jako przedstawiony.
          ...(evidence ? { citedEvidenceId: evidence.id } : {}),
          focusKind: thread.kind === 'unconfronted_evidence' ? 'evidence' : thread.kind,
          focusRef: thread.ref,
          expectedFacts: [],
        };
      }
    }
  }

  // ── Faza 6: werdykt ──
  const accusedTarget =
    caseData.suspects.find((s) => s.id === lastProsecutorTargetId(messages)) ??
    caseData.suspects[caseData.suspects.length - 1];
  const verdictText =
    'Przesłuchanie zakończone. Prokurator analizuje zgromadzony materiał dowodowy i zajmie stanowisko wobec każdej z przesłuchanych osób.';
  return {
    phase: 'werdykt',
    targetSuspectId: accusedTarget.id,
    questionText: verdictText,
    verdict: verdictText,
  };
}

// ─── Główne wejście pipeline'u ───

/** Pozycja odpowiedzi w protokole. */
function findAnswerIndex(messages: Message[], answer: { suspectId: string; text: string }): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'suspect' && m.suspectId === answer.suspectId && m.text === answer.text) return i;
  }
  return -1;
}

/** Wynik generowania pytania dla akcji maszyny stanów. */
interface GeneratedQuestion {
  questionText: string;
  focusKind?: FocusKind;
  focusRef?: string;
}

/** Czy dwie akcje to to samo pytanie (wtedy pytanie przygotowane równolegle można użyć). */
function sameAction(a: ProsecutorAction, b: ProsecutorAction): boolean {
  return (
    a.phase === b.phase &&
    a.targetSuspectId === b.targetSuspectId &&
    a.citedEvidenceId === b.citedEvidenceId &&
    a.focusKind === b.focusKind &&
    a.focusRef === b.focusRef &&
    a.verificationIdx === b.verificationIdx &&
    !!a.dynamicVerification === !!b.dynamicVerification &&
    !!a.verdict === !!b.verdict
  );
}

/** Czy pytanie wymienia nazwę dowodu (albo większość jej słów). */
function presentsEvidence(question: string, evidence: CaseData['keyEvidence'][number]): boolean {
  const norm = (t: string) =>
    (t ?? '')
      .toLowerCase()
      .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
      .trim();
  if (norm(question).includes(norm(evidence.label))) return true;
  const words = contentTokens(evidence.label, 5).size;
  return words > 0 && sharedTokenCount(evidence.label, question, 5) >= Math.min(2, words);
}

/** Okazanie dowodu szablonem: nazwa, godzina i zdania opisu dotyczące przesłuchiwanego. */
function presentationTemplate(
  evidence: CaseData['keyEvidence'][number],
  target: CharacterBrief,
  caseData: CaseData
): string {
  const about = evidenceAboutTarget(evidence.description, target.id, caseData);
  return composeQuestion(
    formalAddress(target),
    `w aktach sprawy znajduje się dowód: ${evidence.label}${evidence.time ? ` (godz. ${evidence.time})` : ''}.${about ? ` ${about}` : ''} Proszę się do tego odnieść.`
  );
}

/** Pytanie z przypisanym dowodem musi ten dowód okazać — jeśli pytanie modelu go nie wymienia, używamy szablonu. */
export function ensureEvidencePresented(
  question: string,
  evidence: CaseData['keyEvidence'][number] | undefined,
  target?: CharacterBrief,
  caseData?: CaseData
): string {
  if (!evidence) return question;
  if (presentsEvidence(question, evidence)) return question;
  if (target && caseData) return presentationTemplate(evidence, target, caseData);
  return `${question.trim()} Okazuję dowód z akt: ${inQuotes(evidence.label)}${evidence.time ? ` (godz. ${evidence.time})` : ''}.`;
}

async function generateQuestionFor(
  action: ProsecutorAction,
  messages: Message[],
  caseData: CaseData,
  crossWitnessCache: CrossWitnessContradiction[]
): Promise<GeneratedQuestion> {
  let questionText = action.questionText;
  let focusKind = action.focusKind;
  let focusRef = action.focusRef;
  const isReactivePhase =
    action.phase === 'pytania_szczegolowe' || action.phase === 'konfrontacja' || action.phase === 'doprecyzowanie';
  if (action.dynamicVerification) {
    const recentFocus = caseData.suspects.find((s) => s.id === lastProsecutorTargetId(messages));
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId);
    if (recentFocus && target) {
      const llmText = await generateVerificationQuestion(recentFocus, target, messages, caseData, action.linkReason);
      if (llmText) questionText = llmText;
    }
  } else if (
    isReactivePhase &&
    action.citedEvidenceId &&
    confirmsVersionOf(action.targetSuspectId, action.citedEvidenceId, caseData)
  ) {
    // Dowód potwierdzający wersję osoby — samo okazanie, bez generowania pytania.
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId)!;
    const cited = caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId)!;
    questionText = presentationTemplate(cited, target, caseData);
  } else if (isReactivePhase) {
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId)!;
    const cited = action.citedEvidenceId
      ? caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId)
      : undefined;
    const generated = await generateProsecutorQuestion({
      phase: action.phase,
      target,
      scriptedTemplate: action.questionText,
      expectedFacts: action.expectedFacts ?? [],
      deepeningTemplates: action.deepeningTemplates,
      availableTopics: action.availableTopics,
      // Model dostaje tylko sprzeczności dotyczące tego świadka.
      crossWitnessContradictions: crossWitnessCache.filter(
        (c) => c.statementA.suspectId === action.targetSuspectId || c.statementB.suspectId === action.targetSuspectId
      ),
      mode:
        action.phase === 'pytania_szczegolowe' ||
        action.phase === 'doprecyzowanie' ||
        action.focusKind === 'contradiction' ||
        action.focusKind === 'admission_gap'
          ? 'extract_from_swobodna'
          : 'default',
      established: establishedFor(target.id, caseData),
      // Wątek wskazany przez maszynę stanów.
      forcedFocus:
        (action.phase === 'doprecyzowanie' ||
          action.focusKind === 'contradiction' ||
          action.focusKind === 'admission_gap') &&
        action.focusKind &&
        action.focusRef
          ? { kind: action.focusKind, ref: action.focusRef }
          : undefined,
      citedEvidence: cited
        ? {
            id: cited.id,
            label: cited.label,
            description: evidenceAboutTarget(cited.description, target.id, caseData) || cited.label,
            text: cited.confrontation?.text ?? action.questionText,
            time: cited.time,
          }
        : undefined,
      messages,
      caseData,
    });
    if (generated) {
      questionText = generated.text;
      if (generated.focusKind && generated.focusRef) {
        focusKind = generated.focusKind;
        focusRef = generated.focusRef;
      }
    }
  }
  const cited = action.citedEvidenceId ? caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId) : undefined;
  const target = caseData.suspects.find((s) => s.id === action.targetSuspectId);
  // Gdy model zgubił nazwę dowodu, zostaje pytanie maszyny stanów, jeśli ją podaje (np. dociśnięcie sprzeczności).
  if (cited && !presentsEvidence(questionText, cited) && presentsEvidence(action.questionText, cited)) {
    return { questionText: action.questionText, focusKind: action.focusKind, focusRef: action.focusRef };
  }
  return { questionText: ensureEvidencePresented(questionText, cited, target, caseData), focusKind, focusRef };
}

const NO_PARSE: ParseResult = { extractedEntities: [], detectedContradiction: null };

export async function runInterrogationPipeline(
  messages: Message[],
  newAnswer: { suspectId: string; text: string } | null,
  caseData: CaseData,
  onStep?: (step: AgentStep) => void,
  admissions: AdmissionSummary[] = []
): Promise<LLMResponse> {
  // Ostatnie pytanie prokuratora — kontekst dla klasyfikacji i Parsera.
  const lastProsecutorMsg = [...messages].reverse().find((m) => m.sender === 'prosecutor');
  const lastQ = lastProsecutorMsg?.text ?? '';

  // Klasyfikacja, Parser i pytanie prokuratora startują równolegle.
  const cacheBefore = getCrossWitnessCache();
  onStep?.('strategist');
  const preAction = pickProsecutorAction(messages, caseData, cacheBefore, admissions);
  const preQuestion = generateQuestionFor(preAction, messages, caseData, cacheBefore);
  preQuestion.catch(() => undefined);

  let parseResult: ParseResult = NO_PARSE;
  let turnFindings: Findings = EMPTY_FINDINGS;
  let action = preAction;
  if (newAnswer) {
    onStep?.('parser');
    const evidence = evidenceFactsNow(caseData);
    const answerIndex = findAnswerIndex(messages, newAnswer);
    const relevanceP = checkAnswerRelevance(newAnswer.text, lastQ).catch((e) => {
      console.warn('[pipeline] InsultCheck failed, treating as serious:', e);
      return { category: 'serious' as const, reason: '' };
    });
    // Odpowiedź na pouczenie nie daje faktów.
    const answersPouczenie = lastProsecutorMsg?.phase === 'pouczenie';
    const parseP = runParser(
      newAnswer.text,
      newAnswer.suspectId,
      caseData,
      lastQ,
      answerIndex >= 0 && !answersPouczenie
        ? {
            registry: evidence.registry,
            messageId: messages[answerIndex].id,
            seq: answerIndex,
            // Czy osoba przyznała się do ataku we wcześniejszej odpowiedzi.
            priorAct: sessionFindings().admissions.some(
              (a) => a.suspectId === newAnswer.suspectId && a.scope === 'act'
            ),
          }
        : undefined
    ).catch((e): ParseResult => {
      console.warn('[pipeline] Parser failed (non-fatal):', e);
      // Odpowiedź, z której nic nie odczytano, jest oznaczana.
      return newAnswer.text.trim().length >= 60 && !answersPouczenie ? { ...NO_PARSE, factsMissing: true } : NO_PARSE;
    });

    // Przy obrazie, bełkocie albo odpowiedzi nie na temat prokurator napomina i powtarza pytanie.
    const relevance = await relevanceP;
    if (needsAdmonition(relevance.category)) {
      const target = caseData.suspects.find((s) => s.id === newAnswer.suspectId)!;
      const addr =
        target.gender === 'F'
          ? `Pani ${target.fullName.split(' ').slice(-1)[0]}`
          : `Panie ${target.fullName.split(' ').slice(-1)[0]}`;
      const lead =
        relevance.category === 'insult'
          ? `${addr}, świadek zachowuje się nieadekwatnie i obraża sąd.`
          : relevance.category === 'gibberish'
            ? `${addr}, świadek udzielił odpowiedzi niezrozumiałej.`
            : `${addr}, świadek nie udzielił odpowiedzi na zadane pytanie.`;
      const admonitionText = `${lead} Przypominam, że świadek ma obowiązek zeznawać prawdę i niczego nie zatajać (art. 233 § 1 Kodeksu karnego). Powtarzam pytanie: ${lastQ.replace(/^[^,]+,\s*/, '').trim()}`;
      return {
        nextQuestion: admonitionText,
        targetSuspectId: newAnswer.suspectId as SuspectId,
        extractedEntities: [],
        detectedContradiction: null,
        verdict: null,
        currentPhase: lastProsecutorMsg?.text ? 'konfrontacja' : 'pouczenie',
        isAdmonition: true,
      };
    }

    parseResult = await parseP;
    turnFindings = recordClaims(parseResult.claims ?? [], caseData, evidence);
    // Decyzja na stanie po tej odpowiedzi.
    const turnAdmissions = (parseResult.admissions ?? []).map((a) => ({
      suspectId: newAnswer.suspectId,
      scope: a.scope,
    }));
    action = pickProsecutorAction(messages, caseData, getCrossWitnessCache(), [...admissions, ...turnAdmissions]);
  }

  onStep?.('questioner');
  const generatedQuestion = sameAction(preAction, action)
    ? await preQuestion
    : await generateQuestionFor(action, messages, caseData, getCrossWitnessCache());
  const questionText = generatedQuestion.questionText;
  const focusKind = generatedQuestion.focusKind;
  const focusRef = generatedQuestion.focusRef;

  return {
    nextQuestion: questionText,
    targetSuspectId: action.targetSuspectId,
    extractedEntities: parseResult.extractedEntities,
    // Nazwy miejsc do geokodowania mapy.
    extractedLocations: parseResult.extractedLocations,
    contradictionPolarity: parseResult.contradictionPolarity,
    evasiveAnswer: parseResult.evasive,
    admissions: parseResult.admissions,
    motives: parseResult.motives,
    circumstances: parseResult.circumstances,
    retraction: parseResult.retraction,
    claims: parseResult.claims,
    ...(parseResult.factsMissing ? { factsMissing: true } : {}),
    turnFindings,
    // Nota o sprzeczności z ustalenia silnika.
    detectedContradiction: turnFindings.lies[0] ? describeLie(turnFindings.lies[0], caseData) : null,
    ...(turnFindings.lies[0] ? { contradictionPolarity: 'incriminating' as const } : {}),
    verdict: action.verdict ?? null,
    currentPhase: action.phase,
    citedEvidenceId: action.citedEvidenceId,
    verificationIdx: action.verificationIdx,
    focusKind,
    focusRef,
  };
}
