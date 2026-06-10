import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  MessageSquare,
  Clock,
  Activity,
  AlertCircle,
  Play,
  Shield,
  Gavel,
  User,
  FileText,
  Loader2,
  Send,
} from 'lucide-react';
import { TestimonyGraph } from './components/graph/TestimonyGraph';
import { CaseTimeline, TimelineEvent } from './components/timeline/CaseTimeline';
import { CASE_DATA } from './cases/olimpia';
import { runInterrogationPipeline, AgentStep, ACTIVE_PROVIDER, getCrossWitnessCache, resetCrossWitnessCache } from './agents/pipeline';
import { generateVerdictReasoning } from './agents/VerdictReasoner';
import { Message, TestimonyNode, TestimonyLink, CaseEvent, LLMResponse, InterrogationPhase, VerdictReasoning } from './types';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Normalizuje etykietę do porównania (lowercase + tylko litery i cyfry). */
function normalizeLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]/g, '').slice(0, 30);
}

/** Przypisuje stały kolor osi czasu do każdego z podejrzanych. */
function suspectColor(suspectIds: string[]): TimelineEvent['color'] {
  if (suspectIds.includes('S1')) return 'amber'; // Joanna
  if (suspectIds.includes('S2')) return 'cyan';  // Tomasz
  if (suspectIds.includes('S3')) return 'rose';  // Artur
  return 'slate';
}

/** Odfiltrowuje słabe etykiety Parsera (np. fragmenty narracji, identyfikatory typu "S3"). */
function isWeakLabel(label: string): boolean {
  const trimmed = label.trim();
  if (trimmed.length < 4 || trimmed.length > 30) return true;
  if (/^S\d+$/i.test(trimmed)) return true;
  if (/^Zeznanie\s+S\d+$/i.test(trimmed)) return true;
  if (/^[ZSP]\d+$/i.test(trimmed)) return true;
  // Meta-narracja: czasowniki w pierwszej osobie / trzeciej osobie opisowe
  if (
    /^(mówił|mówiłam|mówiłem|powiedział|powiedziałam|powiedziałem|wspomniał|wspomniała|widział|widziałam|widziałem|wracał|wracałam|wracałem|byłem|byłam|pamięt|twierdz|odczytał|usłyszał)/i.test(
      trimmed
    )
  )
    return true;
  // Prefiks czasu: "od 21:00", "do 23:00", "około 22"
  if (/^(od|do|około|przed|po)\s+\d/i.test(trimmed)) return true;
  // Zaczyna się od HH:MM — czas powinien być w polu `time`, nie w label
  if (/^\d{1,2}:\d{2}/.test(trimmed)) return true;
  return false;
}

/** Zwraca listę imion podejrzanych w czytelnej formie (np. "Joanna i Tomasz"). */
function suspectFirstNames(ids: string[]): string {
  if (ids.length === 0) return 'nieznany';
  const names = ids.map((id) => {
    const s = CASE_DATA.suspects.find((sus) => sus.id === id);
    return s?.fullName.split(' ')[0] ?? id;
  });
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} i ${names[1]}`;
  return names.slice(0, -1).join(', ') + ' i ' + names[names.length - 1];
}

/** Sprawdza czy zdarzenie powtarza się na osi czasu (po ID, etykiecie, godzinie i kolorze). */
function isTimelineDuplicate(prev: TimelineEvent[], candidate: TimelineEvent): boolean {
  if (prev.some((ev) => ev.id === candidate.id)) return true;
  const candNorm = normalizeLabel(candidate.label);
  const candWords = candidate.label
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);

  for (const ev of prev) {
    if (normalizeLabel(ev.label) === candNorm) return true;
    if (ev.time === candidate.time) {
      // Same time + same color = same suspect source, almost certainly a duplicate
      if (ev.color === candidate.color) return true;
      const evWords = new Set(
        ev.label.toLowerCase().split(/\s+/).filter((w) => w.length > 3)
      );
      const shared = candWords.filter((w) => evWords.has(w)).length;
      if (shared >= 2) return true;
    }
  }
  return false;
}

export default function App() {
  const [step, setStep] = useState<'splash' | 'running' | 'summary'>('splash');
  const [messages, setMessages] = useState<Message[]>([]);
  const [nodes, setNodes] = useState<TestimonyNode[]>([]);
  const [links, setLinks] = useState<TestimonyLink[]>([]);
  const [timeline, setTimeline] = useState<CaseEvent[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [activeSuspectTab, setActiveSuspectTab] = useState<string>('S1');
  const [activeSuspectTarget, setActiveSuspectTarget] = useState<'S1' | 'S2' | 'S3'>('S1');
  const [isLLMThinking, setIsLLMThinking] = useState(false);
  const [agentStep, setAgentStep] = useState<AgentStep | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentPhase, setCurrentPhase] = useState<InterrogationPhase>('pouczenie');
  const [confrontedContradictions, setConfrontedContradictions] = useState<string[]>([]);
  const [latestCitedEvidence, setLatestCitedEvidence] = useState<Record<string, string>>({});
  const [latestContradiction, setLatestContradiction] = useState<Record<string, string>>({});
  const [latestQuestions, setLatestQuestions] = useState<Record<string, string>>({});
  const [verdict, setVerdict] = useState<string | null>(null);
  // Ślad rozumowania prokuratora generowany przy werdykcie.
  const [verdictReasoning, setVerdictReasoning] = useState<VerdictReasoning | null>(null);
  const [isGeneratingReasoning, setIsGeneratingReasoning] = useState(false);
  const [questionCount, setQuestionCount] = useState(0);
  // LIVE timeline: completely empty at start. Events appear as Parser extracts times from
  // suspect answers AND as the prosecutor cites evidence in confrontations.
  const initialTimelineEvents: TimelineEvent[] = [];

  const [timelineDisplayEvents, setTimelineDisplayEvents] = useState<TimelineEvent[]>(initialTimelineEvents);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>([]);
  const confrontedRef = useRef<string[]>([]);
  const cancelRef = useRef(false);
  const sessionRunningRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSpeaker, setCurrentSpeaker] = useState<'prosecutor' | 'suspect' | null>(null);
  const [profileExpanded, setProfileExpanded] = useState(false);
  const [expandedSplashSuspect, setExpandedSplashSuspect] = useState<string | null>(null);

  // Manual demo mode: pętla pauzuje na user input zamiast wywoływać runSuspect.
  // answerResolverRef trzyma resolver pending promise; setAwaitingAnswer triggeruje UI panel.
  const [awaitingAnswer, setAwaitingAnswer] = useState<{
    targetId: 'S1' | 'S2' | 'S3';
    questionIndex: number;
  } | null>(null);
  const answerResolverRef = useRef<((text: string) => void) | null>(null);
  const [inputText, setInputText] = useState('');

  // Keep refs in sync for use in async loop (state updates aren't visible inside the running async function)
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    confrontedRef.current = confrontedContradictions;
  }, [confrontedContradictions]);

  // Auto-scroll chat
  useEffect(() => {
    if (chatContainerRef.current) {
      const container = chatContainerRef.current;
      requestAnimationFrame(() => {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      });
    }
  }, [messages]);

  const initGraph = () => {
    // LIVE graph: empty at start. Evidence nodes appear ONLY when prosecutor cites them
    // (synchronized with conversation). Pattern: visualization mirrors what's been said.
    setNodes([]);
    setLinks([]);
  };

  const fallbackAnchor = (
    entity: LLMResponse['extractedEntities'][0],
    currentNodes: TestimonyNode[]
  ): string => {
    // Time-based: link to existing node with closest time (within 60 min)
    if (entity.time) {
      const [eh, em] = entity.time.split(':').map(Number);
      const entityMins = eh * 60 + em;
      const timedNodes = currentNodes.filter((n) => (n as any).time);
      if (timedNodes.length > 0) {
        timedNodes.sort((a, b) => {
          const [ah, am] = ((a as any).time as string).split(':').map(Number);
          const [bh, bm] = ((b as any).time as string).split(':').map(Number);
          return Math.abs(ah * 60 + am - entityMins) - Math.abs(bh * 60 + bm - entityMins);
        });
        const closest = timedNodes[0];
        const [ch, cm] = ((closest as any).time as string).split(':').map(Number);
        if (Math.abs(ch * 60 + cm - entityMins) < 60) return closest.id;
      }
    }
    // Type-based
    if (entity.type === 'person' || entity.type === 'location') return 'ev-ofiara';
    // Suspect-based fallback
    if (entity.suspectIds.includes('S3')) return 'ev-sms';
    if (entity.suspectIds.includes('S2')) return 'ev-paragon';
    return 'ev-neon';
  };

  const applyLLMEntities = (_response: LLMResponse, _currentNodes: TestimonyNode[]) => {
    // Encje sprzeczności dodaje wyłącznie konfrontacja, nie Parser — w przeciwnym razie graf się zaśmieca.
    return { newNodes: [] as TestimonyNode[], newLinks: [] as TestimonyLink[] };
  };

  const addTimelineEvent = (response: LLMResponse, targetId: string, answerText: string) => {
    const suspect = CASE_DATA.suspects.find((s) => s.id === targetId);
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    const event: CaseEvent = {
      id: Math.random().toString(),
      time: timeStr,
      description: response.detectedContradiction
        ? `SPRZECZNOŚĆ [${targetId}]: ${response.detectedContradiction}`
        : `[${targetId}] ${suspect?.fullName.split(' ')[0]}: ${answerText.slice(0, 60)}${answerText.length > 60 ? '…' : ''}`,
      suspectId: targetId,
      importance: response.detectedContradiction ? 'high' : 'medium',
    };

    setTimeline((prev) => [...prev, event]);
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      // Allow early exit if cancel triggered
      const tick = setInterval(() => {
        if (cancelRef.current) {
          clearTimeout(t);
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });

  /** Applies a prosecutor pipeline response to graph/timeline/messages/state. Returns the new targetId.
   * `lastAnswer` jest używane do walidacji Parser entities — fakty muszą literalnie pojawić się
   * w ostatniej odpowiedzi podejrzanego, inaczej są odrzucane (anti-hallucination guard). */
  const applyProsecutorResponse = (
    response: LLMResponse,
    lastSuspectId: string | null,
    lastAnswer: { suspectId: string; text: string } | null
  ) => {
    setCurrentPhase(response.currentPhase);

    // Graph: add extracted entity nodes + links
    setNodes((currentNodes) => {
      const { newNodes, newLinks } = applyLLMEntities(response, currentNodes);
      if (newLinks.length > 0) {
        setLinks((prev) => [...prev, ...newLinks]);
      }
      return [...currentNodes, ...newNodes];
    });

    // Graph: contradiction node bridging contradicted evidence and claim node
    if (response.detectedContradiction && lastSuspectId) {
      const contradictionNode: TestimonyNode = {
        id: `contradiction-${Date.now()}`,
        label: `SPRZECZNOŚĆ: ${response.detectedContradiction.slice(0, 35)}`,
        type: 'evidence',
        suspects: [lastSuspectId],
        status: 'contradiction',
      };
      const contradictedEntity = response.extractedEntities.find(
        (e) => e.isContradiction && e.relatedNodeId
      );
      const contradictedNodeId =
        contradictedEntity?.relatedNodeId ??
        (lastSuspectId === 'S3' ? 'ev-bts' : lastSuspectId === 'S2' ? 'ev-paragon' : 'ev-neon');
      const claimNodeId =
        lastSuspectId === 'S3' ? 'ev-sms' : lastSuspectId === 'S2' ? 'ev-paragon' : 'ev-ofiara';

      setNodes((prev) => [...prev, contradictionNode]);
      setLinks((prev) => [
        ...prev,
        { source: contradictedNodeId, target: contradictionNode.id, type: 'contradicts' },
        ...(claimNodeId !== contradictedNodeId
          ? [{ source: claimNodeId, target: contradictionNode.id, type: 'contradicts' as const }]
          : []),
      ]);
    }

    // Dodajemy do osi czasu encje Parsera tylko wtedy, gdy godzina faktycznie pojawia się w rozmowie.
    const answerText = lastAnswer?.text ?? '';
    const lastProsecutorMsg =
      messagesRef.current.filter((m) => m.sender === 'prosecutor').slice(-1)[0]?.text ?? '';
    const combinedTextForTimeFilter = (answerText + ' ' + lastProsecutorMsg).toLowerCase();
    response.extractedEntities
      .filter((e) => e.time && !isWeakLabel(e.label))
      // Akceptujemy też samą godzinę "HH" w tekście (np. "o 21" pasuje do encji 21:00).
      .filter((e) => {
        if (!e.time) return false;
        if (combinedTextForTimeFilter.includes(e.time)) return true;
        const hourOnly = e.time.split(':')[0];
        if (!hourOnly) return false;
        const wordBoundaryRegex = new RegExp(`\\b${hourOnly}\\b`);
        return wordBoundaryRegex.test(combinedTextForTimeFilter);
      })
      .forEach((e) => {
        // Kolor wybieramy na podstawie podmiotu zdarzenia (kogo dotyczy), nie nadawcy.
        const colorIds = (e as { subjectSuspectIds?: string[] }).subjectSuspectIds && (e as { subjectSuspectIds?: string[] }).subjectSuspectIds!.length > 0
          ? (e as { subjectSuspectIds: string[] }).subjectSuspectIds
          : e.suspectIds;
        const color = suspectColor(colorIds);
        setTimelineDisplayEvents((prev) => {
          const candidate: TimelineEvent = {
            id: `llm-${Date.now()}-${Math.random()}`,
            time: e.time!,
            label: e.label,
            color,
            description: e.label, // clean label only — no "Zeznanie X:" prefix
          };
          if (isTimelineDuplicate(prev, candidate)) return prev;
          return [...prev, candidate];
        });
      });

    // Gdy świadek wprost potwierdza cytowany dowód, dodajemy potwierdzenie na osi czasu.
    const isConfirmation =
      /\b(tak|potwierdza[mc]|zgadza|pamiętam|byłem|byłam|owszem)\b/i.test(answerText) &&
      !/\b(nie pamiętam|nie byłem|nie byłam|nie potwierdz|nie zgadz)\b/i.test(answerText);
    const prevProsecutorMsg = messagesRef.current.filter((m) => m.sender === 'prosecutor' && !m.isAdmonition).slice(-1)[0];
    const prevCitedEvidenceId = prevProsecutorMsg?.citedEvidenceId;
    if (isConfirmation && lastSuspectId && prevCitedEvidenceId) {
      const cited = CASE_DATA.keyEvidence.find((e) => e.id === prevCitedEvidenceId);
      // Potwierdzenie tworzymy tylko jeśli dowód był adresowany do tego konkretnego świadka.
      const evidenceTargetsThisSuspect =
        cited?.confrontation?.targetSuspectId === lastSuspectId;
      if (cited?.time && evidenceTargetsThisSuspect) {
        const suspect = CASE_DATA.suspects.find((s) => s.id === lastSuspectId);
        const firstName = suspect?.fullName.split(' ')[0] ?? lastSuspectId;
        setTimelineDisplayEvents((prev) => {
          const candidate: TimelineEvent = {
            id: `confirm-${Date.now()}-${cited.id}`,
            time: cited.time!,
            label: `${firstName} potwierdził: ${cited.label.slice(0, 18)}`,
            // Kolor przez SUBJECT dowodu (kogo dotyczy), nie przez speaker
            color: suspectColor(cited.suspectIds),
            description: `Świadek ${firstName} potwierdza fakt z dowodu ${cited.label}`,
          };
          if (isTimelineDuplicate(prev, candidate)) return prev;
          return [...prev, candidate];
        });
      }
    }

    // Prosecutor message → conversation.
    // Anti-misrouting: contradictionNote pojawia się TYLKO gdy prokurator został przy tym samym
    // podejrzanym, który spowodował sprzeczność. Skok do innej osoby ⇒ notatka znika
    // (nie zaśmieca cudzego tabu).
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
      contradictionNote: noteApplicable ? response.detectedContradiction ?? undefined : undefined,
      isAdmonition: response.isAdmonition,
      verificationIdx: response.verificationIdx,
    };
    const updated = [...messagesRef.current, prosecutorMsg];
    setMessages(updated);
    messagesRef.current = updated;

    setLatestQuestions((prev) => ({ ...prev, [targetId]: response.nextQuestion }));
    setActiveSuspectTarget(targetId);
    setActiveSuspectTab(targetId);
    setQuestionCount((c) => c + 1);

    // Phase-independent: any prosecutor citation grows BOTH graph and timeline.
    // Graph: add the evidence node itself (since graph now starts empty — LIVE growth).
    // Timeline: add a dot for the evidence with its real-world time.
    if (response.citedEvidenceId) {
      const cited = CASE_DATA.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (cited) {
        // Graph: add evidence node on first citation (LIVE — visualization mirrors conversation)
        setNodes((prev) => {
          if (prev.some((n) => n.id === cited.id)) return prev;
          return [
            ...prev,
            {
              id: cited.id,
              label: cited.label,
              type: cited.type,
              suspects: cited.suspectIds,
              status: 'confirmed' as const,
            },
          ];
        });

        // Timeline: add dot if evidence has a real-world time
        if (cited.time) {
          setTimelineDisplayEvents((prev) => {
            const candidate: TimelineEvent = {
              id: cited.id,
              time: cited.time!,
              label: cited.label,
              color: suspectColor(cited.suspectIds),
              description: cited.description,
            };
            if (isTimelineDuplicate(prev, candidate)) return prev;
            return [...prev, candidate];
          });
        }
      }
    }

    // Konfrontacja tracking — DUAL counter + actual evidence IDs (for Strategist anti-reuse)
    if (response.currentPhase === 'konfrontacja') {
      const counterEntry = `q${confrontedRef.current.length + 1}`;
      const newConfronted = response.citedEvidenceId
        ? [...confrontedRef.current, counterEntry, response.citedEvidenceId]
        : [...confrontedRef.current, counterEntry];
      confrontedRef.current = newConfronted;
      setConfrontedContradictions(newConfronted);

      if (response.citedEvidenceId) {
        setLatestCitedEvidence((prev) => ({ ...prev, [targetId]: response.citedEvidenceId! }));

        // FORCED contradiction node — every konfrontacja citation creates a graph contradiction,
        // even if Parser failed to detect one semantically. Confrontation with evidence = contradiction by definition.
        const evidence = CASE_DATA.keyEvidence.find((e) => e.id === response.citedEvidenceId);
        // Label the contradiction with what Parser found OR fall back to the evidence label itself —
        // avoids nonsensical "{surname} vs {evidence}" combinations like "Nowak vs Wiktor Nowak — ofiara".
        const contradictionLabel = response.detectedContradiction
          ? `⚠ ${response.detectedContradiction.slice(0, 35)}`
          : `⚠ ${(evidence?.label ?? response.citedEvidenceId).slice(0, 32)}`;

        setNodes((prev) => {
          if (prev.some((n) => n.label === contradictionLabel)) return prev;
          const contradictionNode: TestimonyNode = {
            id: `contradiction-${Date.now()}-${response.citedEvidenceId}`,
            label: contradictionLabel,
            type: 'evidence',
            suspects: [targetId],
            status: 'contradiction',
          };
          setLinks((prevLinks) => [
            ...prevLinks,
            { source: response.citedEvidenceId!, target: contradictionNode.id, type: 'contradicts' },
          ]);
          return [...prev, contradictionNode];
        });
      }
      if (response.detectedContradiction) {
        setLatestContradiction((prev) => ({ ...prev, [targetId]: response.detectedContradiction! }));
      }
    } else {
      setLatestCitedEvidence((prev) => {
        const { [targetId]: _, ...rest } = prev;
        return rest;
      });
    }

    // NOTE: setVerdict is NOT called here anymore — runSession handles it after the accused's
    // final reaction, so the modal appears after the cinematic closure beat.

    return targetId;
  };

  /** Czeka na user input. Resolver trzymany w refie; zwolnienie z UI lub przez resetSession. */
  const waitForUserAnswer = (targetId: 'S1' | 'S2' | 'S3', idx: number): Promise<string> =>
    new Promise<string>((resolve) => {
      answerResolverRef.current = resolve;
      setAwaitingAnswer({ targetId, questionIndex: idx });
    });

  /** Pętla sesji: prokurator zadaje pytanie, użytkownik wpisuje odpowiedź — aż do werdyktu. */
  const runSession = async () => {
    if (sessionRunningRef.current) return;
    sessionRunningRef.current = true;
    cancelRef.current = false;
    setIsPlaying(true);

    let lastAnswer: { suspectId: string; text: string } | null = null;
    let lastSuspectId: string | null = null;
    let questionIdx = 0; // index into DEMO_ANSWERS — incrementuje się po każdym pytaniu

    try {
      while (!cancelRef.current) {
        // 1. Prokurator generuje pytanie
        setCurrentSpeaker('prosecutor');
        setIsLLMThinking(true);
        setAgentStep(null);
        const response = await runInterrogationPipeline(
          messagesRef.current,
          lastAnswer,
          CASE_DATA,
          confrontedRef.current,
          setAgentStep
        );
        setIsLLMThinking(false);
        setAgentStep(null);
        if (cancelRef.current) break;

        const targetId = applyProsecutorResponse(response, lastSuspectId, lastAnswer);

        if (response.verdict) {
          // Werdykt: w manual mode otwiera modal od razu po prosecutor msg.
          await sleep(1500);
          if (!cancelRef.current) {
            setVerdict(response.verdict);
            // W tle generujemy uzasadnienie werdyktu; modal pokazuje stan ładowania.
            setIsGeneratingReasoning(true);
            try {
              const reasoning = await generateVerdictReasoning(
                messagesRef.current,
                getCrossWitnessCache(),
                CASE_DATA
              );
              if (!cancelRef.current) setVerdictReasoning(reasoning);
            } catch (e) {
              console.warn('[App] VerdictReasoner failed:', e);
            } finally {
              setIsGeneratingReasoning(false);
            }
          }
          break;
        }

        // Krótka pauza przed odsłonięciem pola input — user widzi pytanie
        await sleep(800);
        if (cancelRef.current) break;

        // 2. User wpisuje odpowiedź (pętla pauzuje na promise)
        setCurrentSpeaker('suspect');
        const answerText = await waitForUserAnswer(targetId, questionIdx);
        setAwaitingAnswer(null);
        answerResolverRef.current = null;
        if (cancelRef.current) break;
        if (!answerText.trim()) break; // pusta odpowiedź = anulowanie pętli (np. z resetSession)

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

        lastAnswer = { suspectId: targetId, text: answerText };
        lastSuspectId = targetId;
        questionIdx += 1;

        await sleep(600); // krótki beat zanim prokurator zacznie analizować
      }
    } catch (err: any) {
      console.error('Session loop error:', err);
      const msg =
        err?.status === 429
          ? `Limit API (429). Odczekaj ~1 min i kliknij Resume. ${err?.error?.message ?? err?.message ?? ''}`
          : `Błąd: ${err?.error?.message ?? err?.message ?? String(err)}`;
      setErrorMsg(msg);
    } finally {
      sessionRunningRef.current = false;
      setIsPlaying(false);
      setCurrentSpeaker(null);
      setIsLLMThinking(false);
      setAgentStep(null);
      setAwaitingAnswer(null);
      answerResolverRef.current = null;
    }
  };

  /** Submit handler — przekazuje text resolverowi i kończy oczekiwanie pętli. */
  const submitManualAnswer = () => {
    const text = inputText.trim();
    if (!text || !answerResolverRef.current) return;
    answerResolverRef.current(text);
    setInputText('');
  };

  const startSession = () => {
    if (step === 'splash') {
      initGraph();
      setStep('running');
    }
    runSession();
  };

  const pauseSession = () => {
    cancelRef.current = true;
  };

  const resetSession = () => {
    cancelRef.current = true;
    // Wyzwól pending promise pętli pustym tekstem → loop wykryje pusty string i wyjdzie
    if (answerResolverRef.current) {
      answerResolverRef.current('');
      answerResolverRef.current = null;
    }
    setAwaitingAnswer(null);
    setInputText('');
    setMessages([]);
    messagesRef.current = [];
    setNodes([]);
    setLinks([]);
    setTimeline([]);
    setLatestQuestions({});
    setLatestCitedEvidence({});
    setLatestContradiction({});
    setConfrontedContradictions([]);
    confrontedRef.current = [];
    setCurrentPhase('pouczenie');
    setQuestionCount(0);
    setVerdict(null);
    setErrorMsg(null);
    setActiveSuspectTarget('S1');
    setActiveSuspectTab('S1');
    setTimelineDisplayEvents(initialTimelineEvents);
    setVerdictReasoning(null);
    setIsGeneratingReasoning(false);
    resetCrossWitnessCache();
    setStep('splash');
  };

  const suspects = CASE_DATA.suspects;

  // ─── SPLASH SCREEN ──────────────────────────────────────────────────────────
  if (step === 'splash') {
    return (
      <div className="h-screen overflow-hidden bg-slate-950 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-7xl w-full max-h-full"
        >
          <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden flex flex-col max-h-[96vh]">
            {/* Header */}
            <div className="p-4 border-b border-slate-800 bg-slate-950/60 flex items-center gap-3 shrink-0">
              <div className="bg-cyan-600/20 p-2 rounded-lg border border-cyan-500/20">
                <Gavel className="w-5 h-5 text-cyan-400" />
              </div>
              <div className="flex-1">
                <p className="text-[9px] font-mono text-slate-500 uppercase tracking-widest">
                  {CASE_DATA.caseCode}
                </p>
                <h1 className="text-lg font-bold uppercase tracking-tight text-white font-display">
                  {CASE_DATA.caseTitle}
                </h1>
              </div>
            </div>

            {/* TOP ROW: Synopsis (left) + Suspects (right) */}
            <div className="grid grid-cols-2 gap-0 border-b border-slate-800 min-h-0">
              {/* Synopsis */}
              <div className="p-4 border-r border-slate-800 overflow-y-auto custom-scrollbar">
                <div className="flex items-center gap-2 mb-2">
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                    Opis Zdarzenia
                  </span>
                </div>
                <p className="text-[12px] text-slate-300 leading-relaxed">{CASE_DATA.synopsis}</p>
              </div>

              {/* Suspects compact */}
              <div className="p-4 overflow-y-auto custom-scrollbar">
                <div className="flex items-center gap-2 mb-2">
                  <User className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                    Podejrzani
                  </span>
                </div>
                <div className="space-y-2">
                  {suspects.map((s) => {
                    const dotColor =
                      s.color === 'amber'
                        ? 'bg-amber-500'
                        : s.color === 'cyan'
                        ? 'bg-cyan-500'
                        : 'bg-rose-500';
                    const textColor =
                      s.color === 'amber'
                        ? 'text-amber-400'
                        : s.color === 'cyan'
                        ? 'text-cyan-400'
                        : 'text-rose-400';
                    return (
                      <div
                        key={s.id}
                        className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <div className={cn('w-2 h-2 rounded-full shrink-0', dotColor)} />
                          <span
                            className={cn(
                              'text-[9px] font-bold uppercase tracking-widest',
                              textColor
                            )}
                          >
                            {s.id}
                          </span>
                          <span className="text-[12px] font-bold text-slate-100">{s.fullName}</span>
                          <span className="text-[10px] text-slate-500 ml-auto">{s.role}</span>
                        </div>
                        <p className="text-[10px] text-slate-400 mt-1.5 leading-snug line-clamp-2">
                          {s.publicProfile}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* MIDDLE: Evidence (3-col compact grid) */}
            <div className="p-4 border-b border-slate-800 flex-1 min-h-0 flex flex-col">
              <div className="flex items-center gap-2 mb-2 shrink-0">
                <FileText className="w-3.5 h-3.5 text-slate-500" />
                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                  Dowody zgromadzone przez policję ({CASE_DATA.keyEvidence.length})
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 overflow-y-auto custom-scrollbar pr-1 flex-1 min-h-0">
                {CASE_DATA.keyEvidence.map((e) => (
                  <div key={e.id} className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5">
                    <div className="flex items-baseline gap-2 mb-1">
                      <span className="text-[8px] font-mono text-slate-600 uppercase tracking-widest">
                        [{e.id}]
                      </span>
                      {e.time && (
                        <span className="text-[8px] font-mono text-cyan-500">• {e.time}</span>
                      )}
                    </div>
                    <p className="text-[10px] font-bold text-slate-100 leading-tight">{e.label}</p>
                    <p className="text-[9px] text-slate-400 mt-1 leading-snug line-clamp-3">
                      {e.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* BOTTOM: Start button */}
            <div className="p-4 bg-slate-950/30 flex items-center justify-end shrink-0">
              <button
                onClick={startSession}
                className="bg-cyan-600 hover:bg-cyan-500 text-white font-bold py-3 px-6 rounded-xl transition-all uppercase tracking-widest shadow-lg shadow-cyan-500/10 flex items-center justify-center gap-2 shrink-0"
              >
                <Play className="w-4 h-4 fill-current" /> Rozpocznij Przesłuchanie
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  // ─── MAIN INTERROGATION VIEW ────────────────────────────────────────────────
  return (
    <div className="h-screen bg-slate-950 text-slate-200 font-sans selection:bg-cyan-500/30 overflow-hidden flex flex-col">
      {/* Header */}
      <header className="h-14 border-b border-slate-800 bg-slate-900/50 backdrop-blur-md flex items-center justify-between px-6 z-50 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-3 h-3 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.6)]" />
          <div>
            <h1 className="text-sm font-bold tracking-tight uppercase text-slate-100 font-display">
              Wirtualny Prokurator{' '}
              <span className="text-cyan-500 font-mono text-xs ml-2">[v1.0]</span>
            </h1>
            <p className="text-[9px] text-slate-500 uppercase tracking-widest font-mono">
              System AI • Analiza Zeznań w Czasie Rzeczywistym
            </p>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="flex items-center gap-6 text-[10px] font-mono text-slate-400">
            <div className="flex flex-col items-end">
              <span className="text-cyan-400 font-bold">
                {(() => {
                  const phaseLabels: Record<InterrogationPhase, string> = {
                    pouczenie: 'FAZA 1/5: POUCZENIE',
                    swobodna_wypowiedz: 'FAZA 2/5: SWOBODNA WYPOWIEDŹ',
                    pytania_szczegolowe: 'FAZA 3/5: PYTANIA SZCZEGÓŁOWE',
                    konfrontacja: 'FAZA 4/5: KONFRONTACJA',
                    werdykt: 'FAZA 5/5: WERDYKT',
                  };
                  return phaseLabels[currentPhase];
                })()}
              </span>
              <span className={cn('uppercase', isLLMThinking ? 'text-amber-400 animate-pulse' : 'text-slate-500')}>
                PYTANIA: {questionCount.toString().padStart(2, '0')} •{' '}
                {isLLMThinking
                  ? agentStep === 'analyst' ? 'ANALITYK...'
                  : agentStep === 'strategist' ? 'STRATEG...'
                  : agentStep === 'questioner' ? 'FORMUŁUJE...'
                  : agentStep === 'parser' ? 'PARSER...'
                  : 'ANALIZA...'
                  : 'STANDBY'}
              </span>
            </div>
          </div>
          <button
            onClick={() => setStep('summary')}
            className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 px-4 py-1.5 rounded border border-rose-500/30 text-[10px] font-bold uppercase tracking-widest flex items-center gap-2 transition-all"
          >
            <Gavel className="w-3 h-3" /> Raport
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {errorMsg && (
        <div className="bg-rose-950/40 border-b border-rose-500/30 px-6 py-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 text-rose-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-mono">{errorMsg}</span>
          </div>
          <button
            onClick={() => setErrorMsg(null)}
            className="text-rose-400 hover:text-white text-[10px] font-bold uppercase tracking-widest px-2"
          >
            Zamknij
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top: Graph + Chat */}
          <div className="flex-1 grid grid-cols-12 gap-0 overflow-hidden border-b border-slate-800 min-h-0">
            {/* Graph — 8/12 */}
            <div className="col-span-8 relative overflow-hidden border-r border-slate-800 bg-slate-950/20 min-w-0">
              <div className="absolute inset-0 p-6 flex flex-col gap-4">
                <div className="flex items-center justify-between z-10">
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <div className="w-1.5 h-6 bg-cyan-500 rounded-full" />
                      <h1 className="text-xl font-bold uppercase tracking-tight text-white font-display">
                        Graf Dowodowy
                      </h1>
                    </div>
                    <p className="text-[10px] font-mono text-slate-500 uppercase tracking-widest pl-4">
                      Mapowanie Zeznań i Dowodów
                    </p>
                  </div>
                </div>
                <div className="flex-1 relative bg-slate-900/40 rounded-xl overflow-hidden border border-slate-800">
                  <TestimonyGraph
                    nodes={nodes.filter((n) =>
                      activeSuspectTab === 'all'
                        ? true
                        : n.suspects.includes(activeSuspectTab) || n.suspects.length === 0
                    )}
                    links={links.filter((l) => {
                      const sId = typeof l.source === 'string' ? l.source : (l.source as any).id;
                      const tId = typeof l.target === 'string' ? l.target : (l.target as any).id;
                      const sNode = nodes.find((n) => n.id === sId);
                      const tNode = nodes.find((n) => n.id === tId);
                      return (
                        sNode &&
                        tNode &&
                        (activeSuspectTab === 'all' ||
                          sNode.suspects.includes(activeSuspectTab) ||
                          tNode.suspects.includes(activeSuspectTab) ||
                          sNode.suspects.length === 0 ||
                          tNode.suspects.length === 0)
                      );
                    })}
                    focusedNodeId={focusedNodeId}
                  />
                </div>
              </div>
            </div>

            {/* Right Panel (Unified Chat) — 4/12 */}
            <div className="col-span-4 bg-slate-900/30 flex flex-col min-h-0 min-w-0">
              {/* Suspect tabs */}
              <div className="p-2 bg-slate-950/50 border-b border-slate-800 flex gap-1 shrink-0 overflow-x-auto no-scrollbar">
                <style dangerouslySetInnerHTML={{ __html: `.no-scrollbar::-webkit-scrollbar{display:none}.no-scrollbar{-ms-overflow-style:none;scrollbar-width:none}` }} />
                {suspects.map((s) => {
                  const hasMessages = messages.filter((m) => m.suspectId === s.id).length > 0;
                  const dotColor =
                    s.color === 'amber' ? 'bg-amber-500' : s.color === 'cyan' ? 'bg-cyan-500' : 'bg-rose-500';
                  return (
                    <button
                      key={s.id}
                      onClick={() => setActiveSuspectTab(s.id)}
                      className={cn(
                        'px-3 py-2 rounded-lg text-[9px] font-bold uppercase transition-all flex items-center gap-2 whitespace-nowrap border relative',
                        activeSuspectTab === s.id
                          ? 'bg-cyan-500 border-cyan-400 text-white shadow-[0_0_15px_rgba(6,182,212,0.3)]'
                          : 'text-slate-500 border-transparent hover:text-slate-400 hover:bg-slate-800/50'
                      )}
                    >
                      <div className={cn('w-1.5 h-1.5 rounded-full', dotColor)} />
                      {s.fullName.split(' ')[0]}
                      {hasMessages && (
                        <div className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-cyan-400 border border-slate-950 animate-pulse" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Collapsible profile banner — reminds tester who their character is */}
              {(() => {
                const currentSuspect = suspects.find((s) => s.id === activeSuspectTab);
                if (!currentSuspect) return null;
                const accent =
                  currentSuspect.color === 'amber' ? 'text-amber-400 bg-amber-500/5 border-amber-500/30'
                  : currentSuspect.color === 'cyan' ? 'text-cyan-400 bg-cyan-500/5 border-cyan-500/30'
                  : 'text-rose-400 bg-rose-500/5 border-rose-500/30';
                return (
                  <button
                    onClick={() => setProfileExpanded((v) => !v)}
                    className={cn(
                      'border-b border-slate-800 px-3 py-2 text-left transition-all flex flex-col gap-1 shrink-0',
                      accent
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-3 h-3" />
                      <span className="text-[10px] font-bold uppercase tracking-widest">
                        {activeSuspectTab === activeSuspectTarget ? '⚡ Pytany: ' : '👤 '}
                        {currentSuspect.fullName} — {currentSuspect.role}
                      </span>
                      <span className="ml-auto text-[10px]">{profileExpanded ? '▴' : '▾'}</span>
                      {isLLMThinking && (
                        <span className="text-[9px] font-mono text-amber-400 animate-pulse">
                          {agentStep === 'analyst' ? 'ANALITYK...'
                          : agentStep === 'strategist' ? 'STRATEG...'
                          : agentStep === 'questioner' ? 'FORMUŁUJE...'
                          : 'AI...'}
                        </span>
                      )}
                    </div>
                    {profileExpanded && (
                      <p className="text-[10px] text-slate-300 leading-snug pt-1 border-t border-slate-700/50">
                        {currentSuspect.publicProfile}
                      </p>
                    )}
                  </button>
                );
              })()}

              {/* Chat messages */}
              <div
                ref={chatContainerRef}
                className="flex-1 overflow-y-auto p-4 space-y-5 custom-scrollbar scroll-smooth min-h-0"
              >
                <AnimatePresence initial={false}>
                  {messages
                    .filter((m) => m.suspectId === activeSuspectTab)
                    .slice(-30)
                    .map((m) => {
                      const suspect = suspects.find((s) => s.id === m.suspectId);
                      const isProsecutor = m.sender === 'prosecutor';
                      const citedEv = m.citedEvidenceId
                        ? CASE_DATA.keyEvidence.find((e) => e.id === m.citedEvidenceId)
                        : undefined;
                      const quoteRegex = /(«[^»]+»|"[^"]+")/g;
                      const textParts = isProsecutor ? m.text.split(quoteRegex) : null;

                      return (
                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          key={m.id}
                          className={cn(
                            'flex flex-col gap-1.5 w-full',
                            isProsecutor ? 'items-start' : 'items-end text-right'
                          )}
                        >
                          <div className="flex items-center gap-2 px-1">
                            <span className="text-[8px] font-mono uppercase text-slate-500 font-bold tracking-widest flex items-center gap-1.5">
                              {isProsecutor ? (
                                <>
                                  <Shield className="w-2.5 h-2.5 text-cyan-500" /> PROKURATOR
                                </>
                              ) : (
                                <>
                                  <User className="w-2.5 h-2.5 text-slate-400" />{' '}
                                  {suspect?.fullName.split(' ')[0]}
                                </>
                              )}
                            </span>
                          </div>

                          {/* Inline evidence card — only for prosecutor messages with cited evidence */}
                          {isProsecutor && citedEv && (
                            <div className="max-w-[95%] rounded border border-rose-500/40 bg-rose-500/10 p-2 text-left">
                              <div className="flex items-center gap-1.5 mb-1">
                                <FileText className="w-3 h-3 text-rose-400" />
                                <span className="text-[9px] font-bold uppercase tracking-widest text-rose-400">
                                  Dowód konfrontacji [{citedEv.id}]
                                </span>
                              </div>
                              <p className="text-[10px] text-rose-100 font-bold leading-snug">
                                {citedEv.label}
                                {citedEv.time && (
                                  <span className="text-rose-300/70 font-mono ml-1.5">• godz. {citedEv.time}</span>
                                )}
                              </p>
                              <p className="text-[10px] text-rose-200/80 leading-snug mt-0.5">
                                {citedEv.description}
                              </p>
                            </div>
                          )}

                          {/* Inline contradiction note — when no specific evidence cited */}
                          {isProsecutor && !citedEv && m.contradictionNote && (
                            <div className="max-w-[95%] rounded border border-amber-500/40 bg-amber-500/10 p-2 text-left">
                              <div className="flex items-center gap-1.5 mb-1">
                                <AlertCircle className="w-3 h-3 text-amber-400" />
                                <span className="text-[9px] font-bold uppercase tracking-widest text-amber-400">
                                  Wykryta sprzeczność
                                </span>
                              </div>
                              <p className="text-[10px] text-amber-100 leading-snug">{m.contradictionNote}</p>
                            </div>
                          )}

                          <div
                            className={cn(
                              'max-w-[95%] p-3 rounded-lg text-[11px] leading-relaxed font-sans text-left',
                              isProsecutor
                                ? m.isContradiction
                                  ? 'bg-rose-950/40 text-rose-200 border border-rose-500/30'
                                  : 'bg-slate-800 text-slate-200 border border-slate-700/50'
                                : 'bg-slate-950 border border-slate-800 text-slate-400 italic'
                            )}
                          >
                            {isProsecutor && textParts
                              ? textParts.map((part, i) => {
                                  if (quoteRegex.test(part)) {
                                    return (
                                      <blockquote
                                        key={i}
                                        className="border-l-2 border-amber-500/50 bg-amber-500/10 px-2 py-1 my-1 text-amber-100 italic block"
                                      >
                                        {part.slice(1, -1)}
                                      </blockquote>
                                    );
                                  }
                                  return <span key={i}>{part}</span>;
                                })
                              : m.text}
                          </div>
                        </motion.div>
                      );
                    })}
                </AnimatePresence>

                {messages.filter((m) => m.suspectId === activeSuspectTab).length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center text-center opacity-10 py-20">
                    <Activity className="w-12 h-12 mb-3 text-cyan-400" />
                    <p className="text-xs uppercase tracking-[0.3em] font-display">Brak wiadomości</p>
                  </div>
                )}
              </div>

              {/* Manual input panel — pojawia się gdy pętla czeka na odpowiedź user'a. */}
              {awaitingAnswer ? (() => {
                const targetSuspect = suspects.find((s) => s.id === awaitingAnswer.targetId);
                const targetName = targetSuspect?.fullName ?? '?';
                return (
                  <div className="border-t border-slate-800 bg-slate-950 p-3 space-y-2 shrink-0">
                    <div className="flex items-center gap-2 text-[10px] uppercase font-mono tracking-widest text-amber-400">
                      <MessageSquare className="w-3 h-3" />
                      Odpowiada: <span className="text-amber-300 font-bold">{targetName}</span>
                    </div>
                    <textarea
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault();
                          submitManualAnswer();
                        }
                      }}
                      placeholder={`Wpisz odpowiedź ${targetName.split(' ')[0]}…  (Ctrl+Enter wysyła)`}
                      rows={3}
                      className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-500 focus:outline-none rounded p-2 text-[11px] text-slate-200 placeholder:text-slate-600 resize-none custom-scrollbar"
                    />
                    <button
                      type="button"
                      onClick={submitManualAnswer}
                      disabled={!inputText.trim()}
                      className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-600 text-white font-bold py-2 rounded text-[10px] uppercase tracking-widest flex items-center justify-center gap-2 transition-all"
                    >
                      <Send className="w-3 h-3" /> Wyślij odpowiedź
                    </button>
                  </div>
                );
              })() : (
                <div className="p-3 border-t border-slate-800 bg-slate-950/70 shrink-0">
                  <div className="flex items-center justify-center gap-2 text-[10px] font-mono uppercase tracking-widest">
                    {currentSpeaker === 'prosecutor' && (
                      <span className="text-cyan-400 animate-pulse">⚡ Prokurator formułuje pytanie…</span>
                    )}
                    {!currentSpeaker && !verdict && !isPlaying && messages.length === 0 && (
                      <span className="text-slate-500">Gotowy do startu</span>
                    )}
                    {!currentSpeaker && !verdict && isPlaying && (
                      <span className="text-slate-500">Sesja aktywna</span>
                    )}
                    {verdict && <span className="text-rose-400">⚖ Werdykt wydany — zobacz Raport</span>}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom: Timeline only — full width, dedicated section */}
          <footer className="h-52 shrink-0 border-t border-slate-800 bg-slate-900/30 px-6 py-3">
            <CaseTimeline
              events={timelineDisplayEvents}
              startHour={19}
              endHour={1}
            />
          </footer>
        </div>
      </main>

      {/* Status Bar */}
      <footer className="h-8 border-t border-slate-800 bg-slate-950 px-6 flex items-center justify-between text-[10px] font-mono tracking-wider text-slate-500 shrink-0">
        <div className="flex gap-8 uppercase">
          <span className="flex items-center gap-2">
            <div className={cn('w-1.5 h-1.5 rounded-full', isLLMThinking ? 'bg-amber-500 animate-pulse' : 'bg-cyan-500')} />
            {isLLMThinking
              ? agentStep === 'analyst' ? 'AGENT[1/3]: ANALITYK'
              : agentStep === 'strategist' ? 'AGENT[2/3]: STRATEG'
              : agentStep === 'questioner' ? 'AGENT[3/3]: PRZESŁUCHUJĄCY'
              : 'INICJALIZACJA'
              : 'MODEL: GOTOWY'}
          </span>
          <span>CLAUDE SONNET 4.5 + LLAMA 3.1 8B • {ACTIVE_PROVIDER === 'openrouter' ? 'OPENROUTER' : 'GROQ_API'}</span>
          <span className="text-emerald-500">SESJA AKTYWNA</span>
        </div>
        <div className="uppercase hidden md:block">
          Wirtualny Prokurator v1.0
        </div>
      </footer>

      {/* Verdict Overlay */}
      <AnimatePresence>
        {verdict && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="max-w-2xl w-full bg-slate-900 border border-rose-500/30 rounded-3xl overflow-hidden shadow-2xl shadow-rose-500/10 max-h-[90vh] flex flex-col"
            >
              {/* SECTION 1: Charge header */}
              <div className="bg-rose-950/40 border-b border-rose-500/30 p-6 text-center shrink-0">
                <div className="bg-rose-500/20 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Gavel className="w-7 h-7 text-rose-400" />
                </div>
                <p className="text-[10px] font-mono text-rose-400 uppercase tracking-widest mb-2">
                  Akt oskarżenia
                </p>
                <p className="text-3xl font-bold text-white font-display tracking-tight">
                  {verdictReasoning?.accusedName ?? (() => {
                    const accused = suspects.find((s) => !s.truthful);
                    return accused?.fullName ?? 'Oskarżony';
                  })()}
                </p>
                <p className="text-rose-300 text-xs mt-2 font-mono tracking-widest uppercase">
                  {verdictReasoning?.charge ?? 'Art. 148 §1 KK — Zabójstwo'}
                </p>
              </div>

              {/* Uzasadnienie werdyktu z wyszczególnieniem faktów i kłamstw. */}
              <div className="p-6 overflow-y-auto custom-scrollbar flex-1 min-h-0 space-y-5">
                {isGeneratingReasoning && (
                  <div className="flex items-center gap-3 text-cyan-400">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span className="text-[11px] font-mono uppercase tracking-widest">
                      Prokurator buduje ślad rozumowania…
                    </span>
                  </div>
                )}

                {verdictReasoning ? (
                  <>
                    {/* Ustalone fakty */}
                    {verdictReasoning.establishedFacts.length > 0 && (
                      <section>
                        <h3 className="text-[10px] font-mono uppercase tracking-widest text-emerald-400 mb-3 flex items-center gap-2">
                          <FileText className="w-3.5 h-3.5" /> Ustalone fakty
                        </h3>
                        <ul className="space-y-2">
                          {verdictReasoning.establishedFacts.map((f, i) => (
                            <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-2">
                              <span className="text-emerald-400 shrink-0">✓</span>
                              <span>
                                {f.fact}
                                {f.sourceEvidenceIds.length > 0 && (
                                  <span className="ml-2 text-[10px] font-mono text-slate-500">
                                    [{f.sourceEvidenceIds.join(', ')}]
                                  </span>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {/* Wykryte kłamstwa */}
                    {verdictReasoning.detectedLies.length > 0 && (
                      <section>
                        <h3 className="text-[10px] font-mono uppercase tracking-widest text-rose-400 mb-3 flex items-center gap-2">
                          <AlertCircle className="w-3.5 h-3.5" /> Wykryte kłamstwa oskarżonego
                        </h3>
                        <ul className="space-y-2.5">
                          {verdictReasoning.detectedLies.map((l, i) => (
                            <li key={i} className="text-[12px] leading-relaxed border-l-2 border-rose-500/40 pl-3">
                              <p className="text-rose-200">
                                <span className="text-rose-500 font-bold">✗ </span>
                                Twierdzi: "{l.statement}"
                              </p>
                              <p className="text-slate-400 text-[11px] mt-1">
                                Dowód obalający: {l.evidenceContradicting}
                                {l.evidenceId && (
                                  <span className="ml-1 font-mono text-slate-500">[{l.evidenceId}]</span>
                                )}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {/* Krzyżowe potwierdzenia */}
                    {verdictReasoning.crossWitnessSupport.length > 0 && (
                      <section>
                        <h3 className="text-[10px] font-mono uppercase tracking-widest text-amber-400 mb-3 flex items-center gap-2">
                          <User className="w-3.5 h-3.5" /> Krzyżowe potwierdzenia świadków
                        </h3>
                        <ul className="space-y-2">
                          {verdictReasoning.crossWitnessSupport.map((c, i) => (
                            <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-2">
                              <span className="text-amber-400 shrink-0">↔</span>
                              <span>
                                {c.fact}
                                <span className="ml-2 text-[10px] font-mono text-amber-500/80">
                                  ({c.confirmedBy.join(' + ')})
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {/* Łańcuch rozumowania */}
                    {verdictReasoning.logicalChain.length > 0 && (
                      <section>
                        <h3 className="text-[10px] font-mono uppercase tracking-widest text-cyan-400 mb-3 flex items-center gap-2">
                          <Activity className="w-3.5 h-3.5" /> Łańcuch rozumowania
                        </h3>
                        <ol className="space-y-1.5">
                          {verdictReasoning.logicalChain.map((step, i) => (
                            <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-3">
                              <span className="text-cyan-400 font-bold shrink-0 font-mono">{i + 1}.</span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                      </section>
                    )}

                    {/* Podstawa prawna */}
                    {verdictReasoning.legalBasis.length > 0 && (
                      <section>
                        <h3 className="text-[10px] font-mono uppercase tracking-widest text-slate-400 mb-3 flex items-center gap-2">
                          <Shield className="w-3.5 h-3.5" /> Podstawa prawna
                        </h3>
                        <ul className="space-y-1">
                          {verdictReasoning.legalBasis.map((b, i) => (
                            <li key={i} className="text-[11px] text-slate-400 font-mono">
                              • {b}
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </>
                ) : (
                  !isGeneratingReasoning && (
                    <p className="text-[11px] text-slate-500 italic">
                      Ślad rozumowania niedostępny — pełny tekst werdyktu poniżej.
                    </p>
                  )
                )}

                {/* Fallback: surowy tekst werdyktu gdy brak reasoning */}
                {!verdictReasoning && !isGeneratingReasoning && verdict && (
                  <div className="border-t border-slate-800 pt-4 mt-4">
                    <p className="text-[10px] font-mono uppercase tracking-widest text-slate-500 mb-3">
                      Uzasadnienie
                    </p>
                    <ul className="space-y-2.5">
                      {(() => {
                        const text = verdict ?? '';
                        const afterColon = text.includes(':') ? text.split(':').slice(1).join(':') : text;
                        return afterColon
                          .split(/[;.]/)
                          .map((s) => s.trim())
                          .filter((s) => s.length > 10)
                          .slice(0, 8)
                          .map((bullet, i) => (
                            <li key={i} className="flex gap-2.5 text-sm text-slate-300 leading-relaxed">
                              <span className="text-rose-500 font-bold shrink-0">▸</span>
                              <span>{bullet.charAt(0).toUpperCase() + bullet.slice(1)}.</span>
                            </li>
                          ));
                      })()}
                    </ul>
                  </div>
                )}
              </div>

              {/* SECTION 3: Buttons */}
              <div className="p-6 border-t border-slate-800 bg-slate-950/50 shrink-0">
                <button
                  onClick={() => {
                    setVerdict(null);
                    setStep('summary');
                  }}
                  className="w-full bg-rose-600 hover:bg-rose-500 text-white font-bold py-3 rounded-xl text-xs uppercase tracking-widest transition-all"
                >
                  Pełny Raport
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Summary Overlay */}
      <AnimatePresence>
        {step === 'summary' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-xl flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="max-w-7xl w-full bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            >
              <div className="p-6 border-b border-slate-800 bg-rose-950/30 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-4">
                  <div className="bg-rose-500/20 p-2 rounded-lg">
                    <Gavel className="w-6 h-6 text-rose-500" />
                  </div>
                  <div>
                    <p className="text-[10px] font-mono text-rose-400 uppercase tracking-widest">
                      Akt oskarżenia • {CASE_DATA.caseCode}
                    </p>
                    <h2 className="text-2xl font-bold text-white font-display tracking-tight">
                      {(() => {
                        const accused = suspects.find((s) => !s.truthful);
                        return accused?.fullName ?? 'Raport końcowy';
                      })()}{' '}
                      <span className="text-rose-300 text-base font-mono">— Art. 148 §1 KK</span>
                    </h2>
                  </div>
                </div>
                {/* Session stats */}
                <div className="text-right text-[10px] font-mono uppercase tracking-widest text-slate-400 space-y-1">
                  <div>
                    <span className="text-cyan-400 font-bold text-lg">{questionCount}</span> pytań
                  </div>
                  <div>
                    {(() => {
                      const usedEv = new Set(
                        messages
                          .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
                          .map((m) => m.citedEvidenceId!)
                      ).size;
                      const contraCount = nodes.filter((n) => n.status === 'contradiction').length;
                      return (
                        <>
                          <span className="text-rose-400 font-bold">{usedEv}</span> dowodów •{' '}
                          <span className="text-rose-400 font-bold">{contraCount}</span> sprzeczności
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {verdict && (
                <div className="px-6 py-3 bg-rose-950/30 border-b border-rose-500/20 shrink-0">
                  <p className="text-rose-300 font-bold text-sm text-center">{verdict}</p>
                </div>
              )}

              <div className="flex-1 overflow-hidden grid grid-cols-12 min-h-0">
                {/* Suspect verdict cards — replaces the abstract D3 graph with concrete per-suspect summary */}
                <div className="col-span-6 border-r border-slate-800 bg-slate-950/20 overflow-y-auto custom-scrollbar p-6">
                  <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-[0.2em] flex items-center gap-2 mb-4">
                    <User className="w-4 h-4" /> Podejrzani — Status
                  </h3>
                  <div className="space-y-3">
                    {(() => {
                      const usedIds = new Set(
                        messages
                          .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
                          .map((m) => m.citedEvidenceId!)
                      );
                      return CASE_DATA.suspects.map((s) => {
                        // Find evidence confronted against this suspect
                        const ownConfronted = CASE_DATA.keyEvidence.filter(
                          (e) => e.confrontation?.targetSuspectId === s.id && usedIds.has(e.id)
                        );
                        const isAccused = !s.truthful;
                        const statusColor = isAccused ? 'rose' : 'emerald';
                        const dotClass =
                          s.color === 'amber'
                            ? 'bg-amber-500'
                            : s.color === 'cyan'
                            ? 'bg-cyan-500'
                            : 'bg-rose-500';
                        const idColor =
                          s.color === 'amber'
                            ? 'text-amber-400'
                            : s.color === 'cyan'
                            ? 'text-cyan-400'
                            : 'text-rose-400';

                        return (
                          <div
                            key={s.id}
                            className={cn(
                              'rounded-xl border p-4',
                              isAccused
                                ? 'border-rose-500/50 bg-rose-500/10'
                                : 'border-emerald-500/30 bg-emerald-500/5'
                            )}
                          >
                            <div className="flex items-center gap-3 mb-2">
                              <div className={cn('w-2.5 h-2.5 rounded-full', dotClass)} />
                              <p className="text-base font-bold text-slate-100">{s.fullName}</p>
                              <span className={cn('text-[10px] font-bold uppercase tracking-widest', idColor)}>
                                {s.id}
                              </span>
                              {isAccused && (
                                <span className="ml-auto text-[10px] font-bold uppercase tracking-widest text-rose-300 bg-rose-500/20 px-2 py-1 rounded border border-rose-500/40">
                                  ⚖ Oskarżony
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mb-3">{s.role}</p>

                            <div className="space-y-1.5">
                              <p
                                className={cn(
                                  'text-[12px] font-bold uppercase tracking-widest font-mono',
                                  statusColor === 'rose' ? 'text-rose-400' : 'text-emerald-400'
                                )}
                              >
                                {s.truthful ? '✓ Alibi potwierdzone' : '✗ Alibi obalone'}
                              </p>
                              {ownConfronted.length > 0 && (
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  {s.truthful
                                    ? `Potwierdzone przez: ${ownConfronted.map((e) => e.label).join(', ')}`
                                    : `${ownConfronted.length} sprzeczności z dowodami: ${ownConfronted
                                        .map((e) => e.label)
                                        .join(', ')}`}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                {/* Right Panel — evidence confrontation list */}
                <div className="col-span-6 flex flex-col min-h-0">
                  <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
                    {/* NEW: Konfrontacje status — które dowody zostały wykorzystane */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-amber-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <FileText className="w-4 h-4" /> Dowody Konfrontacji
                      </h3>
                      {(() => {
                        const usedIds = new Set(
                          messages
                            .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
                            .map((m) => m.citedEvidenceId!)
                        );
                        return CASE_DATA.confrontationSequence.map((evId) => {
                          const ev = CASE_DATA.keyEvidence.find((e) => e.id === evId);
                          if (!ev) return null;
                          const used = usedIds.has(evId);
                          return (
                            <div
                              key={evId}
                              className={cn(
                                'rounded-lg p-3 border transition-all',
                                used
                                  ? 'border-rose-500/40 bg-rose-500/5'
                                  : 'border-slate-800 bg-slate-950/40 opacity-50'
                              )}
                            >
                              <div className="flex items-center gap-2 mb-1">
                                <span
                                  className={cn(
                                    'text-[9px] font-bold uppercase tracking-widest font-mono',
                                    used ? 'text-rose-400' : 'text-slate-600'
                                  )}
                                >
                                  {used ? '✓ Przedstawiony' : '○ Niewykorzystany'}
                                </span>
                                {ev.time && (
                                  <span className="text-[9px] font-mono text-slate-500 ml-auto">
                                    {ev.time}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-200 font-bold leading-snug">
                                {ev.label}
                              </p>
                            </div>
                          );
                        });
                      })()}
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-rose-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <AlertCircle className="w-4 h-4" /> Wykryte Sprzeczności
                      </h3>
                      <div className="space-y-3">
                        {(() => {
                          // Only show contradictions where the target suspect is actually the liar.
                          // Truthful suspects (Joanna, Tomasz) are confronted to CONFIRM their alibi —
                          // not to expose a contradiction, so their konfrontacja nodes don't belong here.
                          const accusedIds = new Set(
                            CASE_DATA.suspects.filter((s) => !s.truthful).map((s) => s.id)
                          );
                          const trueContradictions = nodes.filter(
                            (n) =>
                              n.status === 'contradiction' &&
                              n.suspects.some((sId) => accusedIds.has(sId))
                          );
                          if (trueContradictions.length === 0) {
                            return (
                              <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
                                <p className="text-slate-500 text-[10px] font-mono uppercase">
                                  Brak wykrytych sprzeczności
                                </p>
                              </div>
                            );
                          }
                          return trueContradictions.map((n, i) => (
                            <div key={i} className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl">
                              <p className="text-rose-400 font-bold uppercase text-[11px] mb-1">
                                {n.label}
                              </p>
                              <p className="text-slate-400 text-xs">Podejrzani: {n.suspects.join(', ')}</p>
                            </div>
                          ));
                        })()}
                      </div>
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <Clock className="w-4 h-4" /> Chronologia Przesłuchania
                      </h3>
                      <div className="space-y-2 border-l border-slate-800 ml-2">
                        {timeline.map((ev, i) => (
                          <div
                            key={i}
                            className="flex gap-4 items-start pl-4 py-2 hover:bg-slate-800/30 border-b border-slate-800/30"
                          >
                            <span className="text-[10px] font-mono text-cyan-500 shrink-0">{ev.time}</span>
                            <p
                              className={cn(
                                'text-[11px] leading-tight font-mono uppercase',
                                ev.importance === 'high' ? 'text-rose-400' : 'text-slate-300'
                              )}
                            >
                              {ev.description}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-6 bg-slate-950/80 border-t border-slate-800 flex justify-end gap-3 shrink-0">
                <button
                  onClick={() => window.location.reload()}
                  className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                >
                  Nowe Śledztwo
                </button>
                <button
                  onClick={() => setStep('running')}
                  className="px-6 py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                >
                  Powrót do Konsoli
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
