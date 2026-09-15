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
import {
  runInterrogationPipeline,
  AgentStep,
  countProsecutorQuestionsTo,
  getSessionUsage,
  resetSessionUsage,
  getCrossWitnessCache,
  resetCrossWitnessCache,
} from './agents/pipeline';
import { generateVerdictReasoning } from './agents/VerdictReasoner';
import { generateSuspectAnswer } from './agents/Suspect';
import { Message, TestimonyNode, TestimonyLink, LLMResponse, InterrogationPhase, NodePolarity, VerdictReasoning, TimelineRange, CaseData, SuspectId, LocationMention, AdmissionScope } from './types';
import { VerdictSections } from './components/report/VerdictSections';
import { evidenceTargets } from './lib/mapMarkers';
import { applyVerdictNodeMarks, verdictNodeMarks, withVerdictLinks } from './lib/verdictGraphMarks';

// Typ mieszka w types.ts (potrzebują go czyste biblioteki); re-eksport dla starszych importów.
export type { LocationMention };

// Odczyt i zapis biblioteki spraw mieszkają w `lib/caseStorage` — wcześniej stały tutaj i miały
// trzy ciche tryby utraty pracy: jeden uszkodzony wpis kasował całą listę, przepełniona pamięć
// szła do konsoli zamiast do użytkownika, a sam dostęp do localStorage potrafi rzucić.
import { loadCustomCases, persistCustomCases } from './lib/caseStorage';
import { computeEvidenceCoverage } from './lib/evidenceCoverage';
import { assessSuspects, closingStatement, incriminatingContradictions, Standing } from './lib/suspectAssessment';
import { countLabel, pluralize } from './lib/plural';
import { verdictHeadline } from './lib/verdictHeadline';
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
  activeTab: Record<string, string>;
} = {
  // Aktywna zakładka w kolorze TEJ osoby. Wcześniej każda aktywna zakładka świeciła na cyjan, więc na
  // zrzucie z karty dowolnej osoby wyglądało to tak, jakby miała kolor cyjanowy.
  activeTab: {
    amber: 'bg-amber-500 border-amber-400 text-white shadow-[0_0_15px_rgba(245,158,11,0.3)]',
    cyan: 'bg-cyan-500 border-cyan-400 text-white shadow-[0_0_15px_rgba(6,182,212,0.3)]',
    rose: 'bg-rose-500 border-rose-400 text-white shadow-[0_0_15px_rgba(244,63,94,0.3)]',
    violet: 'bg-violet-500 border-violet-400 text-white shadow-[0_0_15px_rgba(139,92,246,0.3)]',
    emerald: 'bg-emerald-500 border-emerald-400 text-white shadow-[0_0_15px_rgba(16,185,129,0.3)]',
  },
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
const suspectActiveTab = (c: string) =>
  SUSPECT_COLOR_MAPS.activeTab[c] ?? 'bg-slate-600 border-slate-500 text-white';

import {
  cap,
  isWeakLabel,
  isSimilarLabel,
  quoteAppearsInText,
  sameQuote,
  semanticLabel,
  sharedTokenCount,
  sharesStem,
  statementsMatch,
} from './lib/textLabels';
import { suspectColor, mergeTimelineEvent, mergeTimelineRange, isCoveredByRange, rangeWitnesses, timeToMinutes } from './lib/timelineMerge';
import { refutation, type Refutation } from './lib/timelineCredibility';
import { contextLabel, sentenceContaining, activityLabel, labelFromSentence, quoteAround } from './lib/timelineExtraction';
import {
  detectDeniedByEvidence,
  detectDenialOfEvidence,
  detectDenialThenAdmission,
  findEarlierClaim,
} from './lib/confessionSignals';
import { evidenceRelevance, type EvidenceRelevance } from './lib/evidenceRelevance';
import { isGroundedInAnswer } from './lib/entityGrounding';
import { resolveSuspectRefs } from './lib/suspectIds';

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
  onActivate,
  children,
}: {
  variant: keyof typeof FLAGGED_CARD_STYLES;
  icon: React.ReactNode;
  label: string;
  /** Klik w kartę — używane do wskazania odpowiadającego węzła na grafie. */
  onActivate?: () => void;
  children: React.ReactNode;
}) {
  const s = FLAGGED_CARD_STYLES[variant];
  if (onActivate) {
    return (
      <button
        type="button"
        onClick={onActivate}
        title="Pokaż ten dowód na grafie zeznań"
        className={cn(
          'max-w-[95%] w-full rounded border p-2 text-left transition-all hover:brightness-125 cursor-pointer',
          s.border,
          s.bg
        )}
      >
        <div className="flex items-center gap-1.5 mb-1">
          {icon}
          <span className={cn('text-[9px] font-bold uppercase tracking-widest', s.text)}>{label}</span>
          <Network className="w-2.5 h-2.5 ml-auto opacity-50" />
        </div>
        <div className={cn('text-[10px] leading-snug', s.body)}>{children}</div>
      </button>
    );
  }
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
  // Wczytanie zwraca też komunikat o awarii i uwagi z migracji; jedno i drugie MUSI trafić
  // na ekran, bo cicha strata pracy użytkownika jest gorsza niż brzydki komunikat.
  const initialLoad = React.useMemo(() => loadCustomCases(), []);
  const [customCases, setCustomCases] = useState<CaseData[]>(initialLoad.cases);
  const [storageNotice, setStorageNotice] = useState<string | null>(() => {
    const parts = [initialLoad.error, ...initialLoad.notes].filter(Boolean) as string[];
    return parts.length > 0 ? parts.join(' ') : null;
  });
  const [editorState, setEditorState] = useState<{ open: boolean; initial: CaseData | null }>({
    open: false,
    initial: null,
  });
  const [expandedSplashCase, setExpandedSplashCase] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [printView, setPrintView] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [nodes, setNodes] = useState<TestimonyNode[]>([]);
  const [links, setLinks] = useState<TestimonyLink[]>([]);
  // Przyznania się zarejestrowane w tej sesji (z cytatem potwierdzonym przez Parser) — trafiają do
  // werdyktu wprost, żeby nie zależały od tego, czy model sam je wyłowi z długiego transkryptu.
  const admissionsRef = useRef<Array<{ suspectId: string; quote: string; scope?: AdmissionScope }>>([]);
  // Powody podane przez same osoby i odwołane przez nie wersje — do werdyktu wprost, deterministycznie.
  const motivesRef = useRef<Array<{ suspectId: string; quote: string }>>([]);
  const retractionsRef = useRef<
    Array<{ suspectId: string; quote: string; earlierClaim?: string; evidenceId?: string; relevance?: EvidenceRelevance }>
  >([]);
  const [focusedNodeId, setFocusedNodeIdRaw] = useState<string | null>(null);
  // Licznik żądań fokusu: bez niego ponowny klik w TEN SAM dowód nie zmieniał propa, więc
  // efekt w grafie nie odpalał się i kliknięcie wyglądało na zignorowane.
  const [focusSeq, setFocusSeq] = useState(0);
  const setFocusedNodeId = (id: string | null) => {
    setFocusedNodeIdRaw(id);
    setFocusSeq((n) => n + 1);
  };
  // Zakres grafu: karta jednego świadka (domyślnie) albo cały materiał sprawy.
  const [graphScope, setGraphScope] = useState<'suspect' | 'all'>('suspect');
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

  // Sprawy widoczne na splash: własne nadpisują wbudowane, nowe dopisane na końcu.
  // Złączenie idzie po `id`, nie po `caseCode`: kod jest etykietą, którą użytkownik może
  // dowolnie zmienić i powielić, więc kluczowanie nim sprawiało, że edycja kodu wbudowanej
  // sprawy gubiła kopię, a dwie sprawy o tym samym kodzie zlewały się w jedną.
  const allCases: CaseData[] = React.useMemo(() => {
    const customById = new Map(customCases.map((c) => [c.id, c]));
    const merged = AVAILABLE_CASES.map((c) => customById.get(c.id) ?? c);
    const builtinIds = new Set(AVAILABLE_CASES.map((c) => c.id));
    const extras = customCases.filter((c) => !builtinIds.has(c.id));
    return [...merged, ...extras];
  }, [customCases]);

  const isCustomCase = (id: string) => customCases.some((c) => c.id === id);

  const saveCustomCase = (c: CaseData) => {
    const next = [...customCases.filter((x) => x.id !== c.id), c];
    const result = persistCustomCases(next);
    // Zapis, który się nie udał, nie może wyglądać na udany. Sprawa zostaje w pamięci sesji,
    // ale użytkownik dowiaduje się, że po odświeżeniu strony jej nie będzie.
    setStorageNotice(result.ok ? null : result.message);
    setCustomCases(next);
    setSelectedCase(c);
    setEditorState({ open: false, initial: null });
  };

  const deleteCustomCase = (id: string) => {
    const next = customCases.filter((x) => x.id !== id);
    const result = persistCustomCases(next);
    setStorageNotice(result.ok ? null : result.message);
    setCustomCases(next);
    setSelectedCase((prev) => (prev?.id === id ? null : prev));
  };
  const [isLLMThinking, setIsLLMThinking] = useState(false);
  const [agentStep, setAgentStep] = useState<AgentStep | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentPhase, setCurrentPhase] = useState<InterrogationPhase>('pouczenie');
  const [verdict, setVerdict] = useState<string | null>(null);
  // Ślad rozumowania prokuratora generowany przy werdykcie.
  const [verdictReasoning, setVerdictReasoning] = useState<VerdictReasoning | null>(null);
  const [isGeneratingReasoning, setIsGeneratingReasoning] = useState(false);
  // LIVE timeline: completely empty at start. Events appear as Parser extracts times from
  // suspect answers AND as the prosecutor cites evidence in confrontations.
  const initialTimelineEvents: TimelineEvent[] = [];

  const [timelineDisplayEvents, setTimelineDisplayEvents] = useState<TimelineEvent[]>(initialTimelineEvents);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>([]);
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
    lastSuspectId: string | null,
    /** Odpowiedź, z której encje mają pochodzić, i pytanie, z którego pochodzić NIE mogą. */
    grounding: { answer: string; question: string }
  ) => {
    const newNodes: TestimonyNode[] = [];
    const newLinks: TestimonyLink[] = [];
    const existingIds = new Set(currentNodes.map((n) => n.id));
    // Istniejące węzły, o których mówiący właśnie zeznał — wołający dopisuje go do `saidBy`.
    const speakerMarks: string[] = [];
    const evidenceIds = new Set(caseData.keyEvidence.map((e) => e.id));

    // Dedup: encje Parsera które są w rzeczywistości ofiarą lub podejrzanym → mapujemy na istniejący węzeł.
    const normalizedVictim = normalizeLabel(caseData.victim.fullName);
    const suspectAliases = new Map<string, string>();
    const suspectAliasIds = new Set<string>(caseData.suspects.map((s) => s.id));
    for (const s of caseData.suspects) {
      suspectAliases.set(normalizeLabel(s.fullName), s.id);
      const parts = s.fullName.split(/\s+/);
      // Samo nazwisko / samo imię → też mapuje.
      if (parts.length > 0) suspectAliases.set(normalizeLabel(parts[parts.length - 1]), s.id);
      if (parts.length > 0) suspectAliases.set(normalizeLabel(parts[0]), s.id);
    }

    // Przyznania się — ZAWSZE własny węzeł mówiącego, jeden na zakres: CZYN i ELEMENT osobno.
    // Doklejanie flagi do „podobnego" węzła stawiało gwiazdę na zwykłych faktach („Rozmowa z ojcem"),
    // a jedno przyznanie na odpowiedź pozwalało zabraniu laptopa wyprzeć samo uderzenie.
    if (lastSuspectId) {
      for (const adm of response.admissions ?? []) {
        const admissionId = `admission-${lastSuspectId}-${adm.scope}`;
        if (existingIds.has(admissionId) || newNodes.some((n) => n.id === admissionId)) continue;
        newNodes.push({
          id: admissionId,
          label: cap(adm.label),
          type: 'event',
          suspects: [lastSuspectId],
          status: 'confirmed',
          polarity: 'incriminating',
          admission: true,
          admissionScope: adm.scope,
          quote: adm.quote,
          saidBy: [lastSuspectId],
        });
        newLinks.push({ source: lastSuspectId, target: admissionId, type: 'relates' });
        if (adm.relatedNodeId && existingIds.has(adm.relatedNodeId)) {
          newLinks.push({ source: admissionId, target: adm.relatedNodeId, type: 'supports' });
        }
      }
    }

    for (const entity of response.extractedEntities) {
      if (isWeakLabel(entity.label)) continue;
      // Fakt trafia na kartę osoby tylko wtedy, gdy padł w JEJ odpowiedzi. Pytanie prokuratora
      // cytuje dosłownie zeznania innych osób, a Parser dostaje je jako kontekst do rozwiązywania
      // odniesień — bez tej bramki cudzy wątek stawał się węzłem przesłuchiwanego („Konflikt
      // o przetarg", wątek jednego świadka, wylądował w grafie drugiego).
      if (!isGroundedInAnswer(entity.label, grounding.answer, grounding.question)) {
        console.warn(`[App] odrzucono encję bez pokrycia w odpowiedzi (treść z pytania): ${entity.label}`);
        continue;
      }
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
        speakerMarks.push(nodeId);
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
      // Ten sam przedmiot opisany innymi słowami („Skradziony laptop ofiary" i „Zabranie laptopa
      // i gotówki"): Parser wskazał powiązany dowód, a etykiety mają wspólny rdzeń słowa → zamiast
      // bliźniaka krawędź od mówiącego do węzła dowodu. Przyznania obsłużono wyżej — mają własny węzeł.
      const relatedEvidence = entity.relatedNodeId
        ? currentNodes.find((n) => n.id === entity.relatedNodeId && caseData.keyEvidence.some((e) => e.id === n.id))
        : undefined;
      if (relatedEvidence && sharesStem(relatedEvidence.label, entity.label)) {
        if (lastSuspectId && !newLinks.some((l) => l.source === lastSuspectId && l.target === relatedEvidence.id)) {
          newLinks.push({ source: lastSuspectId, target: relatedEvidence.id, type: 'relates' });
        }
        continue;
      }
      // Dedup semantyczny: encja podobna do już istniejącego węzła (parsed/dowód/sprzeczność)
      // → nie tworzymy bliźniaka, tylko krawędź od mówiącego do istniejącego.
      // Ten sam fakt opisany innymi słowami („Ewa opuszcza biuro" i „Opuszczenie biura") — przy
      // rdzeniu 5-literowym „biuro"/„biura" się rozjeżdżały, więc powstawały dwa węzły.
      const sameFact = (a: string, b: string) => isSimilarLabel(a, b) || sharedTokenCount(a, b, 4) >= 2;
      const similarExisting =
        currentNodes.find((n) => n.id !== 'victim' && sameFact(n.label, entity.label)) ??
        newNodes.find((n) => sameFact(n.label, entity.label));
      if (similarExisting) {
        speakerMarks.push(similarExisting.id);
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
      const declaredSubjects = (entity as { subjectSuspectIds?: string[] }).subjectSuspectIds;
      // Id od modelu przepuszczone przez rozpoznanie tolerancyjne: „S9" z innej sprawy albo śmieć
      // nie może postawić węzła na karcie osoby, której w tej sprawie nie ma. Gdy nie zostaje nic —
      // podmiotem jest mówiący.
      const resolvedSubjects = resolveSuspectRefs(
        declaredSubjects && declaredSubjects.length > 0 ? declaredSubjects : entity.suspectIds,
        caseData.suspects
      );
      const subjectIds: string[] =
        resolvedSubjects.length > 0 ? resolvedSubjects : lastSuspectId ? [lastSuspectId] : [];
      newNodes.push({
        id: nodeId,
        label: cap(entity.label),
        type: entity.type,
        suspects: subjectIds,
        // Fakt oczyszczający (potwierdzone alibi) jest ustalony, nie „niezweryfikowany" —
        // bez tego graf nie umiał odróżnić dowodu na korzyść od zwykłej wzmianki.
        status: entity.isContradiction ? 'contradiction' : entity.polarity === 'exculpatory' ? 'confirmed' : 'unverified',
        polarity: entity.polarity ?? 'neutral',
        // Kto wszedł w sprzeczność — licznik osoby liczy po tym polu, nie po `suspects`.
        ...(entity.isContradiction && lastSuspectId ? { outcomeBy: [lastSuspectId] } : {}),
        // Kto to zeznał — dymek podpisuje źródło, gdy węzeł stoi na karcie innej osoby.
        ...(lastSuspectId ? { saidBy: [lastSuspectId] } : {}),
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

    // Dowody z akt i osoby nie są „zeznane" przez nikogo — podpis źródła dotyczy faktów z zeznań.
    const markable = speakerMarks.filter((id) => !evidenceIds.has(id) && id !== 'victim' && !suspectAliasIds.has(id));
    return { newNodes, newLinks, speakerMarks: markable };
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
            witnesses: [suspectId],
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
  /** Oznacza węzeł wynikiem konfrontacji: obciążającym, oczyszczającym lub obojętnym.
   *
   *  Wcześniej istniała tylko jedna ścieżka — „pomaluj na czerwono" — i wołało ją samo
   *  zacytowanie dowodu w konfrontacji. W efekcie czerwony romb oznaczał „prokurator o tym
   *  zapytał", a nie „to jest sprzeczne", więc potwierdzone alibi wyglądało w grafie identycznie
   *  jak obalone. Teraz kolor niesie wynik: sprzeczność czerwona, potwierdzenie zielone,
   *  a samo zapytanie nie zmienia niczego. */
  const markNodeOutcome = (
    resolveAnchor: (nodes: TestimonyNode[]) => string | null,
    bySuspectId: string,
    polarity: NodePolarity
  ) => {
    if (polarity === 'neutral') return;
    const incriminating = polarity === 'incriminating';
    const linkType: TestimonyLink['type'] = incriminating ? 'contradicts' : 'supports';
    const status: TestimonyNode['status'] = incriminating ? 'contradiction' : 'confirmed';

    setNodes((prev) => {
      const anchorId = resolveAnchor(prev);
      if (!anchorId) return prev;
      setLinks((prevLinks) =>
        prevLinks.some((l) => l.source === bySuspectId && l.target === anchorId && l.type === linkType)
          ? prevLinks
          : [...prevLinks, { source: bySuspectId, target: anchorId, type: linkType }]
      );
      const existing = prev.find((n) => n.id === anchorId);
      if (existing) {
        // Nigdy nie degradujemy ustalonej sprzeczności do potwierdzenia: raz obalone
        // twierdzenie zostaje obalone, choćby późniejsza tura brzmiała pojednawczo.
        if (existing.status === 'contradiction' && !incriminating) return prev;
        const by = existing.outcomeBy ?? [];
        if (existing.status === status && existing.polarity === polarity && by.includes(bySuspectId)) return prev;
        // `outcomeBy` zapisuje, KTO wszedł w sprzeczność — dowód dotyczący dwóch osób, któremu
        // przeczy jedna, nie może obciążać na karcie obu.
        return prev.map((n) =>
          n.id === anchorId ? { ...n, status, polarity, outcomeBy: by.includes(bySuspectId) ? by : [...by, bySuspectId] } : n
        );
      }
      const ev = caseData.keyEvidence.find((e) => e.id === anchorId);
      if (ev) {
        return [
          ...prev,
          { id: ev.id, label: ev.label, type: ev.type, suspects: ev.suspectIds, status, polarity, outcomeBy: [bySuspectId] },
        ];
      }
      return [
        ...prev,
        {
          id: anchorId,
          label: incriminating ? '⚠ sprzeczność w zeznaniu' : '✓ potwierdzenie w zeznaniu',
          type: 'evidence' as const,
          suspects: [bySuspectId],
          status,
          polarity,
          outcomeBy: [bySuspectId],
        },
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
      // Pytanie, na które właśnie odpowiedziano — nowe nie jest jeszcze w messagesRef. Służy do
      // odróżnienia faktu z zeznania od treści przepisanej z samego pytania prokuratora.
      const askedQuestion =
        messagesRef.current.filter((m) => m.sender === 'prosecutor' && !m.isAdmonition).slice(-1)[0]?.text ?? '';
      const { newNodes, newLinks, speakerMarks } = applyLLMEntities(response, withSkeleton, lastSuspectId, {
        answer: lastAnswer?.text ?? '',
        question: askedQuestion,
      });

      if (linkAdditions.length > 0 || newLinks.length > 0) {
        setLinks((prev) => [...prev, ...linkAdditions, ...newLinks]);
      }
      const merged = [...withSkeleton, ...newNodes];
      if (speakerMarks.length === 0 || !lastSuspectId) return merged;
      // Fakt, który już był w grafie, a teraz zeznał o nim kolejny świadek — dopisujemy źródło.
      return merged.map((n) =>
        speakerMarks.includes(n.id) && !(n.saidBy ?? []).includes(lastSuspectId)
          ? { ...n, saidBy: [...(n.saidBy ?? []), lastSuspectId] }
          : n
      );
    });

    // Przyznania się i powody z tej odpowiedzi — do werdyktu wprost, z cytatem potwierdzonym przez
    // Parser. Ta sama wypowiedź w wersji uciętej i pełnej to jeden wpis (zostaje pełniejsza).
    if (lastSuspectId) {
      const speaker = lastSuspectId;
      for (const adm of response.admissions ?? []) {
        const i = admissionsRef.current.findIndex((a) => a.suspectId === speaker && sameQuote(a.quote, adm.quote));
        if (i < 0) admissionsRef.current.push({ suspectId: speaker, quote: adm.quote, scope: adm.scope });
        else if (adm.quote.length > admissionsRef.current[i].quote.length) admissionsRef.current[i] = { suspectId: speaker, quote: adm.quote, scope: adm.scope };
      }
      const motive = response.motive?.quote;
      if (motive && !motivesRef.current.some((m) => m.suspectId === speaker && sameQuote(m.quote, motive))) {
        motivesRef.current.push({ suspectId: speaker, quote: motive });
      }
    }

    // Dowód cytowany w pytaniu, na które świadek właśnie odpowiedział — nowe pytanie
    // nie jest jeszcze dopisane do messagesRef, więc ostatni wpis prokuratora to ono.
    const answeredCitedId = messagesRef.current
      .filter((m) => m.sender === 'prosecutor' && !m.isAdmonition)
      .slice(-1)[0]?.citedEvidenceId;

    // Odwołanie własnej wcześniejszej wersji („tak, wysłałem ten e-mail" po okazaniu dowodu).
    // To kłamstwo tej osoby — także w sprawie ubocznej — więc: (1) trafia do werdyktu jako materiał
    // do detectedLies, (2) okazany dowód i węzeł z odwołanym twierdzeniem stają się w grafie
    // sprzecznością tej osoby. Wcześniej ten wzorzec liczył się wyłącznie u oskarżonego.
    // Sygnał bierzemy od Parsera, a gdy go nie zwrócił — z samego układu przesłuchania: wcześniejsze
    // zaprzeczenie o tym samym przedmiocie, okazany dowód i potwierdzenie w odpowiedzi. Bez tej
    // drugiej, deterministycznej ścieżki kłamstwa liczyły się w praktyce tylko osobie oskarżonej.
    const citedEvidence = answeredCitedId ? caseData.keyEvidence.find((e) => e.id === answeredCitedId) : undefined;
    const ownLastAnswer = lastSuspectId
      ? messagesRef.current.filter((m) => m.sender === 'suspect' && m.suspectId === lastSuspectId).slice(-1)[0]?.text ?? ''
      : '';
    // Dowód, który po tej odpowiedzi POTWIERDZA wersję świadka (alibi), niczego nie obala. Bez tego
    // warunku dorzucenie plakietki z kongresu wyglądało jak odwołanie wcześniejszej wersji i osoba
    // z żelaznym alibi dostawała kłamstwo.
    const citedClears =
      !!answeredCitedId &&
      response.extractedEntities.some((e) => e.relatedNodeId === answeredCitedId && e.polarity === 'exculpatory');
    const retractionSignal = ((): { quote: string; earlierClaim?: string } | undefined => {
      if (citedClears) return undefined;
      if (response.retraction) return response.retraction;
      if (!lastSuspectId || !citedEvidence || !ownLastAnswer) return undefined;
      const input = {
        messages: messagesRef.current,
        suspectId: lastSuspectId,
        answer: ownLastAnswer,
        evidenceText: `${citedEvidence.label} ${citedEvidence.description}`,
      };
      const admitted = detectDenialThenAdmission(input);
      if (admitted) return admitted;
      // Twierdzenie obalone samym dowodem — osoba nie musi się przyznać, żeby jej wcześniejsze
      // zaprzeczenie upadło. Bez tego prawdziwe kłamstwo zostawało niepoliczone, gdy świadek
      // po okazaniu dowodu dalej tłumaczył.
      const denied = detectDeniedByEvidence(input);
      if (denied) return { quote: '', earlierClaim: denied.earlierClaim };
      // Zaprzeczenie wypowiedziane DOPIERO w reakcji na okazany dowód. Obie reguły wyżej pomijają
      // bieżącą odpowiedź, więc świadek, któremu okazano e-mail i który dopiero wtedy powiedział
      // „nie pisałem", nie był dla silnika kłamcą: węzeł dowodu zostawał szarym kółkiem, a licznik
      // kłamstw zerem — łapał to wyłącznie model, a gdy milczał, kłamstwo przepadało.
      const denies = detectDenialOfEvidence({ answer: ownLastAnswer, evidenceText: input.evidenceText });
      return denies ? { quote: '', earlierClaim: denies.claim } : undefined;
    })();
    if (retractionSignal && lastSuspectId) {
      const speaker = lastSuspectId;
      const cited = citedEvidence;
      const lastQuestionText = messagesRef.current.filter((m) => m.sender === 'prosecutor' && !m.isAdmonition).slice(-1)[0]?.text ?? '';
      const earlierClaim =
        retractionSignal.earlierClaim?.trim() ||
        findEarlierClaim(messagesRef.current, speaker, [cited?.label ?? '', cited?.description ?? '', lastQuestionText, retractionSignal.quote]) ||
        undefined;
      // Istotność bierze się z tego, CZEGO dotyczy obalony dowód: zaprzeczenie obecności na miejscu
      // zdarzenia w oknie zgonu obciąża w zarzucie, zatajony romans czy kontakt handlowy — nie.
      const retraction = {
        suspectId: speaker,
        quote: retractionSignal.quote,
        earlierClaim,
        evidenceId: cited?.id,
        relevance: evidenceRelevance(cited, caseData),
      };
      // Wpis bez cytatu (twierdzenie obalone samym dowodem) rozpoznajemy po dowodzie i odwołanym
      // twierdzeniu — porównanie cytatów nic by tu nie dało.
      const alreadyNoted = retractionsRef.current.some(
        (r) =>
          r.suspectId === speaker &&
          (retraction.quote ? sameQuote(r.quote, retraction.quote) : r.evidenceId === retraction.evidenceId && r.earlierClaim === earlierClaim)
      );
      if (!alreadyNoted) retractionsRef.current.push(retraction);
      setNodes((prev) => {
        const mark = (n: TestimonyNode): TestimonyNode => ({ ...n, refutesClaimOf: Array.from(new Set([...(n.refutesClaimOf ?? []), speaker])) });
        const next = prev.map((n) => {
          const isEvidence = !!cited && n.id === cited.id;
          const isClaim = !!earlierClaim && !n.admission && (n.saidBy ?? []).includes(speaker) && statementsMatch(n.label, earlierClaim);
          return isEvidence || isClaim ? mark(n) : n;
        });
        if (cited && !prev.some((n) => n.id === cited.id)) {
          next.push({ id: cited.id, label: cited.label, type: cited.type, suspects: cited.suspectIds, status: 'unverified', refutesClaimOf: [speaker] });
        }
        return next;
      });
      if (cited) {
        // Krawędź osoba → dowód ORAZ twierdzenie → dowód: para „Brak kontaktu ↔ E-mail" ma być
        // w grafie widoczna jako sprzeczność, a nie jako dwa niepołączone, szare kółka.
        const claimNode = earlierClaim
          ? nodes.find((n) => !n.admission && (n.saidBy ?? []).includes(speaker) && statementsMatch(n.label, earlierClaim))
          : undefined;
        setLinks((prev) => {
          const add: TestimonyLink[] = [];
          if (!prev.some((l) => l.source === speaker && l.target === cited.id && l.type === 'contradicts')) {
            add.push({ source: speaker, target: cited.id, type: 'contradicts' });
          }
          if (claimNode && !prev.some((l) => l.source === claimNode.id && l.target === cited.id && l.type === 'contradicts')) {
            add.push({ source: claimNode.id, target: cited.id, type: 'contradicts' });
          }
          return add.length > 0 ? [...prev, ...add] : prev;
        });
      }
    }

    // Wynik konfrontacji, gdy odpowiedź NIE była sprzecznością. Dowód, który potwierdza wersję
    // świadka (bilet, portier, materiały z konferencji), robi się zielony; przyznany fakt
    // obciążający — czerwony. Wcześniej jedyną drogą do koloru była sprzeczność, więc dowód
    // oczyszczający zostawał szary albo — zanim naprawiono konfrontację — malował się na czerwono.
    // Powiązanie z dowodem jest deterministyczne (relatedNodeId encji), nie po tekście.
    if (!response.detectedContradiction && lastSuspectId && answeredCitedId) {
      const outcome = response.extractedEntities.find(
        (e) => e.relatedNodeId === answeredCitedId && e.polarity && e.polarity !== 'neutral'
      );
      if (outcome?.polarity) {
        const citedId = answeredCitedId;
        markNodeOutcome(() => citedId, lastSuspectId, outcome.polarity);
      }
    }

    // Sprzeczność wykryta przez Parser: oznaczamy istniejący węzeł-kotwicę (dowód/encję)
    // zamiast tworzyć osobny węzeł ze zdaniem w labelu. Pełny tekst sprzeczności zostaje
    // w nocie w czacie (contradictionNote) i na osi czasu.
    if (response.detectedContradiction && lastSuspectId) {
      const contradictedEntity = response.extractedEntities.find(
        (e) => e.isContradiction && e.relatedNodeId
      );
      const semText = semanticLabel(response.detectedContradiction);

      markNodeOutcome(
        (nodes) => {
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
        },
        lastSuspectId,
        // Parser mówi, w którą stronę rozbieżność działa. Brak oceny traktujemy jak obciążenie,
        // bo `detectedContradiction` z definicji znaczy „wersja się nie spina".
        response.contradictionPolarity ?? 'incriminating'
      );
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
            // Kto to zeznał — ten sam fakt od kilku świadków scala się w jedną kropkę z ich godzinami.
            witnesses: lastSuspectId ? [lastSuspectId] : e.suspectIds,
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
            // Zdanie z nazwą miejsca, przycięte na granicy słowa — nie pierwsze 120 znaków
            // wypowiedzi ucięte w pół wyrazu („…organizacją przyjęcia. O").
            quote: lastAnswer?.text ? quoteAround(lastAnswer.text, name, 160) : name,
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
      // Tracker wątku — bez zapisania go na wiadomości kolejne tury nie mają jak stwierdzić,
      // że ten dowód / ta sprzeczność / motyw zostały już przy tym świadku poruszone.
      focusKind: response.focusKind,
      focusRef: response.focusRef,
      // Faza pytania — limit doprecyzowań liczy wyłącznie pytania tej jednej fazy.
      phase: response.currentPhase,
    };
    // Odpowiedź, na którą reaguje ta tura, była wymijająca — oznaczamy JĄ (nie pytanie), żeby
    // kolejne tury mogły ją docisnąć, a raport policzyć na karcie tej osoby.
    let base = messagesRef.current;
    if (response.evasiveAnswer && lastSuspectId) {
      for (let i = base.length - 1; i >= 0; i--) {
        if (base[i].sender === 'suspect' && base[i].suspectId === lastSuspectId) {
          base = base.map((m, j) => (j === i ? { ...m, isEvasive: true } : m));
          break;
        }
      }
    }
    const updated = [...base, prosecutorMsg];
    setMessages(updated);
    messagesRef.current = updated;

    setActiveSuspectTarget(targetId);
    setActiveSuspectTab(targetId);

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
              // Godzina z akt, nie twierdzenie świadka — chronologia podpisuje ją jako „akta".
              source: 'evidence',
            })
          );
        }
      }
    }

    // Zacytowanie dowodu w konfrontacji NIE oznacza już węzła jako sprzecznego. Przedstawienie
    // dowodu to pytanie, nie ustalenie — dopiero odpowiedź świadka (i ocena Parsera w kolejnej
    // turze) decyduje, czy dowód wersję obala, czy potwierdza. Wcześniejsza wersja malowała
    // na czerwono każdy przedstawiony dowód, więc w każdej sprawie graf pokazywał komplet
    // sprzeczności, zanim ktokolwiek zdążył na cokolwiek odpowiedzieć.
    // Krawędź "przedstawiono temu świadkowi" powstaje mimo to — to prawdziwy fakt proceduralny.
    if (response.citedEvidenceId) {
      const evidence = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (evidence) {
        setLinks((prev) =>
          prev.some((l) => l.source === targetId && l.target === evidence.id)
            ? prev
            : [...prev, { source: targetId, target: evidence.id, type: 'relates' }]
        );
      }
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
    // Twarda bramka na podstawienie sprawy. `caseData` schodzi na AVAILABLE_CASES[0], gdy nic
    // nie jest wybrane — bez tego sprawdzenia przesłuchanie potrafiło ruszyć na CUDZEJ sprawie
    // i wyglądać całkowicie poprawnie: pytania, dowody i werdykt dotyczyłyby innego zdarzenia
    // niż to, które użytkownik miał na ekranie.
    if (!selectedCase) {
      setErrorMsg('Nie wybrano sprawy. Wróć do listy i wskaż sprawę do przesłuchania.');
      return;
    }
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
          setAgentStep,
          // Przyznania sesji — maszyna stanów musi wiedzieć, kto przyznał się tylko do elementu
          // pobocznego i wciąż nie został zapytany o sam przebieg zdarzenia.
          admissionsRef.current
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
            let reasoning: VerdictReasoning | null = null;
            try {
              reasoning = await generateVerdictReasoning(messagesRef.current, getCrossWitnessCache(), caseData, {
                admissions: admissionsRef.current,
                motives: motivesRef.current,
                retractions: retractionsRef.current,
              });
            } catch (e) {
              console.warn('[App] VerdictReasoner failed:', e);
            } finally {
              setIsGeneratingReasoning(false);
            }
            if (!cancelRef.current) {
              setVerdictReasoning(reasoning);
              // Nagłówek werdyktu jest WYŁĄCZNIE funkcją analizy przesłuchania — także w sprawach
              // wbudowanych, które mają w danych werdykt napisany z góry. Wcześniej to on trafiał
              // na ekran, więc raport ogłaszał skryptowego sprawcę niezależnie od tego, do czego
              // doszedł prokurator. Awaria analizy też dostaje uczciwy komunikat, a nie placeholder.
              setVerdict(verdictHeadline(reasoning));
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
    () => {
      // Nazwy miejsc sprawy — punkt nazwany jak miejsce w paśmie tej samej osoby to ten sam pobyt.
      const placeNames = [...Object.keys(caseData.knownLocations ?? {}), ...locationMentions.map((m) => m.name)];
      return timelineDisplayEvents.filter((ev) => !isCoveredByRange(ev, timelineRanges, placeNames));
    },
    [timelineDisplayEvents, timelineRanges, locationMentions, caseData]
  );

  // Twierdzenia świadków na osi czasu zestawione z tym, co ustalono o ich wiarygodności —
  // chronologia nie może stawiać obalonego alibi obok faktu bez żadnego oznaczenia.
  const timelineRefutations = useMemo(() => {
    const inputs = { lies: verdictReasoning?.detectedLies ?? [], nodes, crossWitness: getCrossWitnessCache() };
    const out: Record<string, Refutation> = {};
    for (const r of timelineRanges) {
      const description = [r.description, ...(r.aliases ?? [])].filter(Boolean).join(' ');
      const found = refutation({ label: r.label, description, witnesses: rangeWitnesses(r) }, inputs);
      if (found) out[r.id] = found;
    }
    for (const e of visibleTimelineEvents) {
      const found = refutation({ label: e.label, description: e.description, witnesses: e.witnesses ?? [], source: e.source }, inputs);
      if (found) out[e.id] = found;
    }
    return out;
  }, [timelineRanges, visibleTimelineEvents, nodes, verdictReasoning]);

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
        // Po kolorze ORAZ po liście świadków — wspólne (scalone) zdarzenia i pasma są szare,
        // ale nadal należą do każdego ze swoich świadków.
        visibleTimelineEvents.forEach((ev) => {
          if (ev.color === color || (ev.witnesses ?? []).includes(suspect.id)) evIds.add(ev.id);
        });
        timelineRanges.forEach((r) => {
          if (rangeWitnesses(r).includes(suspect.id)) rgIds.add(r.id);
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
    admissionsRef.current = [];
    motivesRef.current = [];
    retractionsRef.current = [];
    setCurrentPhase('pouczenie');
    setVerdict(null);
    setErrorMsg(null);
    setFocusedNodeId(null);
    // Karta pierwszego przesłuchiwanego, a nie zaszyte "S1": sprawa może zaczynać się od
    // dowolnego identyfikatora, a wtedy obie zakładki wskazywały nieistniejącą osobę.
    const firstSuspectId = caseData.suspects[0]?.id ?? 'S1';
    setActiveSuspectTarget(firstSuspectId);
    setActiveSuspectTab(firstSuspectId);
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

  // Rozliczenie materiału dowodowego i ocena każdej osoby osobno. Oba liczniki mają mianownik
  // i oba są funkcją transkryptu, a nie jednego globalnego `accusedId` — dzięki temu raport
  // mówi prawdę również wtedy, gdy prokurator nikogo nie wskazał.
  const coverage = useMemo(() => computeEvidenceCoverage(caseData, messages), [caseData, messages]);
  // Graf i raport z jednego źródła: po werdykcie kolor dowodu wynika z reguły, a nie z oceny modelu
  // w jednej turze. Czerwony — dowód obalił czyjeś twierdzenie (także wymieniony z nazwy w opisie
  // kłamstwa); zielony — dowód okazany osobie oczyszczonej, który jej wersji nie obalił.
  useEffect(() => {
    if (!verdictReasoning) return;
    setNodes((prev) => {
      const marks = verdictNodeMarks({
        caseData,
        messages: messagesRef.current,
        nodes: prev,
        crossWitness: getCrossWitnessCache(),
        reasoning: verdictReasoning,
      });
      setLinks((prevLinks) => withVerdictLinks(prevLinks, marks));
      return applyVerdictNodeMarks(prev, marks, caseData);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verdictReasoning]);

  // Liczba pytań z tego samego źródła co karty osób. Wcześniej licznik rósł przy każdej wiadomości
  // prokuratora — łącznie z napomnieniem i komunikatem zamykającym — i nagłówek nie zgadzał się
  // z sumą kart („30 pytań", a na kartach 28).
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
        crossWitness: getCrossWitnessCache(),
        reasoning: verdictReasoning,
      }),
    [caseData, messages, nodes, verdictReasoning]
  );
  /** Sprzeczności realnie obciążające — węzeł oczyszczający („alibi potwierdzone") nosi
   *  status `contradiction`, bo przeczy innej wersji, więc naiwne liczenie zaliczało go
   *  do materiału przeciwko świadkowi. */
  const incriminatingNodes = useMemo(() => incriminatingContradictions(nodes), [nodes]);

  const STANDING_STYLES: Record<Standing, { card: string; text: string; label: string }> = {
    accused: { card: 'border-rose-500/50 bg-rose-500/10', text: 'text-rose-400', label: '⚖ Zarzut' },
    cleared: { card: 'border-emerald-500/30 bg-emerald-500/5', text: 'text-emerald-400', label: '✓ Brak podstaw do zarzutu' },
    unresolved: { card: 'border-amber-500/30 bg-amber-500/5', text: 'text-amber-400', label: '? Materiał niejednoznaczny' },
    not_interrogated: { card: 'border-slate-700 bg-slate-800/20', text: 'text-slate-400', label: '– Brak wyjaśnień' },
  };

  /** Nazwisko zamiast surowego id („S2") w treści raportu — id jest kluczem, nie nazwą osoby. */
  const suspectName = (id: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
  const suspectNames = useMemo(
    () => Object.fromEntries(caseData.suspects.map((s) => [s.id as string, s.fullName])),
    [caseData]
  );

  /** Statystyka tokenów to informacja dla autora aplikacji, nie dla użytkownika — widoczna
   *  wyłącznie z parametrem `?debug=1` w adresie. Wcześniej stała w oknie aktu oskarżenia. */
  const isDebug = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).has('debug');
    } catch {
      return false;
    }
  }, []);

  /** Chronologia zdarzeń sprawy z osi czasu — posortowana po godzinie sprawy, z obsługą północy.
   *  Wcześniej sekcja czytała stan, którego nic nie wypełniało, i zawsze była pusta. */
  const chronology = useMemo(() => {
    const start = (caseData.timelineConfig?.startHour ?? 0) * 60;
    const order = (t: string) => {
      const m = timeToMinutes(t);
      return m === null ? Number.POSITIVE_INFINITY : (m - start + 1440) % 1440;
    };
    const known = (ids: string[]) => ids.filter((id) => caseData.suspects.some((s) => s.id === id));
    const rows = [
      ...timelineRanges.map((r) => ({
        id: r.id,
        time: `${r.startTime}–${r.endTime}`,
        sort: order(r.startTime),
        label: (r.aliases ?? []).length > 0 ? `${r.label} (także: ${r.aliases!.join(', ')})` : r.label,
        who: known(rangeWitnesses(r)),
        source: 'testimony' as 'testimony' | 'evidence',
        refutation: timelineRefutations[r.id] ?? null,
        selfTimesDiffer: !!r.selfTimesDiffer,
      })),
      ...visibleTimelineEvents.map((e) => ({
        id: e.id,
        time: e.time,
        sort: order(e.time),
        label: e.label,
        who: known(e.witnesses ?? []),
        source: (e.source === 'evidence' ? 'evidence' : 'testimony') as 'testimony' | 'evidence',
        refutation: timelineRefutations[e.id] ?? null,
        selfTimesDiffer: false,
      })),
    ];
    return rows.sort((a, b) => a.sort - b.sort);
  }, [timelineRanges, visibleTimelineEvents, caseData, timelineRefutations]);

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

            {/* Awaria pamięci przeglądarki albo uwagi z migracji zapisu — nigdy nie chowamy
                tego do konsoli: to informacja o tym, że praca użytkownika może nie przetrwać. */}
            {storageNotice && (
              <div className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 shrink-0">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 mt-0.5 shrink-0" />
                <p className="text-[10px] leading-snug text-amber-100 flex-1">{storageNotice}</p>
                <button
                  type="button"
                  onClick={() => setStorageNotice(null)}
                  className="text-[9px] font-bold uppercase tracking-widest text-amber-400 hover:text-amber-200"
                >
                  Zamknij
                </button>
              </div>
            )}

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
                  const isSelected = selectedCase?.id === c.id;
                  const isExpanded = expandedSplashCase === c.id;
                  const custom = isCustomCase(c.id);
                  return (
                    <div
                      key={c.id}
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
                                setConfirmDeleteId(c.id);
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
                          setExpandedSplashCase(isExpanded ? null : c.id);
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
                          <UsersIcon className="w-2.5 h-2.5" />{' '}
                          {countLabel(c.suspects.length, 'podejrzany', 'podejrzanych', 'podejrzanych')}
                        </span>
                        <span className="flex items-center gap-1">
                          <FileText className="w-2.5 h-2.5" />{' '}
                          {countLabel(c.keyEvidence.length, 'dowód', 'dowody', 'dowodów')}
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
              // Bez tej listy edytor proponował kod, który mógł już być zajęty — dwie sprawy
              // o tym samym numerze są dla użytkownika nie do rozróżnienia na liście.
              existingCodes={allCases
                .filter((c) => c.id !== editorState.initial?.id)
                .map((c) => c.caseCode)}
              onSave={saveCustomCase}
              onClose={() => setEditorState({ open: false, initial: null })}
            />
          )}
        </AnimatePresence>

        {/* Potwierdzenie usunięcia własnej sprawy — zastępuje natywny window.confirm() */}
        <AnimatePresence>
          {confirmDeleteId && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[250] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-6"
              onClick={() => setConfirmDeleteId(null)}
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
                    onClick={() => setConfirmDeleteId(null)}
                    className="flex-1 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                  >
                    Anuluj
                  </button>
                  <button
                    onClick={() => {
                      deleteCustomCase(confirmDeleteId);
                      setConfirmDeleteId(null);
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
                    pouczenie: 'FAZA 1/6: POUCZENIE',
                    swobodna_wypowiedz: 'FAZA 2/6: SWOBODNA WYPOWIEDŹ',
                    pytania_szczegolowe: 'FAZA 3/6: PYTANIA SZCZEGÓŁOWE',
                    konfrontacja: 'FAZA 4/6: KONFRONTACJA',
                    doprecyzowanie: 'FAZA 5/6: DOPRECYZOWANIE',
                    werdykt: 'FAZA 6/6: WERDYKT',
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
            {/* `isolate` zamyka wewnętrzne z-indexy (przełączniki, warstwy Leaflet) w tym panelu —
                bez tego przebijały się ponad okna raportu i przecinały karty podejrzanych. */}
            <div className="col-span-8 relative isolate overflow-hidden border-r border-slate-800 bg-slate-950/20 min-w-0">
              {/* Stały pasek nagłówka z przełącznikami NAD obszarem grafu/mapy. Jako nakładka w rogu
                  grafu przełączniki zasłaniały legendę (graf) albo listę miejsc (mapa) — w każdym
                  rogu coś już stało, więc jedynym miejscem, które nie koliduje, jest poza obszarem. */}
              <div className="absolute inset-0 p-3 flex flex-col gap-2">
                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  <div className="flex items-center bg-slate-950/90 rounded-lg border border-slate-700 overflow-hidden">
                    <span className="pl-3 pr-1 text-[8px] font-bold text-slate-500 uppercase tracking-widest select-none">
                      Widok
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveView('graph')}
                      className={cn(
                        'px-3 py-1 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                        activeView === 'graph' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      )}
                    >
                      <Network className="w-3.5 h-3.5" /> Graf
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveView('map')}
                      className={cn(
                        'px-3 py-1 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                        activeView === 'map' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                      )}
                    >
                      <MapIcon className="w-3.5 h-3.5" /> Mapa
                    </button>
                  </div>
                  {/* Zakres grafu — karta jednego świadka albo cały materiał sprawy. */}
                  {activeView === 'graph' && (
                    <div className="flex items-center bg-slate-950/90 rounded-lg border border-slate-700 overflow-hidden">
                      <span className="pl-3 pr-1 text-[8px] font-bold text-slate-500 uppercase tracking-widest select-none">
                        Zakres
                      </span>
                      <button
                        type="button"
                        onClick={() => setGraphScope('suspect')}
                        className={cn(
                          'px-3 py-1 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                          graphScope === 'suspect' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                        )}
                      >
                        <User className="w-3.5 h-3.5" /> Karta świadka
                      </button>
                      <button
                        type="button"
                        onClick={() => setGraphScope('all')}
                        className={cn(
                          'px-3 py-1 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5',
                          graphScope === 'all' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
                        )}
                      >
                        <UsersIcon className="w-3.5 h-3.5" /> Wszyscy
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-h-0 w-full relative bg-slate-900/40 rounded-xl overflow-hidden border border-slate-800">
                  {activeView === 'graph' ? (() => {
                    // Tryb „Wszyscy" pokazuje cały materiał naraz — bez niego jedyne, czego
                    // NIE dało się zobaczyć, to powiązania MIĘDZY świadkami, czyli dokładnie to,
                    // na czym opiera się werdykt.
                    const allScope = graphScope === 'all';
                    const visibleNodes = allScope
                      ? nodes
                      : nodes.filter(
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
                    if (!allScope && visibleNodeIds.has(activeSuspectTab)) {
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
                      if (allScope) return undefined;
                      const s = caseData.suspects.find((s) => s.id === activeSuspectTab);
                      return s ? lastName(s.fullName) : undefined;
                    })();
                    return (
                      <TestimonyGraphCytoscape
                        nodes={visibleNodes}
                        links={visibleLinks}
                        focusedNodeId={focusedNodeId}
                        focusSeq={focusSeq}
                        scope={graphScope}
                        caseData={caseData}
                        activeSuspectName={activeSuspectName}
                        onNodeHover={setHoveredGraphNodeId}
                      />
                    );
                  })() : (
                    <CaseMap
                      caseData={caseData}
                      citedTargets={evidenceTargets(messages)}
                      locationMentions={locationMentions}
                      onMarkerHover={setHoveredMapMarker}
                    />
                  )}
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
                          ? suspectActiveTab(s.color)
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
                              // Fokus grafu istniał w kodzie, ale jego setter nigdy nie był
                              // wołany, więc funkcja była nieosiągalna. Tu ją wpinamy.
                              onActivate={() => {
                                setActiveView('graph');
                                setFocusedNodeId(citedEv.id);
                              }}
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
                                    const quoted = part.slice(1, -1);
                                    // Czyje to słowa — cytat z zeznań innej osoby pod zakładką
                                    // przesłuchiwanego bez podpisu czytał się jak JEGO wypowiedź.
                                    const sourceId = messages.find(
                                      (x) => x.sender === 'suspect' && quoteAppearsInText(quoted, x.text)
                                    )?.suspectId;
                                    const source = caseData.suspects.find((s) => s.id === sourceId);
                                    return (
                                      <blockquote
                                        key={i}
                                        className="border-l-2 border-amber-500/50 bg-amber-500/10 px-2 py-1 my-1 text-amber-100 italic block"
                                      >
                                        {source && (
                                          <span className="block not-italic text-[9px] font-mono uppercase tracking-widest text-amber-400/80 mb-0.5">
                                            {source.id === m.suspectId ? 'Z zeznań tej osoby' : `Z zeznań: ${source.fullName}`}
                                          </span>
                                        )}
                                        {quoted}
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

                {/* Stanowisko wobec osoby z TEJ zakładki — wyliczone z jej własnego materiału.
                    Wcześniej pod zakładką ostatnio przesłuchiwanej osoby wisiała jedna uniwersalna
                    formułka o akcie oskarżenia, także pod osobą z żelaznym alibi, a pozostałe
                    zakładki nie mówiły nic. */}
                {currentPhase === 'werdykt' &&
                  (() => {
                    if (isGeneratingReasoning) {
                      return (
                        <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-3 text-left flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
                          <p className="text-[11px] text-slate-300">Prokurator analizuje materiał dowodowy…</p>
                        </div>
                      );
                    }
                    const a = assessments.find((x) => x.suspectId === activeSuspectTab);
                    if (!a) return null;
                    const style = STANDING_STYLES[a.standing];
                    return (
                      <div className={cn('rounded-lg border p-3 text-left', style.card)}>
                        <p className={cn('text-[9px] font-bold uppercase tracking-widest mb-1', style.text)}>
                          Stanowisko prokuratora — {style.label}
                        </p>
                        <p className="text-[11px] leading-snug text-slate-200">
                          {closingStatement(a, caseData, verdictReasoning)}
                        </p>
                      </div>
                    );
                  })()}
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
              suspectNames={suspectNames}
              refutations={timelineRefutations}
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
                  {verdictReasoning?.charge ?? ''}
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
                  // Te same sekcje co w pełnym raporcie — jedno źródło treści, bez surowych
                  // identyfikatorów, z kłamstwami każdej osoby i z przyznaniem się na górze.
                  <VerdictSections reasoning={verdictReasoning} caseData={caseData} />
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
                {isDebug && getSessionUsage().calls > 0 && (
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
                      {verdictReasoning && verdictReasoning.accusedId === null
                        ? 'Sprawa nierozstrzygnięta'
                        : 'Akt oskarżenia'}{' '}
                      • {caseData.caseCode}
                    </p>
                    <h2 className="text-2xl font-bold text-white font-display tracking-tight">
                      {verdictReasoning?.accusedName || 'Raport końcowy'}
                      {/* Kwalifikacja prawna pochodzi z werdyktu. Wcześniej był tu zaszyty
                          art. 148 §1 KK, więc KAŻDA sprawa — także taka, w której prokurator
                          nikogo nie oskarżył — drukowała w nagłówku zarzut zabójstwa. */}
                      {verdictReasoning?.charge && (
                        <span className="text-rose-300 text-base font-mono"> — {verdictReasoning.charge}</span>
                      )}
                    </h2>
                  </div>
                </div>
                {/* Statystyki sesji */}
                <div className="text-right text-[10px] font-mono uppercase tracking-widest text-slate-400 space-y-1">
                  <div>
                    <span className="text-cyan-400 font-bold text-lg">{questionCount}</span>{' '}
                    {pluralize(questionCount, 'pytanie', 'pytania', 'pytań')}
                  </div>
                  <div>
                    {/* Licznik z MIANOWNIKIEM. Sama liczba przedstawionych dowodów wygląda
                        identycznie w sprawie o czterech i o czternastu dowodach, więc ciche
                        zgubienie dziesięciu było dla użytkownika niewykrywalne. */}
                    <span className={cn('font-bold', coverage.skipped.length > 0 ? 'text-amber-400' : 'text-rose-400')}>
                      {coverage.confronted.length}/{coverage.planned.length}
                    </span>{' '}
                    {pluralize(coverage.planned.length, 'dowód', 'dowody', 'dowodów')} •{' '}
                    <span className="text-rose-400 font-bold">{incriminatingNodes.length}</span>{' '}
                    {pluralize(incriminatingNodes.length, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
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
                  {/* Każda karta jest funkcją materiału dotyczącego TEJ osoby, a nie jednego
                      globalnego `accusedId`. Wcześniej przy wyniku nierozstrzygniętym (poprawnym!)
                      wszystkie karty drukowały identyczne „Sprawa nierozstrzygnięta", choćby
                      o jednej osobie ustalono trzy sprzeczności, a drugiej nie zdążono przesłuchać. */}
                  <div className="space-y-3">
                    {assessments.map((a) => {
                      const s = caseData.suspects.find((x) => x.id === a.suspectId);
                      if (!s) return null;
                      const style = STANDING_STYLES[a.standing];
                      return (
                        <div key={a.suspectId} className={cn('rounded-xl border p-4', style.card)}>
                          <div className="flex items-center gap-3 mb-2">
                            <div className={cn('w-2.5 h-2.5 rounded-full', suspectDotBg(s.color))} />
                            <p className="text-base font-bold text-slate-100">{s.fullName}</p>
                            <span className={cn('text-[10px] font-bold uppercase tracking-widest', suspectTextColor(s.color))}>
                              {s.id}
                            </span>
                            <span
                              className={cn(
                                'ml-auto text-[10px] font-bold uppercase tracking-widest px-2 py-1 rounded border border-current/40',
                                style.text
                              )}
                            >
                              {style.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mb-3">{s.role}</p>

                          <p className={cn('text-[11px] leading-snug mb-3', style.text)}>{a.summary}</p>

                          <div className="grid grid-cols-3 gap-2 text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-3">
                            <span>
                              <span className="text-slate-300 font-bold">{a.questionsAsked}</span>{' '}
                              {pluralize(a.questionsAsked, 'pytanie', 'pytania', 'pytań')}
                            </span>
                            <span>
                              <span className="text-slate-300 font-bold">{a.answersGiven}</span>{' '}
                              {pluralize(a.answersGiven, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')}
                            </span>
                            <span>
                              <span className={cn('font-bold', a.contradictionCount > 0 ? 'text-rose-400' : 'text-slate-300')}>
                                {a.contradictionCount}
                              </span>{' '}
                              {pluralize(a.contradictionCount, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
                            </span>
                          </div>

                          {/* Różnica pytań i odpowiedzi ma powód — ostatnie pytanie padło przed
                              zamknięciem przesłuchania. Bez tego zdania licznik „9 / 8" wygląda na błąd. */}
                          {a.questionsAsked > a.answersGiven && (
                            <p className="text-[10px] text-slate-500 leading-snug mb-3">
                              Ostatnie pytanie pozostało bez odpowiedzi — przesłuchanie zamknięto wcześniej.
                            </p>
                          )}

                          {/* Kłamstwa i odpowiedzi wymijające KAŻDEJ osoby, także z zerem — ten sam
                              wzorzec zaprzeczenia u osoby oczyszczonej nie może znikać z raportu. */}
                          <p className="text-[9px] font-mono uppercase tracking-widest text-slate-500 mb-3">
                            Kłamstwa:{' '}
                            <span className={cn('font-bold', a.liesAgainst.length > 0 ? 'text-rose-400' : 'text-slate-300')}>
                              {a.liesAgainst.length}
                            </span>{' '}
                            (istotne dla zarzutu: {a.chargeLies}) • Odpowiedzi wymijające:{' '}
                            <span className={cn('font-bold', a.evasiveAnswers > 0 ? 'text-amber-400' : 'text-slate-300')}>
                              {a.evasiveAnswers}
                            </span>
                          </p>

                          {a.confrontedEvidence.length > 0 && (
                            <p className="text-[10px] text-slate-400 leading-snug">
                              Przedstawione dowody: {a.confrontedEvidence.map((e) => e.label).join(', ')}
                            </p>
                          )}
                          {/* Dowód, który tej osoby dotyczy, a nigdy jej nie przedstawiono, jest
                              luką w przesłuchaniu — przemilczenie go byłoby ukryciem braku. */}
                          {a.unconfrontedEvidence.length > 0 && (
                            <p className="text-[10px] text-amber-400/80 leading-snug mt-1">
                              Nieprzedstawione: {a.unconfrontedEvidence.map((e) => e.label).join(', ')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Prawy panel — lista dowodów konfrontacji */}
                <div className="col-span-6 flex flex-col min-h-0">
                  <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
                    {/* Uzasadnienie, kwalifikacja, motyw, przyznania, fakty i kłamstwa każdej
                        osoby — te same sekcje co w oknie werdyktu (jedno źródło treści). */}
                    {verdictReasoning && <VerdictSections reasoning={verdictReasoning} caseData={caseData} />}

                    {/* Status materiału dowodowego — z jawną listą tego, co przepadło. */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-amber-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <FileText className="w-4 h-4" /> Dowody Konfrontacji
                        <span className="ml-auto font-mono text-[10px] text-slate-400 normal-case tracking-normal">
                          przedstawiono {coverage.confronted.length} z {coverage.planned.length}
                        </span>
                      </h3>
                      {coverage.planned.length === 0 && (
                        <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
                          <p className="text-slate-500 text-[10px] font-mono uppercase">
                            Sprawa nie zawiera dowodów do konfrontacji
                          </p>
                        </div>
                      )}
                      {coverage.planned.map((evId) => {
                        const ev = caseData.keyEvidence.find((e) => e.id === evId);
                        if (!ev) return null;
                        const used = coverage.confronted.includes(evId);
                        return (
                          <div
                            key={evId}
                            className={cn(
                              'rounded-lg p-3 border transition-all',
                              used ? 'border-rose-500/40 bg-rose-500/5' : 'border-amber-500/30 bg-amber-500/5'
                            )}
                          >
                            <div className="flex items-center gap-2 mb-1">
                              <span
                                className={cn(
                                  'text-[9px] font-bold uppercase tracking-widest font-mono',
                                  used ? 'text-rose-400' : 'text-amber-400'
                                )}
                              >
                                {used ? '✓ Przedstawiony' : '○ Nieprzedstawiony'}
                              </span>
                              {ev.time && (
                                <span className="text-[9px] font-mono text-slate-500 ml-auto">{ev.time}</span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-200 font-bold leading-snug">{ev.label}</p>
                          </div>
                        );
                      })}
                      {coverage.sceneEvidence.length > 0 && (
                        <p className="text-[9px] font-mono text-slate-600 uppercase tracking-widest pt-1">
                          Dowody nieprzeznaczone do konfrontacji (miejsce znalezienia ciała):{' '}
                          {coverage.sceneEvidence.length}
                        </p>
                      )}
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-rose-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <AlertCircle className="w-4 h-4" /> Wykryte Sprzeczności
                      </h3>
                      <div className="space-y-3">
                        {/* Pokazujemy KAŻDĄ ustaloną sprzeczność, nie tylko dotyczącą oskarżonego.
                            Poprzedni filtr zawężał listę do `accusedId`, więc przy wyniku
                            nierozstrzygniętym (accusedId === null) raport twierdził „brak
                            sprzeczności", mając ich w danych kilka. */}
                        {incriminatingNodes.length === 0 ? (
                          <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
                            <p className="text-slate-500 text-[10px] font-mono uppercase">
                              Brak wykrytych sprzeczności
                            </p>
                          </div>
                        ) : (
                          incriminatingNodes.map((n) => (
                            <div key={n.id} className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl">
                              <p className="text-rose-400 font-bold uppercase text-[11px] mb-1">{n.label}</p>
                              <p className="text-slate-400 text-xs">
                                {(n.outcomeBy?.length ? n.outcomeBy : n.suspects).length > 0
                                  ? `Sprzeczność w zeznaniach: ${(n.outcomeBy?.length ? n.outcomeBy : n.suspects).map(suspectName).join(', ')}`
                                  : 'Nie przypisano do konkretnej osoby.'}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Zdania zamykające — deterministyczne, odmienione według płci ze sprawy. */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-slate-400 uppercase tracking-[0.2em] flex items-center gap-2">
                        <User className="w-4 h-4" /> Wnioski wobec przesłuchiwanych
                      </h3>
                      {assessments.map((a) => (
                        <p key={a.suspectId} className="text-[11px] text-slate-300 leading-snug">
                          {closingStatement(a, caseData, verdictReasoning)}
                        </p>
                      ))}
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <Clock className="w-4 h-4" /> Chronologia zdarzeń
                      </h3>
                      <div className="space-y-2 border-l border-slate-800 ml-2">
                        {chronology.length === 0 ? (
                          <p className="pl-4 text-[10px] text-slate-500 italic">
                            Świadkowie nie podali jeszcze żadnych godzin — chronologia jest pusta.
                          </p>
                        ) : (
                          chronology.map((row) => (
                            <div
                              key={row.id}
                              className="flex gap-4 items-start pl-4 py-2 hover:bg-slate-800/30 border-b border-slate-800/30"
                            >
                              <span className="text-[10px] font-mono text-cyan-500 shrink-0 w-24">{row.time}</span>
                              <div className="text-[11px] leading-tight">
                                <p>
                                  <span
                                    className={cn(
                                      row.refutation?.kind === 'refuted'
                                        ? 'text-slate-500 line-through decoration-rose-500/70'
                                        : 'text-slate-300'
                                    )}
                                  >
                                    {row.label}
                                  </span>
                                  {/* Źródło wpisu: akta (godzina dowodu) albo czyje to zeznanie. */}
                                  {row.source === 'evidence' ? (
                                    <span className="text-slate-500"> — akta sprawy</span>
                                  ) : (
                                    row.who.length > 0 && (
                                      <span className="text-slate-500"> — zeznanie: {row.who.map(suspectName).join(', ')}</span>
                                    )
                                  )}
                                </p>
                                {row.refutation && (
                                  <p
                                    className={cn(
                                      'text-[10px] mt-0.5',
                                      row.refutation.kind === 'refuted' ? 'text-rose-400' : 'text-amber-400'
                                    )}
                                  >
                                    ⚠ {row.refutation.kind === 'refuted' ? 'Twierdzenie obalone' : 'Twierdzenie sporne'} —{' '}
                                    {row.refutation.reason}
                                  </p>
                                )}
                                {row.selfTimesDiffer && (
                                  <p className="text-[10px] mt-0.5 text-amber-400">
                                    ⚠ Ta sama osoba podała różne godziny tego pobytu.
                                  </p>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-6 bg-slate-950/80 border-t border-slate-800 flex justify-end gap-3 shrink-0">
                {isDebug && getSessionUsage().calls > 0 && (
                  <p className="mr-auto self-center text-[10px] font-mono text-slate-600 uppercase tracking-widest">
                    Diagnostyka: {getSessionUsage().promptTokens.toLocaleString('pl-PL')} wej. /{' '}
                    {getSessionUsage().completionTokens.toLocaleString('pl-PL')} wyj. tok • {getSessionUsage().calls} wywołań
                  </p>
                )}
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
