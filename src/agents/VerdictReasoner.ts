import { Message, CaseData, CrossWitnessContradiction, VerdictReasoning, SuspectId, AdmissionScope, ActCircumstance, MotiveKind } from '../types';
import { inQuotes } from '../lib/quoteParts';
import { restatesAct } from './Parser';
import { speaksOfSelf } from '../lib/reportedSpeech';
import { asReading, readsAsOwnAct, type AdmissionReader } from './AdmissionCheck';
import { callLLMJson, LLMJsonError, MODEL_PROSECUTOR, type LLMFailure } from './llmClient';
import { buildCaseContextBlock } from './caseContext';
import { resolveSuspectRef } from '../lib/suspectIds';
import { humanizeRefs } from '../lib/evidenceRefs';
import { allSuspectLinks } from '../lib/suspectLinks';
import { sameQuote, statementsMatch } from '../lib/textLabels';
import {
  caseClockTimes,
  caseVocabulary,
  FOREIGN_WORD_LIMIT,
  foreignClockTimes,
  foreignWords,
  inventedEvidenceKinds,
  PROSE_FOREIGN_LIMIT,
} from '../lib/caseVocabulary';
import { cleanQuote } from '../lib/quoteClean';
import { anchorInAnswers, anchorQuote } from '../lib/quoteAnchor';
import { toDetectedLies, toWitnessSupport, type Findings } from '../lib/findings';
import { sentenceIndexOf, sentencesOf } from '../lib/sentences';
import type { CaseRegistry, Fact } from '../lib/facts';
import { establishedFactsFrom, logicalChainFrom, materialAgainst, summaryFor } from '../lib/reportFromFindings';
import { accusativeOf, genitiveOf } from '../lib/polishNames';

type Standing = VerdictReasoning['perSuspect'][number]['standing'];
type EstablishedFact = VerdictReasoning['establishedFacts'][number];

const STANDINGS = new Set<string>(['accused', 'cleared', 'unresolved']);

/** Limity znakowe żyją TYLKO tutaj, nie w prompcie — 70B traktuje każdy limit jak dodatkowe
 *  ograniczenie do pilnowania i gubi przy tym treść merytoryczną. */
const CHARGE_LIMIT = 150;
const RATIONALE_LIMIT = 320;
const JUSTIFICATION_LIMIT = 1400;
const MOTIVE_LIMIT = 400;
const SUMMARY_LIMIT = 240;
const LIE_LIMIT = 200;
const LEGAL_LIMIT = 100;
const ADMISSION_LIMIT = 220;

/** Słowa, którymi model zapisuje „nie ustaliłem motywu" w polu tekstowym zamiast zwrócić null. */
const MOTIVE_NULLS = new Set(['', 'null', 'none', 'brak', 'brak danych', 'nieustalony', 'nieustalone', 'nieznany', 'nie ustalono', '-']);

const NO_ACCUSED_NAME = '(brak jednoznacznego wskazania)';

/** Uzasadnienie po awarii parsowania. Techniczna porażka NIGDY nie może wyglądać jak
 *  rozważona decyzja prokuratora. */
const TECHNICAL_JUSTIFICATION =
  'Nie udało się uzyskać pełnej analizy modelu — odpowiedź była niekompletna albo nie przyszła na czas. ' +
  'Werdykt nierozstrzygnięty z przyczyn technicznych, nie merytorycznych.';

/** Werdykt to największy prompt i najdłuższa odpowiedź w całej sesji (pełny transkrypt, katalog
 *  dowodów, JSON z 13 polami). Domyślne 45 s bywa za mało, a wtedy przepada CAŁA analiza —
 *  razem z przyznaniem się, które jest w transkrypcie. */
const VERDICT_TIMEOUT_MS = 120_000;

const DEFAULT_CHARGE = 'Brak rozstrzygnięcia — odpowiedź modelu była niekompletna.';
const ADMISSION_CHARGE = 'Kwalifikacja do ustalenia — zarejestrowano przyznanie się do czynu';
const ADMISSION_RATIONALE =
  'Wskazanie wynika z przyznania się do czynu potwierdzonego dosłownym cytatem w protokole; ' +
  'przepis trzeba dobrać do okoliczności opisanych w przyznaniu (zamiar, nagłe wzburzenie, skutek nieumyślny).';

/** Dodatkowy materiał spoza transkryptu, zebrany deterministycznie przez aplikację. */
export interface VerdictExtras {
  /** Przyznania się zarejestrowane w przesłuchaniu (Parser, z cytatem sprawdzonym w odpowiedzi). */
  admissions?: Array<{ suspectId: string; quote: string; scope?: AdmissionScope }>;
  /** Powody podane przez same osoby — dosłowne cytaty sprawdzone w odpowiedzi, z kategorią. */
  motives?: Array<{ suspectId: string; quote: string; kind?: MotiveKind }>;
  /** Okoliczności czynu opisane przez same osoby (nagłe emocje, brak zamiaru, plan). */
  circumstances?: Array<ActCircumstance & { suspectId: string }>;
  /** Fakty z akt — źródło sekcji „ustalone fakty". */
  evidenceFacts?: Fact[];
  /** Odwołane wcześniejsze wersje: osoba sama przyznała fakt, któremu zaprzeczała, albo zaprzeczyła
   *  temu, co pokazuje okazany dowód. `relevance` mówi, czy obalony dowód dotyczy SAMEGO czynu
   *  (wtedy `charge`), czy sprawy ubocznej — bez niego każde takie kłamstwo byłoby poboczne. */
  retractions?: Array<{
    suspectId: string;
    quote: string;
    earlierClaim?: string;
    evidenceId?: string;
    relevance?: VerdictReasoning['detectedLies'][number]['relevance'];
  }>;
  /** Ustalenia silnika faktów — JEDYNE źródło kłamstw i potwierdzeń między świadkami. */
  findings?: Findings;
  /** Czy fakty z akt były dostępne przy liczeniu ustaleń. */
  relationAnalysis?: 'ok' | 'unavailable';
  /** Fakty z zeznań — źródło podstawy motywu (ustalony konflikt z ofiarą). */
  claims?: Fact[];
  /** Rejestr sprawy — nazwa miejsca zdarzenia w toku rozumowania. */
  registry?: CaseRegistry;
  /** Drugie odczytanie (70B) do kontroli zamiaru przy werdykcie — podstawiane w testach. */
  intentReader?: AdmissionReader;
}

/** Najwięcej odpowiedzi z przyznaniem czytanych przy werdykcie pod kątem zamiaru. */
const INTENT_ANSWERS = 2;

/** Kontrola zamiaru przy werdykcie — siatka bezpieczeństwa. Osoba przyznała się do ataku, a z tur
 *  przesłuchania nie przyszła okoliczność „brak zamiaru": odczyt w turze mógł zawieść (długa odpowiedź,
 *  model nazwał „chciałem go tylko odsunąć" emocją), a od zamiaru zależy, czy to w ogóle zabójstwo.
 *  Dla każdej osoby z przyznaniem do czynu: jedno krótkie pytanie (70B) o każdą z jej odpowiedzi z faktem
 *  ataku; przyjmowany jest wyłącznie fragment, który padł dosłownie. */
export async function withIntentCheck(messages: Message[], caseData: CaseData, extras: VerdictExtras): Promise<VerdictExtras> {
  const reader = extras.intentReader ?? readsAsOwnAct;
  const circumstances = extras.circumstances ?? [];
  const admitted = Array.from(new Set((extras.admissions ?? []).filter((a) => a.scope === 'act').map((a) => a.suspectId)));
  const found: Array<ActCircumstance & { suspectId: string }> = [];
  for (const suspectId of admitted) {
    if (circumstances.some((c) => c.suspectId === suspectId && c.kind === 'no_intent')) continue;
    const actAnswers = new Set(
      (extras.claims ?? [])
        .filter(
          (f) =>
            f.origin.kind === 'testimony' &&
            f.origin.speakerId === suspectId &&
            f.polarity === 'affirmed' &&
            ((f.predicate === 'violence' && f.object === 'victim') || f.crimeLink === 'act')
        )
        .map((f) => (f.origin.kind === 'testimony' ? f.origin.messageId : ''))
    );
    const answers = messages.filter((m) => m.sender === 'suspect' && m.suspectId === suspectId && actAnswers.has(m.id)).slice(-INTENT_ANSWERS);
    const speakerName = caseData.suspects.find((s) => s.id === suspectId)?.fullName ?? suspectId;
    for (const m of answers) {
      try {
        const reading = asReading(
          await reader({ sentence: '', question: '', speakerName, victimName: caseData.victim?.fullName ?? 'ofiara', claim: '', scope: 'intent', answer: m.text })
        );
        const quote = reading.noIntent ? anchorQuote(reading.noIntent, m.text)?.text.slice(0, 220) : undefined;
        if (quote && !found.some((c) => c.quote === quote)) found.push({ suspectId, kind: 'no_intent', quote });
      } catch (e) {
        console.warn('[VerdictReasoner] kontrola zamiaru nieudana:', e);
      }
    }
  }
  return found.length > 0 ? { ...extras, circumstances: [...circumstances, ...found] } : extras;
}

/** Ta sama wypowiedź jako okoliczność dwa razy (z Parsera i od modelu werdyktu) — raz; gdy raz jest
 *  „nagłymi emocjami", a raz „brakiem zamiaru", zostaje brak zamiaru (to on decyduje o kwalifikacji). */
function uniqueCircumstances<T extends ActCircumstance & { suspectId: string }>(list: T[]): T[] {
  const out: T[] = [];
  for (const c of list) {
    const i = out.findIndex((x) => x.suspectId === c.suspectId && sameQuote(x.quote, c.quote));
    if (i < 0) out.push(c);
    else if (c.kind === 'no_intent' && out[i].kind !== 'no_intent') out[i] = c;
  }
  return out;
}

/** Cytaty bez powtórzeń — ta sama wypowiedź w wersji uciętej i pełnej liczy się raz (pełna). */
function uniqueQuotes(quotes: string[]): string[] {
  const out: string[] = [];
  for (const q of quotes.map((x) => x.trim()).filter(Boolean)) {
    const i = out.findIndex((x) => sameQuote(x, q));
    if (i < 0) out.push(q);
    else if (q.length > out[i].length) out[i] = q;
  }
  return out;
}

function nameOf(caseData: CaseData, id: string): string {
  return caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
}

function buildFullTranscript(messages: Message[], caseData: CaseData): string {
  return messages
    .filter((m) => !m.isAdmonition)
    .map((m) => {
      // Adresat pytania jest częścią faktu: odpowiedź „nie było mnie tam" znaczy co innego,
      // gdy pytanie dotyczyło odcisku palca, a co innego, gdy dotyczyło kolacji.
      if (m.sender === 'prosecutor') return `PROKURATOR → ${nameOf(caseData, m.suspectId)}: ${m.text}`;
      return `${nameOf(caseData, m.suspectId)} [${m.suspectId}]: ${m.text}`;
    })
    .join('\n');
}

/** Katalog dowodów podawany werdyktowi — WSZYSTKIE dowody z akt, nie tylko przedstawione.
 *  Zawiera, KOGO dowód dotyczy, i czy go PRZEDSTAWIONO. Eksportowane do testów: ten katalog
 *  decyduje, czy materiał w ogóle dociera do wyrokowania. */
export function buildEvidenceCatalog(caseData: CaseData, messages: Message[] = []): string {
  const presented = new Set(
    messages.filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId).map((m) => m.citedEvidenceId as string)
  );
  const rows = (caseData.keyEvidence ?? []).map((e) => {
    const who =
      (e.suspectIds ?? []).length > 0
        ? e.suspectIds.map((id) => `${nameOf(caseData, id)} [${id}]`).join(', ')
        : 'nie przypisano do konkretnej osoby';
    const status =
      e.kind === 'scene'
        ? 'miejsce znalezienia ciała — kontekst zdarzenia'
        : presented.has(e.id)
          ? 'przedstawiony w przesłuchaniu'
          : 'NIE przedstawiony w przesłuchaniu, ale jest w aktach i się liczy';
    // „Powiązany w aktach" zamiast „dotyczy": przypisanie osoby do dowodu przez autora sprawy mówi,
    // kogo dowód ma sprawdzić, a nie że ją obciąża — model czytał „dotyczy" jako materiał przeciwko.
    return `  ${e.id} (${e.label})${e.time ? ` [${e.time}]` : ''} — powiązany w aktach z: ${who} (samo powiązanie nie obciąża); status: ${status}.\n      ${e.description}`;
  });
  return rows.length > 0 ? rows.join('\n') : '  (katalog pusty — brak dowodów rzeczowych)';
}

function buildCrossWitnessBlock(contradictions: CrossWitnessContradiction[], caseData: CaseData): string {
  if (contradictions.length === 0) return '  (brak wykrytych krzyżowych sprzeczności)';
  return contradictions
    .map((c) => {
      const nameA = nameOf(caseData, c.statementA.suspectId);
      const nameB = nameOf(caseData, c.statementB.suspectId);
      return `  • ${c.topic} [${c.severity}]:\n      ${nameA}: "${c.statementA.text}"\n      ${nameB}: "${c.statementB.text}"\n      Konflikt: ${c.reasoning}`;
    })
    .join('\n');
}

function buildAdmissionsBlock(admissions: VerdictExtras['admissions'], caseData: CaseData): string {
  const list = [...(admissions ?? [])].sort((a, b) => (a.scope === 'element' ? 1 : 0) - (b.scope === 'element' ? 1 : 0));
  if (list.length === 0) return '  (nikt się nie przyznał)';
  return list
    .map((a) => `  • ${nameOf(caseData, a.suspectId)} [${a.suspectId}] — ${a.scope === 'element' ? 'element czynu' : 'DO CZYNU'}: „${a.quote}"`)
    .join('\n');
}

function buildMotivesBlock(motives: VerdictExtras['motives'], caseData: CaseData): string {
  const list = motives ?? [];
  if (list.length === 0) return '  (nikt nie podał powodu wprost)';
  return list.map((m) => `  • ${nameOf(caseData, m.suspectId)} [${m.suspectId}]: „${m.quote}"`).join('\n');
}

/** Kłamstwa ustalone przez silnik z faktów — model dostaje je jako materiał, a nie ustala sam. */
function buildEngineLiesBlock(findings: Findings | undefined, caseData: CaseData): string {
  const lies = toDetectedLies(findings, caseData);
  if (lies.length === 0) return '  (brak)';
  return lies
    .map(
      (l) =>
        `  • ${nameOf(caseData, l.suspectId ?? '')} [${l.suspectId}] twierdził(a): „${l.statement}" — ${l.evidenceContradicting}` +
        ` [${l.relevance === 'charge' ? 'dotyczy czynu' : 'sprawa uboczna'}]`
    )
    .join('\n');
}

/** Potwierdzenia wersji jednej osoby przez inną — ustalone przez silnik z faktów. */
function buildWitnessSupportBlock(findings: Findings | undefined, caseData: CaseData): string {
  const support = toWitnessSupport(findings, caseData);
  if (support.length === 0) return '  (brak)';
  return support
    .map((c) => `  • ${c.fact} — potwierdza: ${c.confirmedBy.map((id) => nameOf(caseData, id)).join(', ')}`)
    .join('\n');
}

function buildRetractionsBlock(retractions: VerdictExtras['retractions'], caseData: CaseData): string {
  const list = retractions ?? [];
  if (list.length === 0) return '  (brak)';
  return list
    .map((r) => {
      const ev = r.evidenceId ? caseData.keyEvidence.find((e) => e.id === r.evidenceId) : undefined;
      const before = r.earlierClaim ? `wcześniej: „${r.earlierClaim}"; ` : '';
      const female = caseData.suspects.find((s) => s.id === r.suspectId)?.gender === 'F';
      return `  • ${nameOf(caseData, r.suspectId)} [${r.suspectId}] — ${before}${ev ? `po okazaniu ${inQuotes(ev.label)} ` : ''}${female ? 'przyznała' : 'przyznał'}: „${r.quote}"`;
    })
    .join('\n');
}

/** Okoliczności czynu w słowach samych osób — kategorie nadane przez Parser, cytaty sprawdzone. */
const CIRCUMSTANCE_LABEL: Record<ActCircumstance['kind'], string> = {
  sudden_emotion: 'nagłe emocje',
  no_intent: 'brak zamiaru skutku',
  planned: 'działanie zaplanowane',
};

function buildCircumstancesBlock(circumstances: VerdictExtras['circumstances'], caseData: CaseData): string {
  const list = circumstances ?? [];
  if (list.length === 0) return '  (brak)';
  return list.map((c) => `  • ${nameOf(caseData, c.suspectId)} — ${CIRCUMSTANCE_LABEL[c.kind]}: „${c.quote}"`).join('\n');
}

/** Odpowiedzi oznaczone jako wymijające — z pytaniem, na które padły. */
function buildEvasiveBlock(messages: Message[], caseData: CaseData): string {
  const rows: string[] = [];
  messages.forEach((m, idx) => {
    if (m.sender !== 'suspect' || !m.isEvasive) return;
    let question = '';
    for (let i = idx - 1; i >= 0; i--) {
      const q = messages[i];
      if (q.sender === 'prosecutor' && !q.isAdmonition && q.suspectId === m.suspectId) {
        question = q.text;
        break;
      }
    }
    rows.push(`  • ${nameOf(caseData, m.suspectId)} — pytanie: „${question}" → odpowiedź: „${m.text}"`);
  });
  return rows.length > 0 ? rows.slice(0, 8).join('\n') : '  (brak)';
}

function buildLinksBlock(messages: Message[], caseData: CaseData, crossWitness: CrossWitnessContradiction[]): string {
  const links = allSuspectLinks(messages, caseData, crossWitness);
  if (links.length === 0) return '  (brak powiązań wynikających z materiału)';
  return links.map((l) => `  • ${nameOf(caseData, l.aId)} ↔ ${nameOf(caseData, l.bId)}: ${l.reason}`).join('\n');
}

/** Kwalifikacja dobierana do ustaleń, nie do najcięższego wariantu. */
const QUALIFICATION_GUIDE = `═══ KWALIFIKACJA CZYNU — dobierz do tego, co ustalono, nie do najcięższego wariantu ═══
  • Art. 148 §1 KK — zabójstwo (umyślne pozbawienie życia).
  • Art. 148 §2 KK — zabójstwo kwalifikowane (m.in. ze szczególnym okrucieństwem, w związku z rozbojem,
    z motywacji zasługującej na szczególne potępienie).
  • Art. 148 §4 KK — zabójstwo pod wpływem silnego wzburzenia usprawiedliwionego okolicznościami.
  • Art. 156 §3 KK — ciężki uszczerbek na zdrowiu, którego następstwem jest śmierć (zamiar obejmował
    obrażenia, nie śmierć).
  • Art. 155 KK — nieumyślne spowodowanie śmierci.
  • Art. 158 §3 KK — udział w bójce lub pobiciu ze skutkiem śmiertelnym.
Kryterium z przesłuchania: planowanie albo przygotowanie PRZED czynem → zamiar (148 §1 lub §2).
Zacieranie śladów PO czynie (np. upozorowanie włamania) świadczy o świadomości winy, a nie o premedytacji.
Gdy sprawca opisuje nagłą utratę kontroli w kłótni („nie planowałem", „wymknęło się spod kontroli"),
rozważ art. 148 §4 albo 156 §3 i w chargeRationale napisz, dlaczego wybierasz ten, a nie inny przepis.
Gdy sprawca opisuje, że NIE CHCIAŁ skutku (np. cios albo pchnięcie, po którym ofiara upadła i doznała urazu), a nic
w materiale nie wskazuje zamiaru pozbawienia życia ani przygotowania — to NIE jest art. 148: wybierz art. 155 KK
(nieumyślne spowodowanie śmierci) albo art. 156 §3 KK (gdy zamiar obejmował ciężkie obrażenia).
Art. 9 §1 KK (umyślność) wpisuj do legalBasis tylko wtedy, gdy przyjmujesz zamiar.
Uzasadniaj wybrany przepis POZYTYWNIE — tym, co ustalono. NIE pisz, że materiał czegoś nie opisuje
(„nie opisuje nagłego wzburzenia", „brak podstaw do art. 148 §4"): okoliczności łagodzące sprawdza
osobno silnik i sam dopisuje uwagę, a dwa sprzeczne zdania w jednym akapicie psują cały dokument.`;

/** JEDEN przykład, nie dwa: przy dwóch 70B dopasowuje sprawę do bliższego wzorca. Przykład celowo
 *  oskarża DRUGĄ osobę z listy, ma motive: null i pokazuje kłamstwo osoby OCZYSZCZONEJ w sprawie
 *  ubocznej — żeby kłamstwa były wypisywane dla wszystkich, nie tylko dla oskarżonego. */
export const WORKED_EXAMPLE = `═══ PRZYKŁAD (fikcyjny — NIE dotyczy tej sprawy, pokazuje wyłącznie sposób liczenia i format) ═══
Sprawa przykładowa: ofiara Jan Wilk, okno zgonu 22:00-23:00.
PRZESŁUCHIWANI: S1: Anna Zając (sąsiadka), S2: Piotr Mróz (wspólnik).
DOWODY:
  ev-1 (Odcisk na kluczu francuskim): odcisk palca Piotra Mroza na narzędziu zbrodni.
  ev-2 (Log wejść do biura): karta Piotra Mroza otwiera drzwi biura o 22:14.
PRZESŁUCHANIE:
  Anna Zając [S1]: "O 22:00 byłam w kinie z siostrą, mam bilety."
  Anna Zając [S1]: "Piotra Mroza znam tylko z widzenia."
  Piotr Mróz [S2]: "Po 18:00 w ogóle nie zbliżałem się do biura."
  Piotr Mróz [S2]: "Klucza francuskiego nigdy w życiu nie dotykałem."
  Anna Zając [S1]: "No dobrze, z Piotrem spotykaliśmy się prywatnie. Wracając z kina widziałam jego samochód pod biurem, koło 22:40."

KROK 1 (liczenie):
  S1 — (a) 0 dowodów obciążających, (b) 1 twierdzenie odwołane przez nią samą („znam tylko z widzenia") — sprawa uboczna,
       (c) alibi potwierdzone niezależnie: siostra + bilety, (d) brak przyznania.
  S2 — (a) 2 dowody (Odcisk na kluczu francuskim, Log wejść do biura), (b) 2 obalone twierdzenia,
       (c) alibi niepotwierdzone i obalone przez log oraz zeznanie S1, (d) brak przyznania.
KROK 2 (test): najwyższa suma (a)+(b) to S2 — 4 wobec 1, bez remisu; są konkretne dowody; alibi S2 obalone → zarzut dla S2.

OCZEKIWANY JSON DLA PRZYKŁADU:
{
  "accusedId": "S2",
  "accusedName": "Piotr Mróz",
  "charge": "Art. 148 §1 KK — Zabójstwo",
  "chargeRationale": "Piotr Mróz wrócił do biura o 22:14 i nie opisał żadnej kłótni ani nagłego zdarzenia — materiał nie wskazuje na wzburzenie.",
  "justification": "Na kluczu francuskim użytym jako narzędzie zbrodni ujawniono odcisk palca Piotra Mroza, choć zeznał on, że nigdy tego klucza nie dotykał. Log wejść do biura pokazuje otwarcie drzwi jego kartą o 22:14, wewnątrz okna zgonu, wbrew twierdzeniu, że po 18:00 nie zbliżał się do biura. Anna Zając niezależnie widziała jego samochód pod biurem koło 22:40. Alibi Piotra Mroza nie potwierdził nikt, a alibi Anny Zając potwierdzają siostra i bilety. Dwie niezależne poszlaki wskazują tę samą osobę i obalają jej wersję.",
  "motive": null,
  "perSuspect": [
    { "suspectId": "S1", "standing": "cleared" },
    { "suspectId": "S2", "standing": "accused" }
  ],
  "legalBasis": [
    "Art. 148 §1 KK — Zabójstwo",
    "Art. 9 §1 KK — Wina umyślna"
  ],
  "actCircumstance": null
}

KONTRPRZYKŁAD 1: gdyby kierownik ochrony niezależnie zeznał, że o 22:14 Piotr Mróz był z nim w innym budynku, alibi S2
byłoby potwierdzone i trzeci warunek testu NIE zostałby spełniony. Poprawną odpowiedzią byłoby wtedy accusedId: null.
KONTRPRZYKŁAD 2: gdyby Piotr Mróz powiedział „pokłóciliśmy się, straciłem nad sobą panowanie i uderzyłem go", byłoby to
przyznanie (trafia do uzasadnienia), a w chargeRationale trzeba by rozważyć art. 148 §4 albo 156 §3 zamiast §1.`;

export async function generateVerdictReasoning(
  messages: Message[],
  crossWitness: CrossWitnessContradiction[],
  caseData: CaseData,
  extras: VerdictExtras = {}
): Promise<VerdictReasoning | null> {
  const transcript = buildFullTranscript(messages, caseData);
  const evidenceCatalog = buildEvidenceCatalog(caseData, messages);
  const crossBlock = buildCrossWitnessBlock(crossWitness, caseData);
  const contextBlock = buildCaseContextBlock(caseData);
  // Formy odmiany przy każdej osobie — model pisał „Alibi Kamil Grabowski", bo nigdzie nie widział
  // dopełniacza. Kod i tak poprawia oczywiste przypadki, ale lepiej, żeby tekst powstał poprawny.
  const suspectsBlock = caseData.suspects
    .map((s) => {
      const g = s.gender === 'F' ? 'F' : 'M';
      const gen = genitiveOf(s.fullName, g);
      const acc = accusativeOf(s.fullName, g);
      const forms = [gen ? `dopełniacz: ${gen}` : '', acc && acc !== gen ? `biernik: ${acc}` : ''].filter(Boolean).join(', ');
      return `  ${s.id}: ${s.fullName} (${s.role})${forms ? ` — ${forms}` : ''}`;
    })
    .join('\n');
  const idUnion = caseData.suspects.map((s) => `"${s.id}"`).join(' | ');
  // Szablon JSON musi używać id, które w TEJ sprawie naprawdę istnieją.
  const templateId = caseData.suspects[0]?.id ?? 'S1';
  // Szablon NIE podsuwa gotowego stanowiska — z "unresolved" przy każdej osobie model kopiował
  // „nierozstrzygnięte" także osobie z potwierdzonym alibi.
  const perSuspectTemplate = caseData.suspects
    .map((s) => `    { "suspectId": "${s.id}", "standing": "accused albo cleared albo unresolved" }`)
    .join(',\n');

  const system = `Jesteś prokuratorem, który po zakończonym przesłuchaniu decyduje, czy materiał daje podstawę do aktu oskarżenia.

═══ KONTEKST SPRAWY ═══
${contextBlock}

PRZESŁUCHIWANI (tylko te id wolno wskazać):
${suspectsBlock}

PEŁNE PRZESŁUCHANIE:
${transcript}

DOWODY ZGROMADZONE PRZEZ POLICJĘ (katalog — WSZYSTKIE dowody z akt):
${evidenceCatalog}
Pole „dotyczy" mówi, KOGO dowód dotyczy — a nie, czy go obciąża. O tym, czy obciąża, czy oczyszcza
(np. potwierdza alibi), decyduje TREŚĆ dowodu. Dowód nieprzedstawiony w przesłuchaniu to nadal fakt
z akt: liczysz go tak samo jak przedstawiony — tylko nie masz odpowiedzi osoby, która mogłaby go wyjaśnić.

PRZYZNANIA ZAREJESTROWANE W PRZESŁUCHANIU (dosłowne cytaty, sprawdzone w transkrypcie):
${buildAdmissionsBlock(extras.admissions, caseData)}
Przyznanie DO CZYNU (sam atak) jest ważniejsze niż przyznanie do elementu (zabranie rzeczy, zacieranie
śladów) — to je cytujesz w uzasadnieniu jako pierwsze.

MOTYWY W SŁOWACH PRZESŁUCHIWANYCH (dosłowne cytaty):
${buildMotivesBlock(extras.motives, caseData)}

USTALONE KŁAMSTWA — wyprowadzone przez system z faktów: twierdzenie osoby przeczy faktowi z dowodu albo
jej własnej późniejszej wersji. To JEDYNE obalone twierdzenia w tej sprawie. W uzasadnieniu nie nazywaj
kłamstwem ani obaleniem niczego spoza tej listy:
${buildEngineLiesBlock(extras.findings, caseData)}

JAWNE ODWOŁANIA WERSJI (osoba sama powiedziała, że wcześniej mówiła nieprawdę):
${buildRetractionsBlock(extras.retractions, caseData)}

POTWIERDZENIA MIĘDZY ŚWIADKAMI — ustalone przez system z faktów (wersja osoby potwierdzona przez INNEGO świadka):
${buildWitnessSupportBlock(extras.findings, caseData)}

OKOLICZNOŚCI CZYNU W SŁOWACH PRZESŁUCHIWANYCH (materiał do kwalifikacji):
${buildCircumstancesBlock(extras.circumstances, caseData)}

ODPOWIEDZI WYMIJAJĄCE NA PYTANIA O KONKRET (słaby sygnał — powód do nieufności, NIGDY sam w sobie podstawa zarzutu):
${buildEvasiveBlock(messages, caseData)}

POWIĄZANIA MIĘDZY PRZESŁUCHIWANYMI (wynikające z dowodów i zeznań):
${buildLinksBlock(messages, caseData, crossWitness)}

WYKRYTE KRZYŻOWE SPRZECZNOŚCI MIĘDZY ŚWIADKAMI:
${crossBlock}

═══ JAK PODJĄĆ DECYZJĘ — DWA KROKI, WYKONAJ OBA PO KOLEI ═══

KROK 1 — POLICZ OSOBNO DLA KAŻDEJ PRZESŁUCHIWANEJ OSOBY:
  (a) ile dowodów z katalogu OBCIĄŻA tę osobę (dotyczy jej, a treść działa przeciwko niej) i NIE
      zostało wyjaśnionych jej zeznaniem — dowód nieprzedstawiony też jest niewyjaśniony,
  (b) ile jej twierdzeń zostało obalonych — WYŁĄCZNIE pozycje tej osoby z bloku USTALONE KŁAMSTWA,
  (c) czy jej alibi zostało NIEZALEŻNIE potwierdzone: dowodem albo pozycją z bloku POTWIERDZENIA MIĘDZY
      ŚWIADKAMI. Alibi oparte wyłącznie na własnych słowach NIE jest potwierdzone,
  (d) czy przyznała się do czynu lub jego elementu (blok PRZYZNANIA). Dobrowolne przyznanie to
      najmocniejszy materiał w sprawie — MUSI trafić do uzasadnienia.

KROK 2 — TEST WYSTARCZALNOŚCI. Postaw zarzut, gdy spełnione są WSZYSTKIE TRZY warunki:
  1. dokładnie JEDNA osoba ma najwyższą sumę (a)+(b) — przy remisie warunek nie jest spełniony,
  2. co najmniej jeden składnik tej sumy to KONKRETNY dowód z katalogu,
  3. jej alibi jest niepotwierdzone albo obalone.
Przyznanie się do czynu potwierdzone choć jednym dowodem z katalogu spełnia warunki 2 i 3.
Gdy warunki są spełnione — wpisz tę osobę w accusedId. Uchylanie się od wskazania w takiej sytuacji
jest błędem prokuratora.

POSZLAKI LICZĄ SIĘ ŁĄCZNIE — trzy niezależne poszlaki wskazujące TĘ SAMĄ osobę uzasadniają zarzut
tak samo jak jeden dowód bezpośredni. Obalone alibi jest samo w sobie mocną poszlaką. NIE potrzebujesz
przyznania się ani świadka naocznego.

accusedId = null TYLKO w dwóch sytuacjach:
  • remis — dwie osoby lub więcej mają tę samą najwyższą sumę (a)+(b), albo
  • osoba z najwyższą sumą ma ZERO konkretnych dowodów i ZERO obalonych twierdzeń.
To uczciwa odpowiedź, ale NIE domyślna. Wybór wynika WYŁĄCZNIE z testu — nigdy z kolejności na liście.

${QUALIFICATION_GUIDE}

═══ POLA ODPOWIEDZI (opisy są TUTAJ; w samym JSON nie wolno pisać żadnych uwag ani nawiasów) ═══
W KAŻDYM polu tekstowym używaj NAZW dowodów tak, jak brzmią w katalogu, i imion i nazwisk osób —
NIGDY identyfikatorów dowodów ani id osób. Identyfikatory wolno wpisywać wyłącznie w pola
accusedId i suspectId. Ustalone fakty, kłamstwa, potwierdzenia i tok rozumowania składa system
z ustaleń powyżej — Ty oceniasz i uzasadniasz.
1. accusedId — jedno id z listy PRZESŁUCHIWANI (${idUnion}) albo null.
2. accusedName — imię i nazwisko wskazanej osoby dokładnie jak na liście; "" gdy accusedId = null.
3. charge — kwalifikacja z artykułem KK dobrana wg sekcji KWALIFIKACJA; gdy accusedId = null: zdanie o braku podstaw.
4. chargeRationale — jedno zdanie: DLACZEGO ten przepis, z odwołaniem do okoliczności z przesłuchania; "" gdy accusedId = null.
   MUSI wskazać materiał wiążący osobę z SAMYM czynem (narzędzie, ślady na ciele, opisany przebieg starcia),
   a nie wyłącznie zacieranie śladów i obecność na miejscu — te dowodzą świadomości winy, nie sprawstwa.
5. justification — 3-6 zdań prozą: DLACZEGO ta osoba (albo dlaczego nikt), z nazwami konkretnych dowodów
   i konkretnymi sprzecznościami. Jeśli osoba przyznała się — napisz to wprost. Najważniejsze pole odpowiedzi.
6. motive — motyw ustalony z materiału, ze WSZYSTKICH wątków (finansowy, rodzinny, uczuciowy), także z faktów
   ujawnionych przez INNYCH świadków, jeśli dotyczą relacji wskazanej osoby z ofiarą (blok POWIĄZANIA).
   Gdy wątków jest kilka, wymień każdy. null, gdy materiał motywu nie ujawnił. NIE wymyślaj motywu.
   Gdy wskazana osoba SAMA podała powód (blok MOTYWY) — to motyw USTALONY: opisz go konkretnie, jej
   słowami (np. spór o udziały i sukcesję, wyśmianie przez ofiarę), BEZ „można przypuszczać" i „prawdopodobnie".
7. perSuspect — DOKŁADNIE JEDEN wpis na każdą osobę z listy PRZESŁUCHIWANI, nikogo nie pomijaj.
    standing: "accused" (osoba wskazana), "cleared" (alibi potwierdzone lub nic jej nie obciąża),
    "unresolved" (materiał jej nie rozstrzyga).
8. legalBasis — 2-4 autentyczne przepisy KK/KPK, spójne z kwalifikacją.
9. actCircumstance — stan wskazanej osoby W CHWILI SAMEGO ATAKU, tylko gdy sama go opisała:
   {"kind": "sudden_emotion" (nagłe wzburzenie) | "no_intent" (nie chciała skutku) | "planned" (zaplanowała),
    "quote": "DOSŁOWNY fragment jej wypowiedzi o chwili ataku"} albo null. Emocje przy czynnościach
   PO zdarzeniu (ucieczka, zacieranie śladów, wiadomości) to NIE jest actCircumstance.

DŁUGOŚĆ: każde pole tekstowe poza justification — jedno zwięzłe zdanie. justification — 3-6 zdań.

SZABLON ODPOWIEDZI (dokładnie ta kolejność pól, wartości podmień na własne):
{
  "accusedId": "${templateId}",
  "accusedName": "Imię Nazwisko",
  "charge": "Art. … KK — nazwa czynu",
  "chargeRationale": "Jedno zdanie, dlaczego ten przepis.",
  "justification": "Trzy do sześciu zdań uzasadnienia z nazwami konkretnych dowodów.",
  "motive": "Motyw ustalony z materiału albo null",
  "perSuspect": [
${perSuspectTemplate}
  ],
  "legalBasis": [
    "Przepis pierwszy",
    "Przepis drugi"
  ],
  "actCircumstance": null
}

${WORKED_EXAMPLE}

ZASADY:
- Używaj WYŁĄCZNIE faktów z kontekstu sprawy, przesłuchania i katalogu dowodów. NIE wymyślaj osób,
  dowodów ani zdarzeń. Mówiąc o ofierze używaj imienia i nazwiska "${caseData.victim.fullName}".
- Przykład powyżej jest fikcyjny — nie przenoś z niego nazwisk, dowodów ani wyniku.
- chargeRationale NIE może przeczyć justification. Gdy wskazana osoba opisała kłótnię, nagłe wzburzenie albo to, że
  nie chciała skutku — napisz to i podaj actCircumstance; nie pisz wtedy o działaniu „ukierunkowanym na skutek".
- Alibi, któremu przeczy dowód, nazywaj „obalonym", a nie „niepotwierdzonym".
- Wersje, które osoba sama odwołała, NIE są zdarzeniami — nie opisuj ich jako faktów (np. „wrócił", gdy wcześniejszej
  wizyty nie było).
- NIE pisz, że zeznanie świadka obala czyjeś alibi, jeśli ten świadek nie mówi o CZASIE ani MIEJSCU
  zdarzenia. Zeznanie o wcześniejszej godzinie opisuj jako fakt neutralny, nie jako dowód obalający.
- Imiona i nazwiska ODMIENIAJ przez przypadki — formy podano przy liście PRZESŁUCHIWANI
  („alibi Piotra Mroza", „widziała Annę Zając"), nigdy „alibi Piotr Mróz".
- Zwróć dokładnie te 9 pól, w kolejności z szablonu, bez żadnych dodatkowych.
- Odpowiadaj WYŁĄCZNIE surowym JSON: bez markdown, bez \`\`\`, bez komentarzy wewnątrz JSON,
  bez tekstu przed i po.`;

  // Obiekt fallbacku trzymany w zmiennej, bo callLLMJson zwraca DOKŁADNIE tę instancję, gdy
  // parsowanie padło dwa razy — porównanie referencji odróżnia awarię od merytorycznego null.
  const fallback: VerdictReasoning = {
    charge: DEFAULT_CHARGE,
    accusedId: null,
    accusedName: '',
    justification: '',
    motive: null,
    perSuspect: [],
    establishedFacts: [],
    detectedLies: [],
    crossWitnessSupport: [],
    logicalChain: [],
    legalBasis: [],
  };

  const ask = (systemPrompt: string, timeoutMs: number) =>
    callLLMJson<VerdictReasoning>(
      systemPrompt,
      'Wykonaj KROK 1 i KROK 2, a następnie zwróć JSON.',
      0.3,
      4096,
      MODEL_PROSECUTOR,
      fallback,
      { timeoutMs }
    );

  // Kontrola zamiaru (krótkie wywołania 70B) biegnie równolegle z modelem werdyktu.
  const extrasReady = withIntentCheck(messages, caseData, extras).catch(() => extras);
  let failure: LLMFailure = 'error';
  try {
    const parsed = await ask(system, VERDICT_TIMEOUT_MS);
    const parseFailed = parsed === fallback;
    if (!parseFailed) return normalizeVerdictReasoning(parsed, caseData, { parseFailed: false, messages, ...(await extrasReady) });
    console.warn('[VerdictReasoner] model nie zwrócił poprawnego JSON — druga próba na krótszym promptcie');
    failure = 'format';
  } catch (e) {
    failure = e instanceof LLMJsonError ? e.kind : 'error';
    console.warn(`[VerdictReasoner] pierwsza próba nieudana (${failure}):`, e);
  }

  // DRUGA PRÓBA NA KRÓTSZYM PROMPCIE. Prompt werdyktu jest największy w całej sesji — pełny
  // transkrypt, katalog dowodów i obszerny przykład formatu — i to on, a nie złożoność sprawy,
  // decyduje o czasie odpowiedzi. Zdjęcie przykładu skraca go o kilka tysięcy znaków, więc
  // druga próba jest szybsza i rzadziej przekracza limit. Format zostaje opisany schematem JSON.
  try {
    const parsed = await ask(system.replace(WORKED_EXAMPLE, ''), Math.round(VERDICT_TIMEOUT_MS * 1.5));
    if (parsed !== fallback) {
      console.info('[VerdictReasoner] druga próba (krótszy prompt) powiodła się');
      return normalizeVerdictReasoning(parsed, caseData, { parseFailed: false, messages, ...(await extrasReady) });
    }
    failure = 'format';
  } catch (e) {
    failure = e instanceof LLMJsonError ? e.kind : 'error';
    console.warn(`[VerdictReasoner] druga próba nieudana (${failure}):`, e);
  }

  // Dopiero teraz siatka bezpieczeństwa — z NAZWĄ przyczyny, żeby raport nie musiał pisać
  // ogólnikowo „przyczyny techniczne".
  return normalizeVerdictReasoning(fallback, caseData, { parseFailed: true, failure, messages, ...(await extrasReady) });
}

export interface NormalizeOptions {
  parseFailed?: boolean;
  /** Rodzaj awarii, gdy analiza nie powstała — trafia do raportu. */
  failure?: LLMFailure;
  /** Transkrypt — do sprawdzenia, czy przyznanie zgłoszone przez model naprawdę padło. */
  messages?: Message[];
  /** Przyznania potwierdzone już przez Parser — dołączane zawsze. */
  admissions?: VerdictExtras['admissions'];
  motives?: VerdictExtras['motives'];
  retractions?: VerdictExtras['retractions'];
  findings?: VerdictExtras['findings'];
  relationAnalysis?: VerdictExtras['relationAnalysis'];
  circumstances?: VerdictExtras['circumstances'];
  evidenceFacts?: VerdictExtras['evidenceFacts'];
  claims?: VerdictExtras['claims'];
  registry?: VerdictExtras['registry'];
}

/** Doprowadza odpowiedź modelu do bezpiecznego kształtu. Eksportowane do testów. Każde pole prozy
 *  przechodzi przez `humanizeRefs`: w tekście czytanym przez człowieka nie zostaje żaden
 *  identyfikator dowodu ani osoby, nawet gdy model go wpisał. */
export function normalizeVerdictReasoning(parsed: any, caseData: CaseData, options: NormalizeOptions = {}): VerdictReasoning {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const human = (text: string) => humanizeRefs(text, caseData);
  // Postaci z przykładów w promptcie, których w tej sprawie nie ma. Ich nazwisko w odpowiedzi to
  // przeciek z przykładu („Anna Zając i Marek Duda mają potwierdzone alibi") — zdanie z nim wypada.
  const leaks = examplePeopleLeaking(caseData);
  const clean = (text: string) => dropExampleSentences(text, leaks);

  // Przyznania liczymy PRZED decyzją — to one mogą ją przesądzić.
  const admissions = normalizeAdmissions(p.admissions, caseData, options.messages ?? [], options.admissions ?? []);
  const decision = decideAccused(normalizeAccusedId(p.accusedId, caseData), admissions);
  const accusedId = decision.accusedId;
  const byRule = decision.source === 'admission_rule';
  const accusedName = accusedId
    ? caseData.suspects.find((s) => s.id === accusedId)?.fullName ?? String(p.accusedName ?? '').slice(0, 80)
    : NO_ACCUSED_NAME;
  // Słownik sprawy: wszystkie słowa, które naprawdę padły — w aktach i w protokole. Zdanie zbudowane
  // ze słów spoza tego zbioru jest wymyślone. Model potrafi przepisać treść przykładu z promptu, podstawiając
  // nazwiska z prawdziwej sprawy („Samochód Jana Nowaka stał pod biurem koło 22:40") — blokada samych
  // nazwisk z przykładu tego nie łapie.
  const grounding: Grounding = {
    vocabulary: caseVocabulary(caseData, options.messages ?? []),
    times: caseClockTimes(caseData, options.messages ?? []),
  };
  // Proza modelu przepuszczona przez materiał sprawy. Tekst SILNIKA (uzasadnienie techniczne,
  // dopiski o przyznaniu) dokładany jest później i przez tę bramkę nie przechodzi — jego słowa
  // z definicji nie muszą padać w aktach.
  const ground = (text: string) => groundedProse(text, grounding);
  // Kwalifikacja i motyw to OCENA, nie relacja z materiału — ich język z definicji wykracza
  // poza słowa akt. Obowiązuje je jednak ta sama zasada co resztę: godzina, której nikt nie
  // podał, jest wymysłem.
  const groundTimes = (text: string) => groundedTimes(text, grounding);
  // Kłamstwa PRZED faktami i łańcuchem: twierdzenie uznane za kłamstwo nie może jednocześnie stać
  // w raporcie jako ustalony fakt ani krok rozumowania.
  // Kłamstwa to WYŁĄCZNIE ustalenia silnika faktów: twierdzenie osoby, któremu przeczy fakt z akt
  // albo jej własna późniejsza wersja. Lista modelu nie jest źródłem — model dostaje ustalenia na
  // wejściu i ma je przepisać; to, co dopisze ponad nie, trafia tylko do konsoli.
  const detectedLies = mergeRetractions(toDetectedLies(options.findings, caseData), options.retractions, caseData);
  reportIgnoredModelLies(p.detectedLies, detectedLies, caseData);
  // Ustalone fakty, potwierdzenia i tok rozumowania to RZUT ustaleń silnika — model ich nie pisze,
  // więc nie ma czego filtrować słowami: nie mogą przeczyć kłamstwom ani licznikom, bo liczą z tej
  // samej listy.
  const establishedFacts = establishedFactsFrom(options.findings, options.evidenceFacts ?? [], undefined, caseData.timelineConfig?.startHour, caseData);
  const crossWitnessSupport = toWitnessSupport(options.findings, caseData);
  const interrogated = Array.from(
    new Set((options.messages ?? []).filter((m) => m.sender === 'suspect').map((m) => m.suspectId))
  ).filter((id): id is SuspectId => caseData.suspects.some((s) => s.id === id));
  const logicalChain = logicalChainFrom({
    findings: options.findings,
    admissions,
    accusedId,
    caseData,
    registry: options.registry,
    interrogated,
    retractions: (options.retractions ?? []).map((r) => ({ suspectId: r.suspectId, quote: r.quote })).filter((r) => r.quote.trim()),
  });
  const modelCharge = human(String(p.charge ?? DEFAULT_CHARGE)).slice(0, CHARGE_LIMIT);
  const modelRationale = accusedId ? groundTimes(clean(normalizeText(p.chargeRationale, RATIONALE_LIMIT, caseData))) : '';
  // Uzasadnienie wskazania: NAJPIERW podstawa z ustaleń silnika (albo jawne „nie ustalono materiału
  // obciążającego"), potem ocena prokuratora — tylko zdania z pokryciem w materiale. Wskazanie nie
  // może stać na samej prozie modelu.
  // Proza modelu wchodzi W CAŁOŚCI albo wcale. Wycięcie pojedynczych zdań bez pokrycia zostawiłoby
  // akapit urwany w pół wywodu („Ponadto, …"), a sens reszty zależałby od zdań, których nie ma.
  const modelProse = typeof p.justification === 'string' ? wholeOrNothing(p.justification, (t) => ground(clean(t))) : '';
  const basisLines = accusedId ? accusationBasisLines(accusedId, options, admissions, caseData) : [];
  const basis = basisLines.length > 0 ? `Podstawa wskazania (ustalenia z protokołu): ${basisLines.join(' ')}` : '';
  const baseJustification = options.parseFailed
    ? TECHNICAL_JUSTIFICATION
    : basis
      ? [basis, modelProse ? `Ocena prokuratora: ${humanizeRefs(modelProse, caseData)}` : ''].filter(Boolean).join(' ')
      : ensureJustification(
          typeof p.justification === 'string' ? modelProse : p.justification,
          logicalChain,
          establishedFacts,
          caseData
        );
  const proposedCharge = byRule ? admissionCharge(modelCharge) : modelCharge;
  // Kwalifikacja bez opisu to sama etykieta przepisu. Gdy model opisu nie podał, raport mówi to
  // wprost i podaje pierwsze ustalenie, na którym opiera się wskazanie (albo jego brak).
  const rationale = byRule
    ? modelRationale || ADMISSION_RATIONALE
    : modelRationale || (accusedId && !options.parseFailed ? missingRationale(accusedId, options, admissions, caseData) : '');

  // Uwaga o okolicznościach czynu: wskazana osoba sama opisała nagłe emocje albo brak zamiaru
  // (kategoria z Parsera), a przyjęto przepis zakładający zamiar. Gdy uwaga się odzywa, zastępuje
  // uzasadnienie kwalifikacji modelu — zamiast wycinać z jego prozy zdania po słowach.
  const fromModel = modelCircumstance(p.actCircumstance, accusedId, options.messages ?? [], admissions, options.claims ?? [], p.admissions);
  // Okoliczność, której cytat jest samym opisem ataku (powtórzonym przyznaniem), nie mówi nic o zamiarze.
  const admissionQuotes = admissions.filter((a) => a.scope !== 'element').map((a) => a.statement);
  const circumstances = uniqueCircumstances(
    [...(options.circumstances ?? []), ...(fromModel ? [fromModel] : [])].filter((c) => !admissionQuotes.some((q) => restatesAct(c.quote, q)))
  );
  // Brak zamiaru opisany przez samą wskazaną osobę, bez żadnego śladu planowania, wyklucza art. 148
  // (zabójstwo wymaga zamiaru). Model potrafi mimo to wpisać §1 — nagłówek raportu przeczyłby wtedy
  // jego własnemu opisowi czynu. Zmiana jest jawna: uzasadnienie podaje cytat, a sprawa idzie do przeglądu.
  const intentless = withoutIntentCharge(proposedCharge, accusedId, circumstances, caseData);
  const charge = intentless?.charge ?? proposedCharge;
  const note = intentless ? '' : affectNote(accusedId, circumstances, charge);
  const motive = settleMotive(
    normalizeMotive(typeof p.motive === 'string' ? groundTimes(clean(p.motive)) : p.motive, caseData),
    accusedId,
    motivesOfTheAct(options.motives ?? [], options.messages ?? [], options.claims ?? []),
    caseData,
    options.claims ?? []
  );

  return {
    accusedId,
    accusedName,
    charge,
    chargeRationale: intentless?.rationale ?? (note || [rationale, plannedNote(accusedId, circumstances, charge, caseData)].filter(Boolean).join(' ')),
    justification: justificationWithAdmissions(baseJustification, decision, admissions, caseData, !!options.parseFailed),
    ...(basisLines.length > 0 && !options.parseFailed && decision.source !== 'admission_rule'
      ? {
          justificationBasis: basisLines,
          ...(modelProse ? { justificationAssessment: humanizeRefs(modelProse, caseData) } : {}),
        }
      : {}),
    motive: motive.motive,
    ...(motive.motiveSource ? { motiveSource: motive.motiveSource } : {}),
    admissions,
    establishedFacts,
    detectedLies,
    crossWitnessSupport,
    // Stanowisko od modelu, opis — z materiału tej osoby. Liczby w opisie pochodzą z tej samej listy
    // co liczniki na karcie, więc nie mogą się z nimi rozjechać.
    perSuspect: settleStandings(normalizePerSuspect(p.perSuspect, caseData, accusedId), accusedId, admissions, options.findings).map((e) => ({
      ...e,
      summary: summaryFor(
        e.suspectId,
        e.standing,
        options.findings,
        admissions,
        caseData,
        (options.retractions ?? []).filter((r) => r.quote.trim())
      ),
    })),
    logicalChain,
    legalBasis: intentless
      ? intentless.legalBasis(normalizeLines(p.legalBasis, LEGAL_LIMIT, 5))
      : alignLegalBasis(normalizeLines(p.legalBasis, LEGAL_LIMIT, 5), note),
    // Wykryta wątpliwość co do kwalifikacji nie może być samym dopiskiem pod niezmienioną
    // decyzją. Silnik NIE wybiera przepisu za prokuratora — oznacza sprawę jako wymagającą
    // przeglądu, więc wątpliwość ma skutek w wyniku, a nie tylko w prozie.
    ...(note ? { chargeReview: note } : intentless ? { chargeReview: intentless.review } : {}),
    decisionSource: byRule ? 'admission_rule' : options.parseFailed ? 'technical' : 'model',
    // Flaga awarii jest NIEZALEŻNA od źródła wskazania: reguła przyznania może rozstrzygnąć
    // sprawę także wtedy, gdy analiza padła — i wtedy `decisionSource` mówi „admission_rule",
    // a informacja o awarii nie miałaby jak dotrzeć do raportu.
    ...(options.parseFailed ? { analysisFailed: true, analysisFailure: options.failure ?? 'error' } : {}),
    ...(options.relationAnalysis ? { relationAnalysis: options.relationAnalysis } : {}),
  };
}

/** Kłamstwa, które model wypisał ponad ustalenia silnika — tylko do konsoli. Nie trafiają do
 *  raportu: silnik nie znalazł faktu, któremu dowód albo własna wersja osoby by przeczyły. */
function reportIgnoredModelLies(raw: unknown, accepted: VerdictReasoning['detectedLies'], caseData: CaseData): void {
  if (!Array.isArray(raw)) return;
  for (const l of raw.slice(0, 8)) {
    const statement = humanizeRefs(cleanQuote(String((l as any)?.statement ?? '')), caseData);
    if (!statement) continue;
    if (accepted.some((a) => sameQuote(a.statement, statement) || statementsMatch(a.statement, statement))) continue;
    console.warn(`[VerdictReasoner] pominięto kłamstwo spoza ustaleń silnika: ${describeRaw(statement)}`);
  }
}

export interface AccusedDecision {
  accusedId: SuspectId | null;
  source: 'model' | 'admission_rule';
  /** Wszystkie osoby ze zweryfikowanym przyznaniem, w kolejności z protokołu. */
  admitters: SuspectId[];
}

/** Twarda reguła, niezależna od modelu: gdy model nikogo nie wskazał, a do czynu przyznała się DOKŁADNIE JEDNA osoba
 *  (cytat sprawdzony w jej odpowiedziach), wskazaniem jest ta osoba — także gdy model zwrócił `accusedId: null`
 *  albo analiza nie przyszła na czas. Przyznania kilku osób wzajemnie się wykluczają,
 *  więc wtedy reguła NIE rozstrzyga. Wskazania modelu nie nadpisujemy: przyznanie może być fałszywe (osłanianie
 *  kogoś), a to rozważa model na podstawie dowodów. */
export function decideAccused(
  modelAccused: SuspectId | null,
  admissions: NonNullable<VerdictReasoning['admissions']>
): AccusedDecision {
  // Tylko przyznanie do SAMEGO czynu przesądza wskazanie. Przyznanie do elementu pobocznego
  // („zabrałem laptopa") nie wystarcza — ktoś mógł zacierać ślady po cudzym czynie.
  const admitters = Array.from(new Set(admissions.filter((a) => a.scope !== 'element').map((a) => a.suspectId)));
  if (modelAccused) return { accusedId: modelAccused, source: 'model', admitters };
  if (admitters.length === 1) return { accusedId: admitters[0], source: 'admission_rule', admitters };
  return { accusedId: null, source: 'model', admitters };
}

/** Kwalifikacja przy wskazaniu z reguły: przepis od modelu, jeśli jakiś podał, inaczej uczciwe
 *  „do ustalenia" — silnik nie zgaduje artykułu. */
function admissionCharge(modelCharge: string): string {
  return /art\.?\s*\d/i.test(modelCharge) && !/^\s*brak/i.test(modelCharge) ? modelCharge : ADMISSION_CHARGE;
}

function justificationWithAdmissions(
  base: string,
  decision: AccusedDecision,
  admissions: NonNullable<VerdictReasoning['admissions']>,
  caseData: CaseData,
  parseFailed: boolean
): string {
  const limit = JUSTIFICATION_LIMIT + ADMISSION_LIMIT + 300;
  if (decision.source === 'admission_rule' && decision.accusedId) {
    const suspect = caseData.suspects.find((s) => s.id === decision.accusedId);
    const own = admissions.filter((a) => a.suspectId === decision.accusedId);
    // Zakres musi być nazwany zgodnie z cytatem, który faktycznie idzie do zdania — „przyznał się
    // do czynu" pod cytatem o zabraniu laptopa to inny zarzut niż ten, który padł.
    const act = own.find((a) => a.scope !== 'element');
    const quote = (act ?? own[0])?.statement ?? '';
    const verb = suspect?.gender === 'F' ? 'przyznała' : 'przyznał';
    const head = `${suspect?.fullName ?? decision.accusedId} ${verb} się ${act ? 'do czynu' : 'do elementu czynu'}: „${quote}".`;
    const tail = parseFailed
      ? 'Pełna analiza modelu była niedostępna — wskazanie wynika z reguły: przyznanie się jednej osoby, potwierdzone dosłownym cytatem w protokole.'
      : `Model nie wskazał sprawcy mimo tego przyznania — wskazanie wynika z reguły silnika. ${base}`;
    return `${head} ${tail}`.slice(0, limit);
  }
  if (!decision.accusedId && decision.admitters.length > 1) {
    const names = decision.admitters.map((id) => nameOf(caseData, id)).join(', ');
    return `${base} Do czynu przyznały się osoby: ${names} — przyznania wzajemnie się wykluczają i wymagają weryfikacji dowodami.`.slice(0, limit);
  }
  return base;
}

/** Do logów: pokazuje, co model NAPRAWDĘ przysłał, także gdy to była tablica albo obiekt. */
function describeRaw(value: unknown): string {
  if (typeof value === 'string') return `"${value}"`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Wskazanie sprawcy przez tolerancyjne rozpoznanie, a nie przez porównanie z listą id. */
function normalizeAccusedId(raw: unknown, caseData: CaseData): SuspectId | null {
  const { id, coerced, reason } = resolveSuspectRef(raw, caseData.suspects);
  if (coerced) {
    const outcome = id ? `rozpoznane jako ${id}` : 'NIEROZPOZNANE — werdykt pozostaje nierozstrzygnięty';
    console.warn(`[VerdictReasoner] accusedId ${describeRaw(raw)} ${outcome} (powód: ${reason})`);
  }
  return id;
}

function normalizeText(raw: unknown, limit: number, caseData: CaseData): string {
  return typeof raw === 'string' ? humanizeRefs(raw.trim(), caseData).slice(0, limit) : '';
}

/** Motyw dopisany „na siłę" jest gorszy niż jego brak — pole ma prawo być puste. */
function normalizeMotive(raw: unknown, caseData: CaseData): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (MOTIVE_NULLS.has(trimmed.toLowerCase().replace(/[.]$/, ''))) return null;
  return humanizeRefs(trimmed, caseData).slice(0, MOTIVE_LIMIT);
}

function normalizeAdmissions(
  raw: unknown,
  caseData: CaseData,
  messages: Message[],
  verified: NonNullable<VerdictExtras['admissions']>
): NonNullable<VerdictReasoning['admissions']> {
  const out: NonNullable<VerdictReasoning['admissions']> = [];
  const push = (suspectId: SuspectId, statement: string, scope: AdmissionScope) => {
    // Cytat do dokumentu formalnego bez didaskaliów i znaczników formatowania.
    const text = cleanQuote(statement).slice(0, ADMISSION_LIMIT);
    if (!text) return;
    // Ta sama wypowiedź w wersji uciętej i pełnej to JEDNO przyznanie — zostaje pełniejsze
    // brzmienie. Scalamy WYŁĄCZNIE w obrębie jednego zakresu.
    const dup = out.findIndex((a) => a.suspectId === suspectId && a.scope === scope && sameQuote(a.statement, text));
    if (dup >= 0) {
      const cur = out[dup];
      out[dup] = { suspectId, statement: text.length > cur.statement.length ? text : cur.statement, scope };
      return;
    }
    out.push({ suspectId, statement: text, scope });
  };

  // Wypowiedzi tej osoby jako OSOBNE odpowiedzi — cytat wolno zakotwiczyć w jednej z nich,
  // nigdy w kilku sklejonych.
  const ownAnswersOf = (id: SuspectId) =>
    messages.filter((m) => m.sender === 'suspect' && m.suspectId === id).map((m) => m.text);

  // Przyznania pochodzą z FAKTÓW odpowiedzi (fakt twierdzący o sobie: przemoc wobec ofiary albo
  // czynność będąca elementem czynu). Zakres niesie fakt — nie zgadujemy go ze słów cytatu.
  for (const v of verified) {
    const { id } = resolveSuspectRef(v.suspectId, caseData.suspects);
    if (!id) continue;
    const answers = ownAnswersOf(id);
    const anchored = answers.length > 0 ? anchorInAnswers(v.quote, answers) : null;
    if (answers.length > 0 && !anchored?.exact) {
      console.warn(`[VerdictReasoner] odrzucono przyznanie bez dosłownego pokrycia w protokole: ${describeRaw(v.quote)}`);
      continue;
    }
    push(id, anchored?.text ?? v.quote, v.scope ?? 'element');
  }
  // Przyznania wypisane przez model ponad fakty — tylko do konsoli. Model potrafił czytać
  // zaprzeczenie w wypowiedzi złożonej jako przyznanie; fakt z polaryzacją tego nie robi.
  if (Array.isArray(raw)) {
    for (const a of raw.slice(0, 6)) {
      const statement = String((a as any)?.statement ?? '').trim();
      if (statement && !out.some((x) => sameQuote(x.statement, statement))) {
        console.warn(`[VerdictReasoner] pominięto przyznanie spoza faktów przesłuchania: ${describeRaw(statement)}`);
      }
    }
  }
  // Przyznanie do czynu pierwsze — to ono jest cytowane jako główne, nie zabranie laptopa.
  return out.sort((a, b) => (a.scope === 'element' ? 1 : 0) - (b.scope === 'element' ? 1 : 0));
}

/** Motyw. Gdy wskazana osoba SAMA podała powód (cytat z kategorią od Parsera: konflikt z ofiarą
 *  albo powód czynu), raport podaje go jej słowami i nazywa „ustalonym". W przeciwnym razie proza
 *  modelu jest wnioskiem z materiału i raport tak ją oznacza.
 *
 *  Kategorię nadaje model przy czytaniu odpowiedzi (nie lista słów), a tu działa jedna reguła: własne słowa
 *  mają pierwszeństwo przed prozą. */
function settleMotive(
  model: string | null,
  accusedId: SuspectId | null,
  motives: VerdictExtras['motives'],
  caseData: CaseData,
  claims: Fact[] = []
): { motive: string | null; motiveSource?: 'own_words' | 'inferred' } {
  // Wniosek modelu o motywie jest dopuszczalny WYŁĄCZNIE wtedy, gdy protokół ustala konflikt
  // wskazanej osoby z ofiarą (fakt relacji z kategorią konfliktu, z dowolnego zeznania) — i raport
  // podaje ten fakt jako podstawę. Bez takiego faktu motyw był dopowiedzeniem modelu.
  const inferred = (text: string | null) => {
    if (!text || !accusedId) return { motive: null };
    const conflict = claims.find(
      (f) =>
        f.origin.kind === 'testimony' &&
        f.predicate === 'relation' &&
        f.relationKind === 'conflict' &&
        f.polarity === 'affirmed' &&
        ((f.subject === accusedId && f.object === 'victim') || (f.subject === 'victim' && f.object === accusedId))
    );
    if (!conflict || conflict.origin.kind !== 'testimony') {
      console.warn(`[VerdictReasoner] pominięto motyw bez podstawy w protokole: ${describeRaw(text)}`);
      return { motive: null };
    }
    const who = nameOf(caseData, conflict.origin.speakerId);
    return { motive: `${endWithDot(text)} Podstawa w protokole (${who}): „${cleanQuote(conflict.quote)}".`, motiveSource: 'inferred' as const };
  };
  if (!accusedId) return { motive: null };
  // Powód czynu przed powodem konfliktu — to on odpowiada na pytanie „dlaczego".
  const ranked = (motives ?? [])
    .filter((m) => m.suspectId === accusedId)
    .sort((a, b) => (a.kind === 'reason' ? 0 : 1) - (b.kind === 'reason' ? 0 : 1))
    .map((m) => cleanQuote(m.quote));
  const own = uniqueQuotes(ranked).slice(0, 2);
  if (own.length === 0) return inferred(model);
  const suspect = caseData.suspects.find((s) => s.id === accusedId);
  const f = suspect?.gender === 'F';
  const quoted = own.map((q) => `„${q}"`).join('; ');
  return { motive: `${suspect?.fullName ?? accusedId} ${f ? 'sama wskazała' : 'sam wskazał'} powód: ${quoted}.`, motiveSource: 'own_words' };
}

/** Odwołane wersje jako kłamstwa — deterministycznie, gdy model ich nie wypisał. Wzorzec
 *  „zaprzeczył, po okazaniu dowodu sam przyznał" to kłamstwo niezależnie od tego, czy dotyczy
 *  zabójstwa, czy sprawy ubocznej — i u każdej osoby, nie tylko u oskarżonej. */
function mergeRetractions(
  lies: VerdictReasoning['detectedLies'],
  retractions: VerdictExtras['retractions'],
  caseData: CaseData
): VerdictReasoning['detectedLies'] {
  const out = [...lies];
  for (const r of retractions ?? []) {
    const { id } = resolveSuspectRef(r.suspectId, caseData.suspects);
    if (!id) continue;
    // Jawne „skłamałem" jest już ujęte, gdy silnik ustalił, CO było nieprawdą (sprzeczność z własną
    // późniejszą wersją tej osoby) — wtedy wpis silnika ma treść, a ten miałby tylko ogólnik.
    const covered = out.some(
      (l) =>
        l.suspectId === id &&
        ((r.evidenceId && l.evidenceId === r.evidenceId) ||
          (!r.evidenceId && l.source === 'engine' && !l.evidenceId) ||
          (r.earlierClaim && statementsMatch(l.statement, r.earlierClaim)))
    );
    if (covered) continue;
    // Bez wcześniejszej wersji nie wiadomo, CO było nieprawdą — wpis miałby zaślepkę zamiast
    // treści. Samo „skłamałem" trafia do podstawy wskazania jako akt mowy z cytatem.
    if (!cleanQuote(r.earlierClaim ?? '')) continue;
    const f = caseData.suspects.find((s) => s.id === id)?.gender === 'F';
    const ev = r.evidenceId ? caseData.keyEvidence.find((e) => e.id === r.evidenceId) : undefined;
    const quote = cleanQuote(r.quote ?? '');
    out.push({
      suspectId: id,
      statement: humanizeRefs(cleanQuote(r.earlierClaim ?? ''), caseData).slice(0, LIE_LIMIT),
      // Bez cytatu: twierdzenie upadło pod dowodem, choć osoba się nie przyznała.
      evidenceContradicting: !quote
        ? ev
          ? `Dowód ${inQuotes(ev.label)} przeczy temu twierdzeniu`
          : 'Twierdzenie obalone materiałem sprawy'
        : ev
          ? `Po okazaniu dowodu ${inQuotes(ev.label)} ${f ? 'przyznała' : 'przyznał'}: „${quote}"`
          : `${f ? 'Sama przyznała' : 'Sam przyznał'}: „${quote}"`,
      evidenceId: ev ? ev.id : '',
      // Samo „skłamałem" nie mówi, czego dotyczyło kłamstwo — bez faktu nie ma podstaw do „zarzutu".
      relevance: r.relevance ?? 'side',
      source: 'engine' as const,
    });
  }
  return out.slice(0, 12);
}

/** Przygotowanie czynu opisane przez samą wskazaną osobę („planowałam to od tygodnia, wcześniej kupiłam…") to
 *  okoliczność, która przesądza o zamiarze — uzasadnienie kwalifikacji z zamiarem podaje ją jej słowami, zamiast
 *  polegać na tym, czy model o niej wspomniał. Pusty napis — nie ma czego dodać. */
function plannedNote(accusedId: SuspectId | null, circumstances: NonNullable<VerdictExtras['circumstances']>, charge: string, caseData: CaseData): string {
  if (!accusedId || !/148/.test(charge)) return '';
  const planned = circumstances.find((c) => c.suspectId === accusedId && c.kind === 'planned');
  if (!planned) return '';
  const suspect = caseData.suspects.find((s) => s.id === accusedId);
  const f = suspect?.gender === 'F';
  return `${suspect?.fullName ?? accusedId} ${f ? 'sama opisała' : 'sam opisał'} przygotowanie czynu: „${cleanQuote(planned.quote)}" — to przesądza o zamiarze.`;
}

const INTENTLESS_CHARGE = 'Art. 155 KK — Nieumyślne spowodowanie śmierci';

/** Kwalifikacja bez zamiaru: wskazana osoba sama opisała, że nie chciała skutku (`no_intent`), w materiale
 *  nie ma okoliczności „działanie zaplanowane", a przyjęto przepis o zabójstwie (art. 148 §1–§3). Wtedy
 *  kwalifikacją jest art. 155 KK, z jawną adnotacją, że przy zamiarze ciężkich obrażeń właściwy byłby
 *  art. 156 §3 KK. `null` — nic do zmiany. */
function withoutIntentCharge(
  charge: string,
  accusedId: SuspectId | null,
  circumstances: NonNullable<VerdictExtras['circumstances']>,
  caseData: CaseData
): { charge: string; rationale: string; review: string; legalBasis: (basis: string[]) => string[] } | null {
  if (!accusedId || !/148\s*§\s*[123]\b/.test(charge) || /148\s*§\s*4/.test(charge)) return null;
  const own = circumstances.filter((c) => c.suspectId === accusedId);
  if (own.some((c) => c.kind === 'planned')) return null;
  const noIntent = own.find((c) => c.kind === 'no_intent');
  if (!noIntent) return null;
  const suspect = caseData.suspects.find((s) => s.id === accusedId);
  const f = suspect?.gender === 'F';
  const quote = cleanQuote(noIntent.quote);
  return {
    charge: INTENTLESS_CHARGE,
    rationale: `${suspect?.fullName ?? accusedId} ${f ? 'zeznała' : 'zeznał'}, że nie ${f ? 'chciała' : 'chciał'} skutku: „${quote}". Materiał nie wskazuje zamiaru pozbawienia życia ani przygotowania czynu, więc przyjęto art. 155 KK; gdyby zamiar obejmował ciężkie obrażenia — właściwy byłby art. 156 §3 KK.`,
    review: `Model zaproponował kwalifikację „${charge}" mimo opisu braku zamiaru („${quote}") — przyjęto art. 155 KK; kwalifikacja wymaga weryfikacji przez prokuratora (art. 155 KK albo art. 156 §3 KK).`,
    legalBasis: (basis) => [
      INTENTLESS_CHARGE,
      ...basis.filter((b) => !/148\s*§|art\.?\s*9\s*§\s*1|155/i.test(b)),
      'Art. 9 §2 KK — Wina nieumyślna',
      'Art. 156 §3 KK — do rozważenia, gdy zamiar obejmował ciężkie obrażenia',
    ].slice(0, 5),
  };
}

/** Uwaga do kwalifikacji: wskazana osoba sama opisała nagłe emocje albo brak zamiaru skutku
 *  (kategoria nadana przez Parser, cytat sprawdzony), a przyjęty przepis zakłada zamiar. Silnik nie
 *  zmienia przepisu za prokuratora — oznacza, że materiał wymaga rozważenia łagodniejszego.
 *  Łagodniejszy przepis wycisza uwagę tylko wtedy, gdy został PRZYJĘTY w kwalifikacji. */
function affectNote(accusedId: SuspectId | null, circumstances: NonNullable<VerdictExtras['circumstances']>, charge: string): string {
  if (!accusedId) return '';
  const lenient = /148\s*§\s*4|156\s*§\s*3|155\s*(?:KK|k\.k\.)/i;
  if (lenient.test(charge)) return '';
  const relevant = circumstances.filter((c) => c.suspectId === accusedId && (c.kind === 'sudden_emotion' || c.kind === 'no_intent'));
  if (relevant.length === 0) return '';
  const consider = relevant.some((c) => c.kind === 'no_intent')
    ? 'art. 155 KK albo art. 156 §3 KK'
    : 'art. 148 §4 KK albo art. 156 §3 KK';
  return `Uwaga: w zeznaniach padły okoliczności wskazujące na nagłe wzburzenie albo brak zamiaru (${relevant
    .slice(0, 2)
    .map((c) => `„${cleanQuote(c.quote)}"`)
    .join('; ')}) — przed przyjęciem art. 148 §1 KK należy rozważyć ${consider}.`;
}

/** Słownik sprawy, próg obcych słów i godziny sprawy mieszkają w `lib/caseVocabulary` —
 *  korzysta z nich także warstwa grafu, a reguła musi być jedna. */
export { caseVocabulary };

/** Materiał, do którego wolno się odwoływać: słowa i godziny, które w sprawie padły. */
interface Grounding {
  vocabulary: Set<string>;
  times: Set<string>;
}

/** Dlaczego zdanie jest wymyślone — albo `null`, gdy ma pokrycie w materiale.
 *
 *  Warstwa prozy potrafi opisać dowód, którego nikt nie wprowadził, i przypisać mu godzinę oraz
 *  treść zeznania, które nigdy nie padło — a licznik dowodów pozostaje przy tym poprawny, bo
 *  halucynacja siedzi wyłącznie w tekście. Zdanie werdyktu wolno zbudować WYŁĄCZNIE ze słów
 *  i godzin, które są w aktach albo w protokole. */
function inventedContent(text: string, g: Grounding, limit = FOREIGN_WORD_LIMIT): string | null {
  // Rodzaj dowodu spoza akt dyskwalifikuje zdanie NIEZALEŻNIE od progu obcych słów: „ślady
  // krwi" to dwa krótkie wyrazy, których ogólna reguła w ogóle nie bada.
  const kinds = inventedEvidenceKinds(text, g.vocabulary);
  if (kinds.length > 0) return `rodzaj dowodu, którego w sprawie nie ma: ${kinds.join(', ')}`;
  const words = foreignWords(text, g.vocabulary);
  if (words.length >= limit) return `słowa spoza sprawy: ${words.join(', ')}`;
  const times = foreignClockTimes(text, g.times);
  if (times.length > 0) return `godziny, które w sprawie nie padły: ${times.join(', ')}`;
  return null;
}

/** Godziny ograniczone do materiału — bramka dla tekstu, który OPISUJE ocenę (kwalifikacja,
 *  motyw), a nie relacjonuje fakty. Taki tekst z natury używa słów spoza akt, ale godzina, której
 *  nikt nie podał, jest wymysłem w każdym rodzaju prozy. */
function groundedTimes(text: string, g: Grounding): string {
  const kept: string[] = [];
  for (const sentence of sentencesOf(text ?? '')) {
    const times = foreignClockTimes(sentence, g.times);
    if (times.length > 0) {
      console.warn(
        `[VerdictReasoner] usunięto zdanie z godziną, której w sprawie nie ma (${times.join(', ')}): ${describeRaw(sentence)}`
      );
      continue;
    }
    // Ocena wolno używa własnego języka, ale nie wolno jej powołać się na rodzaj dowodu,
    // którego w sprawie nie ma.
    const kinds = inventedEvidenceKinds(sentence, g.vocabulary);
    if (kinds.length > 0) {
      console.warn(
        `[VerdictReasoner] usunięto zdanie o dowodzie spoza akt (${kinds.join(', ')}): ${describeRaw(sentence)}`
      );
      continue;
    }
    kept.push(sentence);
  }
  return kept.join(' ').trim();
}

/** Proza ograniczona do materiału: zdanie bez pokrycia wypada, reszta akapitu zostaje. */
function groundedProse(text: string, g: Grounding): string {
  const kept: string[] = [];
  for (const sentence of sentencesOf(text ?? '')) {
    const problem = inventedContent(sentence, g, PROSE_FOREIGN_LIMIT);
    if (problem) {
      console.warn(`[VerdictReasoner] usunięto zdanie bez pokrycia w materiale (${problem}): ${describeRaw(sentence)}`);
      continue;
    }
    kept.push(sentence);
  }
  return kept.join(' ').trim();
}

function normalizeLines(raw: unknown, limit: number, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, max)
    .map((s: unknown) => String(s ?? '').trim().slice(0, limit))
    .filter((s) => s.length > 0);
}

/** Podstawa prawna uzgodniona z uwagą o nagłym wzburzeniu. Raport nie może w jednym miejscu
 *  sugerować art. 148 §4 KK, a w drugim bez zastrzeżeń stwierdzać winy umyślnej (art. 9 §1 KK). */
function alignLegalBasis(basis: string[], note: string): string[] {
  if (!note) return basis;
  const withoutIntent = basis.filter((b) => !/art\.?\s*9\s*§\s*1/i.test(b));
  const consideration = 'Art. 148 §4 KK — do rozważenia (nagłe wzburzenie)';
  return withoutIntent.some((b) => /148\s*§\s*4/.test(b)) ? withoutIntent : [...withoutIntent, consideration];
}

function normalizeStanding(raw: unknown): Standing | null {
  const value = String(raw ?? '').trim().toLowerCase();
  return STANDINGS.has(value) ? (value as Standing) : null;
}

/** Gdy wskazana osoba przyznała się DO CZYNU (ustalenie silnika), pozostali, wobec których protokół nie
 *  ustalił niczego dotyczącego czynu — kłamstwa o czyn, przyznania, istotnej rozbieżności — nie są
 *  „niejednoznaczni": brak podstaw do zarzutu. Kłamstwo w sprawie ubocznej (np. o wyjściu do sklepu)
 *  zostaje w opisie osoby, ale nie zawiesza jej oceny wobec przyznanego czynu. */
function settleStandings(
  entries: VerdictReasoning['perSuspect'],
  accusedId: SuspectId | null,
  admissions: NonNullable<VerdictReasoning['admissions']>,
  findings: Findings | undefined
): VerdictReasoning['perSuspect'] {
  if (!accusedId || !admissions.some((a) => a.suspectId === accusedId && a.scope !== 'element')) return entries;
  const chargeMaterial = (id: string) =>
    (findings?.lies ?? []).some((l) => l.suspectId === id && l.relevance === 'charge') ||
    admissions.some((a) => a.suspectId === id) ||
    (findings?.crossWitness ?? []).some(
      (c) => c.severity === 'high' && (c.statementA.suspectId === id || c.statementB.suspectId === id)
    );
  return entries.map((e) =>
    e.suspectId !== accusedId && e.standing === 'unresolved' && !chargeMaterial(e.suspectId) ? { ...e, standing: 'cleared' as Standing } : e
  );
}

/** Oceny osób — WYŁĄCZNIE te, które model faktycznie wydał, uzgodnione z decyzją (protokół nie
 *  może oskarżać jednej osoby i jednocześnie opisywać jej jako „cleared").
 *
 *  Brak wpisu zostaje brakiem — dorobione stanowisko „unresolved" wyprzedziłoby regułę „sprawcą
 *  wskazano kogoś innego → brak podstaw wobec tej osoby". Nieznane stanowisko („guilty", puste) też
 *  jest brakiem. */
function normalizePerSuspect(raw: unknown, caseData: CaseData, accusedId: SuspectId | null): VerdictReasoning['perSuspect'] {
  const byId = new Map<SuspectId, { suspectId: SuspectId; standing: Standing; summary: string }>();

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const { id, coerced, reason } = resolveSuspectRef((entry as any)?.suspectId, caseData.suspects);
      if (!id) {
        console.warn(`[VerdictReasoner] perSuspect: pominięto wpis o id ${describeRaw((entry as any)?.suspectId)} (powód: ${reason})`);
        continue;
      }
      if (coerced) console.warn(`[VerdictReasoner] perSuspect.suspectId ${describeRaw((entry as any)?.suspectId)} rozpoznane jako ${id} (powód: ${reason})`);
      if (byId.has(id)) continue;
      const standing = normalizeStanding((entry as any)?.standing);
      if (!standing) {
        console.warn(`[VerdictReasoner] perSuspect: ${id} ma nieznane stanowisko ${describeRaw((entry as any)?.standing)} — pominięto`);
        continue;
      }
      byId.set(id, {
        suspectId: id,
        standing,
        summary: humanizeRefs(String((entry as any)?.summary ?? '').trim(), caseData).slice(0, SUMMARY_LIMIT),
      });
    }
  }

  return caseData.suspects.flatMap((s) => {
    const entry = byId.get(s.id);
    if (!entry) return [];
    if (accusedId === s.id && entry.standing !== 'accused') {
      console.warn(`[VerdictReasoner] perSuspect: ${s.id} jest oskarżony, a model dał standing "${entry.standing}" — wyrównano do "accused"`);
      return { ...entry, standing: 'accused' as Standing };
    }
    if (accusedId !== s.id && entry.standing === 'accused') {
      console.warn(`[VerdictReasoner] perSuspect: ${s.id} oznaczony jako "accused", choć oskarżony to ${accusedId ?? 'nikt'} — zmieniono na "unresolved"`);
      return { ...entry, standing: 'unresolved' as Standing };
    }
    return entry;
  });
}

function endWithDot(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/** Tekst po bramce, jeśli bramka niczego z niego nie wycięła — inaczej pusty. */
function wholeOrNothing(raw: string, gate: (text: string) => string): string {
  const original = raw.trim();
  if (!original) return '';
  const kept = gate(original);
  return sentencesOf(kept).length === sentencesOf(original).length ? kept : '';
}

function missingRationale(
  accusedId: SuspectId,
  options: NormalizeOptions,
  admissions: NonNullable<VerdictReasoning['admissions']>,
  caseData: CaseData
): string {
  const material = materialAgainst({ suspectId: accusedId, findings: options.findings, admissions, caseData });
  return material.length > 0
    ? `Model nie opisał, dlaczego przyjęto tę kwalifikację. Pierwsze ustalenie, na którym opiera się wskazanie: ${material[0]}`
    : 'Model nie opisał, dlaczego przyjęto tę kwalifikację, a w protokole nie ustalono przebiegu czynu, który by ją uzasadniał.';
}

/** Powody podane przez osoby, przefiltrowane strukturalnie: „powód" (`reason`) liczy się tylko
 *  z odpowiedzi, w której ta osoba mówi o samym czynie (fakt ataku albo czynności związanej
 *  z przestępstwem) albo o SPORZE z ofiarą (fakt relacji „konflikt" albo powód sporu z tej samej
 *  odpowiedzi) — wtedy mówi, co w tym sporze traciła. Powód KŁAMSTWA („ze strachu", „bo tak było
 *  bezpieczniej") pada w odpowiedziach o zmianie zeznań, bez czynu i bez sporu — i nie przechodzi.
 *  Konflikt (`conflict`) to spór MÓWIĄCEGO z ofiarą: przyjęty, gdy odpowiedź opisuje własny czyn mówiącego, gdy
 *  jej fakty stawiają mówiącego i ofiarę po dwóch stronach (relacja, kontakt, przemoc) albo gdy sam fragment mówi
 *  w 1. osobie („kłóciliśmy się o firmę", „mnie pominął"). Opowieść o cudzym sporze („chciała odejść ze spółki
 *  i zabrać projekt" — o kłótni ofiary ze wspólnikiem) motywem mówiącego nie jest. Odpowiedź bez faktów zostaje
 *  bez zmian (nie da się tego sprawdzić). */
function motivesOfTheAct(
  motives: NonNullable<VerdictExtras['motives']>,
  messages: Message[],
  claims: Fact[]
): NonNullable<VerdictExtras['motives']> {
  const answerOf = (m: { suspectId: string; quote: string }) =>
    messages.find((x) => x.sender === 'suspect' && x.suspectId === m.suspectId && sentenceIndexOf(m.quote, x.text) >= 0);
  const factsOf = (answerId: string) =>
    claims.filter((f) => f.origin.kind === 'testimony' && f.origin.messageId === answerId && f.polarity === 'affirmed');
  const aboutAct = (answerId: string) =>
    factsOf(answerId).some((f) => (f.predicate === 'violence' && f.object === 'victim') || f.crimeLink === 'act' || f.crimeLink === 'element');
  const between = (f: Fact, who: string) => (f.subject === who && f.object === 'victim') || (f.subject === 'victim' && f.object === who);
  const ownConflict = (m: { suspectId: string; quote: string }) => {
    const answer = answerOf(m);
    if (!answer || factsOf(answer.id).length === 0) return true;
    if (aboutAct(answer.id) || speaksOfSelf(m.quote)) return true;
    return factsOf(answer.id).some(
      (f) => (f.predicate === 'relation' || f.predicate === 'contact' || f.predicate === 'violence') && between(f, m.suspectId)
    );
  };
  // Osoba, która przyznała się do czynu, sama mówi wtedy, DLACZEGO to zrobiła. Powody (`reason`) z wcześniejszych
  // odpowiedzi należą do porzuconej wersji (dlaczego skasowała ślad, dlaczego skłamała) — motywem czynu nie są.
  // Spór z ofiarą (`conflict`) opisany wcześniej zostaje: to fakt, nie wyjaśnienie wersji.
  const confessedIn = (who: string) =>
    messages.findIndex(
      (x) =>
        x.sender === 'suspect' &&
        x.suspectId === who &&
        factsOf(x.id).some((f) => f.subject === who && ((f.predicate === 'violence' && f.object === 'victim') || (f.crimeLink === 'act' && f.predicate !== 'knowledge')))
    );
  return motives.filter((m) => {
    const confession = confessedIn(m.suspectId);
    const at = answerOf(m);
    if (m.kind === 'reason' && confession >= 0 && at && messages.indexOf(at) < confession) return false;
    if (m.kind !== 'reason') return m.kind !== 'conflict' || ownConflict(m);
    const answer = answerOf(m);
    if (!answer) return false;
    const aboutConflict =
      factsOf(answer.id).some((f) => f.predicate === 'relation' && f.relationKind === 'conflict' && between(f, m.suspectId)) ||
      motives.some((x) => x !== m && x.kind === 'conflict' && x.suspectId === m.suspectId && answerOf(x)?.id === answer.id && ownConflict(x));
    return aboutAct(answer.id) || aboutConflict;
  });
}

/** Podstawa wskazania z ustaleń silnika (zdanie na ustalenie) — albo jedno zdanie, że materiału
 *  obciążającego w protokole nie ustalono. */
function accusationBasisLines(
  accusedId: SuspectId,
  options: NormalizeOptions,
  admissions: NonNullable<VerdictReasoning['admissions']>,
  caseData: CaseData
): string[] {
  const material = materialAgainst({
    suspectId: accusedId,
    findings: options.findings,
    admissions,
    retractions: (options.retractions ?? []).map((r) => ({ suspectId: r.suspectId, quote: r.quote })),
    caseData,
  });
  if (material.length > 0) return material;
  return [
    'W protokole nie ustalono materiału obciążającego tę osobę — brak przyznania, brak twierdzenia obalonego dowodem, brak zmiany wersji i rozbieżności z innymi świadkami. Wskazanie opiera się wyłącznie na ocenie prokuratora i wymaga uzupełnienia materiału.',
  ];
}

const ACT_CIRCUMSTANCE_KINDS: ReadonlyArray<ActCircumstance['kind']> = ['sudden_emotion', 'no_intent', 'planned'];

/** Okoliczności czynu wskazane przez model werdyktu — przyjęte tylko wtedy, gdy cytat padł w
 *  odpowiedziach WSKAZANEJ osoby i stoi przy jej przyznaniu do czynu (to samo albo sąsiednie
 *  zdanie tej samej odpowiedzi). Parser mógł okoliczności nie zapisać, a model werdyktu opisywał
 *  czyn „w afekcie" przy kwalifikacji z §1 — bez żadnej uwagi. Cytat o czynności po zdarzeniu
 *  („w panice napisałem do niego") nie stoi przy przyznaniu do ataku i nie przechodzi. */
function modelCircumstance(
  raw: unknown,
  accusedId: SuspectId | null,
  messages: Message[],
  admissions: NonNullable<VerdictReasoning['admissions']>,
  claims: Fact[] = [],
  modelAdmissions: unknown = []
): (ActCircumstance & { suspectId: string }) | null {
  if (!accusedId || !raw || typeof raw !== 'object') return null;
  const kind = String((raw as any).kind ?? '') as ActCircumstance['kind'];
  const quote = cleanQuote(String((raw as any).quote ?? ''));
  if (!ACT_CIRCUMSTANCE_KINDS.includes(kind) || !quote) return null;
  // Kotwice opisu ataku: przyznanie do czynu (silnik), fakt ataku tej osoby (zeznanie) albo przyznanie
  // do czynu wskazane przez model, o ile padło dosłownie w jej odpowiedzi.
  const anchors = [
    ...admissions.filter((a) => a.suspectId === accusedId && a.scope !== 'element').map((a) => a.statement),
    ...claims
      .filter(
        (f) =>
          f.origin.kind === 'testimony' &&
          f.origin.speakerId === accusedId &&
          f.polarity === 'affirmed' &&
          ((f.predicate === 'violence' && f.object === 'victim') || f.crimeLink === 'act')
      )
      .map((f) => f.quote),
    ...(Array.isArray(modelAdmissions) ? modelAdmissions : [])
      .filter((a: any) => String(a?.scope ?? '') !== 'element' && String(a?.suspectId ?? '') === accusedId)
      .map((a: any) => String(a?.statement ?? ''))
      .filter((t: string) => t.trim().length > 0),
  ];
  for (const m of messages.filter((x) => x.sender === 'suspect' && x.suspectId === accusedId)) {
    const qi = sentenceIndexOf(quote, m.text);
    if (qi < 0) continue;
    const anchorsHere = anchors.map((text) => sentenceIndexOf(text, m.text)).filter((ai) => ai >= 0);
    if (anchorsHere.length === 0) continue;
    if (anchorsHere.some((ai) => Math.abs(ai - qi) <= 2)) return { suspectId: accusedId, kind, quote };
    // Dalej w tej samej odpowiedzi, w której osoba opisała atak („…Nie chciałam go zabić") — o ile to
    // zdanie nie niesie innej czynności tej odpowiedzi (wtedy opisuje tamtą czynność, nie chwilę ataku).
    // Bez faktów tej odpowiedzi nie da się tego sprawdzić — wtedy dalekiego cytatu nie przyjmujemy.
    const factsHere = claims.filter((f) => f.origin.kind === 'testimony' && f.origin.messageId === m.id);
    if (factsHere.length === 0) continue;
    const otherActIn = factsHere.some(
      (f) => f.predicate !== 'violence' && f.crimeLink !== 'act' && sentenceIndexOf(f.quote, m.text) === qi
    );
    if (!otherActIn && !restatesAct(quote, anchors[0] ?? '')) return { suspectId: accusedId, kind, quote };
  }
  return null;
}

/** Puste uzasadnienie w raporcie czyta się jak „prokurator nie miał nic do powiedzenia", więc gdy
 *  model pominął to pole, odtwarzamy je z tego, co faktycznie zwrócił — i mówimy, że jest odtworzone. */
function ensureJustification(raw: unknown, logicalChain: string[], facts: EstablishedFact[], caseData: CaseData): string {
  const given = typeof raw === 'string' ? raw.trim() : '';
  if (given.length > 0) return humanizeRefs(given, caseData).slice(0, JUSTIFICATION_LIMIT);

  const fromChain = logicalChain.slice(0, 5).map(endWithDot).join(' ');
  if (fromChain) return `Uzasadnienie odtworzone z toku rozumowania: ${fromChain}`.slice(0, JUSTIFICATION_LIMIT);

  const fromFacts = facts.slice(0, 5).map((f) => endWithDot(f.fact)).join(' ');
  if (fromFacts) return `Uzasadnienie odtworzone z ustalonych faktów: ${fromFacts}`.slice(0, JUSTIFICATION_LIMIT);

  return 'Model nie zwrócił ani uzasadnienia, ani toku rozumowania — nie ma czego odtworzyć. Werdykt opiera się wyłącznie na wypełnionych polach powyżej.';
}

const PL_LETTER = 'a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ';

/** Postaci z przykładów w promptcie werdyktu (`WORKED_EXAMPLE` i przykład odmiany nazwisk) — imię
 *  i nazwisko w dowolnym przypadku gramatycznym.
 *
 *  Model potrafi przenieść postać z przykładu do uzasadnienia prawdziwej sprawy („Anna Zając i Marek
 *  Duda mają potwierdzone alibi"), a samo zdanie „nie przenoś nazwisk z przykładu" w promptcie nie
 *  wystarcza. Test pilnuje, żeby każda para „Imię Nazwisko" z przykładu była tutaj. */
export const EXAMPLE_PEOPLE: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Anna Zając', pattern: new RegExp(`(?<![${PL_LETTER}])Ann[${PL_LETTER}]*\\s+Zając[${PL_LETTER}]*`) },
  { name: 'Piotr Mróz', pattern: new RegExp(`(?<![${PL_LETTER}])Piotr[${PL_LETTER}]*\\s+Mr[óo]z[${PL_LETTER}]*`) },
  { name: 'Jan Wilk', pattern: new RegExp(`(?<![${PL_LETTER}])Jan[${PL_LETTER}]*\\s+Wilk[${PL_LETTER}]*`) },
];

/** Postaci przykładowe, których nazwisko w odpowiedzi byłoby przeciekiem. Autor sprawy mógł nazwać
 *  kogoś tak samo — wtedy to prawdziwa osoba z akt i niczego nie usuwamy. */
function examplePeopleLeaking(caseData: CaseData): RegExp[] {
  const caseText = [
    caseData.synopsis,
    caseData.victim?.fullName,
    caseData.victim?.role,
    ...(caseData.suspects ?? []).flatMap((s) => [s.fullName, s.role, s.publicProfile]),
    ...(caseData.keyEvidence ?? []).flatMap((e) => [e.label, e.description]),
  ]
    .filter(Boolean)
    .join('\n');
  return EXAMPLE_PEOPLE.filter((p) => !p.pattern.test(caseText)).map((p) => p.pattern);
}

function mentionsExamplePerson(text: string, leaks: RegExp[]): boolean {
  return leaks.some((re) => re.test(text ?? ''));
}

/** Tekst bez zdań wymieniających postać z przykładu. Nie zgadujemy, kogo model miał na myśli —
 *  zdanie o nieistniejącej osobie jest niewiarygodne w całości. */
function dropExampleSentences(text: string, leaks: RegExp[]): string {
  if (!text || leaks.length === 0 || !mentionsExamplePerson(text, leaks)) return text;
  return sentencesOf(text)
    .filter((s) => {
      const leak = mentionsExamplePerson(s, leaks);
      if (leak) console.warn(`[VerdictReasoner] usunięto zdanie z nazwiskiem z przykładu w promptcie: ${describeRaw(s)}`);
      return !leak;
    })
    .join(' ');
}
