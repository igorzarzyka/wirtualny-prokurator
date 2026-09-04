import React, { useState, useEffect, useRef, useMemo } from 'react';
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
  Map as MapIcon,
  Network,
  Bot,
  Users as UsersIcon,
  Plus,
  Pencil,
  Trash2,
  Printer,
} from 'lucide-react';
import { TestimonyGraphCytoscape } from './components/graph/TestimonyGraphCytoscape';
import { CaseMap } from './components/map/CaseMap';
import { CaseEditor } from './components/editor/CaseEditor';
import { PrintableProtocol } from './components/report/PrintableProtocol';
import { CaseTimeline, TimelineEvent } from './components/timeline/CaseTimeline';
import { AVAILABLE_CASES } from './cases';
import { runInterrogationPipeline, AgentStep, getSessionUsage, resetSessionUsage, getCrossWitnessCache, resetCrossWitnessCache, effectiveConfrontationSequence } from './agents/pipeline';
import { generateVerdictReasoning } from './agents/VerdictReasoner';
import { generateSuspectAnswer } from './agents/Suspect';
import { Message, TestimonyNode, TestimonyLink, CaseEvent, LLMResponse, InterrogationPhase, VerdictReasoning, TimelineRange, CaseData, SuspectId } from './types';

/** Wspomnienie lokalizacji przez świadka — używane na mapie do kolorów markerów i cytatów w popupie. */
export interface LocationMention {
  name: string;
  suspectId: string;
  quote: string;
}

const CUSTOM_CASES_KEY = 'wp_custom_cases';

/** Czyta własne/edytowane sprawy użytkownika z localStorage. */
/** Migracja starszych zapisów sprzed przemianowania pól CharacterBrief:
 *  truthful/privateNotes → scenarioTruthful/scenarioNotes. Bez tego sprawy zapisane
 *  w localStorage przed tą zmianą tracą scenariusz testowy i tryb Auto się blokuje,
 *  mimo że dane realnie tam są — tylko pod starą nazwą. */
function migrateLegacySuspectFields(c: CaseData): CaseData {
  const suspects = (c.suspects ?? []).map((s: any) => {
    if (s.scenarioNotes !== undefined || s.scenarioTruthful !== undefined) return s;
    if (s.truthful === undefined && s.privateNotes === undefined) return s;
    const { truthful, privateNotes, ...rest } = s;
    return { ...rest, scenarioTruthful: truthful, scenarioNotes: privateNotes };
  });
  return { ...c, suspects };
}

function loadCustomCases(): CaseData[] {
  try {
    const raw = localStorage.getItem(CUSTOM_CASES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(migrateLegacySuspectFields) : [];
  } catch {
    return [];
  }
}

function persistCustomCases(cases: CaseData[]) {
  try {
    localStorage.setItem(CUSTOM_CASES_KEY, JSON.stringify(cases));
  } catch (e) {
    console.warn('[App] localStorage save failed:', e);
  }
}
import { cn } from './lib/cn';

/** Normalizuje etykietę do porównania (lowercase + tylko litery i cyfry). */
function normalizeLabel(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]/g, '').slice(0, 40);
}

/** Mapowanie 5 kolorów podejrzanych na klasy Tailwind — używane w tab barze, profilu i raporcie. */
const SUSPECT_COLOR_MAPS: {
  dotBg: Record<string, string>;
  textStrong: Record<string, string>;
  accent: Record<string, string>;
} = {
  dotBg: {
    amber: 'bg-amber-500',
    cyan: 'bg-cyan-500',
    rose: 'bg-rose-500',
    violet: 'bg-violet-500',
    emerald: 'bg-emerald-500',
  },
  textStrong: {
    amber: 'text-amber-400',
    cyan: 'text-cyan-400',
    rose: 'text-rose-400',
    violet: 'text-violet-400',
    emerald: 'text-emerald-400',
  },
  accent: {
    amber: 'text-amber-400 bg-amber-500/5 border-amber-500/30',
    cyan: 'text-cyan-400 bg-cyan-500/5 border-cyan-500/30',
    rose: 'text-rose-400 bg-rose-500/5 border-rose-500/30',
    violet: 'text-violet-400 bg-violet-500/5 border-violet-500/30',
    emerald: 'text-emerald-400 bg-emerald-500/5 border-emerald-500/30',
  },
};

const suspectDotBg = (c: string) => SUSPECT_COLOR_MAPS.dotBg[c] ?? 'bg-slate-500';
/** Zwraca nazwisko z pełnego imienia (ostatni token). */
const lastName = (fullName: string) => fullName.trim().split(/\s+/).slice(-1)[0] ?? fullName;
const suspectTextColor = (c: string) => SUSPECT_COLOR_MAPS.textStrong[c] ?? 'text-slate-400';
const suspectAccent = (c: string) =>
  SUSPECT_COLOR_MAPS.accent[c] ?? 'text-slate-400 bg-slate-800/40 border-slate-700/40';

import { cap, isWeakLabel, isSimilarLabel, semanticLabel } from './lib/textLabels';
import { suspectColor, mergeTimelineEvent, mergeTimelineRange, isCoveredByRange } from './lib/timelineMerge';
import { contextLabel, sentenceContaining, activityLabel, labelFromSentence } from './lib/timelineExtraction';

/** Karta "oflagowanej" treści w czacie — dowód konfrontacji i wykryta sprzeczność to ta sama
 *  struktura (ikona + etykieta + treść), różny kolor niesie realną semantykę ważności, więc
 *  ujednolicamy tylko markup, nie kolor. */
const FLAGGED_CARD_STYLES = {
  evidence: { border: 'border-rose-500/40', bg: 'bg-rose-500/10', text: 'text-rose-400', body: 'text-rose-100' },
  contradiction: { border: 'border-amber-500/40', bg: 'bg-amber-500/10', text: 'text-amber-400', body: 'text-amber-100' },
} as const;

function FlaggedCard({
  variant,
  icon,
  label,
  children,
}: {
  variant: keyof typeof FLAGGED_CARD_STYLES;
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  const s = FLAGGED_CARD_STYLES[variant];
  return (
    <div className={cn('max-w-[95%] rounded border p-2 text-left', s.border, s.bg)}>
      <div className="flex items-center gap-1.5 mb-1">
        {icon}
        <span className={cn('text-[9px] font-bold uppercase tracking-widest', s.text)}>{label}</span>
      </div>
      <div className={cn('text-[10px] leading-snug', s.body)}>{children}</div>
    </div>
  );
}

export default function App() {
  const [step, setStep] = useState<'splash' | 'running' | 'summary'>('splash');
  const [selectedCase, setSelectedCase] = useState<CaseData | null>(null);
  const [interrogationMode, setInterrogationMode] = useState<'auto' | 'manual'>('auto');
  const [autoDelayMs, setAutoDelayMs] = useState<number>(2000);
  const [isSuspectThinking, setIsSuspectThinking] = useState(false);
  const interrogationModeRef = useRef<'auto' | 'manual'>('auto');
  const autoDelayMsRef = useRef<number>(2000);
  const [activeView, setActiveView] = useState<'graph' | 'map'>('graph');
  const [timelineRanges, setTimelineRanges] = useState<TimelineRange[]>([]);
  const [locationMentions, setLocationMentions] = useState<LocationMention[]>([]);
  // Własne / edytowane sprawy użytkownika — trwają w localStorage między sesjami.
  const [customCases, setCustomCases] = useState<CaseData[]>(() => loadCustomCases());
  const [editorState, setEditorState] = useState<{ open: boolean; initial: CaseData | null }>({
    open: false,
    initial: null,
  });
  const [expandedSplashCase, setExpandedSplashCase] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [printView, setPrintView] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [nodes, setNodes] = useState<TestimonyNode[]>([]);
  const [links, setLinks] = useState<TestimonyLink[]>([]);
  const [timeline, setTimeline] = useState<CaseEvent[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  // Węzeł grafu pod kursorem — steruje podświetleniem powiązanych elementów osi czasu.
  const [hoveredGraphNodeId, setHoveredGraphNodeId] = useState<string | null>(null);
  // Najechanie na pin mapy — ten sam mechanizm podświetlenia osi czasu co hover na grafie.
  const [hoveredMapMarker, setHoveredMapMarker] = useState<{ id: string; label: string } | null>(null);
  const [activeSuspectTab, setActiveSuspectTab] = useState<string>('S1');
  const [activeSuspectTarget, setActiveSuspectTarget] = useState<SuspectId>('S1');
  const caseData: CaseData = selectedCase ?? AVAILABLE_CASES[0];
  // Tryb Auto (symulacja LLM za podejrzanego) wymaga scenariusza testowego — sprawa bez niego
  // musi być prowadzona ręcznie, tak jak docelowy produkt (żywy człowiek odpowiada prokuratorowi).
  const hasTestScenario = caseData.suspects.some((s) => s.scenarioNotes?.trim());

  // Sprawy widoczne na splash: własne nadpisują wbudowane (po caseCode), nowe dopisane na końcu.
  const allCases: CaseData[] = React.useMemo(() => {
    const customByCode = new Map(customCases.map((c) => [c.caseCode, c]));
    const merged = AVAILABLE_CASES.map((c) => customByCode.get(c.caseCode) ?? c);
    const builtinCodes = new Set(AVAILABLE_CASES.map((c) => c.caseCode));
    const extras = customCases.filter((c) => !builtinCodes.has(c.caseCode));
    return [...merged, ...extras];
  }, [customCases]);

  const isCustomCase = (code: string) => customCases.some((c) => c.caseCode === code);

  const saveCustomCase = (c: CaseData) => {
    setCustomCases((prev) => {
      const next = [...prev.filter((x) => x.caseCode !== c.caseCode), c];
      persistCustomCases(next);
      return next;
    });
    setSelectedCase(c);
    setEditorState({ open: false, initial: null });
  };

  const deleteCustomCase = (code: string) => {
    setCustomCases((prev) => {
      const next = prev.filter((x) => x.caseCode !== code);
      persistCustomCases(next);
      return next;
    });
    setSelectedCase((prev) => (prev?.caseCode === code ? null : prev));
  };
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

  // Pętla sesji wstrzymuje się na wpisanie odpowiedzi przez użytkownika.
  // Resolver pending promise trzymamy w answerResolverRef, a UI panel pokazuje się przez setAwaitingAnswer.
  const [awaitingAnswer, setAwaitingAnswer] = useState<{
    targetId: SuspectId;
    questionIndex: number;
  } | null>(null);
  const answerResolverRef = useRef<((text: string) => void) | null>(null);
  const [inputText, setInputText] = useState('');

  // Synchronizujemy refy ze stanem, bo aktualizacje stanu nie są widoczne wewnątrz uruchomionej funkcji async.
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    confrontedRef.current = confrontedContradictions;
  }, [confrontedContradictions]);
  useEffect(() => {
    interrogationModeRef.current = interrogationMode;
  }, [interrogationMode]);
  // Sprawa bez scenariusza testowego (np. świeżo utworzona, "prawdziwa") nie może działać
  // w trybie Auto — wymuszamy ręczny, tak jak docelowy produkt.
  useEffect(() => {
    if (!hasTestScenario && interrogationMode === 'auto') setInterrogationMode('manual');
  }, [hasTestScenario, interrogationMode]);
  useEffect(() => {
    autoDelayMsRef.current = autoDelayMs;
  }, [autoDelayMs]);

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
    // Wszystko LIVE: sesja startuje z pustymi panelami. Węzły grafu, markery mapy
    // i kropki osi pojawiają się dopiero w reakcji na wypowiedzi świadków i cytowanie dowodów.
    setNodes([]);
    setLinks([]);
    setTimelineDisplayEvents([]);
  };

  const fallbackAnchor = (
    entity: LLMResponse['extractedEntities'][0],
    currentNodes: TestimonyNode[]
  ): string => {
    // Time-based: link to existing node with closest time (within 60 min)
    if (entity.time) {
      const [eh, em] = entity.time.split(':').map(Number);
      const entityMins = eh * 60 + em;
      const timedNodes = currentNodes.filter((n) => n.time);
      if (timedNodes.length > 0) {
        timedNodes.sort((a, b) => {
          const [ah, am] = a.time!.split(':').map(Number);
          const [bh, bm] = b.time!.split(':').map(Number);
          return Math.abs(ah * 60 + am - entityMins) - Math.abs(bh * 60 + bm - entityMins);
        });
        const closest = timedNodes[0];
        const [ch, cm] = closest.time!.split(':').map(Number);
        if (Math.abs(ch * 60 + cm - entityMins) < 60) return closest.id;
      }
    }
    // Type-based
    if (entity.type === 'person' || entity.type === 'location') return 'ev-ofiara';
    // Domyślne dopasowanie po podejrzanym.
    const evForSuspect = caseData.keyEvidence.find((e) =>
      entity.suspectIds.some((sid) => e.suspectIds.includes(sid))
    );
    return evForSuspect?.id ?? caseData.keyEvidence[0]?.id ?? 'ev-ofiara';
  };

  /** Buduje deterministyczne ID węzła Parsera z etykiety. */
  const parsedNodeId = (label: string) => `parsed-${normalizeLabel(label)}`;

  const applyLLMEntities = (
    response: LLMResponse,
    currentNodes: TestimonyNode[],
    lastSuspectId: string | null
  ) => {
    const newNodes: TestimonyNode[] = [];
    const newLinks: TestimonyLink[] = [];
    const existingIds = new Set(currentNodes.map((n) => n.id));

    // Dedup: encje Parsera które są w rzeczywistości ofiarą lub podejrzanym → mapujemy na istniejący węzeł.
    const normalizedVictim = normalizeLabel(caseData.victim.fullName);
    const suspectAliases = new Map<string, string>();
    for (const s of caseData.suspects) {
      suspectAliases.set(normalizeLabel(s.fullName), s.id);
      const parts = s.fullName.split(/\s+/);
      // Samo nazwisko / samo imię → też mapuje.
      if (parts.length > 0) suspectAliases.set(normalizeLabel(parts[parts.length - 1]), s.id);
      if (parts.length > 0) suspectAliases.set(normalizeLabel(parts[0]), s.id);
    }

    for (const entity of response.extractedEntities) {
      if (isWeakLabel(entity.label)) continue;
      const entityN = normalizeLabel(entity.label);
      // Redirect do istniejącej ofiary jeśli entity to jej imię/nazwisko.
      if (
        entityN === normalizedVictim ||
        (entityN.length >= 4 && normalizedVictim.includes(entityN)) ||
        entityN.includes(normalizedVictim)
      ) {
        if (existingIds.has('victim') && lastSuspectId) {
          const already = newLinks.some((l) => l.source === lastSuspectId && l.target === 'victim');
          if (!already) newLinks.push({ source: lastSuspectId, target: 'victim', type: 'relates' });
        }
        continue;
      }
      // Redirect do istniejącego podejrzanego jeśli entity to on sam.
      const aliasHit = suspectAliases.get(entityN);
      if (aliasHit && existingIds.has(aliasHit)) {
        if (lastSuspectId && lastSuspectId !== aliasHit) {
          const already = newLinks.some((l) => l.source === lastSuspectId && l.target === aliasHit);
          if (!already) newLinks.push({ source: lastSuspectId, target: aliasHit, type: 'relates' });
        }
        continue;
      }
      const nodeId = parsedNodeId(entity.label);
      if (existingIds.has(nodeId) || newNodes.some((n) => n.id === nodeId)) {
        // Węzeł już jest — dodajmy tylko krawędź od mówiącego, jeśli brak.
        if (lastSuspectId) {
          const linkExists =
            newLinks.some((l) => l.source === lastSuspectId && l.target === nodeId) ||
            false;
          if (!linkExists) {
            newLinks.push({ source: lastSuspectId, target: nodeId, type: 'relates' });
          }
        }
        continue;
      }
      // Dedup semantyczny: encja podobna do już istniejącego węzła (parsed/dowód/sprzeczność)
      // → nie tworzymy bliźniaka, tylko krawędź od mówiącego do istniejącego.
      const similarExisting =
        currentNodes.find((n) => n.id !== 'victim' && isSimilarLabel(n.label, entity.label)) ??
        newNodes.find((n) => isSimilarLabel(n.label, entity.label));
      if (similarExisting) {
        if (lastSuspectId && lastSuspectId !== similarExisting.id) {
          const linkExists = newLinks.some(
            (l) => l.source === lastSuspectId && l.target === similarExisting.id
          );
          if (!linkExists) {
            newLinks.push({ source: lastSuspectId, target: similarExisting.id, type: 'relates' });
          }
        }
        continue;
      }
      const subjectIds =
        (entity as { subjectSuspectIds?: string[] }).subjectSuspectIds &&
        (entity as { subjectSuspectIds?: string[] }).subjectSuspectIds!.length > 0
          ? (entity as { subjectSuspectIds: string[] }).subjectSuspectIds
          : entity.suspectIds;
      newNodes.push({
        id: nodeId,
        label: cap(entity.label),
        type: entity.type,
        suspects: subjectIds,
        status: entity.isContradiction ? 'contradiction' : 'unverified',
      });
      if (lastSuspectId) {
        newLinks.push({ source: lastSuspectId, target: nodeId, type: 'relates' });
      }
      // Krawędź także do PODMIOTU zeznania (gdy inny niż mówiący) — bez niej węzeł
      // "o Boguckim" zeznany przez Kolikowskiego wisi bez połączeń na karcie Boguckiego.
      for (const subjectId of subjectIds) {
        if (subjectId !== lastSuspectId && existingIds.has(subjectId)) {
          newLinks.push({ source: subjectId, target: nodeId, type: 'relates' });
        }
      }
      if (entity.relatedNodeId && existingIds.has(entity.relatedNodeId)) {
        newLinks.push({ source: nodeId, target: entity.relatedNodeId, type: 'supports' });
      }
    }

    return { newNodes, newLinks };
  };

  /** Natychmiastowa post-processingowa ekstrakcja z tekstu zeznania (regex, bez LLM).
   *  `answeredQuestion` = pytanie, na które świadek właśnie odpowiedział — używane do
   *  rozwiązania odpowiedzi deiktycznych ("byłem tam" → miejsce/czynność z pytania). */
  const applySuspectAnswerImmediate = (answerText: string, suspectId: string, answeredQuestion: string) => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    const validTime = (h: number, m: number) => h >= 0 && h <= 23 && m >= 0 && m <= 59;
    const color = suspectColor([suspectId], caseData);

    // a) Przedziały czasowe — z tolerancją przysłówków ("od około 17", "do prawie 22" itp.).
    const rangeRegex = new RegExp(
      [
        '(?:od|między|pomiędzy)\\s+',
        '(?:około|koło|prawie|circa|przed|~)?\\s*',
        '(?:godziny\\s+|godz\\.\\s+)?',
        '(\\d{1,2})(?::(\\d{2}))?(?:-(?:tej|giej|tą|mej|ej|cim|ciej))?',
        '\\s+(?:do|a|aż\\s+do|—|–|-)\\s+',
        '(?:około|koło|prawie|circa|przed|~)?\\s*',
        '(?:godziny\\s+|godz\\.\\s+)?',
        '(\\d{1,2})(?::(\\d{2}))?(?:-(?:tej|giej|tą|mej|ej|cim|ciej))?',
      ].join(''),
      'gi'
    );

    const foundRanges: { startTime: string; endTime: string; label: string; description: string }[] = [];
    let m: RegExpExecArray | null;
    while ((m = rangeRegex.exec(answerText)) !== null) {
      const sh = parseInt(m[1]);
      const sm = m[2] ? parseInt(m[2]) : 0;
      const eh = parseInt(m[3]);
      const em = m[4] ? parseInt(m[4]) : 0;
      if (!validTime(sh, sm) || !validTime(eh, em)) continue;
      const startTime = `${pad(sh)}:${pad(sm)}`;
      const endTime = `${pad(eh)}:${pad(em)}`;
      if (startTime === endTime) continue;
      let label =
        activityLabel(answerText, m.index, m.index + m[0].length, caseData.knownLocations ?? {}) ||
        contextLabel(answerText, m.index, m.index + m[0].length, 26);
      // Etykieta deiktyczna ("Byłem tam") lub pusta → wyciągamy sens z pytania prokuratora.
      if (!label || isWeakLabel(label)) label = labelFromSentence(answeredQuestion, caseData.knownLocations ?? {});
      if (!label) label = 'Obecność';
      const description = sentenceContaining(answerText, m.index, m.index + m[0].length, 180);
      foundRanges.push({ startTime, endTime, label, description });
    }
    if (foundRanges.length > 0) {
      setTimelineRanges((prev) => {
        let next = prev;
        for (const r of foundRanges) {
          next = mergeTimelineRange(next, {
            id: `rx-range-${Date.now()}-${Math.random()}`,
            startTime: r.startTime,
            endTime: r.endTime,
            label: cap(r.label),
            color,
            description: r.description,
            suspectId: suspectId as any,
          });
        }
        return next;
      });
    }

    // b) Pojedyncze godziny — z etykietą z kontekstu zdania. Odrzucamy gdy brak sensownego kontekstu
    //    ORAZ gdy godzina jest brzegiem już zebranego range (dedup — nie duplikujemy etykiety pasma).
    const consumedByRanges = new Set<string>();
    for (const r of foundRanges) {
      consumedByRanges.add(r.startTime);
      consumedByRanges.add(r.endTime);
    }
    const timeHits: { time: string; label: string; description: string }[] = [];
    const seenTimes = new Set<string>();

    const pushHit = (time: string, start: number, end: number) => {
      if (consumedByRanges.has(time)) return;
      if (seenTimes.has(time)) return;
      let label = activityLabel(answerText, start, end, caseData.knownLocations ?? {}) || contextLabel(answerText, start, end, 26);
      // Etykieta deiktyczna → sens z pytania prokuratora; nadal brak → szum, pomijamy.
      if (!label || isWeakLabel(label)) label = labelFromSentence(answeredQuestion, caseData.knownLocations ?? {});
      if (!label) return; // odrzucamy szum bez treści
      const description = sentenceContaining(answerText, start, end, 180);
      seenTimes.add(time);
      timeHits.push({ time, label, description });
    };

    const hhmmRegex = /\b(\d{1,2}):(\d{2})\b/g;
    let t: RegExpExecArray | null;
    while ((t = hhmmRegex.exec(answerText)) !== null) {
      const h = parseInt(t[1]);
      const mm = parseInt(t[2]);
      if (!validTime(h, mm)) continue;
      pushHit(`${pad(h)}:${pad(mm)}`, t.index, t.index + t[0].length);
    }
    const hhRegex = /\b(?:o|koło|około|godzin[ay]?|godz\.?|po|przed)\s+(\d{1,2})\b(?!:)/gi;
    let t2: RegExpExecArray | null;
    while ((t2 = hhRegex.exec(answerText)) !== null) {
      const h = parseInt(t2[1]);
      if (h < 0 || h > 23) continue;
      pushHit(`${pad(h)}:00`, t2.index, t2.index + t2[0].length);
    }
    if (timeHits.length > 0) {
      setTimelineDisplayEvents((prev) => {
        let next = prev;
        for (const h of timeHits) {
          next = mergeTimelineEvent(next, {
            id: `rx-${suspectId}-${h.time}-${Date.now()}-${Math.random()}`,
            time: h.time,
            label: cap(h.label),
            color,
            description: h.description,
          });
        }
        return next;
      });
    }

    // c) Nazwy miejsc — fuzzy match do knownLocations + zbieranie cytatu z kontekstu.
    const known = caseData.knownLocations ?? {};
    const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
    const answerLower = answerText.toLowerCase();
    const foundMentions: LocationMention[] = [];

    for (const name of Object.keys(known)) {
      const n = normLoc(name);
      if (n.length < 4) continue;
      // Znajdź pierwsze wystąpienie w oryginalnym tekście (dla cytatu).
      const searchTokens = [name.toLowerCase(), name.toLowerCase().split(/\s+/).filter((w) => w.length >= 5)[0]].filter(
        Boolean
      ) as string[];
      let foundIdx = -1;
      for (const tok of searchTokens) {
        const idx = answerLower.indexOf(tok);
        if (idx >= 0) {
          foundIdx = idx;
          break;
        }
      }
      // Fallback: dopasowanie po normalizacji (gdy tekst ma znaki interpunkcji między słowami nazwy).
      if (foundIdx < 0) {
        const answerN = normLoc(answerText);
        if (answerN.includes(n) || (n.length > 5 && answerN.includes(n.slice(0, 6)))) {
          foundIdx = 0; // cytat = całe zdanie startowe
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

  const addTimelineEvent = (response: LLMResponse, targetId: string, answerText: string) => {
    const suspect = caseData.suspects.find((s) => s.id === targetId);
    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    const event: CaseEvent = {
      id: Math.random().toString(),
      time: timeStr,
      description: response.detectedContradiction
        ? `SPRZECZNOŚĆ [${targetId}]: ${response.detectedContradiction}`
        : `[${targetId}] ${lastName(suspect?.fullName ?? targetId)}: ${answerText.slice(0, 60)}${answerText.length > 60 ? '…' : ''}`,
      suspectId: targetId,
      importance: response.detectedContradiction ? 'high' : 'medium',
    };

    setTimeline((prev) => [...prev, event]);
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      // Pozwala przerwać czekanie gdy ktoś anuluje sesję.
      const tick = setInterval(() => {
        if (cancelRef.current) {
          clearTimeout(t);
          clearInterval(tick);
          resolve();
        }
      }, 100);
    });

  /** Oznacza sprzeczność na istniejącym węźle-kotwicy zamiast tworzyć duplikat.
   *  `resolveAnchor` dostaje aktualne węzły i zwraca id kotwicy (null → nic nie robimy).
   *  Gdy kotwica wskazuje dowód z kartoteki bez węzła — tworzy go od razu jako sprzeczność;
   *  gdy id nie pasuje do niczego — powstaje jeden zwarty węzeł zbiorczy o tym id. */
  const markContradictionOnNode = (
    resolveAnchor: (nodes: TestimonyNode[]) => string | null,
    bySuspectId: string
  ) => {
    setNodes((prev) => {
      const anchorId = resolveAnchor(prev);
      if (!anchorId) return prev;
      setLinks((prevLinks) =>
        prevLinks.some((l) => l.source === bySuspectId && l.target === anchorId && l.type === 'contradicts')
          ? prevLinks
          : [...prevLinks, { source: bySuspectId, target: anchorId, type: 'contradicts' }]
      );
      const existing = prev.find((n) => n.id === anchorId);
      if (existing) {
        if (existing.status === 'contradiction') return prev;
        return prev.map((n) => (n.id === anchorId ? { ...n, status: 'contradiction' as const } : n));
      }
      const ev = caseData.keyEvidence.find((e) => e.id === anchorId);
      if (ev) {
        return [...prev, { id: ev.id, label: ev.label, type: ev.type, suspects: ev.suspectIds, status: 'contradiction' as const }];
      }
      return [
        ...prev,
        { id: anchorId, label: '⚠ sprzeczność w zeznaniu', type: 'evidence' as const, suspects: [bySuspectId], status: 'contradiction' as const },
      ];
    });
  };

  /** Applies a prosecutor pipeline response to graph/timeline/messages/state. Returns the new targetId.
   * `lastAnswer` jest używane do walidacji Parser entities — fakty muszą literalnie pojawić się
   * w ostatniej odpowiedzi podejrzanego, inaczej są odrzucane (anti-hallucination guard). */
  const applyProsecutorResponse = (
    response: LLMResponse,
    lastSuspectId: string | null,
    lastAnswer: { suspectId: string; text: string } | null
  ) => {
    setCurrentPhase(response.currentPhase);

    // Węzeł cytowanego dowodu powstaje PRZED encjami z tej samej tury — dzięki temu
    // dedup semantyczny w applyLLMEntities widzi go i nie tworzy szarego bliźniaka.
    if (response.citedEvidenceId) {
      const cited = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (cited) {
        setNodes((prev) => {
          if (prev.some((n) => n.id === cited.id || (n.id !== 'victim' && isSimilarLabel(n.label, cited.label)))) {
            return prev;
          }
          // Krawędź do przesłuchiwanego, żeby dowód nie wisiał bez połączeń.
          const confrontedId = response.targetSuspectId;
          if (prev.some((n) => n.id === confrontedId)) {
            setLinks((prevLinks) =>
              prevLinks.some((l) => l.source === confrontedId && l.target === cited.id)
                ? prevLinks
                : [...prevLinks, { source: confrontedId, target: cited.id, type: 'relates' }]
            );
          }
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
      }
    }

    // Skeleton dla pierwszej wypowiedzi świadka: gdy zeznaje po raz pierwszy,
    // graf dostaje węzeł ofiary (jeśli brak) + jego własny węzeł + krawędź victim→speaker.
    // Dopiero potem Parser dokłada encje wyciągnięte z jego zeznania.
    setNodes((currentNodes) => {
      const additions: TestimonyNode[] = [];
      const linkAdditions: TestimonyLink[] = [];
      const has = (id: string) =>
        currentNodes.some((n) => n.id === id) || additions.some((n) => n.id === id);

      if (lastSuspectId) {
        if (!has('victim')) {
          additions.push({
            id: 'victim',
            label: caseData.victim.fullName,
            type: 'person',
            suspects: [],
            status: 'confirmed',
          });
        }
        if (!has(lastSuspectId)) {
          const speaker = caseData.suspects.find((s) => s.id === lastSuspectId);
          if (speaker) {
            additions.push({
              id: speaker.id,
              label: speaker.fullName,
              type: 'person',
              suspects: [speaker.id],
              status: 'unverified',
            });
            linkAdditions.push({ source: 'victim', target: speaker.id, type: 'relates' });
          }
        }
      }

      const withSkeleton = [...currentNodes, ...additions];
      const { newNodes, newLinks } = applyLLMEntities(response, withSkeleton, lastSuspectId);

      if (linkAdditions.length > 0 || newLinks.length > 0) {
        setLinks((prev) => [...prev, ...linkAdditions, ...newLinks]);
      }
      return [...withSkeleton, ...newNodes];
    });

    // Sprzeczność wykryta przez Parser: oznaczamy istniejący węzeł-kotwicę (dowód/encję)
    // zamiast tworzyć osobny węzeł ze zdaniem w labelu. Pełny tekst sprzeczności zostaje
    // w nocie w czacie (contradictionNote) i na osi czasu.
    if (response.detectedContradiction && lastSuspectId) {
      const contradictedEntity = response.extractedEntities.find(
        (e) => e.isContradiction && e.relatedNodeId
      );
      // Dowód cytowany w pytaniu, na które świadek właśnie odpowiedział — nowe pytanie
      // nie jest jeszcze dopisane do messagesRef, więc ostatni wpis prokuratora to ono.
      const answeredCitedId = messagesRef.current
        .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
        .slice(-1)[0]?.citedEvidenceId;
      const semText = semanticLabel(response.detectedContradiction);

      markContradictionOnNode((nodes) => {
        if (contradictedEntity?.relatedNodeId) {
          const rid = contradictedEntity.relatedNodeId;
          if (nodes.some((n) => n.id === rid) || caseData.keyEvidence.some((e) => e.id === rid)) return rid;
        }
        if (answeredCitedId) return answeredCitedId;
        // Węzeł, którego label zawiera się w opisie sprzeczności (np. "Monitoring bramy 22:57").
        const byContainment = nodes.find((n) => {
          if (n.id === 'victim' || caseData.suspects.some((s) => s.id === n.id)) return false;
          const nl = semanticLabel(n.label);
          return nl.length >= 8 && semText.includes(nl);
        });
        if (byContainment) return byContainment.id;
        // Deterministyczny fallback — maksymalnie jeden zbiorczy węzeł na podejrzanego.
        return `contradiction-${lastSuspectId}`;
      }, lastSuspectId);
    }

    // Dodajemy do osi czasu wszystkie encje Parsera z formatem HH:MM — bez wymogu literalnej godziny w tekście
    // (LLM czasem parafrazuje, np. "kwadrans po osiemnastej"). Parser już ma anti-halucynację w prompcie.
    response.extractedEntities
      .filter((e) => e.time && !isWeakLabel(e.label))
      // Tylko poprawne godziny 00:00–23:59 — odrzuca artefakty typu "27:00" (data jako godzina).
      .filter((e) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(e.time!))
      .forEach((e) => {
        const colorIds = (e as { subjectSuspectIds?: string[] }).subjectSuspectIds && (e as { subjectSuspectIds?: string[] }).subjectSuspectIds!.length > 0
          ? (e as { subjectSuspectIds: string[] }).subjectSuspectIds
          : e.suspectIds;
        const color = suspectColor(colorIds, caseData);
        setTimelineDisplayEvents((prev) =>
          mergeTimelineEvent(prev, {
            id: `llm-${Date.now()}-${Math.random()}`,
            time: e.time!,
            label: cap(e.label),
            color,
            description: e.label, // clean label only — no "Zeznanie X:" prefix
          })
        );
      });

    // Zaznaczamy przedziały czasowe wyciągnięte przez Parsera (np. "od 19:30 do 23:30").
    if (response.extractedTimeRanges && response.extractedTimeRanges.length > 0) {
      const suspectIdForColor = lastSuspectId ?? response.targetSuspectId;
      const rangeColor = suspectColor([suspectIdForColor], caseData);
      setTimelineRanges((prev) => {
        let next = prev;
        for (const r of response.extractedTimeRanges!) {
          next = mergeTimelineRange(next, { ...r, label: cap(r.label), color: rangeColor, suspectId: suspectIdForColor as any });
        }
        return next;
      });
    }

    // Fallback lokalizacji z Parsera (nazwy z listy knownLocations bez cytatu — cytat już zebrał regex).
    const parserLocs = response.extractedLocations ?? [];
    if (parserLocs.length > 0 && lastSuspectId) {
      setLocationMentions((prev) => {
        const next = [...prev];
        for (const name of parserLocs) {
          if (next.some((x) => x.name === name && x.suspectId === lastSuspectId)) continue;
          next.push({
            name,
            suspectId: lastSuspectId,
            quote: lastAnswer?.text?.slice(0, 120) ?? name,
          });
        }
        return next;
      });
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
    // Węzeł grafu dla dowodu powstał już na początku tej funkcji (przed encjami) —
    // tu zostaje tylko kropka na osi czasu.
    if (response.citedEvidenceId) {
      const cited = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (cited) {
        // Jeśli dowód ma przypisaną godzinę, dorzucamy kropkę na oś czasu.
        if (cited.time) {
          setTimelineDisplayEvents((prev) =>
            mergeTimelineEvent(prev, {
              id: cited.id,
              time: cited.time!,
              label: cited.label,
              color: suspectColor(cited.suspectIds, caseData),
              description: cited.description,
            })
          );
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

        // Konfrontacja z dowodem = sprzeczność z definicji: zamiast osobnego rombu "⚠ …"
        // oznaczamy sam węzeł dowodu i łączymy go krawędzią z przesłuchiwanym.
        const evidence = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
        if (evidence) {
          markContradictionOnNode(
            (nodes) =>
              nodes.find((n) => n.id === evidence.id)?.id ??
              nodes.find((n) => n.id !== 'victim' && isSimilarLabel(n.label, evidence.label))?.id ??
              evidence.id,
            targetId
          );
        }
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
  const waitForUserAnswer = (targetId: SuspectId, idx: number): Promise<string> =>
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
          caseData,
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
                caseData
              );
              if (!cancelRef.current) {
                setVerdictReasoning(reasoning);
                // Sprawa bez skryptowego werdyktu → komponujemy finalny tekst z reasoning (LLM).
                if (!caseData.verdictTemplate?.trim() && reasoning) {
                  const facts = reasoning.establishedFacts.map((f) => f.fact).join('; ');
                  const uzasadnienie = facts || reasoning.logicalChain.join(' ');
                  const composed =
                    reasoning.accusedId === null
                      ? `Po analizie zgromadzonego materiału dowodowego prokurator nie znalazł podstaw do jednoznacznego wskazania sprawcy. ${uzasadnienie}`
                      : `Po analizie zgromadzonego materiału dowodowego, na podstawie ${reasoning.charge}, wnoszę o postawienie zarzutu wobec: ${reasoning.accusedName}. Uzasadnienie: ${uzasadnienie}`;
                  setVerdict(composed);
                }
              }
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

        // 2. Uzyskujemy odpowiedź podejrzanego — tryb AUTO (agent Suspect) lub MANUAL (input od usera).
        // Odczyty z refów żeby propagacja slidera i toggle trybu działała w trakcie sesji.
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
            answerText = 'Odmawiam składania wyjaśnień.';
          }
          setIsSuspectThinking(false);
        } else {
          answerText = await waitForUserAnswer(targetId, questionIdx);
          setAwaitingAnswer(null);
          answerResolverRef.current = null;
        }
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

        // Natychmiastowa ekstrakcja regex — oś czasu, mapa i przedziały reagują OD RAZU,
        // bez czekania na Parser LLM w następnej turze pipeline'a.
        // response.nextQuestion = pytanie, na które świadek właśnie odpowiedział.
        applySuspectAnswerImmediate(answerText, targetId, response.nextQuestion);

        lastAnswer = { suspectId: targetId, text: answerText };
        lastSuspectId = targetId;
        questionIdx += 1;

        await sleep(600); // krótki beat zanim prokurator zacznie analizować
      }
    } catch (err: any) {
      console.error('Session loop error:', err);
      const msg =
        err?.status === 429
          ? `Limit API (429). Odczekaj ~1 min i kliknij "Wznów przesłuchanie" poniżej. ${err?.error?.message ?? err?.message ?? ''}`
          : `Błąd: ${err?.error?.message ?? err?.message ?? String(err)} — kliknij "Wznów przesłuchanie", aby kontynuować od bieżącego miejsca.`;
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

  /** Submit handler — przekazuje text resolverowi i kończy oczekiwanie pętli. */
  const submitManualAnswer = () => {
    const text = inputText.trim();
    if (!text || !answerResolverRef.current) return;
    answerResolverRef.current(text);
    setInputText('');
  };

  // Punkty w pełni opowiedziane przez pasmo tego samego świadka znikają z osi (filtr w renderze,
  // więc pasmo dodane PÓŹNIEJ niż punkt też go tłumi).
  const visibleTimelineEvents = useMemo(
    () => timelineDisplayEvents.filter((ev) => !isCoveredByRange(ev, timelineRanges)),
    [timelineDisplayEvents, timelineRanges]
  );

  // Hover na grafie LUB na pinie mapy → elementy osi czasu do podświetlenia (oba źródła dzielą
  // ten sam mechanizm — graf i mapa nigdy nie są widoczne naraz, więc nie kolidują). Korelacja:
  // dowody po wspólnym id, encje/miejsca po podobieństwie etykiet, węzeł podejrzanego po kolorze.
  const { highlightedEventIds, highlightedRangeIds } = useMemo(() => {
    const evIds = new Set<string>();
    const rgIds = new Set<string>();
    if (hoveredGraphNodeId) {
      const suspect = caseData.suspects.find((s) => s.id === hoveredGraphNodeId);
      const node = nodes.find((n) => n.id === hoveredGraphNodeId);
      if (suspect) {
        const color = suspectColor([suspect.id], caseData);
        visibleTimelineEvents.forEach((ev) => {
          if (ev.color === color) evIds.add(ev.id);
        });
        timelineRanges.forEach((r) => {
          if (r.suspectId === suspect.id) rgIds.add(r.id);
        });
      } else if (node) {
        visibleTimelineEvents.forEach((ev) => {
          if (ev.id === node.id || isSimilarLabel(node.label, ev.label)) evIds.add(ev.id);
        });
        timelineRanges.forEach((r) => {
          if (isSimilarLabel(node.label, r.label)) rgIds.add(r.id);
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

  // Graf/mapa odmontowują się bez zdarzenia mouseout przy przełączeniu widoku —
  // czyścimy hover, żeby oś czasu nie została przyciemniona na stałe.
  useEffect(() => {
    if (activeView !== 'graph') setHoveredGraphNodeId(null);
    if (activeView !== 'map') setHoveredMapMarker(null);
  }, [activeView]);

  const startSession = () => {
    if (step === 'splash') {
      if (!selectedCase) return; // wymaga wyboru sprawy
      resetSessionUsage();
      initGraph();
      setStep('running');
    }
    runSession();
  };

  const pauseSession = () => {
    cancelRef.current = true;
  };

  /** Wznawia sesję po błędzie: pickProsecutorAction/runInterrogationPipeline liczą kolejny
   *  krok wyłącznie z trwałego messagesRef.current, nie z lokalnych zmiennych pętli —
   *  zwykłe ponowne wywołanie runSession() poprawnie kontynuuje od właściwej fazy. */
  const resumeSession = () => {
    setErrorMsg(null);
    runSession();
  };

  const resetSession = () => {
    cancelRef.current = true;
    // Reset ma być ZAWSZE skuteczną drogą ucieczki, nawet gdy zawieszony (nie błędny —
    // po prostu wolny) fetch do LLM jeszcze się nie rozstrzygnął. Bez tego re-entrancy guard
    // (sessionRunningRef) zostawał "true" na stałe i kolejny start sesji po cichu nic nie robił.
    sessionRunningRef.current = false;
    setIsLLMThinking(false);
    setIsSuspectThinking(false);
    setAgentStep(null);
    setIsPlaying(false);
    setCurrentSpeaker(null);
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
    setTimelineRanges([]);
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

  // ─── SPLASH SCREEN ──────────────────────────────────────────────────────────
  if (step === 'splash') {
    return (
      <div className="print:hidden h-screen overflow-hidden bg-slate-950 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-7xl w-full max-h-full"
        >
          <div className="bg-slate-900/50 border border-slate-800 rounded-2xl overflow-hidden flex flex-col max-h-[96vh]">
            {/* Nagłówek */}
            <div className="p-4 border-b border-slate-800 bg-slate-950/60 flex items-center gap-3 shrink-0">
              <div className="bg-cyan-600/20 p-2 rounded-lg border border-cyan-500/20">
                <Gavel className="w-5 h-5 text-cyan-400" />
              </div>
              <div className="flex-1">
                <p className="text-[9px] font-mono text-slate-500 uppercase tracking-widest">
                  Wirtualny Prokurator
                </p>
                <h1 className="text-lg font-bold uppercase tracking-tight text-white font-display">
                  Wybierz sprawę do przesłuchania
                </h1>
              </div>
            </div>

            {/* Wybór spraw */}
            <div className="p-4 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2 mb-3">
                <FileText className="w-3.5 h-3.5 text-slate-500" />
                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                  Dostępne sprawy ({allCases.length})
                </span>
                <button
                  type="button"
                  onClick={() => setEditorState({ open: true, initial: null })}
                  className="ml-auto flex items-center gap-1.5 px-3 py-1.5 bg-cyan-600/20 hover:bg-cyan-600/40 border border-cyan-500/30 rounded-lg text-[10px] font-bold uppercase tracking-widest text-cyan-300 transition-all"
                >
                  <Plus className="w-3 h-3" /> Dodaj własną sprawę
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {allCases.map((c) => {
                  const isSelected = selectedCase?.caseCode === c.caseCode;
                  const isExpanded = expandedSplashCase === c.caseCode;
                  const custom = isCustomCase(c.caseCode);
                  return (
                    <div
                      key={c.caseCode}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedCase(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedCase(c);
                        }
                      }}
                      className={cn(
                        'group text-left p-4 rounded-xl border-2 transition-all cursor-pointer',
                        isSelected
                          ? 'border-cyan-500 bg-cyan-500/10 shadow-lg shadow-cyan-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                      )}
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-[9px] font-mono text-slate-500 uppercase tracking-widest">
                          {c.caseCode}
                        </span>
                        {custom && (
                          <span className="text-[8px] font-bold text-amber-400 uppercase tracking-widest bg-amber-500/10 border border-amber-500/30 rounded px-1.5 py-0.5">
                            Własna
                          </span>
                        )}
                        <span className="ml-auto flex items-center gap-1">
                          {isSelected && (
                            <span className="text-[9px] font-bold text-cyan-400 uppercase tracking-widest mr-1">
                              ✓ Wybrana
                            </span>
                          )}
                          <button
                            type="button"
                            title="Edytuj dane sprawy"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditorState({ open: true, initial: c });
                            }}
                            className={cn(
                              'p-1.5 rounded-md text-slate-500 hover:text-cyan-300 hover:bg-slate-800 transition-all',
                              'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                              isSelected && 'opacity-100'
                            )}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          {custom && (
                            <button
                              type="button"
                              title="Usuń własną wersję"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteCode(c.caseCode);
                              }}
                              className={cn(
                                'p-1.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-all',
                                'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                                isSelected && 'opacity-100'
                              )}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      </div>
                      <p className="text-[15px] font-bold text-white font-display mb-1">{c.caseTitle}</p>
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedSplashCase(isExpanded ? null : c.caseCode);
                        }}
                        className="cursor-pointer mb-2 group"
                        title={isExpanded ? 'Kliknij aby zwinąć' : 'Kliknij aby rozwinąć'}
                      >
                        <p
                          className={cn(
                            'text-[10px] text-slate-400 leading-snug whitespace-pre-wrap group-hover:text-slate-300 transition-colors',
                            !isExpanded && 'line-clamp-3'
                          )}
                        >
                          {c.synopsis}
                        </p>
                        {!isExpanded && (
                          <span className="text-[9px] font-mono italic text-slate-600 group-hover:text-cyan-400 transition-colors">
                            …kliknij aby rozwinąć
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-[9px] font-mono text-slate-500 uppercase tracking-widest">
                        <span className="flex items-center gap-1">
                          <UsersIcon className="w-2.5 h-2.5" /> {c.suspects.length} podejrzanych
                        </span>
                        <span className="flex items-center gap-1">
                          <FileText className="w-2.5 h-2.5" /> {c.keyEvidence.length} dowodów
                        </span>
                        <span className="ml-auto text-slate-600">{c.timelineConfig.displayDate}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Podgląd wybranej sprawy */}
            {selectedCase && (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="grid grid-cols-2 gap-0 border-b border-slate-800 min-h-0">
                  <div className="p-4 border-r border-slate-800 overflow-y-auto custom-scrollbar max-h-[220px]">
                    <div className="flex items-center gap-2 mb-2">
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                        Opis Zdarzenia
                      </span>
                    </div>
                    <p className="text-[12px] text-slate-300 leading-relaxed">{selectedCase.synopsis}</p>
                  </div>
                  <div className="p-4 overflow-y-auto custom-scrollbar max-h-[220px]">
                    <div className="flex items-center gap-2 mb-2">
                      <User className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                        Podejrzani ({selectedCase.suspects.length})
                      </span>
                    </div>
                    <div className="space-y-2">
                      {selectedCase.suspects.map((s) => {
                        const dotColor = suspectDotBg(s.color);
                        const textColor = suspectTextColor(s.color);
                        return (
                          <div key={s.id} className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5">
                            <div className="flex items-center gap-2">
                              <div className={cn('w-2 h-2 rounded-full shrink-0', dotColor)} />
                              <span className={cn('text-[9px] font-bold uppercase tracking-widest', textColor)}>
                                {s.id}
                              </span>
                              <span className="text-[12px] font-bold text-slate-100">{s.fullName}</span>
                              <span className="text-[10px] text-slate-500 ml-auto truncate">{s.role}</span>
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
              </div>
            )}

            {/* Ustawienia trybu + start */}
            <div className="p-4 bg-slate-950/30 flex items-center gap-3 shrink-0 border-t border-slate-800">
              <div className="flex items-center gap-2 bg-slate-900/40 border border-slate-800 rounded-lg px-3 py-2">
                <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">Tryb</span>
                <div className="flex bg-slate-950/80 rounded-lg border border-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => hasTestScenario && setInterrogationMode('auto')}
                    disabled={!hasTestScenario}
                    title={hasTestScenario ? undefined : 'Ta sprawa nie ma scenariusza testowego — dostępny tylko tryb ręczny'}
                    className={cn(
                      'px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                      !hasTestScenario
                        ? 'opacity-30 cursor-not-allowed text-slate-500'
                        : interrogationMode === 'auto'
                          ? 'bg-cyan-500 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                    )}
                  >
                    <Bot className="w-3 h-3" /> Auto
                  </button>
                  <button
                    type="button"
                    onClick={() => setInterrogationMode('manual')}
                    className={cn(
                      'px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                      interrogationMode === 'manual'
                        ? 'bg-cyan-500 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    )}
                  >
                    <MessageSquare className="w-3 h-3" /> Ręczny
                  </button>
                </div>
              </div>
              {interrogationMode === 'auto' && (
                <div className="flex items-center gap-2 bg-slate-900/40 border border-slate-800 rounded-lg px-3 py-2">
                  <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">Prędkość</span>
                  <input
                    type="range"
                    min={500}
                    max={5000}
                    step={500}
                    value={autoDelayMs}
                    onChange={(e) => setAutoDelayMs(Number(e.target.value))}
                    className="w-32 accent-cyan-500"
                  />
                  <span className="text-[10px] font-mono text-slate-400">{(autoDelayMs / 1000).toFixed(1)}s</span>
                </div>
              )}
              <div className="w-px h-8 bg-slate-800 shrink-0" />
              <div className="ml-auto flex items-center gap-3">
                {!selectedCase && (
                  <span className="text-[10px] font-mono text-amber-400 uppercase tracking-widest">
                    ← wybierz sprawę
                  </span>
                )}
                <button
                  onClick={startSession}
                  disabled={!selectedCase}
                  className={cn(
                    'font-bold py-3 px-6 rounded-xl transition-all uppercase tracking-widest shadow-lg flex items-center justify-center gap-2 shrink-0',
                    selectedCase
                      ? 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-cyan-500/10'
                      : 'bg-slate-800 text-slate-600 cursor-not-allowed'
                  )}
                >
                  <Play className="w-4 h-4 fill-current" /> Rozpocznij Przesłuchanie
                </button>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Edytor spraw (JSON) — dodawanie i edycja */}
        <AnimatePresence>
          {editorState.open && (
            <CaseEditor
              initialCase={editorState.initial}
              onSave={saveCustomCase}
              onClose={() => setEditorState({ open: false, initial: null })}
            />
          )}
        </AnimatePresence>

        {/* Potwierdzenie usunięcia własnej sprawy — zastępuje natywny window.confirm() */}
        <AnimatePresence>
          {confirmDeleteCode && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[250] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-6"
              onClick={() => setConfirmDeleteCode(null)}
            >
              <motion.div
                initial={{ scale: 0.9, y: 10 }}
                animate={{ scale: 1, y: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="pulse-danger max-w-sm w-full bg-slate-900 border border-rose-500/30 rounded-2xl p-6 text-center shadow-2xl shadow-rose-500/10"
              >
                <div className="bg-rose-500/20 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Trash2 className="w-5 h-5 text-rose-400" />
                </div>
                <p className="text-white font-bold font-display mb-2">Usunąć własną wersję sprawy?</p>
                <p className="text-slate-400 text-xs mb-6">
                  Wbudowana wersja zostanie przywrócona, jeśli istnieje. Tej operacji nie można cofnąć.
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => setConfirmDeleteCode(null)}
                    className="flex-1 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                  >
                    Anuluj
                  </button>
                  <button
                    onClick={() => {
                      deleteCustomCase(confirmDeleteCode);
                      setConfirmDeleteCode(null);
                    }}
                    className="flex-1 px-4 py-2.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                  >
                    Usuń
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // ─── MAIN INTERROGATION VIEW ────────────────────────────────────────────────
  return (
    <>
    <div className="print:hidden h-screen bg-slate-950 text-slate-200 font-sans selection:bg-cyan-500/30 overflow-hidden flex flex-col">
      {/* Górny pasek aplikacji */}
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

      {/* Pasek z komunikatem o błędzie */}
      {errorMsg && (
        <div className="bg-rose-950/40 border-b border-rose-500/30 px-6 py-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 text-rose-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-mono">{errorMsg}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={resumeSession}
              className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 px-3 py-1 rounded border border-rose-500/30 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1.5 transition-all"
            >
              <Play className="w-3 h-3" /> Wznów przesłuchanie
            </button>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-rose-400 hover:text-white text-[10px] font-bold uppercase tracking-widest px-2"
            >
              Zamknij
            </button>
          </div>
        </div>
      )}

      {/* Główna zawartość — graf po lewej, czat po prawej, oś czasu na dole */}
      <main className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top: Graph + Chat */}
          <div className="flex-1 grid grid-cols-12 gap-0 overflow-hidden border-b border-slate-800 min-h-0">
            {/* Panel grafu dowodowego (2/3 szerokości) */}
            <div className="col-span-8 relative overflow-hidden border-r border-slate-800 bg-slate-950/20 min-w-0">
              {/* Bez nagłówka — graf/mapa dostaje pełną wysokość panelu, przełącznik jako overlay. */}
              <div className="absolute inset-0 p-3">
                <div className="w-full h-full relative bg-slate-900/40 rounded-xl overflow-hidden border border-slate-800">
                  {activeView === 'graph' ? (() => {
                    // Filtrujemy graf do aktualnego świadka: ofiara + on + jego encje.
                    const visibleNodes = nodes.filter(
                      (n) =>
                        n.id === 'victim' ||
                        n.id === activeSuspectTab ||
                        n.suspects.includes(activeSuspectTab)
                    );
                    const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
                    const visibleLinks = links.filter((l) => {
                      const s = typeof l.source === 'string' ? l.source : (l.source as any).id;
                      const t = typeof l.target === 'string' ? l.target : (l.target as any).id;
                      return visibleNodeIds.has(s) && visibleNodeIds.has(t);
                    });
                    // Siatka bezpieczeństwa: węzeł widoczny na tej karcie, którego wszystkie
                    // krawędzie odfiltrowano (np. mówił o nim inny świadek), dostaje krawędź
                    // do przesłuchiwanego — nic nie może "lewitować" bez połączenia.
                    if (visibleNodeIds.has(activeSuspectTab)) {
                      const linkedIds = new Set<string>();
                      for (const l of visibleLinks) {
                        linkedIds.add(typeof l.source === 'string' ? l.source : (l.source as any).id);
                        linkedIds.add(typeof l.target === 'string' ? l.target : (l.target as any).id);
                      }
                      for (const n of visibleNodes) {
                        if (n.id === 'victim' || n.id === activeSuspectTab || linkedIds.has(n.id)) continue;
                        visibleLinks.push({ source: activeSuspectTab, target: n.id, type: 'relates' });
                      }
                    }
                    const activeSuspectName = (() => {
                      const s = caseData.suspects.find((s) => s.id === activeSuspectTab);
                      return s ? lastName(s.fullName) : undefined;
                    })();
                    return (
                      <TestimonyGraphCytoscape
                        nodes={visibleNodes}
                        links={visibleLinks}
                        focusedNodeId={focusedNodeId}
                        caseData={caseData}
                        activeSuspectName={activeSuspectName}
                        onNodeHover={setHoveredGraphNodeId}
                      />
                    );
                  })() : (
                    <CaseMap
                      caseData={caseData}
                      citedEvidenceIds={Array.from(
                        new Set(
                          messages
                            .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
                            .map((m) => m.citedEvidenceId!)
                        )
                      )}
                      locationMentions={locationMentions}
                      onMarkerHover={setHoveredMapMarker}
                    />
                  )}
                  {/* Przełącznik widoku — overlay w prawym dolnym rogu, nad grafem i mapą. */}
                  <div className="absolute bottom-3 right-3 z-[1000] flex items-center bg-slate-950/90 rounded-lg border border-slate-600 ring-1 ring-cyan-500/10 overflow-hidden shadow-lg">
                    <span className="pl-3 pr-1 text-[8px] font-bold text-slate-500 uppercase tracking-widest select-none">
                      Widok
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveView('graph')}
                      className={cn(
                        'px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                        activeView === 'graph' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      )}
                    >
                      <Network className="w-3.5 h-3.5" /> Graf
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveView('map')}
                      className={cn(
                        'px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                        activeView === 'map' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      )}
                    >
                      <MapIcon className="w-3.5 h-3.5" /> Mapa
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Panel czatu po prawej (1/3 szerokości) */}
            <div className="col-span-4 bg-slate-900/30 flex flex-col min-h-0 min-w-0">
              {/* Zakładki podejrzanych */}
              <div className="p-2 bg-slate-950/50 border-b border-slate-800 flex gap-1 shrink-0 overflow-x-auto no-scrollbar">
                <style dangerouslySetInnerHTML={{ __html: `.no-scrollbar::-webkit-scrollbar{display:none}.no-scrollbar{-ms-overflow-style:none;scrollbar-width:none}` }} />
                {suspects.map((s) => {
                  const hasMessages = messages.filter((m) => m.suspectId === s.id).length > 0;
                  const dotColor = suspectDotBg(s.color);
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
                      {lastName(s.fullName)}
                      {hasMessages && (
                        <div className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-cyan-400 border border-slate-950 animate-pulse" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Rozwijany profil aktualnie wybranego podejrzanego */}
              {(() => {
                const currentSuspect = suspects.find((s) => s.id === activeSuspectTab);
                if (!currentSuspect) return null;
                const accent = suspectAccent(currentSuspect.color);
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

              {/* Lista wiadomości */}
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
                        ? caseData.keyEvidence.find((e) => e.id === m.citedEvidenceId)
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
                                  {lastName(suspect?.fullName ?? '')}
                                </>
                              )}
                            </span>
                          </div>

                          {/* Karta dowodu wyświetlana przy pytaniu prokuratora */}
                          {isProsecutor && citedEv && (
                            <FlaggedCard
                              variant="evidence"
                              icon={<FileText className="w-3 h-3 text-rose-400" />}
                              label={`Dowód konfrontacji [${citedEv.id}]`}
                            >
                              <p className="font-bold leading-snug">
                                {citedEv.label}
                                {citedEv.time && (
                                  <span className="text-rose-300/70 font-mono ml-1.5">• godz. {citedEv.time}</span>
                                )}
                              </p>
                              <p className="text-rose-200/80 leading-snug mt-0.5">{citedEv.description}</p>
                            </FlaggedCard>
                          )}

                          {/* Notatka o sprzeczności gdy nie ma konkretnego dowodu */}
                          {isProsecutor && !citedEv && m.contradictionNote && (
                            <FlaggedCard
                              variant="contradiction"
                              icon={<AlertCircle className="w-3 h-3 text-amber-400" />}
                              label="Wykryta sprzeczność"
                            >
                              {m.contradictionNote}
                            </FlaggedCard>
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

              {/* Panel wpisywania odpowiedzi — widoczny gdy aplikacja czeka na użytkownika. */}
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
                    {isSuspectThinking ? (
                      <span className="text-amber-400 animate-pulse">
                        ⚡ Świadek zbiera myśli… ({(autoDelayMs / 1000).toFixed(1)}s + generacja AI)
                      </span>
                    ) : currentSpeaker === 'prosecutor' ? (
                      <span className="text-cyan-400 animate-pulse">⚡ Prokurator formułuje pytanie…</span>
                    ) : verdict ? (
                      <span className="text-rose-400">⚖ Werdykt wydany — zobacz Raport</span>
                    ) : !isPlaying && messages.length === 0 ? (
                      <span className="text-slate-500">Gotowy do startu</span>
                    ) : (
                      <span className="text-slate-500">Sesja aktywna</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom: Timeline only — full width, dedicated section */}
          <footer className="h-60 shrink-0 border-t border-slate-800 bg-slate-900/30 px-6 py-3">
            <CaseTimeline
              events={visibleTimelineEvents}
              ranges={timelineRanges}
              config={caseData.timelineConfig}
              highlightActive={!!hoveredGraphNodeId || !!hoveredMapMarker}
              highlightedEventIds={highlightedEventIds}
              highlightedRangeIds={highlightedRangeIds}
            />
          </footer>
        </div>
      </main>

      {/* Modal z werdyktem */}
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
                  {verdictReasoning && verdictReasoning.accusedId === null ? 'Sprawa nierozstrzygnięta' : 'Akt oskarżenia'}
                </p>
                <p className="text-3xl font-bold text-white font-display tracking-tight">
                  {verdictReasoning?.accusedName || (isGeneratingReasoning ? 'Analiza w toku…' : 'Analiza niedostępna')}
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
                {getSessionUsage().calls > 0 && (
                  <p className="text-[10px] font-mono text-slate-500 text-center mb-3 uppercase tracking-widest">
                    Zużycie LLM: {getSessionUsage().promptTokens.toLocaleString('pl-PL')} wej. /{' '}
                    {getSessionUsage().completionTokens.toLocaleString('pl-PL')} wyj. tok •{' '}
                    {getSessionUsage().calls} wywołań
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setVerdict(null);
                      setStep('summary');
                    }}
                    className="flex-1 bg-rose-600 hover:bg-rose-500 text-white font-bold py-3 rounded-xl text-xs uppercase tracking-widest transition-all"
                  >
                    Pełny Raport
                  </button>
                  <button
                    onClick={() => setPrintView(true)}
                    disabled={isGeneratingReasoning}
                    title="Eksportuj protokół przesłuchania do druku/PDF"
                    className="shrink-0 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold py-3 px-4 rounded-xl text-xs uppercase tracking-widest transition-all flex items-center gap-2"
                  >
                    <Printer className="w-3.5 h-3.5" /> Protokół
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal z pełnym raportem końcowym */}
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
                      {verdictReasoning?.accusedId === null ? 'Sprawa nierozstrzygnięta' : 'Akt oskarżenia'} • {caseData.caseCode}
                    </p>
                    <h2 className="text-2xl font-bold text-white font-display tracking-tight">
                      {verdictReasoning?.accusedName || 'Raport końcowy'}{' '}
                      <span className="text-rose-300 text-base font-mono">— Art. 148 §1 KK</span>
                    </h2>
                  </div>
                </div>
                {/* Statystyki sesji */}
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
                {/* Karty statusu każdego z podejrzanych */}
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
                      return caseData.suspects.map((s) => {
                        // Znajdujemy dowody które zostały skonfrontowane z tym podejrzanym.
                        const ownConfronted = caseData.keyEvidence.filter(
                          (e) => e.confrontation?.targetSuspectId === s.id && usedIds.has(e.id)
                        );
                        // "Oskarżony" jest wyprowadzany wyłącznie z tego, do czego doszedł prokurator
                        // (verdictReasoning.accusedId) — nigdy z ukrytej flagi ustalonej z góry.
                        const inconclusive = verdictReasoning?.accusedId === null;
                        const isAccused = !inconclusive && s.id === verdictReasoning?.accusedId;
                        const statusColor = inconclusive ? 'slate' : isAccused ? 'rose' : 'emerald';
                        const dotClass = suspectDotBg(s.color);
                        const idColor = suspectTextColor(s.color);

                        return (
                          <div
                            key={s.id}
                            className={cn(
                              'rounded-xl border p-4',
                              inconclusive
                                ? 'border-slate-700 bg-slate-800/20'
                                : isAccused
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
                                {inconclusive ? 'Sprawa nierozstrzygnięta' : isAccused ? '✗ Alibi obalone' : '✓ Alibi potwierdzone'}
                              </p>
                              {ownConfronted.length > 0 && (
                                <p className="text-[10px] text-slate-400 leading-snug">
                                  {inconclusive
                                    ? `Skonfrontowano z: ${ownConfronted.map((e) => e.label).join(', ')}`
                                    : !isAccused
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

                {/* Prawy panel — lista dowodów konfrontacji */}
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
                        // Ta sama zsyntetyzowana kolejność, z której faktycznie korzysta
                        // przesłuchanie — nie surowe (często puste dla spraw z formularza)
                        // caseData.confrontationSequence.
                        return effectiveConfrontationSequence(caseData).map((evId) => {
                          const ev = caseData.keyEvidence.find((e) => e.id === evId);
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
                          // Pokazujemy tylko sprzeczności dotyczące osoby, do której doszedł prokurator —
                          // konfrontacja pozostałych świadków służy potwierdzeniu alibi, nie wykryciu sprzeczności.
                          const accusedIds = new Set<string>(
                            verdictReasoning?.accusedId ? [verdictReasoning.accusedId] : []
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
                  onClick={() => setPrintView(true)}
                  title="Eksportuj protokół przesłuchania do druku/PDF"
                  className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all flex items-center gap-2"
                >
                  <Printer className="w-3.5 h-3.5" /> Protokół
                </button>
                <button
                  onClick={resetSession}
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
