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
import { quoteAppearsInText, sharesVerbatimRun } from '../lib/textLabels';
import { mentionsPerson, type MentionablePerson } from '../lib/personMentions';
import { sentencesOf } from '../lib/sentences';
import { splitQuotes, inQuotes, quoteSpeakers } from '../lib/quoteParts';
import { caseClockTimes, foreignClockTimes, foreignSpelledTimes } from '../lib/caseVocabulary';
import { speculativeAsk, timesFromOthers } from '../lib/questionScope';
import { buildCaseContextBlock } from './caseContext';
import { alignNameForms } from '../lib/nameCases';
import { FollowUpFocus, focusInstruction, pickFollowUpFocus, resolveFocus } from './followUpTargeting';
import { secondLook } from './QuestionCheck';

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
  /** Ustalenia z akt, którym pytanie nie może przeczyć (potwierdzone pobyty, osoby nieustalone). */
  established?: string;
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

interface ValidationFail {
  reason:
    | 'length'
    | 'no_addressing'
    | 'informal'
    | 'cross_evidence'
    | 'foreign_quote'
    | 'loop'
    | 'garbled'
    | 'wrong_attribution'
    | 'unsourced_quote'
    | 'unquoted_citation'
    | 'foreign_time'
    | 'others_time'
    | 'speculative';
  matchedPrev?: string;
  /** Konkretne słowa, które złamały rejestr — trafiają do ostrzeżenia przy ponowieniu. */
  hits?: string[];
}

/** Czy tekst wygląda na uszkodzoną generację (resztki tokenów szablonu, brak sensownych
 *  słów) mimo sanitacji w llmClient — druga, niezależna warstwa zabezpieczenia. */
function looksBroken(s: string): boolean {
  return s.length < 3 || /[\\%|]{2,}/.test(s) || !/[a-ząćęłńóśźż]{3,}/i.test(s);
}

/** Słowo zniekształcone przez model: ta sama sylaba z „ł" powtórzona w środku słowa („wychodziłałam").
 *  Reguła budowy słowa (zdublowana końcówka), nie lista słów. */
export function looksMisformed(text: string): boolean {
  return /[a-ząćęłńóśźż]*(ł[a-ząćęłńóśźż])\1[a-ząćęłńóśźż]*/i.test(text ?? '');
}

/** Sklejone fragmenty: koniec cytatu wpada wprost w nazwę jego źródła, bez spacji ani znaku
 *  interpunkcyjnego („…nie wychodziłemNagranie z kamery"). Pytanie składane z kawałków (cytat + kto
 *  go wypowiedział) dotarłoby do przesłuchiwanego jako jeden nieczytelny ciąg.
 *  Trzy wzorce, wszystkie niemożliwe w poprawnym polskim zdaniu: mała litera zaraz przed wielką,
 *  cudzysłów zamykający zaraz przed literą i litera zaraz przed cudzysłowem otwierającym. */
export function looksGlued(text: string): boolean {
  const t = text ?? '';
  return /[a-ząćęłńóśźż][A-ZĄĆĘŁŃÓŚŹŻ]/.test(t) || /["”][A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(t) || /[A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]„/.test(t);
}

/** Czy pytanie podpisuje cudzym nazwiskiem słowa, których ta osoba nie wypowiedziała.
 *
 *  Model potrafi podpisać słowa samego przesłuchiwanego — o nim samym — jako zeznanie innego
 *  świadka. Dla odpowiadającego to pytanie o cudzą wypowiedź, której nigdy nie było.
 *
 *  Reguła STRUKTURALNA, bez listy czasowników atrybucji („zeznał", „twierdzi"…): kto naprawdę
 *  wypowiedział cytat, mówi protokół. Zdanie pytania z tym cytatem nie może wymieniać z nazwiska
 *  osoby sprawy, która go nie wypowiedziała, jeśli nie wymienia zarazem tej, która go wypowiedziała.
 *  Adresat pytania się nie liczy — zwrot „Panie Sowa, inny świadek zeznał: …" niczego nie przypisuje. */
export function misattributedQuote(text: string, ctx: ProsecutorQuestionContext): string | null {
  const people = ctx.caseData?.suspects ?? [];
  const everyone: MentionablePerson[] = [...people, ...(ctx.caseData?.victim ? [ctx.caseData.victim] : [])];
  for (const sentence of sentencesOf(text)) {
    for (const match of sentence.matchAll(/[„"]([^”"]{10,200})[”"]/g)) {
      const quote = match[1];
      // Kto to powiedział: dosłowne wystąpienie przed podobieństwem słów — inaczej podobne zdanie innej
      // osoby „usprawiedliwiałoby" przypisanie cytatu niewłaściwej osobie.
      const saidBy = quoteSpeakers(quote, ctx.messages ?? []);
      const speakers = people.filter((p) => saidBy.includes(p.id));
      if (speakers.length === 0) continue;
      const rest = sentence.replace(match[0], ' ');
      const named = people.filter((p) => p.id !== ctx.target?.id && mentionsPerson(rest, p, everyone));
      if (named.some((p) => speakers.some((s) => s.id === p.id))) continue;
      const wrong = named.find((p) => !speakers.some((s) => s.id === p.id));
      if (wrong) return wrong.fullName;
    }
  }
  return null;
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
  if (looksBroken(trimmed) || looksGlued(trimmed) || looksMisformed(trimmed)) return { ok: false, fail: { reason: 'garbled' } };
  if (trimmed.length < 30 || trimmed.length > 500) return { ok: false, fail: { reason: 'length' } };

  // Rejestr sprawdzamy osobnym walidatorem: prosty `\b(Pan|Pani|Panie|Państwo)\b` odrzucałby
  // poprawne odmiany (Pana, Panu, Panią, Panem), wywołując zbędne retry, a jednocześnie
  // przepuszczałby zwroty na „Ty" gdziekolwiek indziej w zdaniu.
  const register = checkFormalRegister(trimmed);
  if (!register.ok) {
    return {
      ok: false,
      fail: { reason: register.reason === 'informal' ? 'informal' : 'no_addressing', hits: register.hits },
    };
  }

  // Pytanie z okazanym dowodem nie może wymieniać identyfikatora innego dowodu.
  if (ctx.citedEvidence) {
    const allowedId = ctx.citedEvidence.id;
    for (const ev of ctx.caseData.keyEvidence) {
      if (ev.id === allowedId) continue;
      if (trimmed.toLowerCase().includes(ev.id.toLowerCase())) return { ok: false, fail: { reason: 'cross_evidence' } };
    }
  }

  // Dosłowny cytat z zeznań INNEJ osoby — bez względu na formę atrybucji. Pod zakładką
  // przesłuchiwanego lądowałyby całe zdania kogoś innego, a model odpowiadający za świadka
  // potrafi je kontynuować w pierwszej osobie. Streszczenie w trzeciej osobie przechodzi.
  // Cytat podpisany nazwiskiem osoby, która go nie wypowiedziała — także wtedy, gdy w
  // rzeczywistości padł z ust przesłuchiwanego.
  const misattributed = misattributedQuote(trimmed, ctx);
  if (misattributed) return { ok: false, fail: { reason: 'wrong_attribution', hits: [misattributed] } };

  const foreignSpeaker = (ctx.messages ?? []).find(
    (m) => m.sender === 'suspect' && m.suspectId !== ctx.target.id && sharesVerbatimRun(trimmed, m.text)
  )?.suspectId;
  if (foreignSpeaker) {
    const name = ctx.caseData.suspects.find((s) => s.id === foreignSpeaker)?.fullName ?? foreignSpeaker;
    return { ok: false, fail: { reason: 'foreign_quote', hits: [name] } };
  }

  // Cytat w pytaniu musi paść dosłownie w protokole albo w aktach — pytanie nie może przypisywać
  // nikomu słów, których nie wypowiedział („włamanie, które Pan opisał").
  const unsourced = unsourcedQuote(trimmed, ctx);
  if (unsourced) return { ok: false, fail: { reason: 'unsourced_quote', hits: [unsourced] } };
  // Słowa z zeznań wplecione BEZ cudzysłowu („powiedział Pan, że zaniosłem go do samochodu",
  // „Jan Nowak zeznał nikogo tam nie mogłem widzieć") — pytanie brzmi wtedy, jakby prokurator mówił
  // w pierwszej osobie za świadka.
  const unquoted = unquotedCitation(trimmed, ctx);
  if (unquoted) return { ok: false, fail: { reason: 'unquoted_citation', hits: [unquoted] } };
  // Godzina w pytaniu musi padać w materiale sprawy — inaczej pytanie myli godziny („około 21:35"
  // o wiadomości wysłanej o 22:35 jest wykrywane tylko, gdy 21:35 nie pada nigdzie; zawsze jednak
  // odpada godzina wymyślona).
  const times = [
    ...foreignClockTimes(trimmed, caseClockTimes(ctx.caseData, ctx.messages ?? [])),
    ...foreignSpelledTimes(trimmed, ctx.caseData, ctx.messages ?? []),
  ];
  if (times.length > 0) return { ok: false, fail: { reason: 'foreign_time', hits: times } };
  // Godzina, którą podała WYŁĄCZNIE inna osoba, przypisana przesłuchiwanemu („co robił Pan w domu od 19:25",
  // choć 19:25 podał inny świadek). Z autorem w tym samym zdaniu — wolno.
  const othersTimes = timesFromOthers(trimmed, ctx.caseData, ctx.messages ?? [], ctx.target.id);
  if (othersTimes.length > 0) return { ok: false, fail: { reason: 'others_time', hits: othersTimes } };
  // Pytanie o domysł („kim mógł być ten mężczyzna") — świadek zeznaje o tym, co widział, słyszał i wie.
  const guess = speculativeAsk(trimmed);
  if (guess) return { ok: false, fail: { reason: 'speculative', hits: [guess] } };

  // Odrzuć jeśli pytanie jest zbyt podobne do któregoś już zadanego tej osobie.
  const prevQuestions = previousProsecutorQuestions(ctx.messages, ctx.target.id);
  const loopCheck = looksLikePreviousQuestion(trimmed, prevQuestions);
  if (loopCheck.loop) return { ok: false, fail: { reason: 'loop', matchedPrev: loopCheck.matchedPrev } };

  // Imię i nazwisko w jednym przypadku („Jana Nowak" → „Jana Nowaka").
  return { ok: true, text: alignNameForms(trimmed, [...ctx.caseData.suspects, ...(ctx.caseData.victim ? [ctx.caseData.victim] : [])]) };
}

/** Bramka pytania: reguły kodu (`validateQuestion`), a po nich drugie spojrzenie (`QuestionCheck`) —
 *  forma na „ty" w trybie rozkazującym i to samo pytanie innymi słowami do osoby, która już na nie
 *  odpowiedziała. Powtórzenie sprawdzamy tylko w pytaniu z WOLNYM wyborem tematu: wątek narzucony przez
 *  maszynę stanów (dociśnięcie sprzeczności, okazanie dowodu) jest celowy. */
async function acceptQuestion(
  raw: string,
  ctx: ProsecutorQuestionContext
): Promise<{ ok: true; text: string } | { ok: false; fail: ValidationFail }> {
  const v = validateQuestion(raw, ctx);
  if (v.ok !== true) return v;
  const names = [...ctx.caseData.suspects.map((s) => s.fullName), ctx.caseData.victim?.fullName ?? ''];
  const look = await secondLook(v.text, {
    messages: ctx.messages ?? [],
    targetId: ctx.target.id,
    names,
    checkRepeat: !ctx.forcedFocus && !ctx.citedEvidence,
  });
  if (!look) return v;
  if ('informal' in look) return { ok: false, fail: { reason: 'informal', hits: look.informal } };
  console.warn('[Prosecutor] to samo pytanie innymi słowami — ponawiam:', v.text);
  return { ok: false, fail: { reason: 'loop', matchedPrev: look.repeat } };
}

/** Najmniej tyle kolejnych słów z czyjejś odpowiedzi poza cudzysłowem to przepisane zeznanie. */
const UNQUOTED_RUN_WORDS = 5;

/** Fragment pytania POZA cudzysłowem, który dosłownie powtarza co najmniej pięć kolejnych słów
 *  z odpowiedzi kogokolwiek — albo `null`. Reguła strukturalna: przytoczone słowa idą w „…",
 *  a streszczenie jest własnymi słowami prokuratora w trzeciej osobie. */
export function unquotedCitation(text: string, ctx: ProsecutorQuestionContext): string | null {
  const outside = splitQuotes(text)
    .filter((part) => !part.quoted)
    .map((part) => part.text)
    .join(' … ');
  for (const m of (ctx.messages ?? []).filter((x) => x.sender === 'suspect')) {
    if (sharesVerbatimRun(outside, m.text, UNQUOTED_RUN_WORDS)) return m.text.slice(0, 80);
  }
  // Słowo w pierwszej osobie czasu przeszłego („wychodziłam") spoza cudzysłowu, które padło w czyimś
  // zeznaniu: prokurator mówi o świadku w trzeciej osobie, więc to wpleciony fragment zeznania.
  for (const word of outside.match(/[a-ząćęłńóśźż]+ł(?:em|am)(?![a-ząćęłńóśźż])/gi) ?? []) {
    const own = new RegExp(`(?<![a-ząćęłńóśźż])${word}(?![a-ząćęłńóśźż])`, 'i');
    if ((ctx.messages ?? []).some((m) => m.sender === 'suspect' && own.test(m.text))) return word;
  }
  // Słowa przytoczone W aktach (treść wiadomości, wpis w notatce) — w opisie dowodu stoją w cudzysłowie,
  // więc i w pytaniu muszą. Nazwa dowodu i jego zwykły opis się nie liczą.
  for (const e of ctx.caseData?.keyEvidence ?? []) {
    for (const part of splitQuotes(e.description ?? '')) {
      if (part.quoted && sharesVerbatimRun(outside, part.text, UNQUOTED_RUN_WORDS)) return part.text.slice(0, 80);
    }
  }
  return null;
}

/** Pierwszy cytat w pytaniu (co najmniej trzy słowa), który nie padł ani w protokole, ani w aktach. */
export function unsourcedQuote(text: string, ctx: ProsecutorQuestionContext): string | null {
  const sources = [
    ...(ctx.messages ?? []).filter((m) => m.sender === 'suspect').map((m) => m.text),
    ...(ctx.caseData?.keyEvidence ?? []).flatMap((e) => [e.label ?? '', e.description ?? '', e.confrontation?.text ?? '']),
    ctx.caseData?.synopsis ?? '',
  ];
  for (const part of splitQuotes(text)) {
    if (!part.quoted || part.text.trim().split(/\s+/).length < 3) continue;
    if (!sources.some((src) => quoteAppearsInText(part.text, src))) return part.text;
  }
  return null;
}

/** Dyscyplina pytania — wspólna dla każdego promptu prokuratora.
 *
 *  Bez tych zasad model pyta o domysły świadka („kto Pana zdaniem…"), buduje pytania na własnych
 *  przypuszczeniach, przypisuje świadkowi wrażenia, których ten nie wyraził, i tej samej osobie kilka
 *  razy zadaje pytanie „czy ktoś może to potwierdzić". To zasady procedury, więc obowiązują w każdym
 *  pytaniu, niezależnie od fazy i sprawy. */
export const QUESTION_DISCIPLINE = `- Pytaj o to, co świadek WIDZIAŁ, SŁYSZAŁ, ZROBIŁ albo WIE z własnej obserwacji — NIE o jego domysły,
  przypuszczenia ani opinie o innych osobach.
- Opieraj pytanie WYŁĄCZNIE na tym, co padło w protokole albo jest w materiale sprawy — nie na własnych
  przypuszczeniach.
- NIE przypisuj świadkowi wrażeń, emocji, ocen ani słów, których sam nie wypowiedział.
- Pytanie, czy ktoś może potwierdzić wersję świadka, zadajesz tej osobie NAJWYŻEJ RAZ w całym przesłuchaniu —
  jeśli jest już na liście wcześniejszych pytań, zapytaj o coś innego.
- NIE zakładaj w pytaniu osób, miejsc ani zdarzeń, których nie ma w protokole ani w aktach (np. „sąsiad, który mógł
  Panią widzieć", gdy nikt takiego nie wymienił).
- Przywołując czyjeś słowa, cytuj je DOSŁOWNIE w cudzysłowie „…" i podawaj osobę, która je wypowiedziała.
  Osoby, godziny i dowody podawaj dokładnie tak, jak stoją w źródle — nie łącz faktów z różnych wypowiedzi.
- NIE zakładaj w pytaniu jako FAKTU tego, co twierdzi tylko jeden świadek, ani tego, czemu przeczy dowód z akt.
  Przywołaj to jako jego twierdzenie („świadek X twierdzi, że…") albo zapytaj o to wprost.
- NIE twierdź samodzielnie, że wypowiedzi się wykluczają. Rozbieżność wolno wskazać tylko wtedy, gdy instrukcja
  podaje oba cytaty — wtedy zacytuj oba. Brak informacji nie jest rozbieżnością.`;

/** Losowo wybiera 1-2 z deepeningTemplates lub używa generic templates jako fallback.
 *  Fallback jest odmieniony wg płci świadka — bez ukośników („zachowała / zachował Pani/Pan"),
 *  które model przepisywałby wprost do pytania. */
function pickDeepeningOptions(ctx: ProsecutorQuestionContext): string[] {
  const pool = ctx.deepeningTemplates;
  if (pool && pool.length > 0) {
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 2);
  }
  // Pytania o NOWĄ informację — nie „czy zachował Pan paragon…" ani „czy ktoś inny może to potwierdzić"
  // po dowodzie, który sam jest potwierdzeniem, i nie bez odniesienia („tę kwestię").
  return [
    'co dokładnie działo się bezpośrednio przed tym i bezpośrednio po tym, o czym świadek mówił',
    'kto jeszcze był wtedy w pobliżu i co robił',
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
      ? `\nDOZWOLONE NOWE TEMATY (wybierz JEDEN który JESZCZE NIE był pytany):\n${ctx.availableTopics.map((t) => `  - ${t}`).join('\n')}\n`
      : '';

  const evidenceBlock = ctx.citedEvidence
    ? `\nDOWÓD DO KONFRONTACJI: ${inQuotes(ctx.citedEvidence.label)} (cytuj WYŁĄCZNIE poniższą treść — NIE dodawaj własnych szczegółów):\n  Treść: "${ctx.citedEvidence.text}"\n  Pytanie MUSI nazwać ten dowód i odnieść go do tego, co świadek SAM powiedział. Jeśli dowód jest ZGODNY z wersją świadka — NIE pytaj, czy ktoś to potwierdzi; zapytaj o szczegół, którego dowód nie obejmuje (co działo się dalej, kto jeszcze był obecny).\n  ZAKAZ dodawania szczegółów lokalizacji, czasu, osób spoza powyższej treści. Jeśli świadek nie wspomniał miejsca, NIE zakładaj go.\n`
    : '';

  const unknownBlock = ctx.citedEvidence
    ? ''
    : coverage.unknown.length > 0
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
MOŻESZ ją wykorzystać formułując pytanie typu: "Świadek X zeznał, że … (streszczenie w trzeciej osobie), a ${ctx.target.gender === 'F' ? 'Pani' : 'Pan'} — że … . Jak to wyjaśnić?".
Słowa świadków cytuj WYŁĄCZNIE w cudzysłowie „…"; bez cudzysłowu — tylko streszczenie w trzeciej osobie.
Nie używaj jednak każdej sprzeczności na siłę — tylko gdy pasuje do tematu tury.
`
      : '';

  // Pełny kontekst sprawy zamiast samego imienia ofiary: synopsis, profil świadka i chronologia
  // z formularza.
  const victimBlock = `\n═══ KONTEKST SPRAWY ═══
${buildCaseContextBlock(ctx.caseData, ctx.target)}
ZAWSZE używaj wyłącznie imienia i nazwiska "${ctx.caseData.victim.fullName}" mówiąc o ofierze. NIGDY nie wymyślaj innych imion.
`;

  return `Jesteś prokuratorem w polskim procesie karnym. Sformułuj JEDNO pytanie. Maksymalnie 2 zdania.
${victimBlock}${ctx.established ? `\n${ctx.established}\n` : ''}${ledgerBlock}${availableTopicsBlock}${unknownBlock}${knownBlock}${evidenceBlock}${crossWitnessBlock}
ZASADY:
- Zwracaj się do świadka: "${addressing}". Płeć ${genderHint}.
- Polski język prokuratorski, formalny.
- NIE powtarzaj poprzednich pytań — używaj zupełnie innego słownictwa niż w poprzednich turach do tej osoby.
- NIE atrybuuj świadkowi wypowiedzi innych osób.
- NIE wymyślaj dowodów spoza opisu sprawy.
${QUESTION_DISCIPLINE}

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu "Pytanie:", bez cudzysłowów, bez komentarza.${warningBlock}`;
}

function buildRetryWarning(fail: ValidationFail, ctx: ProsecutorQuestionContext): string | null {
  if (fail.reason === 'garbled') {
    return `═══ POPRZEDNIA GENERACJA BYŁA NIECZYTELNA ═══
Zwróć WYŁĄCZNIE treść pytania po polsku, bez żadnych innych znaków czy fragmentów.
Fragmenty zdania NIE MOGĄ się skleić: cytat zamknij cudzysłowem, a informację o tym, kto te słowa
wypowiedział, oddziel spacją i przecinkiem („…nie wychodziłem", jak zeznał Jan Kowalski).`;
  }
  if (fail.reason === 'loop' && fail.matchedPrev) {
    const forbiddenWords = Array.from(bigramsOf(fail.matchedPrev))
      .slice(0, 10)
      .map((b) => b.replace('_', ' '))
      .join(', ');
    return `═══ KRYTYCZNE OSTRZEŻENIE — POPRZEDNIA PRÓBA POWTARZAŁA POPRZEDNIE PYTANIE ═══
Pytałeś już o to samo wcześniej: „${fail.matchedPrev.slice(0, 240)}" — i świadek na to odpowiedział.
Zapytaj o coś, czego ta osoba JESZCZE nie wyjaśniła. Inne słowa przy tym samym temacie to nadal powtórzenie.
ZAKAZ używania fraz: ${forbiddenWords}.`;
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
  if (fail.reason === 'unsourced_quote') {
    return `═══ POPRZEDNIA PRÓBA ZACYTOWAŁA SŁOWA, KTÓRE NIE PADŁY („${fail.hits?.[0] ?? ''}") ═══
W cudzysłowie wolno umieścić WYŁĄCZNIE słowa, które dosłownie padły w protokole albo stoją w aktach. Nie
przypisuj świadkowi opisu, którego nie złożył — zapytaj wprost o fakt.`;
  }
  if (fail.reason === 'unquoted_citation') {
    return `═══ POPRZEDNIA PRÓBA WPLOTŁA SŁOWA Z ZEZNAŃ BEZ CUDZYSŁOWU ═══
Przytaczając czyjeś słowa, ujmij je DOSŁOWNIE w cudzysłów „…" i podaj, kto je wypowiedział. Jeśli nie cytujesz —
streść je własnymi słowami w trzeciej osobie („świadek zeznał, że nie widział nikogo"). Nigdy nie mów
w pierwszej osobie świadka („zaniosłem", „nie mogłem widzieć") poza cudzysłowem.`;
  }
  if (fail.reason === 'foreign_time') {
    return `═══ POPRZEDNIA PRÓBA PODAŁA GODZINĘ, KTÓREJ NIE MA W MATERIALE (${(fail.hits ?? []).join(', ')}) ═══
Godziny podawaj wyłącznie tak, jak padły w protokole albo stoją w aktach.`;
  }
  if (fail.reason === 'others_time') {
    return `═══ POPRZEDNIA PRÓBA PRZYPISAŁA ŚWIADKOWI CUDZĄ GODZINĘ (${(fail.hits ?? []).join(', ')}) ═══
Tę godzinę podała inna osoba, nie ${buildAddressing(ctx.target)}. Godziny o samym świadku podawaj tak, jak ON je
podał albo jak stoją w aktach. Cudzą godzinę wolno przytoczyć tylko razem z jej autorem („X zeznał, że o …").`;
  }
  if (fail.reason === 'speculative') {
    return `═══ POPRZEDNIA PRÓBA PYTAŁA O DOMYSŁ („${fail.hits?.[0] ?? ''}") ═══
Świadek zeznaje o tym, co SAM widział, słyszał albo wie — nie o to, kim ktoś mógł być ani co mogło się stać.
Zapytaj o fakt: co świadek widział lub słyszał, z kim rozmawiał, co wie i skąd.`;
  }
  if (fail.reason === 'wrong_attribution') {
    const who = fail.hits?.[0] ?? 'wskazana osoba';
    return `═══ POPRZEDNIA PRÓBA PODPISAŁA CYTAT NIEWŁAŚCIWYM NAZWISKIEM (${who}) ═══
Przypisałeś tej osobie słowa, których ona nie wypowiedziała. Cytuj WYŁĄCZNIE to, co dana osoba
naprawdę powiedziała w materiale powyżej, albo nie podawaj autora wcale i zapytaj wprost o fakt.`;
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
    // W pytaniach szczegółowych dowód nie jest tematem — przedstawi go faza konfrontacji. Gdyby tu
    // wygrywał, osoba z dowodami nigdy nie dostałaby pytania o relację z ofiarą.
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
    • "powrót na Podchorążych" — którędy wracał i o której był na miejscu, NIE PODANE

KRYTYCZNE ZAKAZY:
- ZAKAZ pytania o cokolwiek z Typu A (świadek już to podał).
- ZAKAZ wymyślania faktów których świadek NIE wymienił (nowe imiona, miejsca, marki samochodów).
- ZAKAZ używania wiedzy zewnętrznej o sprawie której świadek nie poruszył.

KROK 2 — CEL TEGO KONKRETNEGO PYTANIA (ważniejszy niż sam wybór elementu Typu B):
${focusBlock}

ZASADY PYTANIA:
${QUESTION_DISCIPLINE}

ZWRACANIE SIĘ: "${addressing}". Płeć ${ctx.target.gender === 'F' ? 'kobieca' : 'męska'}.
Polski język prokuratorski, formalny. Max 2 zdania.

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu, bez cudzysłowów, bez komentarza.`;

  const userContent = `Sformułuj pytanie pogłębiające do ${ctx.target.id} (${ctx.target.fullName}) o coś co właśnie powiedział.`;

  try {
    const raw = await callLLM(system, userContent, 0.5, 250, MODEL_PROSECUTOR);
    const v = await acceptQuestion(raw, ctx);
    if (v.ok === true) return { text: v.text, ...tracker };

    // Ponowienie obsługuje KAŻDY powód odrzucenia, nie tylko zapętlenie — model dostaje konkretną wskazówkę
    // i zwykle poprawia pytanie za drugim razem.
    const retryWarning = buildRetryWarning(v.fail, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor extract] ${v.fail.reason}, ponawiam z ostrzeżeniem`);
      const raw2 = await callLLM(`${system}\n\n${retryWarning}`, userContent, 0.45, 250, MODEL_PROSECUTOR);
      const v2 = await acceptQuestion(raw2, ctx);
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
${QUESTION_DISCIPLINE}
Zwracaj się do świadka: "${addressing}". Maksymalnie 2 zdania. Formalny język prokuratorski.

ODPOWIEDZ TYLKO TREŚCIĄ PYTANIA. Bez prefiksu, bez cudzysłowów.`;

  // Pytanie weryfikacyjne przechodzi przez tę samą bramkę co każde inne (rejestr, zapętlenie, cudze słowa),
  // nie tylko przez limit długości.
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
    const v = await acceptQuestion(raw, ctx);
    if (v.ok === true) return v.text;

    const retryWarning = buildRetryWarning(v.fail, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor verification] ${v.fail.reason}, ponawiam z ostrzeżeniem`);
      const raw2 = await callLLM(`${system}\n\n${retryWarning}`, userContent, 0.45, 250, MODEL_PROSECUTOR);
      const v2 = await acceptQuestion(raw2, ctx);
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

  const userContent = `Sformułuj następne pytanie prokuratora do świadka ${ctx.target.id} (${ctx.target.fullName}).`;

  try {
    const system1 = buildSystemPrompt(ctx, coverage);
    const raw1 = await callLLM(system1, userContent, 0.5, 300, MODEL_PROSECUTOR);
    const v1 = await acceptQuestion(raw1, ctx);
    if (v1.ok === true) return { text: v1.text, ...tracker };

    const fail1 = v1.fail;
    const retryWarning = buildRetryWarning(fail1, ctx);
    if (retryWarning) {
      console.warn(`[Prosecutor] ${fail1.reason} detected, retrying with hard warning`);
      const system2 = buildSystemPrompt(ctx, coverage, retryWarning);
      const raw2 = await callLLM(system2, userContent, 0.45, 300, MODEL_PROSECUTOR);
      const v2 = await acceptQuestion(raw2, ctx);
      if (v2.ok === true) return { text: v2.text, ...tracker };
    }

    return null;
  } catch (e) {
    console.warn('[Prosecutor] LLM call failed, fallback to script:', e);
    return null;
  }
}
