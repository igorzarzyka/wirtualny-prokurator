export type SuspectId = 'S1' | 'S2' | 'S3' | 'S4';

/** Wydźwięk faktu dla osoby, której dotyczy. Ortogonalny do `TestimonyNode.status`:
 *  potwierdzone alibi jest jednocześnie `confirmed` i `exculpatory`. */
export type NodePolarity = 'incriminating' | 'exculpatory' | 'neutral';

/** Rola dowodu w sprawie. `scene` = miejsce/okoliczności znalezienia ciała: kontekst sprawy,
 *  a NIE materiał do konfrontacji. Brak pola znaczy `exhibit`. Deklarowane przez autora
 *  w formularzu — nigdy zgadywane z treści etykiety. */
export type EvidenceKind = 'exhibit' | 'scene';

/** Na czym skupia się pytanie prokuratora. Deterministyczny tracker wątku — tak samo jak
 *  `citedEvidenceId`, nigdy przez dopasowywanie tekstu. */
export type FocusKind =
  | 'evidence'
  | 'cross_witness'
  | 'missing_fact'
  | 'motive'
  | 'vague_detail'
  | 'evasive'
  /** Osoba przyznała się do elementu pobocznego (zabranie rzeczy, zacieranie śladów), ale nikt
   *  nie zapytał jej o sam przebieg zdarzenia — bez tego pytania przepada i motyw, i materiał
   *  do kwalifikacji czynu. */
  | 'admission_gap';

/** Wspomnienie lokalizacji przez świadka — używane na mapie do kolorów markerów i cytatów w popupie. */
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
  /** Napomnienie prokuratora — nie zalicza się do liczników fazy. */
  isAdmonition?: boolean;
  /** Indeks pytania weryfikacyjnego w tablicy verificationQuestions. */
  verificationIdx?: number;
  /** Wątek, który to pytanie podjęło — pozwala nie pytać dwa razy o to samo. */
  focusKind?: FocusKind;
  focusRef?: string;
  /** Faza, w której padło to pytanie. Limit fazy doprecyzowania liczy WYŁĄCZNIE jej własne
   *  pytania. Wcześniej liczył każdą wiadomość z oznaczonym wątkiem, a takie oznaczenie mają
   *  też pytania szczegółowe i konfrontacje — limit był wyczerpany, zanim faza w ogóle ruszyła,
   *  więc w praktyce nigdy nie padło ani jedno pytanie doprecyzowujące. */
  phase?: InterrogationPhase;
  /** Odpowiedź świadka uznana za wymijającą: pytanie żądało konkretu, odpowiedź go nie ma.
   *  Słaby sygnał — powód do dopytania i kontekst werdyktu, nigdy podstawa zarzutu. */
  isEvasive?: boolean;
}

/** Zakres przyznania: `act` — sam czyn (atak na ofiarę), `element` — jego element poboczny
 *  (zacieranie śladów, zabranie rzeczy, obecność na miejscu). Przyznanie do czynu jest
 *  najmocniejszym materiałem sprawy i zawsze ma pierwszeństwo. */
export type AdmissionScope = 'act' | 'element';

export interface AdmissionFinding {
  /** Dosłowny cytat, sprawdzony w odpowiedzi. */
  quote: string;
  scope: AdmissionScope;
  /** Fraza nominalna do węzła grafu („Uderzenie ofiary statuetką"). */
  label: string;
  relatedNodeId?: string;
}

/** Osoba sama przyznaje fakt, któremu wcześniej zaprzeczała — jej wcześniejsza wersja była nieprawdziwa. */
export interface RetractionFinding {
  quote: string;
  earlierClaim?: string;
}

export interface ParseResult {
  extractedEntities: LLMResponse['extractedEntities'];
  /** Najwyżej jedno przyznanie każdego zakresu: najpierw czyn, potem element. */
  admissions?: AdmissionFinding[];
  /** Powód konfliktu z ofiarą albo czynu — w słowach samej osoby. */
  motive?: { quote: string };
  retraction?: RetractionFinding;
  extractedTimeRanges?: TimelineRange[];
  extractedLocations?: string[];
  detectedContradiction: string | null;
  /** Czy wykryta rozbieżność obciąża świadka, czy go oczyszcza. */
  contradictionPolarity?: NodePolarity;
  /** Odpowiedź wymijająca na pytanie o konkret (flaga modelu potwierdzona regułą w kodzie). */
  evasive?: boolean;
}

export interface InsultCheckResult {
  category: 'serious' | 'insult' | 'gibberish' | 'irrelevant';
  reason: string;
}

/** Krzyżowa sprzeczność między dwoma świadkami. */
export interface CrossWitnessContradiction {
  id: string;
  topic: string;
  /** Wspólny przedmiot sporu — jedna nazwana osoba, miejsce lub zdarzenie, o którym mówią OBAJ.
   *  Bez tego model zgłaszał jako „sprzeczność" dwie osoby robiące różne rzeczy w różnych
   *  miastach o tej samej godzinie; teraz filtr kodowy odrzuca wpis, gdy przedmiotu nie da się
   *  wskazać u obu świadków. */
  subject?: string;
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
  /** Dlaczego ten przepis — odwołanie do okoliczności z przesłuchania (zamiar/plan albo nagłe
   *  wzburzenie). Bez tego model kopiował z szablonu najcięższą kwalifikację. */
  chargeRationale?: string;
  /** Przyznania się do czynu, z dosłownym cytatem. Najmocniejszy materiał w sprawie — wcześniej
   *  ginął jako zwykła „encja z zeznań" między innymi wątkami. */
  admissions?: Array<{ suspectId: SuspectId; statement: string; scope?: AdmissionScope }>;
  accusedId: SuspectId | null;
  accusedName: string;
  /** Czytelne uzasadnienie prozą (3-6 zdań) przywołujące konkretne dowody i sprzeczności.
   *  Same etykiety i listy nie tłumaczą, DLACZEGO prokurator doszedł do takiego wniosku. */
  justification: string;
  /** Motyw ustalony z materiału; `null` gdy przesłuchanie go nie ujawniło.
   *  NIGDY dopisywany po to, żeby uzasadnić oskarżenie. */
  motive: string | null;
  /** Skąd motyw: `own_words` — wskazana osoba sama podała powód (cytat w protokole); `inferred` —
   *  wniosek z materiału. Raport nie może nazywać „ustalonym" motywu, którego nikt nie wypowiedział. */
  motiveSource?: 'own_words' | 'inferred';
  establishedFacts: Array<{
    fact: string;
    sourceEvidenceIds: string[];
  }>;
  detectedLies: Array<{
    /** Czyje kłamstwo — atrybucja od modelu; gdy jej brak, wyprowadzana z `evidenceId`. */
    suspectId?: SuspectId;
    statement: string;
    evidenceContradicting: string;
    /** Id dowodu obalającego; pusty, gdy osoba sama odwołała twierdzenie pod naciskiem. */
    evidenceId: string;
    /** `charge` — kłamstwo o czynie, alibi lub obecności; `side` — o sprawach ubocznych. */
    relevance?: 'charge' | 'side';
  }>;
  crossWitnessSupport: Array<{
    fact: string;
    confirmedBy: SuspectId[];
  }>;
  /** Ocena KAŻDEJ przesłuchiwanej osoby osobno. Bez tego karty podejrzanych w raporcie
   *  były funkcją jednego globalnego `accusedId` — przy wyniku nierozstrzygniętym wszystkie
   *  pokazywały identyczny tekst, niezależnie od tego, co ustalono o danej osobie. */
  perSuspect: Array<{
    suspectId: SuspectId;
    standing: 'accused' | 'cleared' | 'unresolved';
    summary: string;
  }>;
  logicalChain: string[];
  legalBasis: string[];
  /** Skąd wzięło się wskazanie: z analizy modelu, z twardej reguły przyznania się (model nikogo
   *  nie wskazał, a do czynu przyznała się dokładnie jedna osoba) albo z awarii technicznej. */
  decisionSource?: 'model' | 'admission_rule' | 'technical';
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
  /** Czy fakt obciąża osobę, której dotyczy, czy ją oczyszcza. Osobne pole od `status`,
   *  bo to dwie różne osie: alibi potwierdzone przez świadka jest `confirmed` ORAZ
   *  `exculpatory`. Domyślnie `neutral` — niepewność ma kosztować zero. */
  polarity?: NodePolarity;
  /** Przyznanie się mówiącego do czynu — osobna rola i kształt w grafie. */
  admission?: boolean;
  /** Dosłowny cytat (przy przyznaniu). */
  quote?: string;
  /** Kto wszedł w sprzeczność z tym faktem albo go potwierdził. Licznik sprzeczności osoby liczy
   *  po tym polu, a nie po `suspects` — dowód dotyczący dwóch osób, któremu przeczy jedna,
   *  nie może obciążać obu. */
  outcomeBy?: string[];
  /** Kto to zeznał. Węzeł o Ewie wypowiedziany przez Kamila stoi na karcie Ewy — bez podpisu
   *  wyglądał jak jej własne słowa. */
  saidBy?: string[];
  /** Zakres przyznania (przy węźle przyznania): czyn albo jego element. */
  admissionScope?: AdmissionScope;
  /** Osoby, których WŁASNĄ wcześniejszą wersję ten fakt obalił — także w sprawie ubocznej
   *  (romans, kontakt z ofiarą). Oś wiarygodności, niezależna od tego, czy fakt obciąża w sprawie
   *  zabójstwa: SMS-y obalające zaprzeczenie romansu nie obciążają, ale łapią na kłamstwie. */
  refutesClaimOf?: string[];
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
  /** Płeć wybrana przez autora w edytorze. Migracja poprawia płeć sprzeczną z imieniem
   *  i nazwiskiem TYLKO wtedy, gdy nikt jej świadomie nie potwierdził. */
  genderConfirmed?: boolean;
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
  /** Domykanie otwartych wątków przed werdyktem — nieskonfrontowane dowody i niepodniesione
   *  sprzeczności. Bez tej fazy osoba, której nie dotyczył żaden dowód, dostawała na zawsze
   *  dokładnie 3 pytania, choćby jej wersja była pełna dziur. */
  | 'doprecyzowanie'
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
  /** Kto zeznał ten przedział. Ten sam fakt od kilku osób to JEDEN pasek z listą świadków. */
  witnesses?: SuspectId[];
  /** Wersja godzin każdego świadka — zostaje, bo różnica godzin to materiał sprzeczności. */
  variants?: Array<{ suspectId: SuspectId; startTime: string; endTime: string }>;
  /** Inne opisy tego samego czasu przez tę samą osobę („Kolacja w restauracji" i „Pobyt
   *  w Trattoria Nova"). Jedna osoba nie jest w dwóch miejscach naraz — to jeden pasek. */
  aliases?: string[];
  /** Ta sama osoba podała różne godziny tego samego pobytu (> TIME_DISCREPANCY_MIN) — materiał
   *  sprzeczności w jej własnych zeznaniach, pokazywany jako ⚠. */
  selfTimesDiffer?: boolean;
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
    /** Wydźwięk faktu dla podmiotu — obciąża, oczyszcza, czy obojętny. */
    polarity?: NodePolarity;
  }>;
  /** Przyznania się z odpowiedzi, na którą reaguje ta tura (cytaty sprawdzone w odpowiedzi). */
  admissions?: AdmissionFinding[];
  motive?: { quote: string };
  retraction?: RetractionFinding;
  extractedTimeRanges?: TimelineRange[];
  extractedLocations?: string[];
  detectedContradiction: string | null;
  contradictionPolarity?: NodePolarity;
  /** Odpowiedź, na którą reaguje ta tura, była wymijająca. */
  evasiveAnswer?: boolean;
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
  /** Stabilna tożsamość wewnętrzna — klucz zapisu w localStorage i klucz listy w Reakcie.
   *  Rozdzielona od `caseCode`, bo kod jest etykietą, którą użytkownik może zmieniać i którą
   *  łatwo powielić; kluczowanie zapisu kodem powodowało ciche nadpisywanie jednej sprawy
   *  przez drugą. Nadawana raz, przy zakładaniu sprawy, i nigdy nie zmieniana. */
  id: string;
  caseTitle: string;
  /** Widoczna sygnatura sprawy — dowolnie edytowalna przez autora, nie służy jako klucz. */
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
    /** Rola dowodu. Brak pola === 'exhibit'. Tylko `scene` jest wyłączony z konfrontacji
     *  i tylko on rysuje czerwoną pinezkę miejsca zbrodni — deklaratywnie, bez zgadywania. */
    kind?: EvidenceKind;
    /** Adres wpisany przez autora. MOŻE istnieć bez współrzędnych — wtedy miejsce jest znane
     *  z nazwy, ale nie da się go postawić na mapie. Nigdy nie fabrykujemy tu współrzędnych. */
    address?: string;
    /** Fizyczna lokalizacja dowodu — obecna WYŁĄCZNIE po udanym geokodowaniu. */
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
  /** Pole historyczne, NIE czytane w czasie działania. Sprawy wbudowane mają tu werdykt
   *  napisany z góry, z nazwiskiem sprawcy — gdyby silnik go używał, raport ogłaszałby skryptowego
   *  sprawcę niezależnie od tego, do czego doszedł prokurator z materiału. Werdykt powstaje
   *  wyłącznie z analizy przesłuchania (VerdictReasoner). */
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
