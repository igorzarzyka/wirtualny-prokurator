import { Message, LLMResponse, CaseData, InterrogationPhase, CharacterBrief, FactSpec, CrossWitnessContradiction, ParseResult, SuspectId } from '../types';
import { runParser } from './Parser';
import { generateProsecutorQuestion, generateVerificationQuestion } from './Prosecutor';
import { checkAnswerRelevance } from './InsultCheck';
import { analyzeCrossWitness } from './CrossWitnessAnalyzer';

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

/** Gender-aware Polish forms — eliminates "Pan/Pani" fallback when gender is known. */
function genderedForms(suspect: CharacterBrief) {
  return suspect.gender === 'F'
    ? { panPani: 'Pani', panuPani: 'Pani', robil: 'robiła' }
    : { panPani: 'Pan', panuPani: 'Panu', robil: 'robił' };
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
  // Napomnienia nie liczą się do progresji fazy.
  return messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition
  ).length;
}

/** Sekwencja konfrontacji: skryptowa jeśli istnieje; inaczej budowana z dowodów —
 *  najpierw alibi prawdomównych, potem dowody obciążające kłamcę (spójny ciąg dramaturgiczny).
 *  Eksportowana, żeby UI (panel "Dowody Konfrontacji") pokazywał tę samą kolejność,
 *  z której faktycznie korzysta przesłuchanie — nie surowe, często puste `caseData.confrontationSequence`. */
export function effectiveConfrontationSequence(caseData: CaseData): string[] {
  if (caseData.confrontationSequence && caseData.confrontationSequence.length > 0) {
    return caseData.confrontationSequence;
  }
  const isVictimEvent = (e: CaseData['keyEvidence'][number]) =>
    e.id === 'ev-ofiara' || e.label.toLowerCase().includes('ofiar');
  const candidates = caseData.keyEvidence.filter((e) => !isVictimEvent(e) && e.suspectIds.length > 0);
  // Czysto strukturalna heurystyka, bez znajomości winy z góry: dowody dotyczące wielu osób
  // (wspólny kontekst, alibi) budują scenę najpierw; dowody wskazujące wąsko na jedną osobę
  // (z natury najbardziej konfrontacyjne) zostają na koniec.
  const broad = candidates.filter((e) => e.suspectIds.length > 1);
  const narrow = candidates.filter((e) => e.suspectIds.length === 1);
  return [...broad.map((e) => e.id), ...narrow.map((e) => e.id)];
}

/** Domyślna konfrontacja dla dowodu bez skryptu: target = kogo dowód wymienia, tekst z opisu.
 *  LLM Prosecutora formułuje z tego naturalne pytanie w kontekście dotychczasowych zeznań. */
function defaultConfrontation(
  evidence: CaseData['keyEvidence'][number],
  caseData: CaseData
): { targetSuspectId: SuspectId; text: string } {
  const target = (evidence.suspectIds[0] as SuspectId) ?? caseData.suspects[0].id;
  return {
    targetSuspectId: target,
    text: `w aktach sprawy znajduje się dowód: ${evidence.label}${evidence.time ? ` (godz. ${evidence.time})` : ''}. ${evidence.description} Proszę się do tego odnieść.`,
  };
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

export function pickProsecutorAction(messages: Message[], caseData: CaseData): ProsecutorAction {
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
    const others = caseData.suspects.filter((s) => s.id !== last2ProsecutorTargets[1]);
    if (nextVerification < 0 && dynamicUsed < 3 && others.length > 0 && nextEvidenceId) {
      const target = others[dynamicUsed % others.length];
      return {
        phase: 'konfrontacja',
        targetSuspectId: target.id,
        questionText: composeQuestion(
          buildAddressing(target),
          'czy może się Pan odnieść do wersji wydarzeń przedstawianej przez pozostałych przesłuchiwanych — czy coś z Pana wiedzy ją potwierdza lub podważa?'
        ),
        verificationIdx: 1000 + dynamicUsed,
        dynamicVerification: true,
        expectedFacts: [],
      };
    }
  }

  if (nextEvidenceId) {
    const evidence = caseData.keyEvidence.find((e) => e.id === nextEvidenceId);
    if (evidence) {
      // Skryptowa konfrontacja gdy jest; inaczej domyślna zbudowana z opisu dowodu —
      // LLM prokuratora sformułuje z niej naturalne pytanie w kontekście zeznań.
      const conf = evidence.confrontation ?? defaultConfrontation(evidence, caseData);
      const target = caseData.suspects.find((s) => s.id === conf.targetSuspectId);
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

  // ── Faza 5: werdykt ──
  // Kieruj do ostatnio przepytywanej osoby dla spójności stylistycznej — bez znajomości
  // "kto jest sprawcą" z góry. Brak skryptowego werdyktu → placeholder; finalny tekst
  // składa App z VerdictReasoning (LLM, wyprowadzone samodzielnie z transkryptu).
  const accusedTarget =
    caseData.suspects.find((s) => s.id === lastProsecutorTargetId(messages)) ??
    caseData.suspects[caseData.suspects.length - 1];
  const verdictText =
    caseData.verdictTemplate?.trim() ||
    'Przesłuchanie zakończone. Prokurator formułuje akt oskarżenia na podstawie zgromadzonego materiału dowodowego…';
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
  _confrontedContradictions: string[],
  onStep?: (step: AgentStep) => void
): Promise<LLMResponse> {
  // Ostatnie pytanie prokuratora — kontekst dla InsultCheck i Parsera (rozwiązywanie odniesień).
  const lastProsecutorMsg = [...messages].reverse().find((m) => m.sender === 'prosecutor');
  const lastQ = lastProsecutorMsg?.text ?? '';

  // Najpierw sprawdzamy czy odpowiedź świadka jest rzeczowa. Jeśli nie, prokurator napomina
  // i powtarza pytanie zamiast iść dalej.
  if (newAnswer) {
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
  const action = pickProsecutorAction(messages, caseData);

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
      const newAnalysis = await analyzeCrossWitness(messages, caseData);
      if (newAnalysis.length > 0) crossWitnessCache = newAnalysis;
      lastAnalysisTurnCount = suspectTurnCount;
    } catch (e) {
      console.warn('[pipeline] CrossWitnessAnalyzer failed (non-fatal):', e);
    }
  }

  // W fazach reaktywnych prokurator generuje pytanie kontekstowo. Przy błędzie wracamy do skryptu.
  let questionText = action.questionText;
  const isReactivePhase =
    action.phase === 'pytania_szczegolowe' || action.phase === 'konfrontacja';
  if (action.dynamicVerification) {
    // Dynamiczna weryfikacja: prokurator generuje pytanie do świadka na podstawie zeznań
    // osoby, wobec której właśnie skupiła się rozmowa (nie z góry znanego "sprawcy").
    // Fallback = generic tekst z akcji.
    const recentFocus = caseData.suspects.find((s) => s.id === lastProsecutorTargetId(messages));
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId);
    if (recentFocus && target) {
      const llmText = await generateVerificationQuestion(recentFocus, target, messages, caseData);
      if (llmText) questionText = llmText;
    }
  } else if (isReactivePhase) {
    const target = caseData.suspects.find((s) => s.id === action.targetSuspectId)!;
    const cited = action.citedEvidenceId
      ? caseData.keyEvidence.find((e) => e.id === action.citedEvidenceId)
      : undefined;
    const llmText = await generateProsecutorQuestion({
      phase: action.phase,
      target,
      scriptedTemplate: action.questionText,
      expectedFacts: action.expectedFacts ?? [],
      deepeningTemplates: action.deepeningTemplates,
      availableTopics: action.availableTopics,
      crossWitnessContradictions: crossWitnessCache,
      // W szczegółowych pytaniach prokurator czyta swobodną świadka, w innych fazach trzyma się skryptu.
      mode: action.phase === 'pytania_szczegolowe' ? 'extract_from_swobodna' : 'default',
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
    if (llmText) questionText = llmText;
  }

  return {
    nextQuestion: questionText,
    targetSuspectId: action.targetSuspectId,
    extractedEntities: parseResult.extractedEntities,
    detectedContradiction: parseResult.detectedContradiction,
    verdict: action.verdict ?? null,
    currentPhase: action.phase,
    citedEvidenceId: action.citedEvidenceId,
    verificationIdx: action.verificationIdx,
  };
}
