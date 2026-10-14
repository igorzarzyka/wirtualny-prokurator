import { Message, LLMResponse, CaseData, InterrogationPhase, CharacterBrief, FactSpec, CrossWitnessContradiction, FocusKind, ParseResult, SuspectId, AdmissionScope, InsultCheckResult } from '../types';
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
import { contentTokens, sharedTokenCount } from '../lib/textLabels';

// Re-eksport dla importów w testach — właściwa logika mieszka w lib.
export { suspectLink };

/** Limit fazy doprecyzowania — jawna dźwignia kosztu, liczona NA OSOBĘ. Zero dodatkowych wywołań modelu, gdy nic nie
 *  zostało otwarte. Limit na całą sesję nie skalowałby się z liczbą przesłuchiwanych. */
export const MAX_FOLLOW_UPS_PER_SUSPECT = 2;

/** Rozbieżności między świadkami — wyprowadzane przez silnik z faktów po KAŻDEJ odpowiedzi, bez osobnego
 *  wywołania modelu i po treści, a nie po temacie. */
export function resetCrossWitnessCache() {
  resetSessionFacts();
}

export function getCrossWitnessCache(): CrossWitnessContradiction[] {
  return sessionFindings().crossWitness;
}

export { getSessionUsage, resetSessionUsage } from './llmClient';

export type AgentStep = 'analyst' | 'strategist' | 'questioner' | 'parser';

// ─── Addressing helpers ────────────────────────────────────────────────────────

function extractLastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1];
}

function buildAddressing(suspect: CharacterBrief): string {
  const lastName = extractLastName(suspect.fullName);
  return suspect.gender === 'F' ? `Pani ${lastName}` : `Panie ${lastName}`;
}

/** Formy zależne od płci świadka — bez zastępczego „Pan/Pani", gdy płeć jest znana.
 *  `panaPani` to dopełniacz („z Pana wiedzy" / „z Pani wiedzy"), `zeznal` to czas przeszły —
 *  żaden tekst pytania nie jest zaszyty w rodzaju męskim, bo kobieta dostałaby pytanie
 *  „czy może się Pan odnieść… z Pana wiedzy". */
function genderedForms(suspect: CharacterBrief) {
  return suspect.gender === 'F'
    ? { panPani: 'Pani', panuPani: 'Pani', panaPani: 'Pani', robil: 'robiła', zeznal: 'zeznała', kontaktowal: 'kontaktowała' }
    : { panPani: 'Pan', panuPani: 'Panu', panaPani: 'Pana', robil: 'robił', zeznal: 'zeznał', kontaktowal: 'kontaktował' };
}

function composeQuestion(addressing: string, body: string): string {
  const trimmed = body.trim();
  if (!trimmed) return `${addressing}.`;
  const firstChar = trimmed.charAt(0);
  const lowered = firstChar.toLocaleLowerCase('pl-PL') + trimmed.slice(1);
  return `${addressing}, ${lowered}`;
}

/** Czy dowód potwierdza wersję tej osoby (ustalenie silnika) i niczemu, co powiedziała, nie przeczy. */
function confirmsVersionOf(targetId: string, evidenceId: string, caseData: CaseData): boolean {
  const cited = caseData.keyEvidence.find((e) => e.id === evidenceId);
  if (!cited || cited.confrontation) return false;
  const findings = sessionFindings();
  return (
    findings.confirmations.some((c) => c.suspectId === targetId && c.evidenceId === evidenceId) &&
    !findings.lies.some((l) => l.suspectId === targetId && l.evidenceId === evidenceId)
  );
}

/** Ustalenia z akt, których pytanie nie może podważać ani rozszerzać — blok dla modelu pytań.
 *
 *  Bez tego prokurator potrafi zapytać osobę z potwierdzonym pobytem gdzie indziej, „co słyszała, gdy była
 *  w okolicy", albo przypisać przesłuchiwanej nagranie osoby NIEUSTALONEJ („co Pani robiła po wyjściu
 *  o 22:10"). Blok podaje wprost to, co ustalił silnik: potwierdzone dowodem pobyty tej osoby i dowody,
 *  na których jest osoba nieustalona. Treść z ustaleń i faktów — bez słów sprawy. */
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
  // Osoba, której akta nie identyfikują (podmiot spoza listy osób), widziana NA MIEJSCU ZDARZENIA.
  const { facts: evidenceFacts, registry } = sessionEvidence();
  const unidentified = new Map<string, string>();
  for (const f of evidenceFacts) {
    if (f.origin.kind !== 'evidence' || !f.subject.startsWith('other:') || !LOCATION_PREDICATES.has(f.predicate)) continue;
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

// ─── State machine ─────────────────────────────────────────────────────────────

interface ProsecutorAction {
  phase: InterrogationPhase;
  targetSuspectId: SuspectId;
  questionText: string;
  citedEvidenceId?: string;
  verdict?: string;
  /** Fakty, które prokurator próbuje ustalić w tej turze. */
  expectedFacts?: FactSpec[];
  /** Pula pytań pogłębiających na wypadek gdy wszystkie fakty są już znane. */
  deepeningTemplates?: string[];
  /** Tematy nieporuszane jeszcze przy tym świadku. */
  availableTopics?: string[];
  /** Indeks pytania weryfikacyjnego (jeśli to weryfikacja). */
  verificationIdx?: number;
  /** Weryfikacja generowana dynamicznie przez LLM (brak skryptu). */
  dynamicVerification?: boolean;
  /** Wątek podjęty przez to pytanie — deterministyczny tracker zapisywany na wiadomości. */
  focusKind?: FocusKind;
  focusRef?: string;
  /** Przy weryfikacji dynamicznej: co w materiale łączy obie osoby. Pytanie wolno oprzeć
   *  WYŁĄCZNIE na tym związku, żeby prokurator nie dorabiał powiązań, których nie ma. */
  linkReason?: string;
}

/** Ostatni podejrzany, do którego prokurator skierował pytanie (nie licząc napomnień) —
 *  wyprowadzone z żywego transkryptu, NIGDY z ukrytej flagi "kto jest sprawcą". Sesja nie
 *  zna odpowiedzi z góry — kieruje uwagę tam, gdzie faktycznie skupiła się rozmowa. */
export function lastProsecutorTargetId(messages: Message[]): SuspectId | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId) return m.suspectId as SuspectId;
  }
  return undefined;
}

export function countProsecutorQuestionsTo(messages: Message[], suspectId: string): number {
  // Napomnienia nie liczą się do progresji fazy. Komunikat zamykający przesłuchanie też NIE jest
  // pytaniem — zapisany jak zwykła wiadomość do ostatnio przesłuchiwanej osoby dawałby jej karcie
  // o jedno pytanie więcej niż odpowiedzi („6 pytań, 5 odpowiedzi").
  return messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition && m.phase !== 'werdykt'
  ).length;
}

/** Odpowiedzi osoby, które naprawdę są odpowiedziami. Wypowiedź, bezpośrednio po której prokurator
 *  musiał napomnieć (obelga, bełkot, odpowiedź nie na temat), nie jest odpowiedzią — osoba i tak
 *  odpowiada ponownie na powtórzone pytanie. Napomnienie nie liczy się jako pytanie, więc bez tej reguły
 *  karta pokazywałaby więcej odpowiedzi niż pytań („6 pytań, 7 odpowiedzi"). */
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

/** Czy klasyfikacja odpowiedzi wymaga napomnienia. Odmowa składania wyjaśnień to prawo
 *  przesłuchiwanego (kategoria `refusal` klasyfikatora), a nie odpowiedź „nie na temat" —
 *  napominanie za nią byłoby błędem proceduralnym w każdej sprawie. Rozpoznaje ją model, w dowolnym
 *  sformułowaniu — nie lista zwrotów. */
export function needsAdmonition(category: InsultCheckResult['category']): boolean {
  return category === 'insult' || category === 'gibberish' || category === 'irrelevant';
}

/** Sekwencja konfrontacji: skryptowa jeśli istnieje; inaczej budowana z dowodów.
 *
 *  Dwie zasady, od których zależy, czy materiał dowodowy w ogóle trafi do przesłuchania:
 *  1. Rolę dowodu niesie zadeklarowane `kind`, nigdy treść etykiety. Filtr po nazwie (np. rdzeń
 *     „ofiar") wyciąłby „Telefon ofiary" czy „Rana ofiary", a konfrontacja jest JEDYNĄ drogą
 *     dowodu do grafu, osi czasu, licznika i cytowania — taki dowód zniknąłby z całego UI.
 *  2. Dowód, którego autor nie przypisał nikomu, nie jest odrzucany — idzie na KONIEC kolejki.
 *
 *  Eksportowana, żeby UI pokazywał tę samą kolejność, z której korzysta przesłuchanie —
 *  nie surowe, często puste `caseData.confrontationSequence`. */
export function effectiveConfrontationSequence(caseData: CaseData): string[] {
  const candidates = confrontableEvidence(caseData);
  // Czysto strukturalna heurystyka, bez znajomości winy z góry: dowody dotyczące wielu osób
  // (wspólny kontekst, alibi) budują scenę najpierw; dowody wskazujące wąsko na jedną osobę
  // (z natury najbardziej konfrontacyjne) idą dalej; nieprzypisane zamykają kolejkę.
  const broad = candidates.filter((e) => e.suspectIds.length > 1);
  const narrow = candidates.filter((e) => e.suspectIds.length === 1);
  const unassigned = candidates.filter((e) => e.suspectIds.length === 0);
  const derived = [...broad, ...narrow, ...unassigned].map((e) => e.id);

  // Skryptowa sekwencja ustala KOLEJNOŚĆ, nigdy ZAKRES:
  //  1. Dowód pominięty przez autora w skrypcie i tak trafia do konfrontacji — pozostałe dowody
  //     dopisujemy na koniec kolejki, żeby nic, co leży w aktach, nie zostało nieokazane.
  //  2. Id w skrypcie bez odpowiadającego dowodu (literówka, dowód usunięty w edytorze, id
  //     miejsca zdarzenia) jest pomijane — inaczej faza 4 wybierałaby je w kółko i żaden
  //     następny dowód z sekwencji nie doszedłby do głosu.
  const scripted = (caseData.confrontationSequence ?? []).filter((id) => derived.includes(id));
  return [...scripted, ...derived.filter((id) => !scripted.includes(id))];
}

/** Ile dowodów przedstawiono już danej osobie — miara „uwagi" prokuratora, liczona wyłącznie
 *  z transkryptu. */
function confrontationCountTo(messages: Message[], suspectId: string): number {
  return messages.filter(
    (m) => m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === suspectId && m.citedEvidenceId
  ).length;
}

/** Osoba z podanego zbioru, która dostała dotąd najmniej konfrontacji. Remis rozstrzyga
 *  kolejność ze sprawy, więc wynik jest w pełni deterministyczny. Używane tam, gdzie dane
 *  sprawy nie wskazują adresata — zamiast zawsze brać pierwszego podejrzanego z listy. */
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

/** Opis dowodu w części, która dotyczy przesłuchiwanej osoby: zdania wymieniające ją albo nikogo
 *  z pozostałych przesłuchiwanych. Zdania wyłącznie o innych osobach (np. SMS do innej osoby w billingu
 *  ofiary) nie są okazywane — świadek nie powinien poznawać z pytania materiału o innych. */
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

/** Domyślna konfrontacja dla dowodu bez skryptu: target = kogo dowód wymienia, tekst z opisu.
 *  Dowód nieprzypisany nikomu trafia do osoby z najmniejszą liczbą konfrontacji — inaczej
 *  cały nieprzypisany materiał spadłby na pierwszego podejrzanego z listy. */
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

/** Wątek otwarty, czyli coś, co pozostaje niewyjaśnione po wyczerpaniu konfrontacji:
 *  dowód dotyczący osoby, którego jej nie przedstawiono, albo rozbieżność z innym świadkiem,
 *  której z nikim nie podjęto.
 *
 *  Powód istnienia: głębokość przesłuchania nie może być funkcją WYŁĄCZNIE liczby dowodów. Osoba,
 *  której nie dotyczy żaden dowód, dostałaby wtedy dokładnie trzy pytania i zniknęła z przesłuchania —
 *  choćby jej wersja kłóciła się z zeznaniami wszystkich pozostałych. */
export interface OpenThread {
  suspectId: string;
  kind: 'unconfronted_evidence' | 'cross_witness' | 'evasive' | 'motive' | 'admission_gap';
  ref: string;
}

/** Przyznania zebrane w sesji — potrzebne, żeby wiedzieć, kto przyznał się tylko do elementu
 *  pobocznego i wciąż nie został zapytany o sam przebieg zdarzenia. */
export interface AdmissionSummary {
  suspectId: string;
  scope?: AdmissionScope;
}

/** Kolejność zwróconej tablicy JEST priorytetem: rozbieżność wysokiej wagi, niewyjaśniony
 *  dowód, odpowiedź wymijająca na pytanie o konkret, relacja z ofiarą (motyw), na końcu słabsze
 *  rozbieżności.
 *
 *  Motyw jest tu osobnym wątkiem, bo inaczej nie miał jak paść: pytanie o relację z ofiarą
 *  przegrywało w rankingu z każdym dowodem, więc osoba, której dotyczyły dowody — czyli
 *  najczęściej ta najważniejsza — nigdy nie była pytana, dlaczego mogłaby to zrobić. */
export function openThreads(
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  admissions: AdmissionSummary[] = []
): OpenThread[] {
  const cited = alreadyConfrontedEvidence(messages);
  // Rozbieżność uznajemy za podjętą, gdy padła z KIMKOLWIEK — pytanie o nią z drugiej strony
  // byłoby powtórzeniem tego samego wątku.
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
  // Rozbieżność ma dwie strony. Adresatem jest ta, która dostała mniej doprecyzowań — inaczej
  // wątek przypisany osobie z wyczerpanym limitem przepadałby, choć druga strona może go wyjaśnić.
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

  // Przyznanie niepełne: osoba przyznała się do elementu pobocznego (zabranie rzeczy, zacieranie
  // śladów), ale o sam przebieg zdarzenia nikt jej nie zapytał. To wątek NAJPILNIEJSZY — bez niego
  // przepada i opis czynu, i motyw, a raport opisuje przyznanie do kradzieży jako materiał główny.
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
    // Dowód bez wskazanej osoby NIE wypada: trafia do osoby z najmniejszą liczbą konfrontacji,
    // tak samo jak w fazie konfrontacji. Nic z akt nie może zniknąć po cichu.
    const owner =
      e.confrontation?.targetSuspectId ?? e.suspectIds[0] ?? leastConfrontedSuspectId(allIds, messages, caseData);
    if (!owner) continue;
    threads.push({ suspectId: owner, kind: 'unconfronted_evidence', ref: e.id });
  }

  // Odpowiedź wymijająca na pytanie o konkret, której prokurator jeszcze nie docisnął — świadka,
  // którego nie obciąża żaden dokument, nie da się przesłuchać samymi ogólnikami.
  const pressedEvasive = new Set<string>();
  for (const m of messages) {
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.focusKind === 'evasive' && m.focusRef) {
      pressedEvasive.add(m.focusRef);
    }
  }
  // Po przyznaniu się do samego czynu wcześniejsze ogólniki tej osoby są nieaktualne — przyznanie zastąpiło
  // dawną wersję, a dopytanie o nią po pełnym przyznaniu niczego nie wyjaśnia.
  const confessed = new Set(admissions.filter((a) => a.scope === 'act').map((a) => a.suspectId));
  for (const m of messages) {
    if (m.sender === 'suspect' && m.isEvasive && !pressedEvasive.has(m.id) && !confessed.has(m.suspectId)) {
      threads.push({ suspectId: m.suspectId, kind: 'evasive', ref: m.id });
    }
  }

  // Motyw: raz na osobę i tylko wtedy, gdy z danych sprawy wynika jakakolwiek relacja — bez tego
  // warunku prokurator zmyślałby relację, której autor nigdy nie opisał.
  for (const s of caseData.suspects) {
    if (motiveRaised.has(s.id)) continue;
    if (!hasRelationshipContext(caseData, s)) continue;
    threads.push({ suspectId: s.id, kind: 'motive', ref: s.id });
  }

  for (const c of pendingCross.filter((c) => c.severity !== 'high')) threads.push(...crossThread(c));
  return threads;
}

/** Tekst awaryjny wątku wymijającego — z pytaniem, do którego wraca. Sam „proszę odpowiedzieć konkretnie na
 *  wcześniejsze pytanie" nie mówił, o które pytanie chodzi: osoba po kilku kolejnych pytaniach nie wiedziała,
 *  na co ma odpowiedzieć. */
export function evasiveFallback(messages: Message[], answerId: string): string {
  const idx = messages.findIndex((m) => m.id === answerId);
  const answer = messages[idx];
  let question = '';
  for (let i = idx - 1; i >= 0 && answer; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === answer.suspectId) {
      question = m.text;
      break;
    }
  }
  // Bez zwrotu z początku pytania („Pani Nowak, …") — zwrot dodaje szablon.
  const core = question.replace(/^\s*(?:Panie|Pani|Panowie|Państwo)(?:\s+[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż-]+){1,2}\s*,\s*/, '').trim();
  if (!core) {
    return 'proszę odpowiedzieć konkretnie na wcześniejsze pytanie — podać nazwiska, godziny i treść, o które padło pytanie, bo dotychczasowa odpowiedź ich nie zawierała.';
  }
  const clipped = core.length > 220 ? `${core.slice(0, 220).replace(/\s+\S*$/, '')}…` : core;
  return `wracam do pytania: „${clipped}". Proszę odpowiedzieć konkretnie — podać nazwiska, godziny i treść, o które w nim chodziło.`;
}

/** Ile OSTATNICH pytań prokuratora z rzędu poszło do tej samej osoby. Napomnienia nie liczą się,
 *  tak samo jak w każdym innym liczniku sesji. Dzięki temu dociśnięcie sprzeczności jest DOKŁADNIE
 *  jednym dodatkowym pytaniem: reguła sprawdza serię równą 2, więc po jej użyciu seria wynosi 3
 *  i rotacja dochodzi do skutku — także wtedy, gdy kolejna odpowiedź znów jest sprzeczna. */
export function consecutiveQuestionRun(messages: Message[]): { suspectId: string | null; length: number } {
  const targets = (messages ?? [])
    .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
    .map((m) => m.suspectId);
  const who = targets[targets.length - 1];
  if (!who) return { suspectId: null, length: 0 };
  let length = 0;
  for (let i = targets.length - 1; i >= 0 && targets[i] === who; i--) length++;
  return { suspectId: who, length };
}

export function alreadyConfrontedEvidence(messages: Message[]): Set<string> {
  // Czytamy bezpośrednio pole Message.citedEvidenceId — to deterministyczny tracker, nie tekst.
  const used = new Set<string>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor') continue;
    if (m.isAdmonition) continue;
    if (!m.citedEvidenceId) continue;
    used.add(m.citedEvidenceId);
  }
  return used;
}

/** Najwięcej pytań z rzędu do jednej osoby, zanim rozmowa musi pójść dalej — nawet przy kolejnych
 *  pęknięciach. Bez limitu przesłuchanie mogłoby utknąć na jednej osobie. */
const MAX_PRESS_RUN = 3;
/** Ile razy w całym przesłuchaniu wolno docisnąć jedną osobę o zmianę własnej wersji (bez dowodu). */
const MAX_VERSION_PRESSES = 2;

/** Pęknięcie w OSTATNIEJ odpowiedzi — powód, żeby następne pytanie poszło do tej samej osoby.
 *
 *  O dociśnięciu decyduje STAN rozmowy, a nie licznik pytań: po przyznaniu się do kradzieży prokurator
 *  ma zestawić przyznanie z wcześniejszą wersją, a nie przejść do kolejnej osoby. Stan ustala silnik
 *  z faktów tej odpowiedzi:
 *  - kłamstwo obalone dowodem albo zmiana własnej wersji (odwołanie, niespójność) → wyjaśnienie
 *    sprzeczności;
 *  - przyznanie (do czynu albo jego elementu) → pytanie o przebieg.
 *  Jedno dociśnięcie na odpowiedź i najwyżej `MAX_PRESS_RUN` pytań z rzędu do jednej osoby. */
export function freshCrack(messages: Message[], caseData: CaseData, findings: Findings = sessionFindings()): ProsecutorAction | null {
  const last = (messages ?? [])[(messages ?? []).length - 1];
  if (!last || last.sender !== 'suspect') return null;
  const pressed = messages.some(
    (m) => m.sender === 'prosecutor' && (m.focusKind === 'contradiction' || m.focusKind === 'admission_gap') && m.focusRef === last.id
  );
  if (pressed) return null;
  const run = consecutiveQuestionRun(messages);
  if (run.suspectId === last.suspectId && run.length >= MAX_PRESS_RUN) return null;
  const target = caseData.suspects.find((s) => s.id === last.suspectId);
  if (!target) return null;
  const g = genderedForms(target);
  // Dociśnięć o ZMIANĘ WERSJI (bez dowodu) jest najwyżej MAX_VERSION_PRESSES na osobę — kolejne
  // pytania o tę samą rozbieżność z innymi parafrazami zabierały pół przesłuchania jednej osoby.
  const versionPresses = messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === target.id && m.focusKind === 'contradiction' && !m.citedEvidenceId
  ).length;

  // Ta sama sprzeczność NIE wraca drugi raz: osoba już ją wyjaśniała, a jej wyjaśnienie (np. „to
  // były dwa różne wyjścia") potrafi samo ponownie wyprodukować tę samą parę cytatów — prokurator
  // zadałby wtedy dosłownie to samo pytanie jeszcze raz. Wyjaśnienie trafia do oceny w werdykcie.
  // Cytat w pytaniu stoi w postaci oczyszczonej (bez końcowej interpunkcji) — porównujemy tę samą postać.
  const bare = (q: string) => quotedWithClock(q).slice(1, -1);
  const askedTo = messages.filter((m) => m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === target.id);
  const alreadyPressed = (l: Findings['lies'][number]) =>
    askedTo.some((m) => m.focusKind === 'contradiction' && m.text.includes(bare(l.statement)) && (!!l.evidenceId || m.text.includes(bare(l.basis))));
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
        buildAddressing(target),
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
      // O przebieg tego samego przyznania pytamy raz — dalsze szczegóły należą do kolejnych pytań.
      !askedTo.some((m) => m.focusKind === 'admission_gap' && m.text.includes(a.quote))
  );
  if (admission) {
    return {
      phase: 'konfrontacja',
      targetSuspectId: target.id,
      questionText: composeQuestion(
        buildAddressing(target),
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

  // ── Faza 1: POUCZENIE — każda osoba przed pierwszym pytaniem. Przed przedstawieniem zarzutów
  //    przesłuchiwani są ŚWIADKAMI: pouczenie świadka, nie podejrzanego (art. 300 KPK dotyczy
  //    osoby, której przedstawiono zarzuty — tu jeszcze nikomu ich nie przedstawiono). ──
  const needsPouczenie = allSuspectIds.find((id) => qPerSuspect[id] === 0);
  if (needsPouczenie) {
    const target = caseData.suspects.find((s) => s.id === needsPouczenie)!;
    const g = genderedForms(target);
    // Czysto formalne pouczenie — BEZ zaproszenia do pełnej wypowiedzi (to zadanie Fazy 2).
    // Obie fazy to statyczny szablon bez LLM; gdyby pouczenie też prosiło o opowiedzenie
    // wieczoru, świadek odpowiadałby na to samo pytanie dwukrotnie, dla każdej sprawy.
    const body = `jest ${g.panPani} przesłuchiwan${g.panPani === 'Pani' ? 'a' : 'y'} w charakterze świadka. Uprzedzam o odpowiedzialności karnej za składanie fałszywych zeznań lub zatajenie prawdy (art. 233 § 1 Kodeksu karnego). Może ${g.panPani} uchylić się od odpowiedzi na pytanie, jeżeli udzielenie odpowiedzi mogłoby narazić ${g.panPani === 'Pani' ? 'Panią' : 'Pana'} lub osobę dla ${g.panaPani} najbliższą na odpowiedzialność za przestępstwo (art. 183 § 1 Kodeksu postępowania karnego), a osoba najbliższa dla osoby podejrzanej może odmówić zeznań (art. 182 § 1 KPK). Proszę potwierdzić, że rozumie ${g.panPani} to pouczenie.`;
    return {
      phase: 'pouczenie',
      targetSuspectId: needsPouczenie,
      questionText: composeQuestion(buildAddressing(target), body),
    };
  }

  // ── Faza 2: SWOBODNA WYPOWIEDŹ — każda osoba po pouczeniu (qPerSuspect[id] === 1) ──
  const needsOpening = allSuspectIds.find((id) => qPerSuspect[id] === 1);
  if (needsOpening) {
    const target = caseData.suspects.find((s) => s.id === needsOpening)!;
    const g = genderedForms(target);
    const body = `proszę opisać własnymi słowami, co ${g.panPani} ${g.robil} wieczorem ${caseData.crimeDate} od godziny 19:00 do północy. Proszę nie pomijać żadnych szczegółów dotyczących miejsc, osób i godzin.`;
    return {
      phase: 'swobodna_wypowiedz',
      targetSuspectId: needsOpening,
      questionText: composeQuestion(buildAddressing(target), body),
    };
  }

  // ── Pęknięcie w ostatniej odpowiedzi: dociskamy TĘ SAMĄ osobę, zanim rozmowa pójdzie dalej ──
  const crack = freshCrack(messages, caseData, findings);
  if (crack) return crack;

  // ── Faza 3: PYTANIA SZCZEGÓŁOWE — każdy podejrzany dostaje jedno (po pouczeniu + swobodnej).
  // Skrypt (szczegolowePerSuspect) ma pierwszeństwo; przy jego braku prokurator i tak generuje
  // pytanie LLM-em z faktycznej swobodnej wypowiedzi świadka (tryb extract_from_swobodna).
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
      questionText: composeQuestion(buildAddressing(target), entry.text),
      expectedFacts: entry.expectedFacts,
      deepeningTemplates: entry.deepeningTemplates,
      availableTopics: entry.availableTopics,
    };
  }

  // ── Faza 4: KONFRONTACJA — kolejne dowody z sekwencji, przeplatane pytaniami weryfikacyjnymi ──
  // Po dwóch pytaniach z rzędu do tej samej osoby pada pytanie weryfikacyjne do kogoś innego, żeby
  // przesłuchanie nie skupiało się na jednej osobie.
  const used = alreadyConfrontedEvidence(messages);
  const nextEvidenceId = effectiveConfrontationSequence(caseData).find((id) => !used.has(id));

  // Tracking weryfikacji przez Message.verificationIdx zamiast porównywania tekstu.
  const usedVerificationIdx = new Set<number>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || m.isAdmonition) continue;
    if (typeof m.verificationIdx === 'number') usedVerificationIdx.add(m.verificationIdx);
  }

  // Sprawdzamy czy dwa ostatnie pytania w fazie konfrontacji były skierowane do TEJ SAMEJ osoby
  // (kimkolwiek jest) — bez znajomości "kto jest sprawcą" z góry.
  const last2ProsecutorTargets = messages
    .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
    .slice(-2)
    .map((m) => m.suspectId);
  const consecutiveAccusedConfrontations =
    last2ProsecutorTargets.length === 2 &&
    last2ProsecutorTargets[0] === last2ProsecutorTargets[1] &&
    last2ProsecutorTargets[0] != null;

  // Po dwóch konfrontacjach z tą samą osobą wstawiamy pytanie weryfikacyjne do kogoś innego.
  if (consecutiveAccusedConfrontations) {
    const nextVerification = caseData.verificationQuestions.findIndex(
      (_, idx) => !usedVerificationIdx.has(idx)
    );
    if (nextVerification >= 0) {
      const vq = caseData.verificationQuestions[nextVerification];
      const target = caseData.suspects.find((s) => s.id === vq.targetSuspectId);
      if (target) {
        return {
          phase: 'konfrontacja',
          targetSuspectId: vq.targetSuspectId,
          questionText: composeQuestion(buildAddressing(target), vq.text),
          expectedFacts: vq.expectedFacts,
          deepeningTemplates: vq.deepeningTemplates,
          availableTopics: vq.availableTopics,
          verificationIdx: nextVerification,
        };
      }
    }

    // Skryptowe weryfikacje wyczerpane/brak → prokurator generuje własne pytanie z zeznań
    // właśnie przepytywanej osoby (ciąg A→B). Max 3 dynamiczne, tylko gdy zostały jeszcze dowody.
    const dynamicUsed = [...usedVerificationIdx].filter((i) => i >= 1000).length;
    const focusId = last2ProsecutorTargets[1];
    // Weryfikacja ma sens tylko u osoby, którą z przesłuchiwanym COŚ w materiale łączy. Osoba
    // bez żadnego związku nie ma czego potwierdzić ani obalić — pytanie jej o cudzą wersję
    // zmuszało model do wymyślenia powiązania.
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
          buildAddressing(target),
          // Rodzaj brany z danych świadka (`genderedForms`), nie zaszyty w rodzaju męskim.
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
      // Skryptowa konfrontacja gdy jest; inaczej domyślna zbudowana z opisu dowodu —
      // LLM prokuratora sformułuje z niej naturalne pytanie w kontekście zeznań.
      const conf = evidence.confrontation ?? defaultConfrontation(evidence, caseData, messages);
      // Adresat spoza sprawy (literówka w scenariuszu, id z innej sprawy) nie może kasować dowodu —
      // dostaje go osoba z najmniejszą liczbą konfrontacji, żeby dowód został komuś okazany.
      const fallbackId = leastConfrontedSuspectId(caseData.suspects.map((s) => s.id), messages, caseData);
      const target =
        caseData.suspects.find((s) => s.id === conf.targetSuspectId) ??
        caseData.suspects.find((s) => s.id === fallbackId);
      if (target) {
        return {
          phase: 'konfrontacja',
          targetSuspectId: target.id,
          questionText: composeQuestion(buildAddressing(target), conf.text),
          citedEvidenceId: nextEvidenceId,
          expectedFacts: evidence.confrontation?.expectedFacts ?? [],
          deepeningTemplates: evidence.confrontation?.deepeningTemplates,
          availableTopics: evidence.confrontation?.availableTopics,
        };
      }
    }
  }

  // ── Faza 5: DOPRECYZOWANIE — domykanie otwartych wątków przed werdyktem ──
  // Bez tej fazy głębokość przesłuchania byłaby funkcją WYŁĄCZNIE liczby dowodów: osoba, której
  // nie dotyczy żaden dowód, dostałaby dokładnie 3 pytania i zniknęła z przesłuchania, choćby
  // jej wersja kłóciła się z zeznaniami innych. Limity to jawna dźwignia kosztu — zero
  // dodatkowych wywołań modelu, gdy nic nie zostało otwarte.
  const threads = openThreads(messages, caseData, crossWitness, admissions);
  if (threads.length > 0) {
    // Limit liczy WYŁĄCZNIE pytania tej fazy (tracker `phase` na wiadomości) — oznaczony wątek dostają
    // też pytania szczegółowe i konfrontacje, więc licznik po wątku wyczerpałby limit, zanim faza się zacznie.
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
    // Najpierw waga wątku, potem osoba z najmniejszą liczbą doprecyzowań — deterministycznie
    // i bez wiedzy o tym, kto jest sprawcą.
    const thread = threads
      .map((t, order) => ({ t, order }))
      // Rozbieżność między świadkami (dwie osoby w tym samym miejscu i czasie z wykluczającymi się
      // wersjami) to kluczowy mechanizm sprawy — każda jest podjęta raz, niezależnie od limitu
      // doprecyzowań osoby. Inaczej w krótkim przesłuchaniu mogła w ogóle nie paść.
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
        // Tekst awaryjny — trafia do protokołu tylko wtedy, gdy model nie sformułuje pytania.
        const fallback = evidence
          ? defaultConfrontation(evidence, caseData, messages).text
          : conflict
            ? // Rozbieżność zawsze z OBOMA cytatami i osobami — „rozbieżność w kwestii: pobyt w domu" nie
              // mówiła, co czemu przeczy.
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
          questionText: composeQuestion(buildAddressing(target), fallback),
          // Dowód omówiony w doprecyzowaniu jest PRZEDSTAWIONY — musi trafić do licznika
          // pokrycia, do grafu i na kartę osoby dokładnie tak jak w konfrontacji.
          ...(evidence ? { citedEvidenceId: evidence.id } : {}),
          focusKind: thread.kind === 'unconfronted_evidence' ? 'evidence' : thread.kind,
          focusRef: thread.ref,
          expectedFacts: [],
        };
      }
    }
  }

  // ── Faza 6: werdykt ──
  // Komunikat zamykający jest NEUTRALNY i nie należy do nikogo. Stanowisko wobec KAŻDEJ osoby UI pokazuje
  // osobno, dopiero po analizie materiału.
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

// ─── Główne wejście pipeline'u ─────────────────────────────────────────────────

/** Pozycja odpowiedzi w protokole — ostatnia wypowiedź tej osoby o tej treści. */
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

/** Czy dwie akcje maszyny stanów to to samo pytanie — wtedy pytanie wygenerowane równolegle
 *  z Parserem zostaje użyte i tura nie czeka drugi raz. */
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

/** Czy pytanie okazuje dowód: wymienia jego nazwę albo większość jej znaczących słów („ekspertyza
 *  włókien" przy dowodzie „Ekspertyza włókien spod paznokci ofiary"). */
function presentsEvidence(question: string, evidence: CaseData['keyEvidence'][number]): boolean {
  const norm = (t: string) => (t ?? '').toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, ' ').trim();
  if (norm(question).includes(norm(evidence.label))) return true;
  const words = contentTokens(evidence.label, 5).size;
  return words > 0 && sharedTokenCount(evidence.label, question, 5) >= Math.min(2, words);
}

/** Okazanie dowodu stałym szablonem: nazwa, godzina, zdania opisu dotyczące przesłuchiwanego. */
function presentationTemplate(evidence: CaseData['keyEvidence'][number], target: CharacterBrief, caseData: CaseData): string {
  const about = evidenceAboutTarget(evidence.description, target.id, caseData);
  return composeQuestion(
    buildAddressing(target),
    `w aktach sprawy znajduje się dowód: ${evidence.label}${evidence.time ? ` (godz. ${evidence.time})` : ''}.${about ? ` ${about}` : ''} Proszę się do tego odnieść.`
  );
}

/** Pytanie z przypisanym dowodem MUSI ten dowód okazać. Maszyna stanów oznacza dowód jako
 *  przedstawiony, a pytanie wygenerowane przez model potrafi go w ogóle nie wymienić — licznik
 *  „dowodów przedstawionych" liczyłby wtedy przypisanie, a nie okazanie. Gdy pytanie modelu
 *  dowodu nie dotyczy, okazanie idzie stałym szablonem, a nie nazwą dowodu doklejoną na koniec
 *  pytania o coś zupełnie innego („…czy ktoś mógł Panią zobaczyć? Okazuję dowód z akt: ekspertyza…"). */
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
    // Dowód POTWIERDZA wersję tej osoby: okazanie bez generowania pytania. Model dopytywał wtedy
    // „czy zauważył Pan kogoś" — drugi raz o to samo, co padło chwilę wcześniej. Szablon nie kosztuje
    // wywołania i nie powtarza wątku.
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId)!;
    const cited = caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId)!;
    questionText = presentationTemplate(cited, target, caseData);
  } else if (isReactivePhase) {
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId)!;
    const cited = action.citedEvidenceId ? caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId) : undefined;
    const generated = await generateProsecutorQuestion({
      phase: action.phase,
      target,
      scriptedTemplate: action.questionText,
      expectedFacts: action.expectedFacts ?? [],
      deepeningTemplates: action.deepeningTemplates,
      availableTopics: action.availableTopics,
      // Model dostaje WYŁĄCZNIE sprzeczności dotyczące tego świadka.
      crossWitnessContradictions: crossWitnessCache.filter(
        (c) => c.statementA.suspectId === action.targetSuspectId || c.statementB.suspectId === action.targetSuspectId
      ),
      // Pytania szczegółowe, doprecyzowanie i dociśnięcie czyta się z WŁASNYCH słów świadka.
      mode:
        action.phase === 'pytania_szczegolowe' ||
        action.phase === 'doprecyzowanie' ||
        action.focusKind === 'contradiction' ||
        action.focusKind === 'admission_gap'
          ? 'extract_from_swobodna'
          : 'default',
      established: establishedFor(target.id, caseData),
      // Wątek wskazany przez maszynę stanów prokurator MUSI podjąć.
      forcedFocus:
        (action.phase === 'doprecyzowanie' || action.focusKind === 'contradiction' || action.focusKind === 'admission_gap') &&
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
  // Ostatnie pytanie prokuratora — kontekst dla InsultCheck i Parsera (rozwiązywanie odniesień).
  const lastProsecutorMsg = [...messages].reverse().find((m) => m.sender === 'prosecutor');
  const lastQ = lastProsecutorMsg?.text ?? '';

  // Tura równoległa: klasyfikacja odpowiedzi (8B), Parser (70B) i pytanie prokuratora (70B) startują
  // razem — jedno po drugim przy wolnym dostawcy dawałyby kilkadziesiąt sekund czekania. Pytanie
  // powstaje dla akcji wybranej na stanie SPRZED tej odpowiedzi; gdy fakty z odpowiedzi zmienią decyzję
  // (pęknięcie do dociśnięcia), pytanie jest generowane jeszcze raz — tylko wtedy tura czeka dłużej.
  const cacheBefore = getCrossWitnessCache();
  onStep?.('strategist');
  const preAction = pickProsecutorAction(messages, caseData, cacheBefore, admissions);
  const preQuestion = generateQuestionFor(preAction, messages, caseData, cacheBefore);
  // Nieobsłużone odrzucenie spekulacji nie może wysypać tury — błąd obsłuży ścieżka, która jej użyje.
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
    // Odpowiedź na pouczenie („rozumiem") to potwierdzenie formalności, nie zeznanie — nie daje faktów.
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
            // Przyznanie do ataku we wcześniejszej odpowiedzi — wtedy samo „nie chciałem jej skrzywdzić" też się liczy.
            priorAct: sessionFindings().admissions.some((a) => a.suspectId === newAnswer.suspectId && a.scope === 'act'),
          }
        : undefined
    ).catch((e): ParseResult => {
      console.warn('[pipeline] Parser failed (non-fatal):', e);
      // Odpowiedź z treścią, z której nic nie odczytano, jest oznaczona — nie znika po cichu.
      return newAnswer.text.trim().length >= 60 && !answersPouczenie ? { ...NO_PARSE, factsMissing: true } : NO_PARSE;
    });

    // Najpierw rzeczowość odpowiedzi: przy obrazie, bełkocie albo odpowiedzi nie na temat prokurator
    // napomina i powtarza pytanie — wyniki Parsera i pytanie spekulacyjne są wtedy pomijane.
    const relevance = await relevanceP;
    if (needsAdmonition(relevance.category)) {
      const target = caseData.suspects.find((s) => s.id === newAnswer.suspectId)!;
      const addr = target.gender === 'F' ? `Pani ${target.fullName.split(' ').slice(-1)[0]}` : `Panie ${target.fullName.split(' ').slice(-1)[0]}`;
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
    // Decyzja na stanie PO tej odpowiedzi — z jej przyznaniami i ustaleniami.
    const turnAdmissions = (parseResult.admissions ?? []).map((a) => ({ suspectId: newAnswer.suspectId, scope: a.scope }));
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
    // Nazwy miejsc idą do geokodowania mapy. Oś czasu powstaje z faktów (`claims`), nie z osobnego pola.
    extractedLocations: parseResult.extractedLocations,
    contradictionPolarity: parseResult.contradictionPolarity,
    evasiveAnswer: parseResult.evasive,
    // Przyznanie, motyw i odwołanie wersji — osobne pola, nie flagi przy losowej encji.
    admissions: parseResult.admissions,
    motives: parseResult.motives,
    circumstances: parseResult.circumstances,
    retraction: parseResult.retraction,
    claims: parseResult.claims,
    ...(parseResult.factsMissing ? { factsMissing: true } : {}),
    turnFindings,
    // Nota o sprzeczności pochodzi z ustalenia silnika, nie z opisu modelu — ten sam tekst trafia
    // do rozmowy, na oś czasu i do raportu.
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
