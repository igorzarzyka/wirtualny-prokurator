
export interface Message {
  id: string;
  sender: 'prosecutor' | 'suspect';
  text: string;
  timestamp: Date;
  suspectId: string;
  isContradiction?: boolean;
  citedEvidenceId?: string;
  contradictionNote?: string;
  /** v34: admonition (np. po insult/gibberish) — nie zalicza się do liczników fazy. */
  isAdmonition?: boolean;
  /** v36: index w `verificationQuestions[]` jeśli to weryfikacja. Używane przez state machine
   *  do deterministicznego trackingu które weryfikacje już zostały zadane. */
  verificationIdx?: number;
}

export interface ParseResult {
  extractedEntities: LLMResponse['extractedEntities'];
  detectedContradiction: string | null;
}

export interface InsultCheckResult {
  category: 'serious' | 'insult' | 'gibberish' | 'irrelevant';
  reason: string;
}

/** v39: krzyżowa sprzeczność między dwoma świadkami — wynik CrossWitnessAnalyzer. */
export interface CrossWitnessContradiction {
  id: string;
  topic: string;
  statementA: { suspectId: 'S1' | 'S2' | 'S3'; text: string };
  statementB: { suspectId: 'S1' | 'S2' | 'S3'; text: string };
  severity: 'high' | 'medium' | 'low';
  reasoning: string;
}

/** v39: strukturalny ślad rozumowania prokuratora w werdykcie. */
export interface VerdictReasoning {
  charge: string;
  accusedId: 'S1' | 'S2' | 'S3';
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
    confirmedBy: ('S1' | 'S2' | 'S3')[];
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
  id: 'S1' | 'S2' | 'S3';
  fullName: string;
  role: string;
  color: string;
  gender: 'M' | 'F';
  truthful: boolean;
  publicProfile: string;
  privateNotes: string;
}

export type InterrogationPhase =
  | 'pouczenie'
  | 'swobodna_wypowiedz'
  | 'pytania_szczegolowe'
  | 'konfrontacja'
  | 'werdykt';

export interface LLMResponse {
  nextQuestion: string;
  targetSuspectId: 'S1' | 'S2' | 'S3';
  extractedEntities: Array<{
    label: string;
    type: 'event' | 'person' | 'location' | 'evidence';
    time?: string;
    suspectIds: string[];
    /** v35: kogo wydarzenie DOTYCZY merytorycznie (podmiot) — używane do kolorowania osi czasu.
     *  Różne od `suspectIds` które oznaczają kto MÓWIŁ. Fallback: jeśli pominięte, używamy suspectIds. */
    subjectSuspectIds?: string[];
    isContradiction: boolean;
    relatedNodeId?: string;
  }>;
  detectedContradiction: string | null;
  verdict: string | null;
  currentPhase: InterrogationPhase;
  citedEvidenceId?: string;
  /** v34: tura była admonition (świadek dostał napomnienie, nie advance fazy). */
  isAdmonition?: boolean;
  /** v36: index weryfikacji żeby tracker wiedział że ten vq został zadany. */
  verificationIdx?: number;
}

/**
 * v32: FactSpec — atomic fact that a scripted template expects to gather from the witness.
 * Used by Prosecutor agent to deterministically determine which facts are already known
 * (so it asks about UNKNOWN facts and skips KNOWN ones).
 */
export interface FactSpec {
  /** Stable identifier for logs / debugging — e.g., "godz_wyjścia". */
  key: string;
  /** Human-readable label — what this fact represents. Shown to LLM in prompt. */
  label: string;
  /** Keywords / substrings that, if found in target's prior statements, mean fact is answered. */
  keywords: string[];
  /** What the prosecutor should ask if this fact is missing. Direct question fragment. */
  questionFragment: string;
}

export interface CaseData {
  caseTitle: string;
  caseCode: string;
  synopsis: string;
  crimeDate: string;
  suspects: CharacterBrief[];
  keyEvidence: Array<{
    id: string;
    label: string;
    type: TestimonyNode['type'];
    description: string;
    time?: string;
    suspectIds: string[];
    confrontation?: {
      targetSuspectId: 'S1' | 'S2' | 'S3';
      text: string;
      expectedFacts?: FactSpec[];
      /** v33: pool deepeningów per evidence — gdy wszystkie expectedFacts są known, LLM losowo wybiera jedną. */
      deepeningTemplates?: string[];
      /** v35: lista NIEPORUSZONYCH tematów do podjęcia. Sonnet 4 dostaje to jako "available topics"
       *  i wybiera nieużyty (po sprawdzeniu poprzednich pytań do targetu). */
      availableTopics?: string[];
    };
  }>;
  initialLinks: Array<{
    source: string;
    target: string;
    type: TestimonyLink['type'];
  }>;

  // v18 scripted prosecutor: hand-crafted prompts per phase
  // v32: each szczegolowe template carries its expected facts for deterministic coverage analysis
  szczegolowePerSuspect: Record<'S1' | 'S2' | 'S3', { text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>;
  confrontationSequence: string[]; // ordered evidence IDs to cycle through

  // v21: verification questions to truthful witnesses interleaved between S3 confrontations
  // v32: each verification question carries expected facts; v33: + deepeningTemplates; v35: + availableTopics
  verificationQuestions: Array<{ targetSuspectId: 'S1' | 'S2'; text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>;

  verdictTemplate: string;
}
