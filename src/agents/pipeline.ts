import { Message, LLMResponse, CaseData, InterrogationPhase, CharacterBrief, FactSpec, CrossWitnessContradiction, FocusKind, ParseResult, SuspectId, AdmissionScope } from '../types';
import { runParser } from './Parser';
import { generateProsecutorQuestion, generateVerificationQuestion } from './Prosecutor';
import { checkAnswerRelevance } from './InsultCheck';
import { analyzeCrossWitness } from './CrossWitnessAnalyzer';
import { confrontableEvidence } from '../lib/caseAccess';
import { hasRelationshipContext } from './caseContext';
import { suspectLink } from '../lib/suspectLinks';

// Re-eksport dla dotychczasowych importów (testy) — właściwa logika mieszka w lib.
export { suspectLink };

/** Limit fazy doprecyzowania — jawna dźwignia kosztu, liczona NA OSOBĘ. Zero dodatkowych
 *  wywołań modelu, gdy nic nie zostało otwarte. Wcześniejszy limit „4 na całą sesję" nie
 *  skalował się z liczbą przesłuchiwanych: przy czterech osobach wychodziło jedno pytanie na
 *  głowę, a raport testera słusznie wytknął płytkość przesłuchania. */
export const MAX_FOLLOW_UPS_PER_SUSPECT = 2;

// Krzyżowa analiza sprzeczności uruchamia się co kilka tur, żeby nie spowalniać każdej wymiany.
let crossWitnessCache: CrossWitnessContradiction[] = [];
let lastAnalysisTurnCount = 0;
const ANALYSIS_INTERVAL = 3;

export function resetCrossWitnessCache() {
  crossWitnessCache = [];
  lastAnalysisTurnCount = 0;
}

export function getCrossWitnessCache(): CrossWitnessContradiction[] {
  return crossWitnessCache;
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

/** Gender-aware Polish forms — eliminates "Pan/Pani" fallback when gender is known.
 *  `panaPani` to dopełniacz („z Pana wiedzy" / „z Pani wiedzy"), `zeznal` to czas przeszły —
 *  bez nich teksty wołające o te formy były zaszyte w rodzaju męskim niezależnie od płci
 *  świadka, więc kobieta dostawała pytanie „czy może się Pan odnieść… z Pana wiedzy". */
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
  // pytaniem — a był zapisywany jak zwykła wiadomość prokuratora do ostatnio przesłuchiwanej osoby,
  // więc jej karta w KAŻDEJ sprawie pokazywała o jedno pytanie więcej niż odpowiedzi („6 pytań,
  // 5 odpowiedzi") i wyglądało to na zgubioną odpowiedź.
  return messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition && m.phase !== 'werdykt'
  ).length;
}

/** Odpowiedzi osoby, które naprawdę są odpowiedziami. Wypowiedź, bezpośrednio po której prokurator
 *  musiał napomnieć (obelga, bełkot, odpowiedź nie na temat), nie jest odpowiedzią — osoba i tak
 *  odpowiada ponownie na powtórzone pytanie. Napomnienie nie liczy się jako pytanie, więc bez tej reguły
 *  karta pokazywała więcej odpowiedzi niż pytań („6 pytań, 7 odpowiedzi"). */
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

/** Odmowa składania wyjaśnień to prawo przesłuchiwanego, a nie odpowiedź „nie na temat". Napominanie
 *  za nią byłoby błędem proceduralnym w każdej sprawie — a tryb automatyczny generuje dokładnie taką
 *  odmowę, gdy odpowiedź modelu się nie powiedzie. */
const LAWFUL_REFUSAL =
  /(odmawiam\s+(?:składania\s+)?(?:wyjaśnień|zeznań|odpowiedzi)|korzystam\s+z\s+prawa\s+do\s+odmowy|nie\s+będę\s+składa(?:ć|ł|ła)\s+wyjaśnień)/i;

export function isLawfulRefusal(text: string): boolean {
  return LAWFUL_REFUSAL.test(text ?? '');
}

/** Sekwencja konfrontacji: skryptowa jeśli istnieje; inaczej budowana z dowodów.
 *
 *  Dwa błędy, które ta funkcja miała i które kasowały materiał dowodowy w KAŻDEJ sprawie:
 *  1. `label.toLowerCase().includes('ofiar')` wycinał każdy dowód z tym rdzeniem w nazwie —
 *     „Telefon ofiary", „Rana ofiary", nawet „Akt ofiarowania". Konfrontacja jest JEDYNĄ drogą
 *     dowodu do grafu, osi czasu, licznika i cytowania, więc taki dowód znikał z całego UI.
 *     Rolę dowodu niesie teraz zadeklarowane `kind`, nigdy treść etykiety.
 *  2. `e.suspectIds.length > 0` wyrzucał do kosza dowód, którego autor nie przypisał nikomu.
 *     Brak przypisania to nie powód do skasowania — taki dowód idzie na KONIEC kolejki.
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

  // Skryptowa sekwencja ustala KOLEJNOŚĆ, nigdy ZAKRES. Dwa błędy naprawione tu naraz:
  //  1. Dowód pominięty przez autora w skrypcie nie miał JAK trafić do konfrontacji — e-mail
  //     obciążający świadka nie padł w żadnej sesji, choć leżał w aktach. Teraz dopisujemy
  //     wszystkie pozostałe dowody na koniec kolejki.
  //  2. Id w skrypcie bez odpowiadającego dowodu (literówka, dowód usunięty w edytorze, id
  //     miejsca zdarzenia) BLOKOWAŁO całą dalszą konfrontację: faza 4 wybierała je w kółko,
  //     nie znajdowała dowodu, spadała niżej — i nigdy nie oznaczała go jako zużyte, więc żaden
  //     następny dowód z sekwencji nie dochodził do głosu.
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
  return {
    targetSuspectId: target,
    text: `w aktach sprawy znajduje się dowód: ${evidence.label}${evidence.time ? ` (godz. ${evidence.time})` : ''}. ${evidence.description} Proszę się do tego odnieść.`,
  };
}

/** Wątek otwarty, czyli coś, co pozostaje niewyjaśnione po wyczerpaniu konfrontacji:
 *  dowód dotyczący osoby, którego jej nie przedstawiono, albo rozbieżność z innym świadkiem,
 *  której z nikim nie podjęto.
 *
 *  Powód istnienia: głębokość przesłuchania była wcześniej funkcją WYŁĄCZNIE liczby dowodów.
 *  Osoba, której nie dotyczył żaden dowód, dostawała dokładnie trzy pytania i znikała z
 *  przesłuchania — choćby jej wersja kłóciła się z zeznaniami wszystkich pozostałych. */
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

  // Odpowiedź wymijająca na pytanie o konkret, której prokurator jeszcze nie docisnął. Świadka,
  // którego nie obciąża żaden dokument, dało się wcześniej przesłuchać samymi ogólnikami.
  const pressedEvasive = new Set<string>();
  for (const m of messages) {
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.focusKind === 'evasive' && m.focusRef) {
      pressedEvasive.add(m.focusRef);
    }
  }
  for (const m of messages) {
    if (m.sender === 'suspect' && m.isEvasive && !pressedEvasive.has(m.id)) {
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

export function pickProsecutorAction(
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  admissions: AdmissionSummary[] = []
): ProsecutorAction {
  const allSuspectIds = caseData.suspects.map((s) => s.id);
  const qPerSuspect: Record<string, number> = {};
  for (const id of allSuspectIds) {
    qPerSuspect[id] = countProsecutorQuestionsTo(messages, id);
  }

  // ── Faza 1: POUCZENIE — every suspect gets one (art. 300 KPK procedural requirement) ──
  const needsPouczenie = allSuspectIds.find((id) => qPerSuspect[id] === 0);
  if (needsPouczenie) {
    const target = caseData.suspects.find((s) => s.id === needsPouczenie)!;
    const g = genderedForms(target);
    // Czysto formalne pouczenie — BEZ zaproszenia do pełnej wypowiedzi (to zadanie Fazy 2).
    // Obie fazy to statyczny szablon bez LLM; gdyby pouczenie też prosiło o opowiedzenie
    // wieczoru, świadek odpowiadałby na to samo pytanie dwukrotnie, dla każdej sprawy.
    const body = `zgodnie z art. 300 Kodeksu Postępowania Karnego informuję o przysługujących ${g.panuPani} prawach: prawo do odmowy składania wyjaśnień, prawo do obrońcy z urzędu lub z wyboru, prawo do składania wniosków dowodowych. Proszę potwierdzić, że rozumie ${g.panPani} powyższe pouczenie.`;
    return {
      phase: 'pouczenie',
      targetSuspectId: needsPouczenie,
      questionText: composeQuestion(buildAddressing(target), body),
    };
  }

  // ── Faza 2: SWOBODNA WYPOWIEDŹ — every suspect gets one (after pouczenie, qPerSuspect[id] === 1) ──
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

  // ── Faza 4: konfrontacja — cycle through confrontationSequence with verification interspersed ──
  // After every 2 consecutive S3 confrontations, insert one verification question to S1/S2
  // for narrative balance (so truthful witnesses get more screen time).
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
          // Rodzaj brany z danych świadka — wcześniej tekst był zaszyty w rodzaju męskim
          // i kobieta dostawała pytanie „czy może się Pan odnieść… z Pana wiedzy".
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
      // Adresat spoza sprawy (literówka w scenariuszu, id z innej sprawy) nie może kasować dowodu:
      // wcześniej faza 4 po cichu spadała niżej i taki dowód nie był okazany NIKOMU.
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
  // Bez tej fazy głębokość przesłuchania była funkcją WYŁĄCZNIE liczby dowodów: osoba, której
  // nie dotyczył żaden dowód, dostawała dokładnie 3 pytania i znikała z przesłuchania, choćby
  // jej wersja kłóciła się z zeznaniami innych. Limity to jawna dźwignia kosztu — zero
  // dodatkowych wywołań modelu, gdy nic nie zostało otwarte.
  const threads = openThreads(messages, caseData, crossWitness, admissions);
  if (threads.length > 0) {
    // Limit liczy WYŁĄCZNIE pytania tej fazy (tracker `phase` na wiadomości). Stary licznik
    // brał każde pytanie z oznaczonym wątkiem — a takie oznaczenie dostają też pytania
    // szczegółowe i konfrontacje — więc limit był wyczerpany, zanim faza się zaczęła.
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
      .filter(({ t }) => usedBy(t) < MAX_FOLLOW_UPS_PER_SUSPECT)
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
            ? `proszę odnieść się do rozbieżności między ${g.panaPani} zeznaniem a zeznaniem innej przesłuchiwanej osoby w kwestii: ${conflict.subject || conflict.topic}.`
            : thread.kind === 'evasive'
              ? 'proszę odpowiedzieć konkretnie na wcześniejsze pytanie — podać nazwiska, godziny i treść, o które padło pytanie, bo dotychczasowa odpowiedź ich nie zawierała.'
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
  // Komunikat zamykający jest NEUTRALNY i nie należy do nikogo. Wcześniej brzmiał „Prokurator
  // formułuje akt oskarżenia…" (albo był skryptowym werdyktem z nazwiskiem sprawcy) i lądował
  // pod zakładką ostatnio przesłuchiwanej osoby — także takiej z żelaznym alibi. Stanowisko
  // wobec KAŻDEJ osoby UI pokazuje osobno, dopiero po analizie materiału.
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

// ─── Main pipeline entry ───────────────────────────────────────────────────────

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

  // Najpierw sprawdzamy czy odpowiedź świadka jest rzeczowa. Jeśli nie, prokurator napomina
  // i powtarza pytanie zamiast iść dalej.
  if (newAnswer && !isLawfulRefusal(newAnswer.text)) {
    try {
      const relevance = await checkAnswerRelevance(newAnswer.text, lastQ);
      if (relevance.category !== 'serious') {
        const target = caseData.suspects.find((s) => s.id === newAnswer.suspectId)!;
        const addr = target.gender === 'F' ? `Pani ${target.fullName.split(' ').slice(-1)[0]}` : `Panie ${target.fullName.split(' ').slice(-1)[0]}`;
        const lead =
          relevance.category === 'insult'
            ? `${addr}, świadek zachowuje się nieadekwatnie i obraża sąd.`
            : relevance.category === 'gibberish'
              ? `${addr}, świadek udzielił odpowiedzi niezrozumiałej.`
              : `${addr}, świadek nie udzielił odpowiedzi na zadane pytanie.`;
        const admonitionText = `${lead} Przypominam o treści art. 175 Kodeksu Postępowania Karnego — świadek ma obowiązek mówić prawdę i odpowiadać rzeczowo. Powtarzam pytanie: ${lastQ.replace(/^[^,]+,\s*/, '').trim()}`;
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
    } catch (e) {
      console.warn('[pipeline] InsultCheck failed, treating as serious:', e);
    }
  }

  // Maszyna stanów wybiera akcję prokuratora — deterministycznie, bez wywołania LLM.
  onStep?.('strategist');
  const action = pickProsecutorAction(messages, caseData, crossWitnessCache, admissions);

  // Parser analizuje nową odpowiedź świadka i wyciąga z niej encje na potrzeby grafu i osi czasu.
  let parseResult: ParseResult = { extractedEntities: [], detectedContradiction: null };
  if (newAnswer) {
    onStep?.('parser');
    try {
      parseResult = await runParser(newAnswer.text, newAnswer.suspectId, caseData, lastQ);
    } catch (e) {
      console.warn('[pipeline] Parser failed (non-fatal):', e);
    }
  }

  onStep?.('questioner');

  // Analiza krzyżowych sprzeczności co kilka tur — wynik trafia do prokuratora i werdyktu.
  const suspectTurnCount = messages.filter((m) => m.sender === 'suspect').length;
  if (suspectTurnCount >= 2 && suspectTurnCount - lastAnalysisTurnCount >= ANALYSIS_INTERVAL) {
    try {
      // Pusty wynik TEŻ zastępuje cache. Wcześniejszy warunek `length > 0` czynił zły wsad
      // lepkim: raz wykryta bzdura wracała do każdego kolejnego pytania do końca sesji, nawet
      // gdy późniejsze zeznania ją rozwiązały. Brak sprzeczności to informacja, nie brak danych.
      crossWitnessCache = await analyzeCrossWitness(messages, caseData);
      lastAnalysisTurnCount = suspectTurnCount;
    } catch (e) {
      console.warn('[pipeline] CrossWitnessAnalyzer failed (non-fatal):', e);
    }
  }

  // W fazach reaktywnych prokurator generuje pytanie kontekstowo. Przy błędzie wracamy do skryptu.
  let questionText = action.questionText;
  // Temat faktycznie podjęty przez prokuratora. Domyślnie ten wskazany przez maszynę stanów,
  // ale gdy pytanie generuje model, wraca temat, który naprawdę trafił do promptu.
  let focusKind = action.focusKind;
  let focusRef = action.focusRef;
  const isReactivePhase =
    action.phase === 'pytania_szczegolowe' ||
    action.phase === 'konfrontacja' ||
    action.phase === 'doprecyzowanie';
  if (action.dynamicVerification) {
    // Dynamiczna weryfikacja: prokurator generuje pytanie do świadka na podstawie zeznań
    // osoby, wobec której właśnie skupiła się rozmowa (nie z góry znanego "sprawcy").
    // Fallback = generic tekst z akcji.
    const recentFocus = caseData.suspects.find((s) => s.id === lastProsecutorTargetId(messages));
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId);
    if (recentFocus && target) {
      const llmText = await generateVerificationQuestion(recentFocus, target, messages, caseData, action.linkReason);
      if (llmText) questionText = llmText;
    }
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
      // Model dostaje WYŁĄCZNIE sprzeczności dotyczące tego świadka. Wcześniej dostawał całą
      // listę z miękką instrukcją „użyj, JEŚLI dotyczy" — ocena trafności spadała na model,
      // który potrafił skonfrontować świadka z rozbieżnością między dwiema innymi osobami.
      crossWitnessContradictions: crossWitnessCache.filter(
        (c) =>
          c.statementA.suspectId === action.targetSuspectId ||
          c.statementB.suspectId === action.targetSuspectId
      ),
      // Pytania szczegółowe i doprecyzowanie czyta się z faktycznych zeznań świadka; tylko
      // konfrontacja trzyma się skryptowego dowodu.
      mode:
        action.phase === 'pytania_szczegolowe' || action.phase === 'doprecyzowanie'
          ? 'extract_from_swobodna'
          : 'default',
      // W doprecyzowaniu wątek wskazuje maszyna stanów i prokurator MUSI podjąć właśnie ten.
      // Gdy wybierał temat sam, potrafił wziąć inny — wskazany zostawał otwarty i wracał.
      forcedFocus:
        action.phase === 'doprecyzowanie' && action.focusKind && action.focusRef
          ? { kind: action.focusKind, ref: action.focusRef }
          : undefined,
      // Dowód bez skryptowej konfrontacji dostaje tekst zbudowany z opisu (defaultConfrontation).
      citedEvidence: cited
        ? {
            id: cited.id,
            label: cited.label,
            description: cited.description,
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

  return {
    nextQuestion: questionText,
    targetSuspectId: action.targetSuspectId,
    extractedEntities: parseResult.extractedEntities,
    // Te trzy pola były wyliczane przez Parsera i gubione dokładnie tutaj: pipeline przepisywał
    // do wyniku wyłącznie encje i tekst sprzeczności. Przedziały czasowe („byłem tam od 19:30
    // do 23:30") to najpilniej pilnowane pole promptu Parsera, a mimo to nie miały jak dotrzeć
    // na oś czasu; nazwy miejsc nie miały jak trafić do geokodowania; wydźwięk sprzeczności nie
    // miał jak pokolorować grafu. Dotyczyło to każdej sprawy i każdej odpowiedzi świadka.
    extractedTimeRanges: parseResult.extractedTimeRanges,
    extractedLocations: parseResult.extractedLocations,
    contradictionPolarity: parseResult.contradictionPolarity,
    evasiveAnswer: parseResult.evasive,
    // Przyznanie, motyw i odwołanie wersji — osobne pola, nie flagi przy losowej encji.
    admissions: parseResult.admissions,
    motive: parseResult.motive,
    retraction: parseResult.retraction,
    detectedContradiction: parseResult.detectedContradiction,
    verdict: action.verdict ?? null,
    currentPhase: action.phase,
    citedEvidenceId: action.citedEvidenceId,
    verificationIdx: action.verificationIdx,
    focusKind,
    focusRef,
  };
}
