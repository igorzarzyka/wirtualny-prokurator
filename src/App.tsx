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
import { generateVerdictReasoning, normalizeVerdictReasoning } from './agents/VerdictReasoner';
import { generateSuspectAnswer } from './agents/Suspect';
import { Message, LLMResponse, InterrogationPhase, VerdictReasoning, CaseData, SuspectId, LocationMention, AdmissionScope, ActCircumstance, MotiveKind } from './types';
import { VerdictSections } from './components/report/VerdictSections';
import { evidenceTargets } from './lib/mapMarkers';
import { graphFromFacts } from './lib/graphFromFacts';

// Typ mieszka w types.ts (potrzebują go czyste biblioteki); re-eksport dla starszych importów.
export type { LocationMention };

// Odczyt i zapis biblioteki spraw mieszkają w `lib/caseStorage` (uszkodzony wpis, przepełniona pamięć
// i niedostępny localStorage obsłużone tam).
import { loadCustomCases, persistCustomCases } from './lib/caseStorage';
import { computeEvidenceCoverage } from './lib/evidenceCoverage';
import { assessSuspects, caseContradictions, closingStatement, contradictionTally, Standing } from './lib/suspectAssessment';
import { countLabel, pluralize } from './lib/plural';
import { verdictHeadline } from './lib/verdictHeadline';
import { cn } from './lib/cn';

/** Mapowanie 5 kolorów podejrzanych na klasy Tailwind — używane w tab barze, profilu i raporcie. */
const SUSPECT_COLOR_MAPS: {
  dotBg: Record<string, string>;
  textStrong: Record<string, string>;
  accent: Record<string, string>;
  activeTab: Record<string, string>;
} = {
  // Aktywna zakładka w kolorze TEJ osoby.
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

import { isSimilarLabel, quoteAppearsInText, sameQuote } from './lib/textLabels';
import { quoteSpeaker, splitQuotes } from './lib/quoteParts';
import { suspectColor, rangeWitnesses, timeToMinutes } from './lib/timelineMerge';
import { mergeConfirmedMoments, refutationOf, timelineFromFacts, type Refutation } from './lib/timelineFromFacts';
import { evidenceForPerson, isKeyNode, keyTimeline } from './lib/keyInfo';
import { admissionsForVerdict } from './lib/findings';
import { sentenceContaining, quoteAround } from './lib/timelineExtraction';
import { CHARGE_UNSETTLED, namesLegalArticle } from './lib/chargeText';
import { contradictionLabel } from './lib/contradictionLabel';
import { ensureEvidenceFacts } from './agents/EvidenceFacts';
import { recomputeFindings, sessionClaims, sessionEvidence, sessionFindings } from './agents/sessionFacts';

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
  // Przyznania się zarejestrowane w tej sesji (z cytatem potwierdzonym przez Parser) — trafiają do
  // werdyktu wprost, żeby nie zależały od tego, czy model sam je wyłowi z długiego transkryptu.
  const admissionsRef = useRef<Array<{ suspectId: string; quote: string; scope?: AdmissionScope }>>([]);
  // Powody podane przez same osoby i odwołane przez nie wersje — do werdyktu wprost, deterministycznie.
  const motivesRef = useRef<Array<{ suspectId: string; quote: string; kind?: MotiveKind }>>([]);
  /** Okoliczności czynu opisane przez osoby (kategoria od Parsera) — materiał do kwalifikacji. */
  const circumstancesRef = useRef<Array<ActCircumstance & { suspectId: string }>>([]);
  const retractionsRef = useRef<
    // Istotność („istotne dla zarzutu") NIE jest tu liczona: ustala ją reguła w silniku werdyktu
    // z kryteriów czynu. Dwa miejsca liczące to samo rozjeżdżają się przy pierwszej zmianie.
    Array<{ suspectId: string; quote: string; earlierClaim?: string; evidenceId?: string }>
  >([]);
  const [focusedNodeId, setFocusedNodeIdRaw] = useState<string | null>(null);
  // Licznik żądań fokusu: bez niego ponowny klik w TEN SAM dowód nie zmieniłby propa, więc
  // efekt w grafie by się nie odpalił i kliknięcie wyglądałoby na zignorowane.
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
  // dowolnie zmienić i powielić — przy kluczowaniu nim edycja kodu wbudowanej sprawy gubiłaby
  // kopię, a dwie sprawy o tym samym kodzie zlewałyby się w jedną.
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
  // Godziny z akt: kropka dowodu pojawia się, gdy prokurator go okaże. Zeznania trafiają na oś
  // wyłącznie przez fakty (`timelineFromFacts`) — nie przez wyłuskiwanie godzin z tekstu.
  const [evidenceTimelineEvents, setEvidenceTimelineEvents] = useState<TimelineEvent[]>([]);

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>([]);
  const cancelRef = useRef(false);
  const sessionRunningRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSpeaker, setCurrentSpeaker] = useState<'prosecutor' | 'suspect' | null>(null);
  const [profileExpanded, setProfileExpanded] = useState(false);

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
    // Wszystko LIVE: sesja startuje z pustymi panelami. Graf i oś czasu są rzutem faktów sesji,
    // a markery mapy i kropki dowodów pojawiają się w reakcji na wypowiedzi i okazanie dowodów.
    setEvidenceTimelineEvents([]);
  };

  /** Natychmiastowe wzmianki o miejscach sprawy (nazwy z danych sprawy, bez modelu) — mapa reaguje
   *  od razu. Godziny i pobyty trafiają na oś czasu wyłącznie przez fakty Parsera. */
  const applySuspectAnswerImmediate = (answerText: string, suspectId: string) => {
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

  /** Nanosi odpowiedź pipeline'u na rozmowę, mapę i materiał do werdyktu. Zwraca id następnej
   *  przesłuchiwanej osoby. Graf i oś czasu NIE są tu budowane — to rzut faktów sesji (useMemo). */
  const applyProsecutorResponse = (
    response: LLMResponse,
    lastSuspectId: string | null,
    lastAnswer: { suspectId: string; text: string } | null
  ) => {
    setCurrentPhase(response.currentPhase);

    // Przyznania się i powody z tej odpowiedzi — do werdyktu wprost, z cytatem potwierdzonym przez
    // Parser. Ta sama wypowiedź w wersji uciętej i pełnej to jeden wpis (zostaje pełniejsza).
    if (lastSuspectId) {
      const speaker = lastSuspectId;
      for (const adm of response.admissions ?? []) {
        // Przyznanie to FAKT odpowiedzi: twierdzący, o sobie, z polaryzacją ustaloną dla każdego
        // członu osobno. Wypowiedź złożona („zabrałem laptopa, ale go nie uderzyłem") daje dwa fakty,
        // a przyznaniem jest tylko pierwszy — zakres niesie fakt, nie słowa cytatu.
        const scope = adm.scope;
        // Deduplikacja WYŁĄCZNIE w obrębie tego samego zakresu: przyznanie do elementu i przyznanie do czynu to dwa
        // różne ustalenia, a dłuższy cytat nie może pochłonąć krótszego i zabrać mu zakresu.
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
        const same = circumstancesRef.current.findIndex((c) => c.suspectId === speaker && sameQuote(c.quote, circumstance.quote));
        if (same < 0) circumstancesRef.current.push({ ...circumstance, suspectId: speaker });
        // Ten sam cytat raz jako emocja, raz jako brak zamiaru — brak zamiaru decyduje o kwalifikacji.
        else if (circumstance.kind === 'no_intent') circumstancesRef.current[same] = { ...circumstance, suspectId: speaker };
      }
    }

    // Jawne „skłamałem" — akt mowy; do werdyktu jako materiał odwołanej wersji.
    if (response.retraction && lastSuspectId) {
      const speaker = lastSuspectId;
      const quote = response.retraction.quote;
      if (!retractionsRef.current.some((r) => r.suspectId === speaker && sameQuote(r.quote, quote))) {
        retractionsRef.current.push({ suspectId: speaker, quote });
      }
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

    // Wiadomość prokuratora → rozmowa.
    // contradictionNote pojawia się TYLKO gdy prokurator został przy tym samym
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
    if ((response.evasiveAnswer || response.factsMissing) && lastSuspectId) {
      for (let i = base.length - 1; i >= 0; i--) {
        if (base[i].sender === 'suspect' && base[i].suspectId === lastSuspectId) {
          base = base.map((m, j) =>
            j === i
              ? { ...m, ...(response.evasiveAnswer ? { isEvasive: true } : {}), ...(response.factsMissing ? { factsMissing: true } : {}) }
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

    // Niezależnie od fazy: każdy dowód okazany przez prokuratora trafia i do grafu, i na oś czasu.
    // Węzeł grafu dla dowodu powstał już na początku tej funkcji (przed encjami) —
    // tu zostaje tylko kropka na osi czasu.
    if (response.citedEvidenceId) {
      const cited = caseData.keyEvidence.find((e) => e.id === response.citedEvidenceId);
      if (cited) {
        // Jeśli dowód ma przypisaną godzinę, dorzucamy kropkę na oś czasu.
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
                    // Kogo dowód dotyczy i komu go okazano — na karcie tej osoby kropka nie jest przygaszona.
                    people: Array.from(new Set([...(cited.suspectIds ?? []), targetId])),
                    // Godzina z akt, nie twierdzenie świadka — chronologia podpisuje ją jako „akta".
                    source: 'evidence',
                  },
                ]
          );
        }
      }
    }

    // Werdykt ustawia runSession — po komunikacie zamykającym i dopiero po analizie materiału.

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
    // nie jest wybrane — bez tego sprawdzenia przesłuchanie mogłoby ruszyć na CUDZEJ sprawie
    // i wyglądać całkowicie poprawnie: pytania, dowody i werdykt dotyczyłyby innego zdarzenia
    // niż to, które użytkownik miał na ekranie.
    if (!selectedCase) {
      setErrorMsg('Nie wybrano sprawy. Wróć do listy i wskaż sprawę do przesłuchania.');
      return;
    }
    sessionRunningRef.current = true;
    cancelRef.current = false;
    setIsPlaying(true);
    // Fakty z akt są potrzebne od pierwszej odpowiedzi — ustalamy je w tle od razu (albo czytamy
    // z pamięci, gdy ta sama sprawa była już przesłuchiwana).
    void ensureEvidenceFacts(caseData);

    let lastAnswer: { suspectId: string; text: string } | null = null;
    let lastSuspectId: string | null = null;
    let questionIdx = 0; // numer pytania w sesji — rośnie po każdym pytaniu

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
              // Kłamstwa, rozbieżności i potwierdzenia to USTALENIA silnika faktów, liczone od nowa
              // z całej sesji. Gdy fakty z akt nie powstały na starcie (sieć), próbujemy jeszcze raz —
              // a gdy i to zawiedzie, raport mówi wprost, że relacji dowód–zeznanie nie ustalono.
              const evidence = await ensureEvidenceFacts(caseData);
              const findings = recomputeFindings(caseData, evidence);
              reasoning = await generateVerdictReasoning(messagesRef.current, findings.crossWitness, caseData, {
                // Przyznania do raportu — wyłącznie ustalenia silnika (scalone, po wszystkich regułach).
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
              // Awaria PRZED normalizacją nie może zostawić pustego werdyktu. Bez tego karty osób
              // wróciłyby do stanowisk wyprowadzonych z materiału — z „brakiem materiału obciążającego"
              // wynikającym wyłącznie z tego, że analizy nie było — i nic by tego nie sygnalizowało.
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
              // Nagłówek werdyktu jest WYŁĄCZNIE funkcją analizy przesłuchania — także w sprawach wbudowanych, które
              // mają w danych werdykt napisany z góry. Awaria analizy też dostaje uczciwy komunikat, a nie
              // placeholder.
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
            answerText = 'Odmawiam odpowiedzi na to pytanie.';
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

        // Wzmianki o miejscach sprawy — mapa reaguje od razu, bez czekania na Parser.
        applySuspectAnswerImmediate(answerText, targetId);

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

  // Oś czasu z faktów sesji: pasma to pobyty (ta sama osoba + to samo miejsce + nakładający się czas),
  // kropki to chwile. Liczona od nowa po każdej odpowiedzi — bez stanu scalanego przyrostowo.
  const factTimeline = useMemo(
    () => timelineFromFacts(sessionClaims(), caseData, sessionEvidence().registry, { findings: sessionFindings(), evidenceFacts: sessionEvidence().facts }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, caseData, verdictReasoning]
  );
  const timelineRanges = factTimeline.ranges;
  // Graf zeznań — ten sam rzut faktów i ustaleń silnika co oś czasu, karty osób i raport.
  const { nodes, links } = useMemo(
    () =>
      graphFromFacts({
        caseData,
        claims: sessionClaims(),
        findings: sessionFindings(),
        registry: sessionEvidence().registry,
        messages,
      }),
    // Ustalenia są przeliczane po każdej odpowiedzi i przy werdykcie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, caseData, verdictReasoning]
  );
  // Chwila z zeznania potwierdzona dowodem o tej samej porze to jedna kropka dowodu (z dopisanym
  // zeznaniem), a nie dwie kropki tego samego.
  const visibleTimelineEvents = useMemo(
    () => mergeConfirmedMoments(factTimeline.events, evidenceTimelineEvents, sessionFindings()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [factTimeline, evidenceTimelineEvents, verdictReasoning]
  );

  /** Rozbieżności między świadkami — ustalenia silnika faktów: fakty dwóch osób o tym samym
   *  podmiocie, które się wykluczają. Liczone po każdej odpowiedzi, więc odświeżane z protokołem. */
  const crossWitnessAll = useMemo(
    () => getCrossWitnessCache(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages]
  );

  // Oś pokazuje WYŁĄCZNIE najważniejsze wpisy (z ustaleniem, z okna zgonu, z akt) — tak jak graf.
  // Pełna lista faktów jest w protokole — na osi tylko by ją zaśmiecała.
  const timelineView = useMemo(
    () => keyTimeline(timelineRanges, visibleTimelineEvents, sessionFindings(), caseData),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timelineRanges, visibleTimelineEvents, verdictReasoning, caseData]
  );

  // Twierdzenia świadków na osi czasu zestawione z tym, co ustalono o ich wiarygodności —
  // chronologia nie może stawiać obalonego alibi obok faktu bez żadnego oznaczenia.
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

  // Wpisy osi istotne dla zarzutu: fakty kłamstwa o czyn, przyznania i potwierdzonego alibi oraz
  // dowody, które je ustalają. Reszta osi wycofuje się w tło.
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
    // (sessionRunningRef) zostałby "true" na stałe i kolejny start sesji po cichu nic by nie zrobił.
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
    admissionsRef.current = [];
    motivesRef.current = [];
    circumstancesRef.current = [];
    retractionsRef.current = [];
    setCurrentPhase('pouczenie');
    setVerdict(null);
    setErrorMsg(null);
    setFocusedNodeId(null);
    // Karta pierwszego przesłuchiwanego, a nie zaszyte "S1": sprawa może zaczynać się od
    // dowolnego identyfikatora, a wtedy obie zakładki wskazywałyby nieistniejącą osobę.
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

  // Rozliczenie materiału dowodowego i ocena każdej osoby osobno. Oba liczniki mają mianownik
  // i oba są funkcją transkryptu, a nie jednego globalnego `accusedId` — dzięki temu raport
  // mówi prawdę również wtedy, gdy prokurator nikogo nie wskazał.
  const coverage = useMemo(() => computeEvidenceCoverage(caseData, messages), [caseData, messages]);
  // Liczba pytań z tego samego źródła co karty osób — napomnienie i komunikat zamykający nie są pytaniami.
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
  // Sprzeczności sprawy — lista ustaleń silnika (kłamstwa wobec dowodów, zmiany i niespójności
  // wersji, rozbieżności między świadkami). Sekcja „Wykryte sprzeczności" pokazuje te wpisy
  // z treścią, karty i nagłówek liczą z nich, a graf koloruje fakty z tych samych ustaleń.
  const contradictionList = useMemo(
    () => caseContradictions(sessionFindings(), caseData),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, caseData, verdictReasoning]
  );
  // Nagłówek = suma kart: każda karta liczy wpisy, których stroną jest ta osoba.
  const tally = useMemo(
    () => contradictionTally(contradictionList, caseData.suspects.map((s) => s.id)),
    [contradictionList, caseData]
  );

  const STANDING_STYLES: Record<Standing, { card: string; text: string; label: string }> = {
    accused: { card: 'border-rose-500/50 bg-rose-500/10', text: 'text-rose-400', label: '⚖ Zarzut' },
    cleared: { card: 'border-emerald-500/30 bg-emerald-500/5', text: 'text-emerald-400', label: '✓ Brak podstaw do zarzutu' },
    unresolved: { card: 'border-amber-500/30 bg-amber-500/5', text: 'text-amber-400', label: '? Materiał niejednoznaczny' },
    not_interrogated: { card: 'border-slate-700 bg-slate-800/20', text: 'text-slate-400', label: '– Brak zeznań' },
    // Awaria analizy ma WŁASNY badge — nie może wyglądać jak uczciwy wynik „materiał niejednoznaczny".
    not_assessed: { card: 'border-indigo-500/40 bg-indigo-500/5', text: 'text-indigo-300', label: '⚙ Analiza niedostępna' },
  };

  /** Nazwisko zamiast surowego id („S2") w treści raportu — id jest kluczem, nie nazwą osoby. */
  const suspectName = (id: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
  const suspectNames = useMemo(
    () => Object.fromEntries(caseData.suspects.map((s) => [s.id as string, s.fullName])),
    [caseData]
  );

  /** Statystyka tokenów to informacja dla autora aplikacji, nie dla użytkownika — widoczna wyłącznie z parametrem
   *  `?debug=1` w adresie. */
  const isDebug = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).has('debug');
    } catch {
      return false;
    }
  }, []);

  /** Chronologia zdarzeń sprawy z osi czasu — posortowana po godzinie sprawy, z obsługą północy. */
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
        time: `${r.openStart ? '…' : r.startTime}–${r.openEnd ? '…' : r.endTime}`,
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

            {/* Wybór spraw — lista przewija się we własnym obszarze: przy wielu sprawach wypychała
                podgląd i pasek z przyciskiem startu poza ekran (karta nie ma przewijania). */}
            <div className="p-4 border-b border-slate-800 min-h-0 flex flex-col">
              <div className="flex items-center gap-2 mb-3 shrink-0">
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
              <div className="grid grid-cols-2 gap-3 min-h-0 max-h-[46vh] overflow-y-auto custom-scrollbar pr-1">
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
                          {countLabel(c.suspects.length, 'osoba do przesłuchania', 'osoby do przesłuchania', 'osób do przesłuchania')}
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
                        Osoby do przesłuchania ({selectedCase.suspects.length})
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
              // Bez tej listy edytor mógłby zaproponować kod już zajęty — dwie sprawy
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

  // ─── GŁÓWNY WIDOK PRZESŁUCHANIA ─────────────────────────────────────────────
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
          {/* Tryb diagnostyczny (?debug=1): zapis faktów, rejestru miejsc, ustaleń i protokołu do pliku —
              pozwala sprawdzić, z jakich faktów silnik wyprowadził sprzeczność albo czemu dowód został
              „bez rozstrzygnięcia", zamiast zgadywać ze zrzutów ekranu. */}
          {isDebug && (
            <button
              onClick={() => {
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
              }}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded border border-slate-600 text-[10px] font-bold uppercase tracking-widest transition-all"
              title="Zapisz fakty, ustalenia i protokół do pliku (diagnostyka)"
            >
              Eksport faktów
            </button>
          )}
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
          {/* Góra: graf i czat */}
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
                    // „Tylko najważniejsze" (domyślnie) — ta sama reguła co na osi czasu (`keyInfo`):
                    // osoby, węzły z ustaleniem, a na karcie osoby także fakty z okna zgonu. Przy
                    // kilkudziesięciu faktach graf był gwiazdą z nieczytelnymi podpisami.
                    // Graf pokazuje WYŁĄCZNIE najważniejsze fakty — widok wszystkich faktów był nieczytelny i nic
                    // nie wnosił ponad oś czasu i protokół.
                    const essential = (n: (typeof nodes)[number]) => isKeyNode(n, caseData, !allScope);
                    // Na karcie osoby kolor dowodu mówi o TEJ osobie: dowód, który obala kłamstwo kogoś innego,
                    // nie jest tu czerwony (billing obalający wersję jednej osoby nie świeci na karcie drugiej).
                    const forCard = (n: (typeof nodes)[number]) => (allScope ? n : evidenceForPerson(n, activeSuspectTab));
                    const pool = (
                      allScope
                        ? nodes
                        : nodes.filter((n) => n.id === 'victim' || n.id === activeSuspectTab || n.suspects.includes(activeSuspectTab))
                    ).map(forCard);
                    const visibleNodes = pool.filter((n) => n.id === 'victim' || n.id === activeSuspectTab || essential(n));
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
                      const textParts = isProsecutor ? splitQuotes(m.text) : null;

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
                              // Kliknięcie cytowanego dowodu przełącza na graf i ustawia na nim fokus.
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
                              ? textParts.map((part, i, all) => {
                                  // Tekst tuż za cytatem w ramce: godzina w nawiasie i końcowa interpunkcja
                                  // należą do cytatu — inaczej kropka lądowałaby sama w nowej linii.
                                  const tail = (k: number) =>
                                    all[k] && !all[k].quoted ? /^\s*(?:\([^)]*\))?[.,;:!?]*/.exec(all[k].text)?.[0] ?? '' : '';
                                  const prevBlock =
                                    i > 0 &&
                                    all[i - 1].quoted &&
                                    messages.some((x) => x.sender === 'suspect' && quoteAppearsInText(all[i - 1].text, x.text)) &&
                                    !caseData.keyEvidence.some(
                                      (e) => quoteAppearsInText(all[i - 1].text, e.label ?? '') || quoteAppearsInText(all[i - 1].text, e.description ?? '')
                                    );
                                  if (part.quoted) {
                                    const quoted = part.text;
                                    // Nazwa albo treść dowodu z akt to NIE zeznanie — ramka „Z zeznań tej
                                    // osoby" przy „Wydruk z kasy kawiarni" mówiła nieprawdę o źródle.
                                    const fromEvidence = caseData.keyEvidence.some(
                                      (e) => quoteAppearsInText(quoted, e.label ?? '') || quoteAppearsInText(quoted, e.description ?? '')
                                    );
                                    if (fromEvidence) {
                                      return (
                                        <span key={i} className="text-rose-200 font-semibold">
                                          „{quoted}"
                                        </span>
                                      );
                                    }
                                    // Czyje to słowa — cytat z zeznań innej osoby pod zakładką
                                    // przesłuchiwanego bez podpisu czytałby się jak JEGO wypowiedź. Źródło
                                    // tylko z wypowiedzi sprzed pytania, dosłowne wystąpienie przed podobnym.
                                    const sourceId = quoteSpeaker(quoted, messages.slice(0, messages.indexOf(m)), m.suspectId);
                                    const source = caseData.suspects.find((s) => s.id === sourceId);
                                    // Cytat spoza zeznań (np. nazwa dowodu) zostaje w tekście — ramka
                                    // „z zeznań" przysługuje wyłącznie słowom, które naprawdę padły.
                                    if (!source) return <span key={i}>„{quoted}"</span>;
                                    return (
                                      <blockquote
                                        key={i}
                                        className="border-l-2 border-amber-500/50 bg-amber-500/10 px-2 py-1 my-1 text-amber-100 italic block"
                                      >
                                        {source && (
                                          <span className="block not-italic select-none text-[9px] font-mono uppercase tracking-widest text-amber-400/80 mb-0.5">
                                            {source.id === m.suspectId ? 'Z zeznań tej osoby' : `Z zeznań: ${source.fullName}`}
                                          </span>
                                        )}
                                        {quoted}
                                        {tail(i + 1).trim() && <span className="not-italic text-amber-200/80">{tail(i + 1)}</span>}
                                      </blockquote>
                                    );
                                  }
                                  const rest = prevBlock ? part.text.slice(tail(i).length) : part.text;
                                  return rest ? <span key={i}>{rest}</span> : null;
                                })
                              : m.text}
                          </div>
                          {/* Stan odpowiedzi widoczny przy niej samej: wymijająca (pytanie żądało
                              konkretu) albo bez wyodrębnionych faktów — wtedy nic z niej nie trafiło
                              do grafu ani osi czasu, i użytkownik ma to widzieć, a nie się domyślać. */}
                          {!isProsecutor && (m.isEvasive || m.factsMissing) && (
                            <div className="flex flex-wrap justify-end gap-1.5 px-1">
                              {m.isEvasive && (
                                <span className="text-[8px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-400 bg-amber-500/10">
                                  Odpowiedź wymijająca
                                </span>
                              )}
                              {m.factsMissing && (
                                <span
                                  className="text-[8px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded border border-slate-600 text-slate-400 bg-slate-800/60"
                                  title="Odpowiedź zawierała konkrety, ale nie udało się z niej wyodrębnić faktów — nie ma jej w grafie ani na osi czasu."
                                >
                                  Nie wyodrębniono faktów
                                </span>
                              )}
                            </div>
                          )}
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

                {/* Stanowisko wobec osoby z TEJ zakładki — wyliczone z jej własnego materiału. */}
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

          {/* Dół: oś czasu na całą szerokość */}
          <footer className="h-60 shrink-0 border-t border-slate-800 bg-slate-900/30 px-6 py-3">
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
              {/* SEKCJA 1: nagłówek zarzutu */}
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
                      {/* Kwalifikacja prawna pochodzi z werdyktu — sprawa bez oskarżenia nie ma zarzutu w nagłówku. */}
                      {verdictReasoning?.charge && (
                        <span className="text-rose-300 text-base font-mono">
                          {/* Komunikat stanu nie może udawać nazwy przepisu w zdaniu. */}
                          {namesLegalArticle(verdictReasoning.charge)
                            ? ` — ${verdictReasoning.charge}`
                            : ` — ${CHARGE_UNSETTLED}`}
                        </span>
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
                    <span className="text-rose-400 font-bold">{tally.total}</span>{' '}
                    {pluralize(tally.total, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
                    {tally.crossTotal > 0 && (
                      <>
                        {' '}• <span className="text-amber-400 font-bold">{tally.crossTotal}</span>{' '}
                        {pluralize(tally.crossTotal, 'rozbieżność', 'rozbieżności', 'rozbieżności')} między świadkami
                      </>
                    )}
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
                    <User className="w-4 h-4" /> Przesłuchani — status
                  </h3>
                  {/* Każda karta jest funkcją materiału dotyczącego TEJ osoby, a nie jednego globalnego
                      `accusedId`. */}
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
                              <span className={cn('font-bold', (tally.perSuspect[a.suspectId] ?? 0) > 0 ? 'text-rose-400' : 'text-slate-300')}>
                                {tally.perSuspect[a.suspectId] ?? 0}
                              </span>{' '}
                              {pluralize(tally.perSuspect[a.suspectId] ?? 0, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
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
                            Kłamstwa wobec dowodów:{' '}
                            <span className={cn('font-bold', (a.evidenceLies ?? 0) > 0 ? 'text-rose-400' : 'text-slate-300')}>
                              {a.evidenceLies ?? a.liesAgainst.length}
                            </span>{' '}
                            (istotne dla zarzutu: {a.chargeLies}) • Odpowiedzi wymijające:{' '}
                            <span className={cn('font-bold', a.evasiveAnswers > 0 ? 'text-amber-400' : 'text-slate-300')}>
                              {a.evasiveAnswers}
                            </span>
                          </p>

                          {/* Sprzeczność rozpisana tak samo jak kłamstwo: co osoba powiedziała
                              i co temu przeczy. Sama liczba nie pozwalała sprawdzić zasadności wpisu. */}
                          {a.contradictions.length > 0 && (
                            <div className="mb-3 space-y-1">
                              <p className="text-[9px] font-mono uppercase tracking-widest text-rose-400/80">
                                Sprzeczności w zeznaniach
                              </p>
                              {a.contradictions.map((c, i) => (
                                <p key={i} className="text-[10px] text-slate-400 leading-snug">
                                  <span className="text-slate-300 font-bold">{c.label}</span>
                                  {c.said && <span className="italic"> — „{c.said}"</span>}
                                  {c.basis && <span> {c.basis}</span>}
                                  {(c.more ?? []).length > 0 && (
                                    <span className="text-slate-500"> Także: {(c.more ?? []).map((q) => `„${q}"`).join(', ')}.</span>
                                  )}
                                </p>
                              ))}
                            </div>
                          )}

                          {/* NA CZYM polega rozbieżność. Status „materiał niejednoznaczny" bywa
                              wynikiem samych rozbieżności z innymi świadkami — i bez tej listy był
                              nieweryfikowalny: karta podawała ich liczbę, nigdy treść. Dane niesie
                              ocena osoby (`crossWitnessConflicts`), brakowało ich tylko na ekranie. */}
                          {a.crossWitnessConflicts.length > 0 && (
                            <div className="mb-3 space-y-1">
                              <p className="text-[9px] font-mono uppercase tracking-widest text-amber-500/80">
                                Rozbieżności z innymi świadkami
                              </p>
                              {a.crossWitnessConflicts.map((c) => {
                                const mine = c.statementA.suspectId === a.suspectId ? c.statementA : c.statementB;
                                const other = c.statementA.suspectId === a.suspectId ? c.statementB : c.statementA;
                                return (
                                  <p key={c.id} className="text-[10px] text-slate-400 leading-snug">
                                    {/* Etykieta nazywa sporną kwestię. Nazwisko osoby, która nie
                                        zeznawała, sugerowało trzecie, nieistniejące źródło. */}
                                    <span className="text-slate-300 font-bold">{contradictionLabel(c, caseData)}</span> —{' '}
                                    {suspectName(mine.suspectId)}: „{mine.text}"; {suspectName(other.suspectId)}: „
                                    {other.text}".
                                  </p>
                                );
                              })}
                            </div>
                          )}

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
                        {contradictionList.length === 0 ? (
                          <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
                            <p className="text-slate-500 text-[10px] font-mono uppercase">
                              Brak wykrytych sprzeczności
                            </p>
                          </div>
                        ) : (
                          contradictionList.map((c) => (
                            <div key={c.id} className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl">
                              <p className="text-rose-400 font-bold uppercase text-[11px] mb-1">
                                {c.label} — {c.suspectIds.map(suspectName).join(', ')}
                              </p>
                              <p className="text-slate-300 text-xs italic">{c.said}</p>
                              <p className="text-slate-400 text-xs">{c.basis}</p>
                              {(c.more ?? []).length > 0 && (
                                <p className="text-slate-500 text-xs">Także: {(c.more ?? []).map((q) => `„${q}"`).join(', ')}</p>
                              )}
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
                                    {row.who.length > 1
                                      ? '⚠ Świadkowie podają różne godziny tego pobytu.'
                                      : '⚠ Ta sama osoba podała różne godziny tego pobytu.'}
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
