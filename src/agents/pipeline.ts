import { Message, LLMResponse, CaseData, InterrogationPhase, CharacterBrief, FactSpec, CrossWitnessContradiction, ParseResult } from '../types';
import { runParser } from './Parser';
import { generateProsecutorQuestion } from './Prosecutor';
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

export { ACTIVE_PROVIDER } from './llmClient';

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
  targetSuspectId: 'S1' | 'S2' | 'S3';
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
}

function countProsecutorQuestionsTo(messages: Message[], suspectId: string): number {
  // Napomnienia nie liczą się do progresji fazy.
  return messages.filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition
  ).length;
}

function alreadyConfrontedEvidence(messages: Message[]): Set<string> {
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

function pickProsecutorAction(messages: Message[], caseData: CaseData): ProsecutorAction {
  const qPerSuspect: Record<string, number> = {
    S1: countProsecutorQuestionsTo(messages, 'S1'),
    S2: countProsecutorQuestionsTo(messages, 'S2'),
    S3: countProsecutorQuestionsTo(messages, 'S3'),
  };

  // ── Faza 1: POUCZENIE — every suspect gets one (art. 300 KPK procedural requirement) ──
  // qPerSuspect[id] === 0 means they haven't been addressed yet, needs pouczenie first
  const needsPouczenie = (['S1', 'S2', 'S3'] as const).find((id) => qPerSuspect[id] === 0);
  if (needsPouczenie) {
    const target = caseData.suspects.find((s) => s.id === needsPouczenie)!;
    const g = genderedForms(target);
    const body = `zgodnie z art. 300 Kodeksu Postępowania Karnego informuję o przysługujących ${g.panuPani} prawach: prawo do odmowy składania wyjaśnień, prawo do obrońcy z urzędu lub z wyboru, prawo do składania wniosków dowodowych. Proszę o swobodną wypowiedź na temat sprawy.`;
    return {
      phase: 'pouczenie',
      targetSuspectId: needsPouczenie,
      questionText: composeQuestion(buildAddressing(target), body),
    };
  }

  // ── Faza 2: SWOBODNA WYPOWIEDŹ — every suspect gets one (after pouczenie, qPerSuspect[id] === 1) ──
  const needsOpening = (['S1', 'S2', 'S3'] as const).find((id) => qPerSuspect[id] === 1);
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

  // ── Faza 3: PYTANIA SZCZEGÓŁOWE — each suspect gets exactly one (after pouczenie + swobodna, qPerSuspect[id] === 2) ──
  const needsSzczegolowe = (['S1', 'S2', 'S3'] as const).find((id) => qPerSuspect[id] === 2);
  if (needsSzczegolowe) {
    const target = caseData.suspects.find((s) => s.id === needsSzczegolowe)!;
    const entry = caseData.szczegolowePerSuspect[needsSzczegolowe];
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
  const nextEvidenceId = caseData.confrontationSequence.find((id) => !used.has(id));

  // Tracking weryfikacji przez Message.verificationIdx zamiast porównywania tekstu.
  const usedVerificationIdx = new Set<number>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || m.isAdmonition) continue;
    if (typeof m.verificationIdx === 'number') usedVerificationIdx.add(m.verificationIdx);
  }

  // Check if last 2 prosecutor questions in konfrontacja phase both targeted S3 (the accused)
  const last2ProsecutorTargets = messages
    .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
    .slice(-2)
    .map((m) => m.suspectId);
  const accusedId = caseData.suspects.find((s) => !s.truthful)?.id ?? 'S3';
  const consecutiveAccusedConfrontations =
    last2ProsecutorTargets.length === 2 && last2ProsecutorTargets.every((id) => id === accusedId);

  // Try inserting a verification question if we just had 2 in a row on the accused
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
  }

  if (nextEvidenceId) {
    const evidence = caseData.keyEvidence.find((e) => e.id === nextEvidenceId);
    if (evidence?.confrontation) {
      const target = caseData.suspects.find((s) => s.id === evidence.confrontation.targetSuspectId)!;
      return {
        phase: 'konfrontacja',
        targetSuspectId: target.id,
        questionText: composeQuestion(buildAddressing(target), evidence.confrontation.text),
        citedEvidenceId: nextEvidenceId,
        expectedFacts: evidence.confrontation.expectedFacts ?? [],
        deepeningTemplates: evidence.confrontation.deepeningTemplates,
        availableTopics: evidence.confrontation.availableTopics,
      };
    }
  }

  // ── Faza 5: werdykt ──
  // Direct to S3 (the accused) for stylistic consistency
  const accusedTarget = caseData.suspects.find((s) => !s.truthful) ?? caseData.suspects[2];
  return {
    phase: 'werdykt',
    targetSuspectId: accusedTarget.id,
    questionText: caseData.verdictTemplate,
    verdict: caseData.verdictTemplate,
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
  // Najpierw sprawdzamy czy odpowiedź świadka jest rzeczowa. Jeśli nie, prokurator napomina
  // i powtarza pytanie zamiast iść dalej.
  if (newAnswer) {
    const lastProsecutorMsg = [...messages].reverse().find((m) => m.sender === 'prosecutor');
    const lastQ = lastProsecutorMsg?.text ?? '';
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
          targetSuspectId: newAnswer.suspectId as 'S1' | 'S2' | 'S3',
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

  // Pick prosecutor action deterministically (instant — no LLM call)
  onStep?.('strategist');
  const action = pickProsecutorAction(messages, caseData);

  // Parser runs on the new answer if there is one — extracts entities for graph/timeline
  let parseResult: ParseResult = { extractedEntities: [], detectedContradiction: null };
  if (newAnswer) {
    onStep?.('parser');
    try {
      parseResult = await runParser(newAnswer.text, newAnswer.suspectId, caseData);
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
  if (isReactivePhase) {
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
      citedEvidence: cited?.confrontation
        ? {
            id: cited.id,
            label: cited.label,
            description: cited.description,
            text: cited.confrontation.text,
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
