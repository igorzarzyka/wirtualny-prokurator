import {
  Message,
  CaseData,
  CharacterBrief,
  InterrogationPhase,
  FactSpec,
  FocusKind,
  CrossWitnessContradiction,
} from '../types';
import { callLLM, MODEL_PROSECUTOR } from './llmClient';
import { judgeFactCoverage, FactJudgeResult } from './FactJudge';
import { checkFormalRegister } from '../lib/politeness';
import { sharesVerbatimRun } from '../lib/textLabels';
import { buildCaseContextBlock } from './caseContext';
import { FollowUpFocus, focusInstruction, pickFollowUpFocus, resolveFocus } from './followUpTargeting';

/** Pytanie razem z tematem, który prokurator faktycznie podjął.
 *  Temat wraca do wywołującego, żeby dało się go zapisać na wiadomości (`focusKind`/`focusRef`).
 *  Bez tego kolejne tury nie mają jak stwierdzić, że wątek został już poruszony, i wybór tematu
 *  zapętla się na tym samym dowodzie albo tej samej sprzeczności. */
export interface ProsecutorQuestionResult {
  text: string;
  focusKind?: FocusKind;
  focusRef?: string;
}

interface ProsecutorQuestionContext {
  phase: InterrogationPhase;
  target: CharacterBrief;
  scriptedTemplate: string;
  expectedFacts: FactSpec[];
  deepeningTemplates?: string[];
  /** Lista nieporuszonych tematów do podjęcia przez prokuratora. */
  availableTopics?: string[];
  /** Krzyżowe sprzeczności wykryte między wypowiedziami świadków. */
  crossWitnessContradictions?: CrossWitnessContradiction[];
  citedEvidence?: {
    id: string;
    label: string;
    description: string;
    text: string;
    time?: string;
  };
  messages: Message[];
  caseData: CaseData;
  /** Tryb generacji pytania: extract_from_swobodna czyta swobodną świadka, default to fact-driven. */
  mode?: 'default' | 'extract_from_swobodna';
  /** Wątek narzucony przez maszynę stanów (faza doprecyzowania) — ma pierwszeństwo przed
   *  własnym wyborem tematu, żeby wskazany wątek został faktycznie domknięty. */
  forcedFocus?: { kind: FocusKind; ref: string };
}

function extractLastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1];
}

function buildAddressing(suspect: CharacterBrief): string {
  const lastName = extractLastName(suspect.fullName);
  return suspect.gender === 'F' ? `Pani ${lastName}` : `Panie ${lastName}`;
}

interface FactCoverage {
  known: Array<FactSpec & { evidenceText: string }>;
  unknown: FactSpec[];
}

/** Dzieli oczekiwane fakty na znane i nieznane na podstawie semantycznej oceny FactJudge. */
async function analyzeFactCoverage(
  factSpecs: FactSpec[],
  messages: Message[],
  targetId: string
): Promise<FactCoverage> {
  const judgement: FactJudgeResult = await judgeFactCoverage(factSpecs, messages, targetId);

  const known: Array<FactSpec & { evidenceText: string }> = [];
  const unknown: FactSpec[] = [];

  for (const spec of factSpecs) {
    const j = judgement[spec.key];
    if (j && j.answered) {
      known.push({ ...spec, evidenceText: j.evidence || '(potwierdzone)' });
    } else {
      unknown.push(spec);
    }
  }

  return { known, unknown };
}

function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[«»"„",.?!:;()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Wyciąga bigramy (pary kolejnych słów ≥4 znaki) z tekstu. */
function bigramsOf(text: string): Set<string> {
  const words = normalizeForCompare(text)
    .split(' ')
    .filter((w) => w.length >= 4);
  const bigrams = new Set<string>();
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.add(`${words[i]}_${words[i + 1]}`);
  }
  return bigrams;
}

/** Anti-loop: wykrywa czy pytanie jest zbyt podobne (>45% bigramami) do któregoś z poprzednich. */
function looksLikePreviousQuestion(question: string, prevQuestions: string[]): { loop: boolean; matchedPrev?: string } {
  const qBigrams = bigramsOf(question);
  if (qBigrams.size < 3) return { loop: false };
  for (const prev of prevQuestions) {
    const pBigrams = bigramsOf(prev);
    if (pBigrams.size === 0) continue;
    let overlap = 0;
    for (const b of qBigrams) if (pBigrams.has(b)) overlap++;
    const ratio = overlap / qBigrams.size;
    if (ratio > 0.45) {
      return { loop: true, matchedPrev: prev };
    }
  }
  return { loop: false };
}

/** Wszystkie poprzednie pytania prokuratora do tego targetu — do anti-loop checking + ledger. */
function previousProsecutorQuestions(messages: Message[], targetId: string): string[] {
  return messages
    .filter((m) => m.sender === 'prosecutor' && m.suspectId === targetId && !m.isAdmonition)
    .map((m) => m.text);
}

/** Zwraca tablicę "znaczących" sekwencji z wypowiedzi INNYCH podejrzanych — do antymix validation. */
function otherSuspectSignificantPhrases(messages: Message[], targetId: string): string[] {
  const phrases: string[] = [];
  for (const m of messages) {
    if (m.sender !== 'suspect' || m.suspectId === targetId) continue;
    const sentences = m.text.split(/[.!?]+/);
    for (const s of sentences) {
      const trimmed = s.trim();
      const words = trimmed.split(/\s+/);
      if (words.length >= 6 && words.length <= 20) {
        phrases.push(trimmed.toLowerCase());
      }
    }
  }
  return phrases;
}

interface ValidationFail {
  reason: 'length' | 'no_addressing' | 'informal' | 'cross_evidence' | 'mixing' | 'foreign_quote' | 'loop' | 'garbled';
  matchedPrev?: string;
  /** Konkretne słowa, które złamały rejestr — trafiają do ostrzeżenia przy ponowieniu. */
  hits?: string[];
}

/** Czy tekst wygląda na uszkodzoną generację (resztki tokenów szablonu, brak sensownych
 *  słów) mimo sanitacji w llmClient — druga, niezależna warstwa zabezpieczenia. */
function looksBroken(s: string): boolean {
  return s.length < 3 || /[\\%|]{2,}/.test(s) || !/[a-ząćęłńóśźż]{3,}/i.test(s);
}

function validateQuestion(
  text: string,
  ctx: ProsecutorQuestionContext
): { ok: true; text: string } | { ok: false; fail: ValidationFail } {
  // Llama lubi dekorować odpowiedź prefiksami, gwiazdkami i cudzysłowami — zdejmujemy przed walidacją.
  const trimmed = text
    .trim()
    .replace(/^(?:pytanie|odpowiedź|prokurator)\s*:\s*/i, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^["»«„]+|["»«„]+$/g, '')
    .trim();
  if (looksBroken(trimmed)) return { ok: false, fail: { reason: 'garbled' } };
  if (trimmed.length < 30 || trimmed.length > 500) return { ok: false, fail: { reason: 'length' } };

  // Rejestr sprawdzamy osobnym walidatorem: dawny `\b(Pan|Pani|Panie|Państwo)\b` odrzucał
  // poprawne odmiany (Pana, Panu, Panią, Panem) wywołując zbędne retry, a jednocześnie
  // przepuszczał zwroty na „Ty" gdziekolwiek indziej w zdaniu.
  const register = checkFormalRegister(trimmed);
  if (!register.ok) {
    return {
      ok: false,
      fail: { reason: register.reason === 'informal' ? 'informal' : 'no_addressing', hits: register.hits },
    };
  }

  // Cross-evidence ID check
  if (ctx.citedEvidence) {
    const allowedId = ctx.citedEvidence.id;
    for (const ev of ctx.caseData.keyEvidence) {
      if (ev.id === allowedId) continue;
      if (trimmed.toLowerCase().includes(ev.id.toLowerCase())) return { ok: false, fail: { reason: 'cross_evidence' } };
    }
  }

  // Wykryj cytowanie wypowiedzi innego podejrzanego jako słów tego, którego się przesłuchuje.
  const lowerTrimmed = trimmed.toLowerCase();
  const otherPhrases = otherSuspectSignificantPhrases(ctx.messages, ctx.target.id);
  const mixingAttributionRegex = /(twierdzi|powiedział|powiedziała|zeznał|zeznała|wspomniał|wspomniała|mówił|mówiła)\s+(pan|pani|pana|panu)/i;
  if (mixingAttributionRegex.test(trimmed)) {
    for (const phrase of otherPhrases) {
      if (lowerTrimmed.includes(phrase)) return { ok: false, fail: { reason: 'mixing' } };
    }
  }

  // Dosłowny cytat z zeznań INNEJ osoby — bez względu na formę atrybucji. Pod zakładką
  // przesłuchiwanego lądowały wtedy całe zdania kogoś innego, a model odpowiadający za świadka
  // potrafił je kontynuować w pierwszej osobie. Streszczenie w trzeciej osobie przechodzi.
  const foreignSpeaker = (ctx.messages ?? []).find(
    (m) => m.sender === 'suspect' && m.suspectId !== ctx.target.id && sharesVerbatimRun(trimmed, m.text)
  )?.suspectId;
  if (foreignSpeaker) {
    const name = ctx.caseData.suspects.find((s) => s.id === foreignSpeaker)?.fullName ?? foreignSpeaker;
    return { ok: false, fail: { reason: 'foreign_quote', hits: [name] } };
  }

  // Odrzuć jeśli pytanie jest zbyt podobne do któregoś już zadanego tej osobie.
  const prevQuestions = previousProsecutorQuestions(ctx.messages, ctx.target.id);
  const loopCheck = looksLikePreviousQuestion(trimmed, prevQuestions);
  if (loopCheck.loop) return { ok: false, fail: { reason: 'loop', matchedPrev: loopCheck.matchedPrev } };

  return { ok: true, text: trimmed };
}

/** Losowo wybiera 1-2 z deepeningTemplates lub używa generic templates jako fallback.
 *  Fallback jest odmieniony wg płci świadka — wcześniej zawierał ukośniki („zachowała /
 *  zachował Pani/Pan"), które model przepisywał wprost do pytania. */
function pickDeepeningOptions(ctx: ProsecutorQuestionContext): string[] {
  const pool = ctx.deepeningTemplates;
  if (pool && pool.length > 0) {
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 2);
  }
  const female = ctx.target.gender === 'F';
  const zachowal = female ? 'zachowała' : 'zachował';
  const panPani = female ? 'Pani' : 'Pan';
  return [
    `czy ${zachowal} ${panPani} paragon lub inny dowód potwierdzający tę kwestię`,
    'czy ktoś inny (sąsiad, kierowca, współpracownik, świadek) może to potwierdzić',
  ];
}

function buildSystemPrompt(
  ctx: ProsecutorQuestionContext,
  coverage: FactCoverage,
  hardWarning?: string
): string {
  const addressing = buildAddressing(ctx.target);
  const genderHint = ctx.target.gender === 'F' ? 'kobieca' : 'męska';
  const deepenings = pickDeepeningOptions(ctx);
  const prevQuestions = previousProsecutorQuestions(ctx.messages, ctx.target.id);

  // Lista wcześniejszych pytań do tego świadka — zapobiega powtórzeniom.
  const ledgerBlock =
    prevQuestions.length > 0
      ? `\nTWOJE WCZEŚNIEJSZE PYTANIA DO ${ctx.target.fullName} (ZAKAZ wracania do tych tematów):\n${prevQuestions.map((q, i) => `  ${i + 1}. "${q}"`).join('\n')}\n`
      : '';

  // Lista nieporuszonych wątków, z których LLM może wybrać następny temat.
  const availableTopicsBlock =
    ctx.availableTopics && ctx.availableTopics.length > 0
      ? `\nDOZWOLONE NOWE TEMATY (wybierz JEDEN który JESZCZE NIE był pytany):\n${ctx.availableTopics.map((t, i) => `  - ${t}`).join('\n')}\n`
      : '';

  const evidenceBlock = ctx.citedEvidence
    ? `\nDOWÓD DO KONFRONTACJI (cytuj WYŁĄCZNIE poniższą treść — NIE dodawaj własnych szczegółów):\n  Treść: "${ctx.citedEvidence.text}"\n  ZAKAZ dodawania szczegółów lokalizacji, czasu, osób spoza powyższej treści. Jeśli świadek nie wspomniał miejsca, NIE zakładaj go.\n`
    : '';

  const unknownBlock =
    coverage.unknown.length > 0
      ? `\nBRAKUJĄCE SZCZEGÓŁY DO USTALENIA (wybierz 1-2 i zapytaj o nie):\n${coverage.unknown
          .map((f, i) => `  ${i + 1}. ${f.questionFragment}`)
          .join('\n')}\n`
      : `\nWszystkie podstawowe fakty już ustalone. ZADAJ JEDNO PYTANIE POGŁĘBIAJĄCE — wybierz JEDNĄ z poniższych opcji:
${deepenings.map((d, i) => `  ${i + 1}. ${d}`).join('\n')}
`;

  const knownBlock =
    coverage.known.length > 0
      ? `\nZAKAZ pytania o te fakty (świadek JUŻ udzielił odpowiedzi):\n${coverage.known
          .map((f) => `  ✗ ${f.label} (świadek wspomniał: "${f.evidenceText}")`)
          .join('\n')}\n`
      : '';

  const warningBlock = hardWarning ? `\n${hardWarning}\n` : '';

  // Krzyżowe sprzeczności między świadkami — prokurator może je wykorzystać przy konfrontacji.
  const crossWitnessBlock =
    ctx.crossWitnessContradictions && ctx.crossWitnessContradictions.length > 0
      ? `\n═══ KRZYŻOWE SPRZECZNOŚCI MIĘDZY ŚWIADKAMI ═══
Następujące sprzeczności zostały wykryte między wypowiedziami świadków:
${ctx.crossWitnessContradictions
  .map((c, i) => {
    const nameA = ctx.caseData.suspects.find((s) => s.id === c.statementA.suspectId)?.fullName ?? c.statementA.suspectId;
    const nameB = ctx.caseData.suspects.find((s) => s.id === c.statementB.suspectId)?.fullName ?? c.statementB.suspectId;
    return `  ${i + 1}. [${c.severity.toUpperCase()}] ${c.topic}:\n     ${nameA}: "${c.statementA.text}"\n     ${nameB}: "${c.statementB.text}"\n     Konflikt: ${c.reasoning}`;
  })
  .join('\n')}

JEŚLI któraś z tych sprzeczności dotyczy obecnego świadka (${ctx.target.fullName}) i jest istotna dla tematu —
MOŻESZ ją wykorzystać formułując pytanie typu: "Świadek X zeznał Y, ${ctx.target.gender === 'F' ? 'Pani' : 'Pan'} twierdzi Z. Jak to wyjaśnić?".
Nie używaj jednak każdej sprzeczności na siłę — tylko gdy pasuje do tematu tury.
`
      : '';

  const inconsistencyBlock = `
═══ WYKRYJ NIESPÓJNOŚCI W WYPOWIEDZIACH ŚWIADKA ═══

KIEDY uznać że jest niespójność:
- ŚWIADEK SAM podał DWA fakty które się wzajemnie wykluczają w obrębie własnych wypowiedzi
- Np. świadek mówi "byłem tam 30 minut" i osobno "byłem od 21:00 do 21:10" → 10 min vs 30 min
- Np. świadek mówi "spotkałem 5 osób" i osobno wymienił 3 nazwiska + "nikogo więcej"
- Np. świadek deklaruje "byłem sam" i osobno "kolega też tam był"

KIEDY NIE uznawać że jest niespójność:
- Gdy porównanie wymaga WIEDZY ZEWNĘTRZNEJ (typowy czas spaceru, dystans między adresami,
  ceny rynkowe, godziny otwarcia sklepów, czasy podróży komunikacją). Tej wiedzy NIE MASZ.
- Brak deklaracji czasu/dystansu przez świadka = brak niespójności (nawet jeśli sekwencja
  godzin wydaje się długa). NIE WYMYŚLAJ standardowych wartości ani szacunków.

TEST: jeśli musiałbyś użyć słowa "standardowy", "typowy", "zwykle zajmuje", "powinien być",
"zazwyczaj" → NIE jest to niespójność wewnętrzna. NIE pytaj o nią.

Jeśli wykryłeś PRAWDZIWĄ wewnętrzną niespójność (świadek się sam wykluczył dwoma swoimi
twierdzeniami) → pytanie o nią ZASTĘPUJE standardowe deepening. Inaczej zadaj pytanie standardowe.
`;

  // Pełny kontekst sprawy zamiast samego imienia ofiary: synopsis, profil świadka i chronologia
  // były wypełniane w formularzu, ale nie czytał ich żaden prompt.
  const victimBlock = `\n═══ KONTEKST SPRAWY ═══
${buildCaseContextBlock(ctx.caseData, ctx.target)}
ZAWSZE używaj wyłącznie imienia i nazwiska "${ctx.caseData.victim.fullName}" mówiąc o ofierze. NIGDY nie wymyślaj innych imion.
`;

  return `Jesteś prokuratorem w polskim procesie karnym. Sformułuj JEDNO pytanie. Maksymalnie 2 zdania.
${victimBlock}${ledgerBlock}${availableTopicsBlock}${unknownBlock}${knownBlock}${evidenceBlock}${crossWitnessBlock}${inconsistencyBlock}
ZASADY:
- Zwracaj się do świadka: "${addressing}". Płeć ${genderHint}.
- Polski język prokuratorski, formalny.
- NIE powtarzaj poprzednich pytań — używaj zupełnie innego słownictwa niż w poprzednich turach do tej osoby.
- NIE atrybuuj świadkowi wypowiedzi innych osób.
- NIE wymyślaj dowodów spoza opisu sprawy.

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu "Pytanie:", bez cudzysłowów, bez komentarza.${warningBlock}`;
}

function buildRetryWarning(fail: ValidationFail, ctx: ProsecutorQuestionContext): string | null {
  if (fail.reason === 'garbled') {
    return `═══ POPRZEDNIA GENERACJA BYŁA USZKODZONA ═══
Zwróć WYŁĄCZNIE treść pytania po polsku, bez żadnych innych znaków czy fragmentów.`;
  }
  if (fail.reason === 'loop' && fail.matchedPrev) {
    const forbiddenWords = Array.from(bigramsOf(fail.matchedPrev))
      .slice(0, 10)
      .map((b) => b.replace('_', ' '))
      .join(', ');
    return `═══ KRYTYCZNE OSTRZEŻENIE — POPRZEDNIA PRÓBA POWTARZAŁA POPRZEDNIE PYTANIE ═══
Pytałeś już o to samo wcześniej. Musisz zmienić temat lub kąt pytania.
ZAKAZ używania fraz: ${forbiddenWords}.
Sformułuj pytanie używając ZUPEŁNIE innych słów / innej perspektywy.`;
  }
  if (fail.reason === 'length') {
    return `═══ POPRZEDNIA PRÓBA MIAŁA ZŁĄ DŁUGOŚĆ ═══
Sformułuj JEDNO pytanie o długości 30–500 znaków, maksymalnie 2 zdania.
Sama treść pytania — bez wstępu, bez komentarza, bez wyjaśnień.`;
  }
  if (fail.reason === 'no_addressing') {
    return `═══ W POPRZEDNIEJ PRÓBIE ZABRAKŁO ZWROTU DO ŚWIADKA ═══
Pytanie MUSI zawierać bezpośredni zwrot do świadka: "${buildAddressing(ctx.target)}".`;
  }
  if (fail.reason === 'informal') {
    const hits = fail.hits && fail.hits.length > 0 ? ` Użyte formy nieformalne: ${fail.hits.join(', ')}.` : '';
    return `═══ POPRZEDNIA PRÓBA BYŁA NA „TY" ═══
Prokurator w polskim procesie karnym NIGDY nie zwraca się do przesłuchiwanego na „ty".${hits}
Przepisz pytanie w formie grzecznościowej: "${buildAddressing(ctx.target)}", "czy ${ctx.target.gender === 'F' ? 'Pani' : 'Pan'} pamięta", "proszę wyjaśnić".
ZAKAZ słów: Ty, Ciebie, Tobie, Twój, Twoja, "powiedz", "wyjaśnij mi", "pamiętasz".`;
  }
  if (fail.reason === 'mixing') {
    return `═══ POPRZEDNIA PRÓBA PRZYPISAŁA ŚWIADKOWI CUDZE SŁOWA ═══
Zdanie, które zacytowałeś, wypowiedziała INNA osoba. Nie przypisuj go ${buildAddressing(ctx.target)}.
Zadaj pytanie o to, co powiedział TEN świadek, albo wyraźnie zaznacz, że cytujesz innego świadka z imienia i nazwiska.`;
  }
  if (fail.reason === 'foreign_quote') {
    const who = fail.hits?.[0] ?? 'inna osoba';
    return `═══ POPRZEDNIA PRÓBA PRZEPISAŁA DOSŁOWNIE ZEZNANIE INNEJ OSOBY (${who}) ═══
NIE cytuj cudzych zeznań słowo w słowo. Streść je jednym zdaniem w trzeciej osobie („${who} zeznał(a), że…")
i zapytaj ${buildAddressing(ctx.target)} o JEGO/JEJ własną wiedzę na ten temat.`;
  }
  if (fail.reason === 'cross_evidence') {
    return `═══ POPRZEDNIA PRÓBA POWOŁAŁA SIĘ NA NIEWŁAŚCIWY DOWÓD ═══
W tym pytaniu wolno odwołać się WYŁĄCZNIE do dowodu podanego w bloku „DOWÓD DO KONFRONTACJI".
Nie wymieniaj żadnych innych dowodów ani ich oznaczeń.`;
  }
  return null;
}

/** Znajduje ostatnią rozbudowaną wypowiedź świadka (>30 znaków). */
function findLastSubstantiveAnswer(messages: Message[], targetId: string): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender !== 'suspect' || m.suspectId !== targetId) continue;
    if (m.text.trim().length >= 30) return m.text;
  }
  return null;
}

/** Wybiera temat pytania. Fakty nieustalone (priorytet 4) wymagają wywołania FactJudge, więc
 *  liczymy je LENIWIE — dopiero gdy wyższe priorytety nic nie dały i ranking spadłby na
 *  fallback. Dzięki temu typowa tura nie płaci za dodatkowe wywołanie modelu. */
async function chooseFocus(ctx: ProsecutorQuestionContext): Promise<FollowUpFocus | null> {
  if (ctx.forcedFocus) {
    const forced = resolveFocus(
      ctx.forcedFocus.kind,
      ctx.forcedFocus.ref,
      ctx.caseData,
      ctx.crossWitnessContradictions ?? [],
      ctx.messages
    );
    if (forced) return forced;
  }
  const base = {
    target: ctx.target,
    messages: ctx.messages,
    caseData: ctx.caseData,
    crossWitness: ctx.crossWitnessContradictions,
    // W pytaniach szczegółowych dowód nie jest tematem — przedstawi go faza konfrontacji.
    // Gdy tu wygrywał, osoba z dowodami nigdy nie dostawała pytania o relację z ofiarą.
    includeEvidence: ctx.phase !== 'pytania_szczegolowe',
  };
  const first = pickFollowUpFocus(base);
  if (!first || first.kind !== 'vague_detail' || ctx.expectedFacts.length === 0) return first;

  try {
    const coverage = await analyzeFactCoverage(ctx.expectedFacts, ctx.messages, ctx.target.id);
    if (coverage.unknown.length === 0) return first;
    return pickFollowUpFocus({ ...base, unknownFacts: coverage.unknown });
  } catch (e) {
    console.warn('[Prosecutor] FactJudge failed, zostaje wątek ogólnikowości:', e);
    return first;
  }
}

/** Generuje pytanie pogłębiające w oparciu o ostatnią swobodną wypowiedź świadka. */
async function generateExtractedFollowUp(
  ctx: ProsecutorQuestionContext
): Promise<ProsecutorQuestionResult | null> {
  const addressing = buildAddressing(ctx.target);
  const swobodnaText = findLastSubstantiveAnswer(ctx.messages, ctx.target.id);

  if (!swobodnaText) return null;

  const prevQuestions = previousProsecutorQuestions(ctx.messages, ctx.target.id);
  const prevQuestionsBlock =
    prevQuestions.length > 0
      ? `\nTwoje wcześniejsze pytania do ${ctx.target.fullName} (NIE powtarzaj):\n${prevQuestions.map((q, i) => `  ${i + 1}. "${q}"`).join('\n')}\n`
      : '';

  // Temat pytania wybiera deterministyczny ranking po tym, co NIEWYJAŚNIONE (nieprzedstawiony
  // dowód, niepodjęta sprzeczność, nieomówiona relacja z ofiarą), a nie po tym, co brzmiało
  // najbardziej ogólnikowo. Ogólnikowość zostaje jako ostatni, zawsze dostępny fallback.
  const focus = await chooseFocus(ctx);
  const focusBlock = focus ? focusInstruction(focus, ctx.caseData, ctx.target) : '';
  const tracker: Pick<ProsecutorQuestionResult, 'focusKind' | 'focusRef'> = focus
    ? { focusKind: focus.kind, focusRef: focus.ref }
    : {};

  const system = `Jesteś prokuratorem w polskim procesie karnym. Zadaj JEDNO konkretne pytanie pogłębiające.

═══ KONTEKST SPRAWY ═══
${buildCaseContextBlock(ctx.caseData, ctx.target)}
ZAWSZE używaj wyłącznie imienia i nazwiska "${ctx.caseData.victim.fullName}" mówiąc o ofierze. NIGDY nie wymyślaj innych imion.

Świadek (${ctx.target.fullName}) właśnie powiedział w swobodnej wypowiedzi:
"${swobodnaText}"
${prevQuestionsBlock}
KROK 1 — SKLASYFIKUJ elementy wypowiedzi świadka:
  Typ A (FULLY DETAILED) = świadek podał konkretną wartość (adres, godzina, kwota, nazwisko, numer).
     ZAKAZ pytania o cokolwiek z tej kategorii.
  Typ B (WEAKLY MENTIONED) = świadek wspomniał ogólnikowo (rzeczownik bez detali).
     PYTAJ o JEDEN element z tej kategorii.

PRZYKŁADY KLASYFIKACJI dla wypowiedzi "Pracowałem w kuchni La Bella do 22:45. Wstąpiłem do Żabki na Różanej 11b, kupiłem piwo i papierosy, paragon z 23:02. Do siebie na Podchorążych dotarłem 23:20.":
  Typ A (NIE pytaj):
    • godzina zakończenia pracy: 22:45 — JUŻ PODANE
    • adres Żabki: Różanej 11b — JUŻ PODANE
    • godzina paragonu: 23:02 — JUŻ PODANE
    • adres mieszkania: Podchorążych — JUŻ PODANE
    • godzina powrotu: 23:20 — JUŻ PODANE
    • istnienie paragonu: TAK, ma go — JUŻ PODANE
  Typ B (PYTAJ o JEDEN):
    • "piwo i papierosy" — marka, ilość, cena NIE PODANE
    • "tylnymi drzwiami" — czy ktoś z personelu widział wyjście, NIE PODANE
    • "kuchnia La Bella" — co konkretnie świadek robił, kto był obok, NIE PODANE
    • "powrót na Podchorążych" — czy sąsiad/monitoring potwierdzi, NIE PODANE

KRYTYCZNE ZAKAZY:
- ZAKAZ pytania o cokolwiek z Typu A (świadek już to podał).
- ZAKAZ wymyślania faktów których świadek NIE wymienił (nowe imiona, miejsca, marki samochodów).
- ZAKAZ używania wiedzy zewnętrznej o sprawie której świadek nie poruszył.

KROK 2 — CEL TEGO KONKRETNEGO PYTANIA (ważniejszy niż sam wybór elementu Typu B):
${focusBlock}

KROK 3 — WYKRYJ NIESPÓJNOŚCI WEWNĘTRZNE (rzadkie, ale priorytetowe):

KIEDY uznać że jest niespójność:
- ŚWIADEK SAM podał DWA fakty które się wykluczają w obrębie swoich wypowiedzi
- Np. "byłem tam 30 minut" + osobno "od 21:00 do 21:10" → 10 vs 30 min
- Np. "byłem sam w kuchni" + osobno "Kowalski był ze mną"

KIEDY NIE uznawać że jest niespójność:
- Gdy porównanie wymaga WIEDZY ZEWNĘTRZNEJ (typowy czas spaceru, dystans między adresami,
  ceny rynkowe). Tej wiedzy NIE MASZ — NIE WYMYŚLAJ standardowych wartości.
- Brak deklaracji czasu/dystansu przez świadka = brak niespójności.

TEST: jeśli musiałbyś użyć "standardowy", "typowy", "zazwyczaj zajmuje" → NIE pytaj o to.

Jeśli wykryłeś PRAWDZIWĄ wewnętrzną niespójność → pytanie o nią ZASTĘPUJE deepening Typu B.
Inaczej standardowe deepening Typu B.

ZWRACANIE SIĘ: "${addressing}". Płeć ${ctx.target.gender === 'F' ? 'kobieca' : 'męska'}.
Polski język prokuratorski, formalny. Max 2 zdania.

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu, bez cudzysłowów, bez komentarza.`;

  const userContent = `Sformułuj pytanie pogłębiające do ${ctx.target.id} (${ctx.target.fullName}) o coś co właśnie powiedział.`;

  try {
    const raw = await callLLM(system, userContent, 0.5, 250, MODEL_PROSECUTOR);
    const v = validateQuestion(raw, ctx);
    if (v.ok === true) return { text: v.text, ...tracker };

    // Ponowienie obsługuje KAŻDY powód odrzucenia, nie tylko zapętlenie. Wcześniej pytanie
    // odrzucone za rejestr albo długość przepadało bez próby naprawy i tura schodziła na
    // sztywny szablon — mimo że model dostaje konkretną wskazówkę i zwykle poprawia za drugim razem.
    const retryWarning = buildRetryWarning(v.fail, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor extract] ${v.fail.reason}, ponawiam z ostrzeżeniem`);
      const raw2 = await callLLM(`${system}\n\n${retryWarning}`, userContent, 0.45, 250, MODEL_PROSECUTOR);
      const v2 = validateQuestion(raw2, ctx);
      if (v2.ok === true) return { text: v2.text, ...tracker };
    }
    return null;
  } catch (e) {
    console.warn('[Prosecutor extract] LLM call failed:', e);
    return null;
  }
}

/** Generuje dynamiczne pytanie weryfikacyjne: czy wiedza `target` potwierdza lub podważa
 *  wersję osoby, na której skupiło się przesłuchanie (`accused` — nazwa historyczna; ta osoba
 *  NIE jest z góry uznana za sprawcę). `linkReason` to związek obu osób wynikający z danych
 *  sprawy — pytanie wolno oprzeć wyłącznie na nim. */
export async function generateVerificationQuestion(
  accused: CharacterBrief,
  target: CharacterBrief,
  messages: Message[],
  caseData: CaseData,
  linkReason?: string
): Promise<string | null> {
  const accusedStatements = messages
    .filter((m) => m.sender === 'suspect' && m.suspectId === accused.id)
    .slice(-4)
    .map((m, i) => `  (${i + 1}) "${m.text}"`)
    .join('\n');
  const targetStatements = messages
    .filter((m) => m.sender === 'suspect' && m.suspectId === target.id)
    .slice(-3)
    .map((m, i) => `  (${i + 1}) "${m.text}"`)
    .join('\n');
  if (!accusedStatements) return null;

  const addressing = buildAddressing(target);
  const prevQuestions = previousProsecutorQuestions(messages, target.id);
  const prevBlock =
    prevQuestions.length > 0
      ? `\nTWOJE WCZEŚNIEJSZE PYTANIA DO TEGO ŚWIADKA (NIE powtarzaj tematów):\n${prevQuestions.map((q, i) => `  ${i + 1}. "${q}"`).join('\n')}\n`
      : '';

  const system = `Jesteś prokuratorem w polskim procesie karnym.

${buildCaseContextBlock(caseData, target)}

Przesłuchujesz ${target.fullName} (${target.role}), żeby sprawdzić, czy ${target.gender === 'F' ? 'jej' : 'jego'} wiedza
potwierdza, czy podważa wersję wydarzeń przedstawioną przez ${accused.fullName} (${accused.role}).

CO ŁĄCZY TE OSOBY W MATERIALE SPRAWY: ${linkReason ?? 'brak ustalonego związku'}
Pytaj WYŁĄCZNIE o ten związek. NIE zakładaj, że te osoby się znają, spotkały albo były w tym samym
miejscu, jeśli materiał tego nie mówi. Zbieżność godzin sama w sobie NIE jest związkiem.

OSTATNIE ZEZNANIA ${accused.fullName}:
${accusedStatements}

DOTYCHCZASOWE ZEZNANIA ${target.fullName}:
${targetStatements || '  (jeszcze niewiele powiedział)'}
${prevBlock}
ZADANIE: sformułuj JEDNO pytanie o fakt, który może potwierdzić lub obalić wersję ${accused.fullName}
(zaobserwowane osoby, pojazdy, rozmowy, znajomości) — w granicach związku opisanego wyżej.
NIE pytaj o to, co przesłuchiwany już zeznał. NIE cytuj dosłownie — parafrazuj.
Zwracaj się do świadka: "${addressing}". Maksymalnie 2 zdania. Formalny język prokuratorski.

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu, bez cudzysłowów.`;

  // Pytanie weryfikacyjne przechodzi przez tę samą bramkę co każde inne. Wcześniej sprawdzano
  // tu wyłącznie długość, więc jedyną ścieżką, którą do protokołu trafiało pytanie na „ty",
  // pytanie zapętlone albo przypisujące świadkowi cudze słowa, była właśnie ta funkcja.
  const ctx: ProsecutorQuestionContext = {
    phase: 'konfrontacja',
    target,
    scriptedTemplate: '',
    expectedFacts: [],
    messages,
    caseData,
  };
  const userContent = 'Sformułuj pytanie weryfikacyjne.';

  try {
    const raw = await callLLM(system, userContent, 0.5, 250, MODEL_PROSECUTOR);
    const v = validateQuestion(raw, ctx);
    if (v.ok === true) return v.text;

    const retryWarning = buildRetryWarning(v.fail, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor verification] ${v.fail.reason}, ponawiam z ostrzeżeniem`);
      const raw2 = await callLLM(`${system}\n\n${retryWarning}`, userContent, 0.45, 250, MODEL_PROSECUTOR);
      const v2 = validateQuestion(raw2, ctx);
      if (v2.ok === true) return v2.text;
    }
    return null;
  } catch (e) {
    console.warn('[Prosecutor verification] LLM call failed:', e);
    return null;
  }
}

export async function generateProsecutorQuestion(
  ctx: ProsecutorQuestionContext
): Promise<ProsecutorQuestionResult | null> {
  if (ctx.mode === 'extract_from_swobodna') {
    return generateExtractedFollowUp(ctx);
  }

  const coverage = await analyzeFactCoverage(ctx.expectedFacts, ctx.messages, ctx.target.id);

  // Konfrontacja z konkretnym dowodem sama w sobie jest wątkiem — zapisujemy go, żeby kolejne
  // tury wiedziały, że ten dowód został już podjęty przy tym świadku.
  const tracker: Pick<ProsecutorQuestionResult, 'focusKind' | 'focusRef'> = ctx.citedEvidence
    ? { focusKind: 'evidence', focusRef: ctx.citedEvidence.id }
    : {};

  const userContent = `Sformułuj następne pytanie prokuratora do podejrzanego ${ctx.target.id} (${ctx.target.fullName}).`;

  try {
    const system1 = buildSystemPrompt(ctx, coverage);
    const raw1 = await callLLM(system1, userContent, 0.5, 300, MODEL_PROSECUTOR);
    const v1 = validateQuestion(raw1, ctx);
    if (v1.ok === true) return { text: v1.text, ...tracker };

    const fail1 = v1.fail;
    const retryWarning = buildRetryWarning(fail1, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor] ${fail1.reason} detected, retrying with hard warning`);
      const system2 = buildSystemPrompt(ctx, coverage, retryWarning);
      const raw2 = await callLLM(system2, userContent, 0.45, 300, MODEL_PROSECUTOR);
      const v2 = validateQuestion(raw2, ctx);
      if (v2.ok === true) return { text: v2.text, ...tracker };
    }

    return null;
  } catch (e) {
    console.warn('[Prosecutor] LLM call failed, fallback to script:', e);
    return null;
  }
}
