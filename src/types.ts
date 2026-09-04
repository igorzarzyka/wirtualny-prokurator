export type SuspectId = 'S1' | 'S2' | 'S3' | 'S4';

export interface Message {
  id: string;
  sender: 'prosecutor' | 'suspect';
  text: string;
  timestamp: Date;
  suspectId: string;
  isContradiction?: boolean;
  citedEvidenceId?: string;
  contradictionNote?: string;
  /** Napomnienie prokuratora — nie zalicza się do liczników fazy. */
  isAdmonition?: boolean;
  /** Indeks pytania weryfikacyjnego w tablicy verificationQuestions. */
  verificationIdx?: number;
}

export interface ParseResult {
  extractedEntities: LLMResponse['extractedEntities'];
  extractedTimeRanges?: TimelineRange[];
  extractedLocations?: string[];
  detectedContradiction: string | null;
}

export interface InsultCheckResult {
  category: 'serious' | 'insult' | 'gibberish' | 'irrelevant';
  reason: string;
}

/** Krzyżowa sprzeczność między dwoma świadkami. */
export interface CrossWitnessContradiction {
  id: string;
  topic: string;
  statementA: { suspectId: SuspectId; text: string };
  statementB: { suspectId: SuspectId; text: string };
  severity: 'high' | 'medium' | 'low';
  reasoning: string;
}

/** Strukturalny ślad rozumowania prokuratora w werdykcie.
 *  accusedId === null oznacza, że materiał dowodowy nie wskazał jednoznacznie sprawcy —
 *  to poprawny, uczciwy wynik, nie błąd (prokurator nie zna odpowiedzi z góry). */
export interface VerdictReasoning {
  charge: string;
  accusedId: SuspectId | null;
  accusedName: string;
  establishedFacts: Array<{
    fact: string;
    sourceEvidenceIds: string[];
  }>;
  detectedLies: Array<{
    statement: string;
    evidenceContradicting: string;
    evidenceId: string;
  }>;
  crossWitnessSupport: Array<{
    fact: string;
    confirmedBy: SuspectId[];
  }>;
  logicalChain: string[];
  legalBasis: string[];
}

export interface TestimonyNode {
  id: string;
  label: string;
  type: 'event' | 'person' | 'location' | 'evidence';
  suspects: string[];
  status: 'confirmed' | 'contradiction' | 'unverified';
  /** Godzina zdarzenia (gdy węzeł powstał z encji czasowej) — używana do znajdowania
   *  najbliższego czasowo węzła przy dowiązywaniu nowych faktów. */
  time?: string;
}

export interface TestimonyLink {
  source: string;
  target: string;
  type: 'relates' | 'contradicts' | 'supports';
}

export interface CaseEvent {
  id: string;
  time: string;
  description: string;
  suspectId: string;
  importance: 'low' | 'medium' | 'high';
  nodeId?: string;
}

export interface Suspect {
  id: string;
  name: string;
  status: 'interrogating' | 'waiting' | 'done';
}

export interface CharacterBrief {
  id: SuspectId;
  fullName: string;
  role: string;
  color: string;
  gender: 'M' | 'F';
  publicProfile: string;
  /** Scenariusz testowy AI (opcjonalny) — czyta go WYŁĄCZNIE Suspect.ts przy symulacji
   *  odpowiedzi w trybie automatycznym. Prokurator i werdykt tego NIGDY nie czytają —
   *  w prawdziwej sprawie te pola po prostu nie istnieją, bo nikt nie zna odpowiedzi z góry. */
  scenarioTruthful?: boolean;
  scenarioNotes?: string;
}

export type InterrogationPhase =
  | 'pouczenie'
  | 'swobodna_wypowiedz'
  | 'pytania_szczegolowe'
  | 'konfrontacja'
  | 'werdykt';

/** Przedział czasowy zaznaczany na osi czasu (np. "byłem w barze od 19:30 do 23:30"). */
export interface TimelineRange {
  id: string;
  startTime: string;
  endTime: string;
  label: string;
  color: 'amber' | 'cyan' | 'rose' | 'slate' | 'violet' | 'emerald';
  description?: string;
  suspectId?: SuspectId;
}

export interface LLMResponse {
  nextQuestion: string;
  targetSuspectId: SuspectId;
  extractedEntities: Array<{
    label: string;
    type: 'event' | 'person' | 'location' | 'evidence';
    time?: string;
    suspectIds: string[];
    /** Kogo wydarzenie DOTYCZY merytorycznie (podmiot). Używane do kolorowania osi czasu. */
    subjectSuspectIds?: string[];
    isContradiction: boolean;
    relatedNodeId?: string;
  }>;
  extractedTimeRanges?: TimelineRange[];
  extractedLocations?: string[];
  detectedContradiction: string | null;
  verdict: string | null;
  currentPhase: InterrogationPhase;
  citedEvidenceId?: string;
  isAdmonition?: boolean;
  verificationIdx?: number;
}

export interface FactSpec {
  key: string;
  label: string;
  keywords: string[];
  questionFragment: string;
}

/** Fizyczna lokalizacja z współrzędnymi geograficznymi. */
export interface GeoLocation {
  lat: number;
  lng: number;
  address: string;
}

/** Konfiguracja osi czasu per sprawa. */
export interface TimelineConfig {
  startHour: number;
  endHour: number;
  displayDate: string;
  crimeWindow?: { start: string; end: string };
}

/** Konfiguracja mapy per sprawa. */
export interface MapConfig {
  center: { lat: number; lng: number };
  zoom: number;
}

export interface CaseData {
  caseTitle: string;
  caseCode: string;
  synopsis: string;
  crimeDate: string;
  victim: {
    fullName: string;
    role: string;
    deathTime: string;
  };
  suspects: CharacterBrief[];
  keyEvidence: Array<{
    id: string;
    label: string;
    type: TestimonyNode['type'];
    description: string;
    time?: string;
    suspectIds: string[];
    /** Fizyczna lokalizacja dowodu — używana do markowania na mapie. */
    location?: GeoLocation;
    confrontation?: {
      targetSuspectId: SuspectId;
      text: string;
      expectedFacts?: FactSpec[];
      deepeningTemplates?: string[];
      availableTopics?: string[];
    };
  }>;
  initialLinks: Array<{
    source: string;
    target: string;
    type: TestimonyLink['type'];
  }>;
  szczegolowePerSuspect: Partial<Record<SuspectId, { text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>>;
  confrontationSequence: string[];
  verificationQuestions: Array<{ targetSuspectId: SuspectId; text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>;
  verdictTemplate: string;
  /** Konfiguracja osi czasu — startHour/endHour per sprawa. */
  timelineConfig: TimelineConfig;
  /** Konfiguracja mapy — środek mapy i domyślny zoom. */
  mapConfig?: MapConfig;
  /** Znane lokalizacje sprawy — Parser dopasowuje nazwy z wypowiedzi do współrzędnych. */
  knownLocations?: Record<string, GeoLocation>;
  /** Chronologia sprawy (opcjonalna) — kluczowe daty ze śledztwa dla sekcji "kontekst historyczny". */
  historicalTimeline?: Array<{ date: string; event: string }>;
}
