import type { Fact } from './lib/facts';
import type { Findings } from './lib/findings';

export type SuspectId = 'S1' | 'S2' | 'S3' | 'S4';

/**
 * Wydźwięk faktu dla osoby, której dotyczy. Niezależny od `TestimonyNode.status` — potwierdzone alibi jest
 * jednocześnie `confirmed` i `exculpatory`.
 */
export type NodePolarity = 'incriminating' | 'exculpatory' | 'neutral';

/**
 * Rola dowodu. `scene` to miejsce i okoliczności znalezienia ciała — kontekst, a nie materiał do konfrontacji.
 * Brak pola oznacza `exhibit`. Ustawia autor w formularzu.
 */
export type EvidenceKind = 'exhibit' | 'scene';

/** Na czym skupia się pytanie prokuratora. */
export type FocusKind =
  | 'evidence'
  | 'cross_witness'
  | 'missing_fact'
  | 'motive'
  | 'vague_detail'
  | 'evasive'
  /** Osoba przyznała się do elementu czynu, ale nie była pytana o przebieg zdarzenia. */
  | 'admission_gap'
  /** Sprzeczność odsłonięta przez ostatnią odpowiedź — prokurator zostaje przy tej osobie. */
  | 'contradiction';

/** Miejsce wspomniane przez świadka (kolory markerów i cytaty na mapie). */
export interface LocationMention {
  name: string;
  suspectId: string;
  quote: string;
}

export interface Message {
  id: string;
  sender: 'prosecutor' | 'suspect';
  text: string;
  timestamp: Date;
  suspectId: string;
  isContradiction?: boolean;
  citedEvidenceId?: string;
  contradictionNote?: string;
  /** Napomnienie prokuratora — nie liczy się do limitów fazy. */
  isAdmonition?: boolean;
  /** Indeks w `verificationQuestions`. */
  verificationIdx?: number;
  /** Wątek podjęty przez to pytanie. */
  focusKind?: FocusKind;
  focusRef?: string;
  /** Faza, w której padło pytanie. Limit fazy doprecyzowania liczy tylko jej pytania. */
  phase?: InterrogationPhase;
  /** Odpowiedź wymijająca: pytanie żądało konkretu, odpowiedź go nie ma. Powód do dopytania, nigdy podstawa zarzutu. */
  isEvasive?: boolean;
  /** Odpowiedź miała konkrety, ale nie wyodrębniono z niej żadnego faktu. */
  factsMissing?: boolean;
}

/**
 * Zakres przyznania: `act` — sam czyn, `element` — jego element (zacieranie śladów, zabranie rzeczy, obecność
 * na miejscu).
 */
export type AdmissionScope = 'act' | 'element';

export interface AdmissionFinding {
  /** Dosłowny cytat, sprawdzony w odpowiedzi. */
  quote: string;
  scope: AdmissionScope;
  /** Fraza nominalna do węzła grafu. */
  label: string;
  relatedNodeId?: string;
}

/** Rodzaj powodu: konflikt z ofiarą albo powód samego czynu. Chęć ukrycia czynu nie jest motywem. */
export type MotiveKind = 'conflict' | 'reason';

/** Okoliczności czynu w słowach osoby, która się przyznała. */
export interface ActCircumstance {
  quote: string;
  kind: 'sudden_emotion' | 'no_intent' | 'planned';
}

/** Osoba przyznaje fakt, któremu wcześniej zaprzeczała. */
export interface RetractionFinding {
  quote: string;
  earlierClaim?: string;
}

export interface ParseResult {
  extractedEntities: LLMResponse['extractedEntities'];
  /** Najwyżej jedno przyznanie każdego zakresu: najpierw czyn, potem element. */
  admissions?: AdmissionFinding[];
  /** Powody konfliktu z ofiarą albo czynu w słowach osoby (najwyżej dwa z odpowiedzi). */
  motives?: Array<{ quote: string; kind?: MotiveKind }>;
  /** Okoliczności czynu (wzburzenie, brak zamiaru, plan) w słowach osoby. */
  circumstances?: ActCircumstance[];
  retraction?: RetractionFinding;
  extractedLocations?: string[];
  detectedContradiction: string | null;
  /** Czy rozbieżność obciąża świadka, czy go oczyszcza. */
  contradictionPolarity?: NodePolarity;
  /** Odpowiedź wymijająca na pytanie o konkret. */
  evasive?: boolean;
  /** Fakty atomowe z odpowiedzi, sprawdzone kodem. */
  claims?: Fact[];
  /** Odpowiedź miała konkrety, a nie wyodrębniono z niej faktu (także po ponowieniu). */
  factsMissing?: boolean;
}

export interface InsultCheckResult {
  /** `refusal` — odmowa składania wyjaśnień; prawo przesłuchiwanego, a nie powód do napomnienia. */
  category: 'serious' | 'insult' | 'gibberish' | 'irrelevant' | 'refusal';
  reason: string;
}

/** Rozbieżność między dwoma świadkami. */
export interface CrossWitnessContradiction {
  id: string;
  topic: string;
  /** Wspólny przedmiot sporu — osoba, miejsce albo zdarzenie, o którym mówią obaj świadkowie. */
  subject?: string;
  /** `time` — godzina faktu, gdy cytat jej nie zawiera. */
  statementA: { suspectId: SuspectId; text: string; time?: string };
  statementB: { suspectId: SuspectId; text: string; time?: string };
  severity: 'high' | 'medium' | 'low';
  reasoning: string;
  /** Wszystkie fakty tej rozbieżności po scaleniu powtórzeń. */
  factIds?: string[];
  /** Pozostałe wypowiedzi tej rozbieżności. */
  more?: Array<{ suspectId: SuspectId; text: string }>;
}

/** Rozumowanie prokuratora w werdykcie. `accusedId === null` oznacza, że materiał nie wskazał sprawcy. */
export interface VerdictReasoning {
  /** Podstawa wskazania — zdania z ustaleń silnika. */
  justificationBasis?: string[];
  /** Ocena prokuratora — tekst modelu, tylko gdy w całości ma pokrycie w materiale. */
  justificationAssessment?: string;
  charge: string;
  /** Dlaczego ten przepis — okoliczności z przesłuchania (zamiar, plan albo nagłe wzburzenie). */
  chargeRationale?: string;
  /** Przyznania do czynu z dosłownym cytatem. */
  admissions?: Array<{ suspectId: SuspectId; statement: string; scope?: AdmissionScope; label?: string }>;
  /** Fakty z przyznania potwierdzone niezależnym dowodem. */
  corroborations?: Array<{ suspectId: SuspectId; evidenceId: string; said: string; basis: string }>;
  accusedId: SuspectId | null;
  accusedName: string;
  /** Uzasadnienie w kilku zdaniach, z konkretnymi dowodami i sprzecznościami. */
  justification: string;
  /** Motyw ustalony z materiału; `null`, gdy przesłuchanie go nie ujawniło. */
  motive: string | null;
  /** Skąd motyw: `own_words` — osoba sama podała powód, `inferred` — wniosek z materiału. */
  motiveSource?: 'own_words' | 'inferred';
  establishedFacts: Array<{
    fact: string;
    sourceEvidenceIds: string[];
  }>;
  detectedLies: Array<{
    /** Czyje kłamstwo; gdy brak, ustalane z `evidenceId`. */
    suspectId?: SuspectId;
    statement: string;
    evidenceContradicting: string;
    /** Dowód obalający; pusty, gdy osoba sama odwołała twierdzenie. */
    evidenceId: string;
    /** Skąd ustalenie: `engine` — reguła silnika, `model` — wskazanie analizy sprawdzone przez silnik. */
    source?: 'engine' | 'model';
    /** `charge` — kłamstwo o czynie, alibi albo obecności; `side` — o sprawach ubocznych. */
    relevance?: 'charge' | 'side';
  }>;
  crossWitnessSupport: Array<{
    fact: string;
    confirmedBy: SuspectId[];
    /** Czyją wersję potwierdzono. */
    about?: SuspectId;
  }>;
  /** Ocena każdej przesłuchiwanej osoby osobno. */
  perSuspect: Array<{
    suspectId: SuspectId;
    standing: 'accused' | 'cleared' | 'unresolved';
    summary: string;
  }>;
  logicalChain: string[];
  legalBasis: string[];
  /**
   * Wątpliwość co do kwalifikacji (np. nagłe wzburzenie). Silnik nie wybiera przepisu, ale oznacza werdykt do
   * przeglądu.
   */
  chargeReview?: string;
  /** Skąd wskazanie: analiza modelu, reguła przyznania (jedyna osoba przyznała się do czynu) albo awaria. */
  decisionSource?: 'model' | 'admission_rule' | 'technical';
  /** Czy analiza modelu powstała. Awaria i wynik „materiał niejednoznaczny” to dwa różne stany. */
  analysisFailed?: boolean;
  /** Rodzaj awarii: przekroczony czas, zły format odpowiedzi albo inny błąd. */
  analysisFailure?: 'timeout' | 'format' | 'error';
  /** Czy fakty z akt były dostępne. Przy `unavailable` raport nie zawiera kłamstw opartych na dowodach. */
  relationAnalysis?: 'ok' | 'unavailable';
}

export interface TestimonyNode {
  id: string;
  label: string;
  type: 'event' | 'person' | 'location' | 'evidence';
  suspects: string[];
  status: 'confirmed' | 'contradiction' | 'unverified';
  /** Godzina zdarzenia (węzeł z encji czasowej). */
  time?: string;
  /** Czy fakt obciąża osobę, czy ją oczyszcza. Domyślnie `neutral`. */
  polarity?: NodePolarity;
  /** Przyznanie mówiącego do czynu — osobna rola w grafie. */
  admission?: boolean;
  /** Dosłowny cytat (przy przyznaniu). */
  quote?: string;
  /** Kto wszedł w sprzeczność z faktem albo go potwierdził. Licznik sprzeczności osoby liczy po tym polu. */
  outcomeBy?: string[];
  /** Kto to zeznał. */
  saidBy?: string[];
  /** Zakres przyznania (przy węźle przyznania). */
  admissionScope?: AdmissionScope;
  /** Osoby, których wcześniejszą wersję ten fakt obalił — także w sprawie ubocznej. */
  refutesClaimOf?: string[];
  /**
   * Waga węzła: `high` — przyznanie, kłamstwo o czyn, potwierdzone alibi; `normal` — inne ustalenie; `low` —
   * fakt bez ustalenia.
   */
  weight?: 'high' | 'normal' | 'low';
  /** Fakty, z których powstał węzeł (do powiązania z osią czasu). */
  factIds?: string[];
}

export interface TestimonyLink {
  source: string;
  target: string;
  type: 'relates' | 'contradicts' | 'supports';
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
  /** Płeć wybrana przez autora. Migracja poprawia ją tylko wtedy, gdy nikt jej nie potwierdził. */
  genderConfirmed?: boolean;
  publicProfile: string;
  /** Scenariusz testowy (opcjonalny) — czyta go tylko Suspect.ts w trybie Auto. Prokurator i werdykt go nie widzą. */
  scenarioTruthful?: boolean;
  scenarioNotes?: string;
}

export type InterrogationPhase =
  | 'pouczenie'
  | 'swobodna_wypowiedz'
  | 'pytania_szczegolowe'
  | 'konfrontacja'
  /** Domykanie otwartych wątków przed werdyktem: nieskonfrontowane dowody i niepodjęte sprzeczności. */
  | 'doprecyzowanie'
  | 'werdykt';

/** Przedział czasu na osi (np. „byłem w barze od 19:30 do 23:30”). */
export interface TimelineRange {
  id: string;
  startTime: string;
  endTime: string;
  label: string;
  color: 'amber' | 'cyan' | 'rose' | 'slate' | 'violet' | 'emerald';
  description?: string;
  suspectId?: SuspectId;
  /** Kto zeznał ten przedział. Ten sam fakt od kilku osób to jeden pasek. */
  witnesses?: SuspectId[];
  /** Godziny podane przez każdego świadka. */
  variants?: Array<{ suspectId: SuspectId; startTime: string; endTime: string }>;
  /** Inne opisy tego samego czasu przez tę samą osobę — to jeden pasek. */
  aliases?: string[];
  /** Ta sama osoba podała różne godziny tego samego pobytu (> TIME_DISCREPANCY_MIN). */
  selfTimesDiffer?: boolean;
  /** Fakty, z których powstało pasmo. */
  factIds?: string[];
  /** Początek albo koniec pobytu nie padł — pasmo sięga granicy osi i jest rysowane jako otwarte. */
  openStart?: boolean;
  openEnd?: boolean;
}

export interface LLMResponse {
  nextQuestion: string;
  targetSuspectId: SuspectId;
  extractedEntities: Array<{
    label: string;
    type: 'event' | 'person' | 'location' | 'evidence';
    time?: string;
    suspectIds: string[];
    /** Kogo wydarzenie dotyczy (do kolorów osi). */
    subjectSuspectIds?: string[];
    isContradiction: boolean;
    relatedNodeId?: string;
    /** Wydźwięk faktu dla podmiotu. */
    polarity?: NodePolarity;
  }>;
  /** Przyznania z odpowiedzi, na którą reaguje ta tura. */
  admissions?: AdmissionFinding[];
  motives?: Array<{ quote: string; kind?: MotiveKind }>;
  circumstances?: ActCircumstance[];
  retraction?: RetractionFinding;
  extractedLocations?: string[];
  detectedContradiction: string | null;
  contradictionPolarity?: NodePolarity;
  /** Odpowiedź, na którą reaguje ta tura, była wymijająca. */
  evasiveAnswer?: boolean;
  /** Fakty z odpowiedzi, na którą reaguje ta tura. */
  claims?: Fact[];
  /** Z odpowiedzi z konkretami nie wyodrębniono faktu. */
  factsMissing?: boolean;
  /** Ustalenia silnika z tej odpowiedzi. */
  turnFindings?: Findings;
  verdict: string | null;
  currentPhase: InterrogationPhase;
  citedEvidenceId?: string;
  isAdmonition?: boolean;
  verificationIdx?: number;
  focusKind?: FocusKind;
  focusRef?: string;
}

export interface FactSpec {
  key: string;
  label: string;
  keywords: string[];
  questionFragment: string;
}

/** Miejsce ze współrzędnymi. */
export interface GeoLocation {
  lat: number;
  lng: number;
  address: string;
}

/** Ustawienia osi czasu sprawy. */
export interface TimelineConfig {
  startHour: number;
  endHour: number;
  displayDate: string;
  crimeWindow?: { start: string; end: string };
}

/** Ustawienia mapy sprawy. */
export interface MapConfig {
  center: { lat: number; lng: number };
  zoom: number;
}

export interface CaseData {
  /** Stały identyfikator — klucz zapisu i listy w Reakcie. Nadawany przy zakładaniu sprawy i nigdy nie zmieniany. */
  id: string;
  caseTitle: string;
  /** Widoczna sygnatura sprawy — edytowalna, nie służy jako klucz. */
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
    /** Rola dowodu; brak pola === 'exhibit'. Tylko `scene` jest wyłączony z konfrontacji i ma czerwoną pinezkę. */
    kind?: EvidenceKind;
    /** Adres wpisany przez autora — może być bez współrzędnych. */
    address?: string;
    /** Współrzędne dowodu — tylko po udanym geokodowaniu. */
    location?: GeoLocation;
    confrontation?: {
      targetSuspectId: SuspectId;
      text: string;
      expectedFacts?: FactSpec[];
      deepeningTemplates?: string[];
      availableTopics?: string[];
    };
  }>;
  szczegolowePerSuspect: Partial<Record<SuspectId, { text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>>;
  confrontationSequence: string[];
  verificationQuestions: Array<{ targetSuspectId: SuspectId; text: string; expectedFacts: FactSpec[]; deepeningTemplates?: string[]; availableTopics?: string[] }>;
  /** Pole historyczne, nieużywane. Werdykt powstaje tylko z analizy przesłuchania (VerdictReasoner). */
  verdictTemplate: string;
  /** Ustawienia osi czasu (startHour/endHour). */
  timelineConfig: TimelineConfig;
  /** Ustawienia mapy (środek i zoom). */
  mapConfig?: MapConfig;
  /** Znane miejsca sprawy — Parser dopasowuje do nich nazwy z wypowiedzi. */
  knownLocations?: Record<string, GeoLocation>;
  /** Chronologia sprawy (opcjonalna) do sekcji „kontekst historyczny”. */
  historicalTimeline?: Array<{ date: string; event: string }>;
}
