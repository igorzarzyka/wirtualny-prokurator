import { useEffect, useMemo, useRef, useState } from 'react';
import { AVAILABLE_CASES } from './cases';
import { ensureEvidenceFacts } from './agents/EvidenceFacts';
import { asErrorLike } from './agents/llmClient';
import {
  AgentStep,
  countProsecutorQuestionsTo,
  getCrossWitnessCache,
  resetCrossWitnessCache,
  resetSessionUsage,
  runInterrogationPipeline,
} from './agents/pipeline';
import { recomputeFindings, sessionClaims, sessionEvidence, sessionFindings } from './agents/sessionFacts';
import { generateSuspectAnswer } from './agents/Suspect';
import { generateVerdictReasoning, normalizeVerdictReasoning } from './agents/VerdictReasoner';
import { ChatPanel } from './components/chat/ChatPanel';
import { PrintableProtocol } from './components/report/PrintableProtocol';
import { ReportModal } from './components/report/ReportModal';
import { VerdictModal } from './components/report/VerdictModal';
import { EvidencePanel } from './components/session/EvidencePanel';
import { SessionErrorBar } from './components/session/SessionErrorBar';
import { SessionHeader } from './components/session/SessionHeader';
import { CaseSelectionScreen } from './components/splash/CaseSelectionScreen';
import { CaseTimeline, TimelineEvent } from './components/timeline/CaseTimeline';
import { useCaseLibrary } from './hooks/useCaseLibrary';
import { buildChronology } from './lib/chronology';
import { computeEvidenceCoverage } from './lib/evidenceCoverage';
import { admissionsForVerdict } from './lib/findings';
import { graphFromFacts } from './lib/graphFromFacts';
import { keyTimeline } from './lib/keyInfo';
import { assessSuspects, caseContradictions, contradictionTally } from './lib/suspectAssessment';
import { isSimilarLabel, sameQuote } from './lib/textLabels';
import { quoteAround, sentenceContaining } from './lib/timelineExtraction';
import { mergeConfirmedMoments, refutationOf, timelineFromFacts, type Refutation } from './lib/timelineFromFacts';
import { rangeWitnesses, suspectColor } from './lib/timelineMerge';
import { verdictHeadline } from './lib/verdictHeadline';
import {
  ActCircumstance,
  AdmissionScope,
  CaseData,
  InterrogationPhase,
  LLMResponse,
  LocationMention,
  Message,
  MotiveKind,
  SuspectId,
  VerdictReasoning,
} from './types';

export default function App() {
  const [step, setStep] = useState<'splash' | 'running' | 'summary'>('splash');
  const [selectedCase, setSelectedCase] = useState<CaseData | null>(null);
  const [interrogationMode, setInterrogationMode] = useState<'auto' | 'manual'>('auto');
  const [autoDelayMs, setAutoDelayMs] = useState<number>(2000);
  const [isSuspectThinking, setIsSuspectThinking] = useState(false);
  const interrogationModeRef = useRef<'auto' | 'manual'>('auto');
  const autoDelayMsRef = useRef<number>(2000);
  const [activeView, setActiveView] = useState<'graph' | 'map'>('graph');
  const [locationMentions, setLocationMentions] = useState<LocationMention[]>([]);
  // Sprawy użytkownika z localStorage. Błąd odczytu i uwagi z migracji pokazujemy na ekranie.
  const { allCases, isCustomCase, storageNotice, setStorageNotice, saveCase, removeCase } = useCaseLibrary();
  const [editorState, setEditorState] = useState<{ open: boolean; initial: CaseData | null }>({
    open: false,
    initial: null,
  });
  const [expandedSplashCase, setExpandedSplashCase] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [printView, setPrintView] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  // Przyznania z tej sesji (cytat potwierdzony przez Parser) — do werdyktu.
  const admissionsRef = useRef<Array<{ suspectId: string; quote: string; scope?: AdmissionScope }>>([]);
  // Powody podane przez osoby i odwołane wersje — do werdyktu.
  const motivesRef = useRef<Array<{ suspectId: string; quote: string; kind?: MotiveKind }>>([]);
  /** Okoliczności czynu opisane przez osoby (kategoria od Parsera). */
  const circumstancesRef = useRef<Array<ActCircumstance & { suspectId: string }>>([]);
  const retractionsRef = useRef<
    // Istotność dla zarzutu liczy silnik werdyktu, nie ten komponent.
    Array<{ suspectId: string; quote: string; earlierClaim?: string; evidenceId?: string }>
  >([]);
  const [focusedNodeId, setFocusedNodeIdRaw] = useState<string | null>(null);
  // Licznik żądań fokusu — ponowny klik w ten sam dowód też ma przenieść widok.
  const [focusSeq, setFocusSeq] = useState(0);
  const setFocusedNodeId = (id: string | null) => {
    setFocusedNodeIdRaw(id);
    setFocusSeq((n) => n + 1);
  };
  // Zakres grafu: karta jednego świadka (domyślnie) albo cały materiał.
  const [graphScope, setGraphScope] = useState<'suspect' | 'all'>('suspect');
  // Węzeł grafu pod kursorem — podświetla powiązane elementy osi czasu.
  const [hoveredGraphNodeId, setHoveredGraphNodeId] = useState<string | null>(null);
  // Pin mapy pod kursorem — działa tak samo jak węzeł grafu.
  const [hoveredMapMarker, setHoveredMapMarker] = useState<{ id: string; label: string } | null>(null);
  const [activeSuspectTab, setActiveSuspectTab] = useState<string>('S1');
  const [activeSuspectTarget, setActiveSuspectTarget] = useState<SuspectId>('S1');
  const caseData: CaseData = selectedCase ?? AVAILABLE_CASES[0];
  // Tryb Auto (model odpowiada za podejrzanego) wymaga scenariusza testowego.
  const hasTestScenario = caseData.suspects.some((s) => s.scenarioNotes?.trim());

  const saveCustomCase = (c: CaseData) => {
    saveCase(c);
    setSelectedCase(c);
    setEditorState({ open: false, initial: null });
  };

  const deleteCustomCase = (id: string) => {
    removeCase(id);
    setSelectedCase((prev) => (prev?.id === id ? null : prev));
  };
  const [isLLMThinking, setIsLLMThinking] = useState(false);
  const [agentStep, setAgentStep] = useState<AgentStep | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentPhase, setCurrentPhase] = useState<InterrogationPhase>('pouczenie');
  const [verdict, setVerdict] = useState<string | null>(null);
  // Okno werdyktu zamyka się osobno — zdanie rozstrzygnięcia zostaje dla raportu.
  const [verdictOpen, setVerdictOpen] = useState(false);
  // Rozumowanie prokuratora z werdyktu.
  const [verdictReasoning, setVerdictReasoning] = useState<VerdictReasoning | null>(null);
  const [isGeneratingReasoning, setIsGeneratingReasoning] = useState(false);
  // Godziny z akt: kropka dowodu pojawia się po jego okazaniu. Zeznania trafiają na oś tylko przez fakty.
  const [evidenceTimelineEvents, setEvidenceTimelineEvents] = useState<TimelineEvent[]>([]);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>([]);
  const cancelRef = useRef(false);
  const sessionRunningRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSpeaker, setCurrentSpeaker] = useState<'prosecutor' | 'suspect' | null>(null);
  const [profileExpanded, setProfileExpanded] = useState(false);

  // Pętla sesji czeka na odpowiedź użytkownika; resolver trzymamy w answerResolverRef.
  const [awaitingAnswer, setAwaitingAnswer] = useState<{
    targetId: SuspectId;
    questionIndex: number;
  } | null>(null);
  const answerResolverRef = useRef<((text: string) => void) | null>(null);
  const [inputText, setInputText] = useState('');

  // Refy zsynchronizowane ze stanem, bo funkcja async nie widzi nowych wartości stanu.
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    interrogationModeRef.current = interrogationMode;
  }, [interrogationMode]);
  // Sprawa bez scenariusza testowego działa tylko w trybie ręcznym.
  useEffect(() => {
    if (!hasTestScenario && interrogationMode === 'auto') setInterrogationMode('manual');
  }, [hasTestScenario, interrogationMode]);
  useEffect(() => {
    autoDelayMsRef.current = autoDelayMs;
  }, [autoDelayMs]);

  // Przewijanie czatu do najnowszej wiadomości.
  useEffect(() => {
    if (chatContainerRef.current) {
      const container = chatContainerRef.current;
      requestAnimationFrame(() => {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      });
    }
  }, [messages]);

  const initGraph = () => {
    // Sesja startuje z pustymi panelami — graf, oś i mapa wypełniają się w trakcie.
    setEvidenceTimelineEvents([]);
  };

  /** Wzmianki o miejscach sprawy (bez modelu), żeby mapa reagowała od razu. */
  const applySuspectAnswerImmediate = (answerText: string, suspectId: string) => {
    // Nazwy miejsc dopasowane do knownLocations razem z cytatem.
    const known = caseData.knownLocations ?? {};
    const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
    const answerLower = answerText.toLowerCase();
    const foundMentions: LocationMention[] = [];

    for (const name of Object.keys(known)) {
      const n = normLoc(name);
      if (n.length < 4) continue;
      // Pierwsze wystąpienie w tekście (do cytatu).
      const searchTokens = [
        name.toLowerCase(),
        name
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 5)[0],
      ].filter(Boolean) as string[];
      let foundIdx = -1;
      for (const tok of searchTokens) {
        const idx = answerLower.indexOf(tok);
        if (idx >= 0) {
          foundIdx = idx;
          break;
        }
      }
      // Dopasowanie po normalizacji (interpunkcja między słowami nazwy).
      if (foundIdx < 0) {
        const answerN = normLoc(answerText);
        if (answerN.includes(n) || (n.length > 5 && answerN.includes(n.slice(0, 6)))) {
          foundIdx = 0; // cytat = całe zdanie
        }
      }
      if (foundIdx < 0) continue;
      const quote = sentenceContaining(answerText, foundIdx, foundIdx + Math.min(name.length, 8), 120);
      foundMentions.push({ name, suspectId, quote });
    }

    if (foundMentions.length > 0) {
      setLocationMentions((prev) => {
        const next = [...prev];
        for (const fm of foundMentions) {
          if (next.some((x) => x.name === fm.name && x.suspectId === fm.suspectId)) continue;
          next.push(fm);
        }
        return next;
      });
    }
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      // Przerwanie czekania przy anulowaniu sesji.
      const tick = setInterval(() => {
        if (cancelRef.current) {
          clearTimeout(t);
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });

  /** Nanosi odpowiedź pipeline'u na rozmowę, mapę i materiał do werdyktu; zwraca id następnej osoby. */
  const applyProsecutorResponse = (
    response: LLMResponse,
    lastSuspectId: string | null,
    lastAnswer: { suspectId: string; text: string } | null
  ) => {
    setCurrentPhase(response.currentPhase);

    // Przyznania i powody z tej odpowiedzi. Wersja ucięta i pełna to jeden wpis (zostaje pełniejsza).
    if (lastSuspectId) {
      const speaker = lastSuspectId;
      for (const adm of response.admissions ?? []) {
        // Przyznanie to fakt odpowiedzi: twierdzący i o sobie.
        const scope = adm.scope;
        // Powtórzenia usuwamy tylko w tym samym zakresie — przyznanie do elementu i do czynu to dwa różne wpisy.
        const i = admissionsRef.current.findIndex(
          (x) => x.suspectId === speaker && x.scope === scope && sameQuote(x.quote, adm.quote)
        );
        if (i < 0) admissionsRef.current.push({ suspectId: speaker, quote: adm.quote, scope });
        else if (adm.quote.length > admissionsRef.current[i].quote.length) {
          admissionsRef.current[i] = { suspectId: speaker, quote: adm.quote, scope };
        }
      }
      for (const motive of response.motives ?? []) {
        if (!motivesRef.current.some((m) => m.suspectId === speaker && sameQuote(m.quote, motive.quote))) {
          motivesRef.current.push({ suspectId: speaker, quote: motive.quote, kind: motive.kind });
        }
      }
      for (const circumstance of response.circumstances ?? []) {
        const same = circumstancesRef.current.findIndex(
          (c) => c.suspectId === speaker && sameQuote(c.quote, circumstance.quote)
        );
        if (same < 0) circumstancesRef.current.push({ ...circumstance, suspectId: speaker });
        // Ten sam cytat jako emocja i jako brak zamiaru — zostaje brak zamiaru.
        else if (circumstance.kind === 'no_intent')
          circumstancesRef.current[same] = { ...circumstance, suspectId: speaker };
      }
    }

    // Jawne „skłamałem” — do werdyktu jako odwołana wersja.
    if (response.retraction && lastSuspectId) {
      const speaker = lastSuspectId;
      const quote = response.retraction.quote;
      if (!retractionsRef.current.some((r) => r.suspectId === speaker && sameQuote(r.quote, quote))) {
        retractionsRef.current.push({ suspectId: speaker, quote });
      }
    }

    // Miejsca z Parsera, których nie złapało dopasowanie nazw.
    const parserLocs = response.extractedLocations ?? [];
    if (parserLocs.length > 0 && lastSuspectId) {
      setLocationMentions((prev) => {
        const next = [...prev];
        for (const name of parserLocs) {
          if (next.some((x) => x.name === name && x.suspectId === lastSuspectId)) continue;
          next.push({
            name,
            suspectId: lastSuspectId,
            // Zdanie z nazwą miejsca, przycięte na granicy słowa.
            quote: lastAnswer?.text ? quoteAround(lastAnswer.text, name, 160) : name,
          });
        }
        return next;
      });
    }

    // Notę o sprzeczności pokazujemy tylko wtedy, gdy prokurator został przy tej samej osobie.
    const targetId = response.targetSuspectId;
    const noteApplicable = !!response.detectedContradiction && lastSuspectId === targetId;
    const prosecutorMsg: Message = {
      id: Math.random().toString(),
      sender: 'prosecutor',
      text: response.nextQuestion,
      timestamp: new Date(),
      suspectId: targetId,
      isContradiction: noteApplicable,
      citedEvidenceId: response.citedEvidenceId,
      contradictionNote: noteApplicable ? (response.detectedContradiction ?? undefined) : undefined,
      isAdmonition: response.isAdmonition,
      verificationIdx: response.verificationIdx,
      // Wątek zapisany na wiadomości, żeby kolejne tury wiedziały, co już poruszono.
      focusKind: response.focusKind,
      focusRef: response.focusRef,
      // Faza pytania — limit doprecyzowań liczy pytania tej fazy.
      phase: response.currentPhase,
    };
    // Wymijającą odpowiedź oznaczamy na niej samej — do dociśnięcia i do raportu.
    let base = messagesRef.current;
    if ((response.evasiveAnswer || response.factsMissing) && lastSuspectId) {
      for (let i = base.length - 1; i >= 0; i--) {
        if (base[i].sender === 'suspect' && base[i].suspectId === lastSuspectId) {
          base = base.map((m, j) =>
            j === i
              ? {
                  ...m,
                  ...(response.evasiveAnswer ? { isEvasive: true } : {}),
                  ...(response.factsMissing ? { factsMissing: true } : {}),
                }
              : m
          );
          break;
        }
      }
    }
    const updated = [...base, prosecutorMsg];
    setMessages(updated);
    messagesRef.current = updated;

    setActiveSuspectTarget(targetId);
    setActiveSuspectTab(targetId);

    // Okazany dowód trafia na oś czasu (węzeł grafu już powstał).
    if (response.citedEvidenceId) {
      const cited = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (cited) {
        // Dowód z godziną dostaje kropkę na osi czasu.
        if (cited.time) {
          setEvidenceTimelineEvents((prev) =>
            prev.some((e) => e.id === cited.id)
              ? prev
              : [
                  ...prev,
                  {
                    id: cited.id,
                    time: cited.time!,
                    label: cited.label,
                    color: suspectColor(cited.suspectIds, caseData),
                    description: cited.description,
                    // Kogo dowód dotyczy i komu go okazano.
                    people: Array.from(new Set([...(cited.suspectIds ?? []), targetId])),
                    // Godzina z akt, a nie z zeznania.
                    source: 'evidence',
                  },
                ]
          );
        }
      }
    }

    // Werdykt ustawia runSession po komunikacie zamykającym i analizie materiału.

    return targetId;
  };

  /** Czeka na odpowiedź użytkownika. Resolver w refie zwalnia UI albo resetSession. */
  const waitForUserAnswer = (targetId: SuspectId, idx: number): Promise<string> =>
    new Promise<string>((resolve) => {
      answerResolverRef.current = resolve;
      setAwaitingAnswer({ targetId, questionIndex: idx });
    });

  /** Pętla sesji: pytanie prokuratora, odpowiedź użytkownika — aż do werdyktu. */
  const runSession = async () => {
    if (sessionRunningRef.current) return;
    // Bez wybranej sprawy `caseData` wskazuje pierwszą z listy, więc sesja na niej nie może ruszyć.
    if (!selectedCase) {
      setErrorMsg('Nie wybrano sprawy. Wróć do listy i wskaż sprawę do przesłuchania.');
      return;
    }
    sessionRunningRef.current = true;
    cancelRef.current = false;
    setIsPlaying(true);
    // Fakty z akt potrzebne są od pierwszej odpowiedzi — liczymy je w tle (albo bierzemy z pamięci).
    void ensureEvidenceFacts(caseData);

    let lastAnswer: { suspectId: string; text: string } | null = null;
    let lastSuspectId: string | null = null;
    let questionIdx = 0; // numer pytania w sesji

    try {
      while (!cancelRef.current) {
        // 1. Pytanie prokuratora
        setCurrentSpeaker('prosecutor');
        setIsLLMThinking(true);
        setAgentStep(null);
        const response = await runInterrogationPipeline(
          messagesRef.current,
          lastAnswer,
          caseData,
          setAgentStep,
          // Przyznania sesji — kto przyznał się tylko do elementu i nie był pytany o przebieg.
          admissionsRef.current
        );
        setIsLLMThinking(false);
        setAgentStep(null);
        if (cancelRef.current) break;

        const targetId = applyProsecutorResponse(response, lastSuspectId, lastAnswer);

        if (response.verdict) {
          // Werdykt: w trybie ręcznym okno otwiera się od razu.
          await sleep(1500);
          if (!cancelRef.current) {
            setVerdict(response.verdict);
            setVerdictOpen(true);
            // Uzasadnienie werdyktu powstaje w tle; okno pokazuje ładowanie.
            setIsGeneratingReasoning(true);
            let reasoning: VerdictReasoning | null = null;
            try {
              // Kłamstwa, rozbieżności i potwierdzenia liczy silnik faktów z całej sesji.
              const evidence = await ensureEvidenceFacts(caseData);
              const findings = recomputeFindings(caseData, evidence);
              reasoning = await generateVerdictReasoning(messagesRef.current, findings.crossWitness, caseData, {
                // Przyznania do raportu — tylko z ustaleń silnika.
                admissions: admissionsForVerdict(findings),
                motives: motivesRef.current,
                circumstances: circumstancesRef.current,
                retractions: retractionsRef.current,
                findings,
                evidenceFacts: evidence.facts,
                relationAnalysis: evidence.status,
                claims: sessionClaims(),
                registry: evidence.registry,
              });
            } catch (e) {
              console.warn('[App] VerdictReasoner failed:', e);
              // Awaria przed normalizacją nie może zostawić pustego werdyktu — ustawiamy werdykt z flagą awarii.
              try {
                reasoning = normalizeVerdictReasoning({ accusedId: null }, caseData, {
                  parseFailed: true,
                  messages: messagesRef.current,
                  admissions: admissionsForVerdict(sessionFindings()),
                  motives: motivesRef.current,
                  circumstances: circumstancesRef.current,
                  retractions: retractionsRef.current,
                  findings: sessionFindings(),
                  evidenceFacts: sessionEvidence().facts,
                  relationAnalysis: sessionEvidence().status,
                  claims: sessionClaims(),
                  registry: sessionEvidence().registry,
                });
              } catch (inner) {
                console.warn('[App] nie udało się zbudować werdyktu technicznego:', inner);
              }
            } finally {
              setIsGeneratingReasoning(false);
            }
            if (!cancelRef.current) {
              setVerdictReasoning(reasoning);
              // Nagłówek werdyktu wynika tylko z analizy przesłuchania, także w sprawach wbudowanych.
              setVerdict(verdictHeadline(reasoning));
            }
          }
          break;
        }

        // Krótka pauza, żeby użytkownik zobaczył pytanie.
        await sleep(800);
        if (cancelRef.current) break;

        // 2. Odpowiedź podejrzanego — tryb Auto (agent Suspect) albo ręczny.
        setCurrentSpeaker('suspect');
        let answerText: string;
        if (interrogationModeRef.current === 'auto') {
          setIsSuspectThinking(true);
          await sleep(autoDelayMsRef.current);
          if (cancelRef.current) {
            setIsSuspectThinking(false);
            break;
          }
          const target = caseData.suspects.find((s) => s.id === targetId);
          if (!target) {
            setIsSuspectThinking(false);
            break;
          }
          try {
            answerText = await generateSuspectAnswer(target, response.nextQuestion, messagesRef.current, caseData);
          } catch (e) {
            console.warn('[Suspect] failed to generate answer, fallback empty:', e);
            answerText = 'Odmawiam odpowiedzi na to pytanie.';
          }
          setIsSuspectThinking(false);
        } else {
          answerText = await waitForUserAnswer(targetId, questionIdx);
          setAwaitingAnswer(null);
          answerResolverRef.current = null;
        }
        if (cancelRef.current) break;
        if (!answerText.trim()) break; // pusta odpowiedź = przerwanie pętli

        const suspectMsg: Message = {
          id: Math.random().toString(),
          sender: 'suspect',
          text: answerText,
          timestamp: new Date(),
          suspectId: targetId,
        };
        const updatedMsgs = [...messagesRef.current, suspectMsg];
        setMessages(updatedMsgs);
        messagesRef.current = updatedMsgs;

        // Wzmianki o miejscach — mapa reaguje od razu.
        applySuspectAnswerImmediate(answerText, targetId);

        lastAnswer = { suspectId: targetId, text: answerText };
        lastSuspectId = targetId;
        questionIdx += 1;

        await sleep(600); // krótka pauza przed analizą
      }
    } catch (err: unknown) {
      console.error('Session loop error:', err);
      const e = asErrorLike(err);
      const detail = e.error?.message ?? e.message;
      const msg =
        e.status === 429
          ? `Limit API (429). Odczekaj ~1 min i kliknij "Wznów przesłuchanie" poniżej. ${detail ?? ''}`
          : `Błąd: ${detail ?? String(err)} — kliknij "Wznów przesłuchanie", aby kontynuować od bieżącego miejsca.`;
      setErrorMsg(msg);
    } finally {
      sessionRunningRef.current = false;
      setIsPlaying(false);
      setCurrentSpeaker(null);
      setIsLLMThinking(false);
      setAgentStep(null);
      setIsSuspectThinking(false);
      setAwaitingAnswer(null);
      answerResolverRef.current = null;
    }
  };

  /** Przekazuje tekst do resolvera i kończy oczekiwanie pętli. */
  const submitManualAnswer = () => {
    const text = inputText.trim();
    if (!text || !answerResolverRef.current) return;
    answerResolverRef.current(text);
    setInputText('');
  };

  // Oś czasu z faktów sesji: pasma to pobyty, kropki to chwile. Liczona od nowa po każdej odpowiedzi.
  const factTimeline = useMemo(
    () =>
      timelineFromFacts(sessionClaims(), caseData, sessionEvidence().registry, {
        findings: sessionFindings(),
        evidenceFacts: sessionEvidence().facts,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, caseData, verdictReasoning]
  );
  const timelineRanges = factTimeline.ranges;
  // Graf zeznań z tych samych faktów i ustaleń co oś, karty i raport.
  const { nodes, links } = useMemo(
    () =>
      graphFromFacts({
        caseData,
        claims: sessionClaims(),
        findings: sessionFindings(),
        registry: sessionEvidence().registry,
        messages,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ustalenia sesji zmieniają się z odpowiedziami i werdyktem
    [messages, caseData, verdictReasoning]
  );
  // Chwila z zeznania potwierdzona dowodem o tej samej porze to jedna kropka.
  const visibleTimelineEvents = useMemo(
    () => mergeConfirmedMoments(factTimeline.events, evidenceTimelineEvents, sessionFindings()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [factTimeline, evidenceTimelineEvents, verdictReasoning]
  );

  /** Rozbieżności między świadkami z silnika faktów, odświeżane po każdej odpowiedzi. */
  const crossWitnessAll = useMemo(
    () => getCrossWitnessCache(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages]
  );

  // Na osi tylko najważniejsze wpisy (jak w grafie); pełna lista faktów jest w protokole.
  const timelineView = useMemo(
    () => keyTimeline(timelineRanges, visibleTimelineEvents, sessionFindings(), caseData),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timelineRanges, visibleTimelineEvents, verdictReasoning, caseData]
  );

  // Twierdzenia na osi razem z oceną ich wiarygodności.
  const timelineRefutations = useMemo(() => {
    const findings = sessionFindings();
    const out: Record<string, Refutation> = {};
    for (const entry of [...timelineRanges, ...visibleTimelineEvents]) {
      const found = refutationOf(entry.factIds, findings, caseData);
      if (found) out[entry.id] = found;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineRanges, visibleTimelineEvents, verdictReasoning]);

  // Wpisy istotne dla zarzutu: kłamstwa o czyn, przyznania, potwierdzone alibi i dowody, które je ustalają.
  const timelineImportant = useMemo(() => {
    const f = sessionFindings();
    const facts = new Set<string>([
      ...f.lies.filter((l) => l.relevance === 'charge').flatMap((l) => [l.claimId, ...(l.factIds ?? [])]),
      ...f.admissions.map((a) => a.factId),
      ...f.confirmations.filter((c) => c.alibi).map((c) => c.claimId),
    ]);
    const evidence = new Set<string>([
      ...f.lies.filter((l) => l.relevance === 'charge' && l.evidenceId).map((l) => l.evidenceId),
      ...f.confirmations.filter((c) => c.alibi).map((c) => c.evidenceId),
    ]);
    const out = new Set<string>();
    for (const e of [...timelineRanges, ...visibleTimelineEvents]) {
      if (evidence.has(e.id) || (e.factIds ?? []).some((id) => facts.has(id))) out.add(e.id);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineRanges, visibleTimelineEvents, verdictReasoning]);

  // Najechanie na węzeł albo pin podświetla pasujące elementy osi czasu.
  const { highlightedEventIds, highlightedRangeIds } = useMemo(() => {
    const evIds = new Set<string>();
    const rgIds = new Set<string>();
    if (hoveredGraphNodeId) {
      const suspect = caseData.suspects.find((s) => s.id === hoveredGraphNodeId);
      const node = nodes.find((n) => n.id === hoveredGraphNodeId);
      if (suspect) {
        const color = suspectColor([suspect.id], caseData);
        // Wspólne zdarzenia są szare, ale należą do każdego ze swoich świadków.
        visibleTimelineEvents.forEach((ev) => {
          if (ev.color === color || (ev.witnesses ?? []).includes(suspect.id)) evIds.add(ev.id);
        });
        timelineRanges.forEach((r) => {
          if (rangeWitnesses(r).includes(suspect.id)) rgIds.add(r.id);
        });
      } else if (node) {
        const shared = (ids: string[] | undefined) => (ids ?? []).some((id) => (node.factIds ?? []).includes(id));
        visibleTimelineEvents.forEach((ev) => {
          if (ev.id === node.id || shared(ev.factIds)) evIds.add(ev.id);
        });
        timelineRanges.forEach((r) => {
          if (shared(r.factIds)) rgIds.add(r.id);
        });
      }
    } else if (hoveredMapMarker) {
      visibleTimelineEvents.forEach((ev) => {
        if (ev.id === hoveredMapMarker.id || isSimilarLabel(hoveredMapMarker.label, ev.label)) evIds.add(ev.id);
      });
      timelineRanges.forEach((r) => {
        if (isSimilarLabel(hoveredMapMarker.label, r.label)) rgIds.add(r.id);
      });
    }
    return { highlightedEventIds: evIds, highlightedRangeIds: rgIds };
  }, [hoveredGraphNodeId, hoveredMapMarker, nodes, visibleTimelineEvents, timelineRanges, caseData]);

  // Przy przełączeniu widoku nie ma mouseout, więc czyścimy hover ręcznie.
  useEffect(() => {
    if (activeView !== 'graph') setHoveredGraphNodeId(null);
    if (activeView !== 'map') setHoveredMapMarker(null);
  }, [activeView]);

  const startSession = () => {
    if (step === 'splash') {
      if (!selectedCase) return; // wymaga wybranej sprawy
      resetSessionUsage();
      initGraph();
      setStep('running');
    }
    runSession();
  };

  /** Wznawia sesję po błędzie. */
  const resumeSession = () => {
    setErrorMsg(null);
    runSession();
  };

  const resetSession = () => {
    cancelRef.current = true;
    // Reset działa zawsze, także przy wiszącym zapytaniu do modelu — inaczej sessionRunningRef zostałby na `true`.
    sessionRunningRef.current = false;
    setIsLLMThinking(false);
    setIsSuspectThinking(false);
    setAgentStep(null);
    setIsPlaying(false);
    setCurrentSpeaker(null);
    // Pusta odpowiedź kończy pętlę.
    if (answerResolverRef.current) {
      answerResolverRef.current('');
      answerResolverRef.current = null;
    }
    setAwaitingAnswer(null);
    setInputText('');
    setMessages([]);
    messagesRef.current = [];
    admissionsRef.current = [];
    motivesRef.current = [];
    circumstancesRef.current = [];
    retractionsRef.current = [];
    setCurrentPhase('pouczenie');
    setVerdict(null);
    setVerdictOpen(false);
    setErrorMsg(null);
    setFocusedNodeId(null);
    // Pierwsza osoba ze sprawy, a nie stałe „S1”.
    const firstSuspectId = caseData.suspects[0]?.id ?? 'S1';
    setActiveSuspectTarget(firstSuspectId);
    setActiveSuspectTab(firstSuspectId);
    setEvidenceTimelineEvents([]);
    setLocationMentions([]);
    setActiveView('graph');
    setSelectedCase(null);
    setVerdictReasoning(null);
    setIsGeneratingReasoning(false);
    resetCrossWitnessCache();
    setStep('splash');
    setPrintView(false);
  };

  const suspects = caseData.suspects;

  // Rozliczenie dowodów i ocena każdej osoby osobno — działa też wtedy, gdy nikogo nie wskazano.
  const coverage = useMemo(() => computeEvidenceCoverage(caseData, messages), [caseData, messages]);
  // Liczba pytań bez napomnień i komunikatu zamykającego.
  const questionCount = useMemo(
    () => suspects.reduce((total, s) => total + countProsecutorQuestionsTo(messages, s.id), 0),
    [messages, suspects]
  );

  const assessments = useMemo(
    () =>
      assessSuspects({
        caseData,
        messages,
        nodes,
        crossWitness: crossWitnessAll,
        reasoning: verdictReasoning,
        findings: sessionFindings(),
      }),
    [caseData, messages, nodes, verdictReasoning, crossWitnessAll]
  );
  // Sprzeczności sprawy z ustaleń silnika. Z tej listy liczą sekcja sprzeczności, karty, nagłówek i graf.
  const contradictionList = useMemo(
    () => caseContradictions(sessionFindings(), caseData),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, caseData, verdictReasoning]
  );
  // Nagłówek = suma kart.
  const tally = useMemo(
    () =>
      contradictionTally(
        contradictionList,
        caseData.suspects.map((s) => s.id)
      ),
    [contradictionList, caseData]
  );

  /** Nazwisko zamiast id w treści raportu. */
  const suspectName = (id: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
  const suspectNames = useMemo(
    () => Object.fromEntries(caseData.suspects.map((s) => [s.id as string, s.fullName])),
    [caseData]
  );

  /** Statystyka tokenów tylko w trybie `?debug=1`. */
  const isDebug = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).has('debug');
    } catch {
      return false;
    }
  }, []);

  const chronology = useMemo(
    () =>
      buildChronology({
        ranges: timelineRanges,
        events: visibleTimelineEvents,
        caseData,
        refutations: timelineRefutations,
      }),
    [timelineRanges, visibleTimelineEvents, caseData, timelineRefutations]
  );

  /** Zapis faktów, ustaleń i protokołu do pliku (tryb `?debug=1`). */
  const exportDiagnostics = () => {
    try {
      const dump = {
        caseId: caseData.id,
        exportedAt: new Date().toISOString(),
        claims: sessionClaims(),
        evidence: sessionEvidence(),
        findings: sessionFindings(),
        messages: messagesRef.current.map((m) => ({ ...m, timestamp: String(m.timestamp) })),
        verdictReasoning,
      };
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `diagnostyka-${caseData.caseCode || caseData.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.warn('[App] eksport diagnostyczny nieudany:', e);
    }
  };

  // ─── Ekran startowy ───
  if (step === 'splash') {
    return (
      <CaseSelectionScreen
        allCases={allCases}
        selectedCase={selectedCase}
        setSelectedCase={setSelectedCase}
        expandedSplashCase={expandedSplashCase}
        setExpandedSplashCase={setExpandedSplashCase}
        isCustomCase={isCustomCase}
        storageNotice={storageNotice}
        setStorageNotice={setStorageNotice}
        editorState={editorState}
        setEditorState={setEditorState}
        saveCustomCase={saveCustomCase}
        confirmDeleteId={confirmDeleteId}
        setConfirmDeleteId={setConfirmDeleteId}
        deleteCustomCase={deleteCustomCase}
        interrogationMode={interrogationMode}
        setInterrogationMode={setInterrogationMode}
        hasTestScenario={hasTestScenario}
        autoDelayMs={autoDelayMs}
        setAutoDelayMs={setAutoDelayMs}
        startSession={startSession}
      />
    );
  }

  // ─── Widok przesłuchania ───
  return (
    <>
      <div className="print:hidden min-h-screen lg:h-screen app-bg text-slate-200 font-sans lg:overflow-hidden flex flex-col">
        <SessionHeader
          caseData={caseData}
          currentPhase={currentPhase}
          questionCount={questionCount}
          isLLMThinking={isLLMThinking}
          agentStep={agentStep}
          isDebug={isDebug}
          onExportDiagnostics={exportDiagnostics}
          onOpenReport={() => setStep('summary')}
        />

        {errorMsg && (
          <SessionErrorBar message={errorMsg} onResume={resumeSession} onDismiss={() => setErrorMsg(null)} />
        )}

        {/* Graf po lewej, czat po prawej, oś czasu na dole */}
        <main className="flex-1 flex lg:overflow-hidden min-h-0">
          <div className="flex-1 flex flex-col lg:overflow-hidden min-w-0">
            {/* Góra: graf i czat */}
            <div className="flex-1 flex flex-col lg:grid lg:grid-cols-12 gap-0 lg:overflow-hidden border-b border-slate-800 min-h-0">
              <EvidencePanel
                activeView={activeView}
                setActiveView={setActiveView}
                graphScope={graphScope}
                setGraphScope={setGraphScope}
                nodes={nodes}
                links={links}
                caseData={caseData}
                activeSuspectTab={activeSuspectTab}
                focusedNodeId={focusedNodeId}
                focusSeq={focusSeq}
                setHoveredGraphNodeId={setHoveredGraphNodeId}
                messages={messages}
                locationMentions={locationMentions}
                setHoveredMapMarker={setHoveredMapMarker}
              />

              <ChatPanel
                suspects={suspects}
                messages={messages}
                activeSuspectTab={activeSuspectTab}
                setActiveSuspectTab={setActiveSuspectTab}
                activeSuspectTarget={activeSuspectTarget}
                profileExpanded={profileExpanded}
                setProfileExpanded={setProfileExpanded}
                isLLMThinking={isLLMThinking}
                agentStep={agentStep}
                chatContainerRef={chatContainerRef}
                caseData={caseData}
                setActiveView={setActiveView}
                setFocusedNodeId={setFocusedNodeId}
                currentPhase={currentPhase}
                isGeneratingReasoning={isGeneratingReasoning}
                assessments={assessments}
                verdictReasoning={verdictReasoning}
                awaitingAnswer={awaitingAnswer}
                inputText={inputText}
                setInputText={setInputText}
                submitManualAnswer={submitManualAnswer}
                isSuspectThinking={isSuspectThinking}
                autoDelayMs={autoDelayMs}
                currentSpeaker={currentSpeaker}
                verdict={verdict}
                isPlaying={isPlaying}
              />
            </div>

            {/* Dół: oś czasu (`isolate` trzyma jej nakładki pod oknami raportu) */}
            <section
              aria-label="Oś czasu"
              className="h-60 shrink-0 isolate border-t border-slate-800 bg-slate-900/30 px-6 py-3 overflow-x-auto lg:overflow-visible"
            >
              <div className="min-w-[56rem] lg:min-w-0 h-full">
                <CaseTimeline
                  events={timelineView.events}
                  ranges={timelineView.ranges}
                  config={caseData.timelineConfig}
                  suspectNames={suspectNames}
                  refutations={timelineRefutations}
                  highlightActive={!!hoveredGraphNodeId || !!hoveredMapMarker}
                  highlightedEventIds={highlightedEventIds}
                  highlightedRangeIds={highlightedRangeIds}
                  focusWitnessId={activeSuspectTab}
                  important={timelineImportant}
                />
              </div>
            </section>
          </div>
        </main>

        <VerdictModal
          open={verdictOpen}
          verdict={verdict}
          verdictReasoning={verdictReasoning}
          isGeneratingReasoning={isGeneratingReasoning}
          caseData={caseData}
          isDebug={isDebug}
          onOpenReport={() => {
            setVerdictOpen(false);
            setStep('summary');
          }}
          onPrint={() => setPrintView(true)}
        />

        <ReportModal
          open={step === 'summary'}
          caseData={caseData}
          verdict={verdict}
          verdictReasoning={verdictReasoning}
          questionCount={questionCount}
          coverage={coverage}
          tally={tally}
          assessments={assessments}
          contradictionList={contradictionList}
          chronology={chronology}
          suspectName={suspectName}
          isDebug={isDebug}
          onPrint={() => setPrintView(true)}
          onReset={resetSession}
          onBack={() => setStep('running')}
        />
      </div>
      {printView && (
        <PrintableProtocol
          caseData={caseData}
          messages={messages}
          nodes={nodes}
          links={links}
          locationMentions={locationMentions}
          verdict={verdict}
          verdictReasoning={verdictReasoning}
          questionCount={questionCount}
          onClose={() => setPrintView(false)}
        />
      )}
    </>
  );
}
