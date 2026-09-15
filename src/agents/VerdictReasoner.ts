import { Message, CaseData, CrossWitnessContradiction, VerdictReasoning, SuspectId, AdmissionScope } from '../types';
import { callLLMJson, MODEL_PROSECUTOR } from './llmClient';
import { buildCaseContextBlock } from './caseContext';
import { resolveSuspectRef, resolveSuspectRefs } from '../lib/suspectIds';
import { humanizeRefs } from '../lib/evidenceRefs';
import { allSuspectLinks } from '../lib/suspectLinks';
import { quoteAppearsInText, sameQuote, sharedTokenCount, statementsMatch } from '../lib/textLabels';
import {
  detectActAdmission,
  detectAffect,
  hasNegation,
  mentionsViolence,
  relatesToAct,
  sentencesOf,
  stripAffectDenials,
} from '../lib/confessionSignals';
import { mentionsPerson } from '../lib/personMentions';
import { crimeSceneEvidence } from '../lib/caseAccess';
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
const FACT_LIMIT = 200;
const LIE_LIMIT = 200;
const CHAIN_LIMIT = 240;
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
 *  dowodów, JSON z 13 polami). Domyślne 45 s bywało za mało i wtedy przepadała CAŁA analiza —
 *  razem z przyznaniem się, które było w transkrypcie. */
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
  /** Powody podane przez same osoby — dosłowne cytaty sprawdzone w odpowiedzi. */
  motives?: Array<{ suspectId: string; quote: string }>;
  /** Odwołane wcześniejsze wersje: osoba sama przyznała fakt, któremu zaprzeczała, albo zaprzeczyła
   *  temu, co pokazuje okazany dowód. `relevance` mówi, czy obalony dowód dotyczy SAMEGO czynu
   *  (wtedy `charge`), czy sprawy ubocznej — bez niego każde takie kłamstwo było poboczne. */
  retractions?: Array<{
    suspectId: string;
    quote: string;
    earlierClaim?: string;
    evidenceId?: string;
    relevance?: VerdictReasoning['detectedLies'][number]['relevance'];
  }>;
}

/** Motyw zapisany jako domysł, choć osoba sama podała powód. */
const HEDGED_MOTIVE =
  /(można przypuszczać|prawdopodobnie|przypuszczalnie|być może|nie został[a-ząćęłńóśźż]* (?:wprost )?ustalon|nie ustalono|mógł działać|mogła działać|nie jest jasne|trudno ustalić|nie wiadomo)/i;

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
    return `  ${e.id} (${e.label})${e.time ? ` [${e.time}]` : ''} — dotyczy: ${who}; status: ${status}.\n      ${e.description}`;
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

function buildRetractionsBlock(retractions: VerdictExtras['retractions'], caseData: CaseData): string {
  const list = retractions ?? [];
  if (list.length === 0) return '  (brak)';
  return list
    .map((r) => {
      const ev = r.evidenceId ? caseData.keyEvidence.find((e) => e.id === r.evidenceId) : undefined;
      const before = r.earlierClaim ? `wcześniej: „${r.earlierClaim}"; ` : '';
      return `  • ${nameOf(caseData, r.suspectId)} [${r.suspectId}] — ${before}${ev ? `po okazaniu „${ev.label}" ` : ''}przyznał(a): „${r.quote}"`;
    })
    .join('\n');
}

/** Słowa osoby, która się przyznała, wskazujące na nagłe wzburzenie albo brak zamiaru. */
function buildAffectBlock(admissions: VerdictExtras['admissions'], messages: Message[], caseData: CaseData): string {
  const admitters = Array.from(new Set((admissions ?? []).map((a) => a.suspectId)));
  const rows: string[] = [];
  for (const id of admitters) {
    const text = messages.filter((m) => m.sender === 'suspect' && m.suspectId === id).map((m) => m.text).join(' ');
    for (const q of detectAffect(text)) rows.push(`  • ${nameOf(caseData, id)}: „${q}"`);
  }
  return rows.length > 0 ? rows.join('\n') : '  (brak)';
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

/** Kwalifikacja dobierana do ustaleń. Wcześniej szablon podsuwał gotowe „Art. 148 §1 KK" i model
 *  kopiował najcięższy wariant, także gdy sprawca sam opisał nagłą utratę kontroli. */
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
  "chargeRationale": "Sprawca wrócił do biura w oknie zgonu i przez całe przesłuchanie zaprzeczał obecności, a narzędzie zbrodni nosi jego odcisk — działanie świadome i ukierunkowane na skutek.",
  "justification": "Na kluczu francuskim użytym jako narzędzie zbrodni ujawniono odcisk palca Piotra Mroza, choć zeznał on, że nigdy tego klucza nie dotykał. Log wejść do biura pokazuje otwarcie drzwi jego kartą o 22:14, wewnątrz okna zgonu, wbrew twierdzeniu, że po 18:00 nie zbliżał się do biura. Anna Zając niezależnie widziała jego samochód pod biurem koło 22:40. Alibi Piotra Mroza nie potwierdził nikt, a alibi Anny Zając potwierdzają siostra i bilety. Dwie niezależne poszlaki wskazują tę samą osobę i obalają jej wersję.",
  "motive": null,
  "admissions": [],
  "establishedFacts": [
    { "fact": "Odcisk palca Piotra Mroza znajduje się na narzędziu zbrodni.", "sourceEvidenceIds": ["ev-1"] },
    { "fact": "Karta Piotra Mroza otworzyła biuro o 22:14, w oknie zgonu.", "sourceEvidenceIds": ["ev-2"] },
    { "fact": "Anna Zając była o 22:00 w kinie z siostrą.", "sourceEvidenceIds": [] }
  ],
  "detectedLies": [
    { "suspectId": "S2", "statement": "Po 18:00 nie zbliżałem się do biura.", "evidenceContradicting": "Log wejść do biura: jego karta otwiera drzwi o 22:14.", "evidenceId": "ev-2", "relevance": "charge" },
    { "suspectId": "S2", "statement": "Nigdy nie dotykałem klucza francuskiego.", "evidenceContradicting": "Odcisk jego palca na kluczu francuskim.", "evidenceId": "ev-1", "relevance": "charge" },
    { "suspectId": "S1", "statement": "Piotra Mroza znam tylko z widzenia.", "evidenceContradicting": "Sama przyznała później, że spotykali się prywatnie.", "evidenceId": "", "relevance": "side" }
  ],
  "crossWitnessSupport": [
    { "fact": "Samochód Piotra Mroza stał pod biurem koło 22:40.", "confirmedBy": ["S1"] }
  ],
  "perSuspect": [
    { "suspectId": "S1", "standing": "cleared", "summary": "Alibi potwierdzone przez siostrę i bilety; skłamała tylko w sprawie ubocznej — znajomości z Piotrem Mrozem." },
    { "suspectId": "S2", "standing": "accused", "summary": "Dwa dowody wskazują na niego, dwa jego twierdzenia obalone, alibi bez potwierdzenia." }
  ],
  "logicalChain": [
    "Ofiara zginęła między 22:00 a 23:00 w biurze.",
    "Karta Piotra Mroza otworzyła biuro o 22:14, mimo jego zaprzeczenia.",
    "Na narzędziu zbrodni jest jego odcisk palca, mimo jego zaprzeczenia.",
    "Anna Zając ma potwierdzone alibi, Piotr Mróz nie ma żadnego."
  ],
  "legalBasis": [
    "Art. 148 §1 KK — Zabójstwo",
    "Art. 9 §1 KK — Wina umyślna"
  ]
}

KONTRPRZYKŁAD 1: gdyby kierownik ochrony niezależnie zeznał, że o 22:14 Piotr Mróz był z nim w innym budynku, alibi S2
byłoby potwierdzone i trzeci warunek testu NIE zostałby spełniony. Poprawną odpowiedzią byłoby wtedy accusedId: null.
KONTRPRZYKŁAD 2: gdyby Piotr Mróz powiedział „pokłóciliśmy się, straciłem nad sobą panowanie i uderzyłem go", byłoby to
przyznanie (trafia do admissions i uzasadnienia), a w chargeRationale trzeba by rozważyć art. 148 §4 albo 156 §3 zamiast §1.`;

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
  const templateOtherId = caseData.suspects[1]?.id ?? templateId;
  // Szablon NIE podsuwa gotowego stanowiska — z "unresolved" przy każdej osobie model kopiował
  // „nierozstrzygnięte" także osobie z potwierdzonym alibi.
  const perSuspectTemplate = caseData.suspects
    .map((s) => `    { "suspectId": "${s.id}", "standing": "accused albo cleared albo unresolved", "summary": "Jedno zdanie o tej osobie." }`)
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
śladów) — to je cytujesz w admissions i w uzasadnieniu jako pierwsze.

MOTYWY W SŁOWACH PRZESŁUCHIWANYCH (dosłowne cytaty):
${buildMotivesBlock(extras.motives, caseData)}

ODWOŁANE WERSJE — osoba SAMA przyznała fakt, któremu wcześniej zaprzeczała. Każda pozycja to KŁAMSTWO
tej osoby i MUSI trafić do detectedLies — także gdy dotyczy sprawy ubocznej (relevance "side"):
${buildRetractionsBlock(extras.retractions, caseData)}

OKOLICZNOŚCI CZYNU W SŁOWACH OSOBY, KTÓRA SIĘ PRZYZNAŁA (materiał do kwalifikacji):
${buildAffectBlock(extras.admissions, messages, caseData)}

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
  (b) ile jej twierdzeń zostało obalonych — przez dowód, przez zeznanie innego świadka ALBO przez nią
      samą (najpierw zaprzeczyła, potem pod naciskiem przyznała),
  (c) czy jej alibi zostało NIEZALEŻNIE potwierdzone: przez kogo i czym. Alibi oparte wyłącznie
      na własnych słowach NIE jest potwierdzone,
  (d) czy przyznała się do czynu lub jego elementu (blok PRZYZNANIA). Dobrowolne przyznanie to
      najmocniejszy materiał w sprawie — MUSI trafić do admissions, establishedFacts i uzasadnienia.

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
accusedId, suspectId, confirmedBy, evidenceId i sourceEvidenceIds.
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
7. admissions — przyznania się do czynu: suspectId + dosłowny cytat z przesłuchania; [] gdy nikt się nie przyznał.
8. establishedFacts — 3-6 faktów potwierdzonych materiałem; sourceEvidenceIds to id z katalogu
   (pusta lista, gdy fakt pochodzi z zeznań, a nie z dowodu rzeczowego).
9. detectedLies — 0-8 obalonych twierdzeń, dla KAŻDEJ osoby, także oczyszczonej. suspectId = kto to powiedział;
   evidenceId = id dowodu obalającego albo "" gdy osoba sama odwołała twierdzenie; evidenceContradicting = co je obala;
   relevance = "charge" gdy kłamstwo dotyczy czynu, alibi lub obecności na miejscu, "side" gdy spraw ubocznych.
10. crossWitnessSupport — 0-3 fakty potwierdzone przez innego świadka; confirmedBy to id świadków.
11. perSuspect — DOKŁADNIE JEDEN wpis na każdą osobę z listy PRZESŁUCHIWANI, nikogo nie pomijaj.
    standing: "accused" (osoba wskazana), "cleared" (alibi potwierdzone lub nic jej nie obciąża),
    "unresolved" (materiał jej nie rozstrzyga). summary — jedno zdanie o TEJ osobie, nie o sprawie.
12. logicalChain — 4-6 kroków od materiału do wniosku, chronologicznie.
13. legalBasis — 2-4 autentyczne przepisy KK/KPK, spójne z kwalifikacją.

DŁUGOŚĆ: każde pole tekstowe poza justification — jedno zwięzłe zdanie. justification — 3-6 zdań.

SZABLON ODPOWIEDZI (dokładnie ta kolejność pól, wartości podmień na własne):
{
  "accusedId": "${templateId}",
  "accusedName": "Imię Nazwisko",
  "charge": "Art. … KK — nazwa czynu",
  "chargeRationale": "Jedno zdanie, dlaczego ten przepis.",
  "justification": "Trzy do sześciu zdań uzasadnienia z nazwami konkretnych dowodów.",
  "motive": "Motyw ustalony z materiału albo null",
  "admissions": [],
  "establishedFacts": [
    { "fact": "Ustalony fakt.", "sourceEvidenceIds": ["id-dowodu"] }
  ],
  "detectedLies": [
    { "suspectId": "${templateOtherId}", "statement": "Co powiedział.", "evidenceContradicting": "Co to obala.", "evidenceId": "id-dowodu", "relevance": "side" }
  ],
  "crossWitnessSupport": [
    { "fact": "Fakt potwierdzony przez innego świadka.", "confirmedBy": ["${templateOtherId}"] }
  ],
  "perSuspect": [
${perSuspectTemplate}
  ],
  "logicalChain": [
    "Krok pierwszy.",
    "Krok drugi.",
    "Krok trzeci.",
    "Krok czwarty."
  ],
  "legalBasis": [
    "Przepis pierwszy",
    "Przepis drugi"
  ]
}

${WORKED_EXAMPLE}

ZASADY:
- Używaj WYŁĄCZNIE faktów z kontekstu sprawy, przesłuchania i katalogu dowodów. NIE wymyślaj osób,
  dowodów ani zdarzeń. Mówiąc o ofierze używaj imienia i nazwiska "${caseData.victim.fullName}".
- Przykład powyżej jest fikcyjny — nie przenoś z niego nazwisk, dowodów ani wyniku.
- NIE pisz, że zeznanie świadka obala czyjeś alibi, jeśli ten świadek nie mówi o CZASIE ani MIEJSCU
  zdarzenia. Zeznanie o wcześniejszej godzinie opisuj jako fakt neutralny, nie jako dowód obalający.
- Imiona i nazwiska ODMIENIAJ przez przypadki — formy podano przy liście PRZESŁUCHIWANI
  („alibi Piotra Mroza", „widziała Annę Zając"), nigdy „alibi Piotr Mróz".
- Zwróć dokładnie te 13 pól, w kolejności z szablonu, bez żadnych dodatkowych.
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

  try {
    const parsed = await callLLMJson<VerdictReasoning>(
      system,
      'Wykonaj KROK 1 i KROK 2, a następnie zwróć JSON.',
      0.3,
      4096,
      MODEL_PROSECUTOR,
      fallback,
      { timeoutMs: VERDICT_TIMEOUT_MS }
    );
    const parseFailed = parsed === fallback;
    if (parseFailed) console.warn('[VerdictReasoner] model nie zwrócił poprawnego JSON — werdykt techniczny');
    return normalizeVerdictReasoning(parsed, caseData, { parseFailed, messages, ...extras });
  } catch (e) {
    // Awaria sieci albo przekroczony czas NIE może skasować materiału zebranego deterministycznie:
    // przez normalizację przechodzi pusty werdykt, więc reguła przyznania nadal działa.
    console.warn('[VerdictReasoner] failed:', e);
    return normalizeVerdictReasoning(fallback, caseData, { parseFailed: true, messages, ...extras });
  }
}

export interface NormalizeOptions {
  parseFailed?: boolean;
  /** Transkrypt — do sprawdzenia, czy przyznanie zgłoszone przez model naprawdę padło. */
  messages?: Message[];
  /** Przyznania potwierdzone już przez Parser — dołączane zawsze. */
  admissions?: VerdictExtras['admissions'];
  motives?: VerdictExtras['motives'];
  retractions?: VerdictExtras['retractions'];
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
  // Kłamstwa PRZED faktami i łańcuchem: twierdzenie uznane za kłamstwo nie może jednocześnie stać
  // w raporcie jako ustalony fakt ani krok rozumowania.
  const detectedLies = mergeRetractions(
    normalizeLies(p.detectedLies, caseData).filter((l) => !mentionsExamplePerson(`${l.statement} ${l.evidenceContradicting}`, leaks)),
    options.retractions,
    caseData
  );
  const establishedFacts = consistentFacts(
    normalizeFacts(p.establishedFacts, caseData).filter((f) => !mentionsExamplePerson(f.fact, leaks)),
    detectedLies,
    caseData
  );
  const crossWitnessSupport = normalizeCrossSupport(p.crossWitnessSupport, caseData).filter((c) => !mentionsExamplePerson(c.fact, leaks));
  const logicalChain = pruneChain(
    normalizeLines(p.logicalChain, CHAIN_LIMIT, 8)
      .map(human)
      .filter((step) => !mentionsExamplePerson(step, leaks)),
    crossWitnessSupport
  ).filter((step) => {
    if (!restatesLie(step, detectedLies)) return true;
    console.warn(`[VerdictReasoner] usunięto krok łańcucha powtarzający wykryte kłamstwo: ${describeRaw(step)}`);
    return false;
  });
  const modelCharge = human(String(p.charge ?? DEFAULT_CHARGE)).slice(0, CHARGE_LIMIT);
  const modelRationale = accusedId ? clean(normalizeText(p.chargeRationale, RATIONALE_LIMIT, caseData)) : '';
  const baseJustification = options.parseFailed
    ? TECHNICAL_JUSTIFICATION
    : ensureJustification(
        typeof p.justification === 'string' ? clean(p.justification) : p.justification,
        logicalChain,
        establishedFacts,
        caseData
      );
  const charge = byRule ? admissionCharge(modelCharge) : modelCharge;
  const rationale = byRule ? modelRationale || ADMISSION_RATIONALE : modelRationale;

  // Uwaga o okolicznościach łagodzących liczona RAZ i używana w trzech miejscach: dopisek do
  // kwalifikacji, oczyszczenie prozy ze zdań, które jej przeczą, i korekta podstawy prawnej.
  const note = affectNote(accusedId, options.messages ?? [], charge, rationale);
  // Gdy uwaga się odzywa, proza nie może w tym samym akapicie twierdzić, że wzburzenia nie było.
  // Bez tego raport czytał: „materiał nie opisuje nagłego wzburzenia, więc przyjęto zamiar.
  // Uwaga: w wyjaśnieniach padły okoliczności wskazujące na nagłe wzburzenie…".
  const settled = (text: string) => (note ? stripAffectDenials(text) : text);
  const motive = settleMotive(
    normalizeMotive(typeof p.motive === 'string' ? clean(p.motive) : p.motive, caseData),
    accusedId,
    options.motives,
    caseData
  );

  return {
    accusedId,
    accusedName,
    charge,
    chargeRationale: [settled(rationale), note].filter(Boolean).join(' '),
    justification: settled(justificationWithAdmissions(baseJustification, decision, admissions, caseData, !!options.parseFailed)),
    motive: motive.motive,
    ...(motive.motiveSource ? { motiveSource: motive.motiveSource } : {}),
    admissions,
    establishedFacts,
    detectedLies,
    crossWitnessSupport,
    perSuspect: normalizePerSuspect(p.perSuspect, caseData, accusedId).map((e) => ({ ...e, summary: clean(e.summary) })),
    logicalChain,
    legalBasis: alignLegalBasis(normalizeLines(p.legalBasis, LEGAL_LIMIT, 5), note),
    decisionSource: byRule ? 'admission_rule' : options.parseFailed ? 'technical' : 'model',
  };
}

export interface AccusedDecision {
  accusedId: SuspectId | null;
  source: 'model' | 'admission_rule';
  /** Wszystkie osoby ze zweryfikowanym przyznaniem, w kolejności z protokołu. */
  admitters: SuspectId[];
}

/** Twarda reguła, niezależna od modelu: gdy model nikogo nie wskazał, a do czynu przyznała się
 *  DOKŁADNIE JEDNA osoba (cytat sprawdzony w jej odpowiedziach), wskazaniem jest ta osoba.
 *  Wcześniej pełne przyznanie się ginęło, gdy 70B zwrócił `accusedId: null` albo gdy analiza
 *  nie przyszła na czas — i raport ogłaszał „materiał niejednoznaczny". Przyznania kilku osób
 *  wzajemnie się wykluczają, więc wtedy reguła NIE rozstrzyga. Wskazania modelu nie nadpisujemy:
 *  przyznanie może być fałszywe (osłanianie kogoś), a to rozważa model na podstawie dowodów. */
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

/** Przyznania: te potwierdzone przez Parser zawsze, a te zgłoszone przez model tylko wtedy, gdy
 *  cytat naprawdę padł w odpowiedziach TEJ osoby. Wymyślone przyznanie byłoby najgroźniejszą
 *  możliwą halucynacją w całym raporcie. */
function normalizeAdmissions(
  raw: unknown,
  caseData: CaseData,
  messages: Message[],
  verified: NonNullable<VerdictExtras['admissions']>
): NonNullable<VerdictReasoning['admissions']> {
  const out: NonNullable<VerdictReasoning['admissions']> = [];
  const victim = caseData.victim?.fullName;
  const scene = crimeSceneEvidence(caseData);
  const placeHints = [scene?.label ?? '', scene?.address ?? '', scene?.description ?? ''].filter(Boolean);
  // Zakres „czyn" wymaga pokrycia w słowach — tak samo jak w Parserze.
  const scopeOf = (text: string): AdmissionScope =>
    detectActAdmission(text, victim) || mentionsViolence(text) ? 'act' : 'element';
  const push = (suspectId: SuspectId, statement: string, scope: AdmissionScope) => {
    const text = statement.trim().slice(0, ADMISSION_LIMIT);
    if (!text) return;
    // Ta sama bramka co w Parserze: przyznanie musi dotyczyć czynu albo jego elementu.
    if (!relatesToAct(text, placeHints)) {
      console.warn(`[VerdictReasoner] odrzucono „przyznanie" bez związku z czynem: ${describeRaw(text)}`);
      return;
    }
    // Ta sama wypowiedź w wersji uciętej i pełnej (Parser i model zacytowały ją inaczej) to JEDNO
    // przyznanie — zostaje pełniejsze brzmienie i mocniejszy zakres.
    const dup = out.findIndex((a) => a.suspectId === suspectId && sameQuote(a.statement, text));
    if (dup >= 0) {
      const cur = out[dup];
      out[dup] = {
        suspectId,
        statement: text.length > cur.statement.length ? text : cur.statement,
        scope: cur.scope === 'act' || scope === 'act' ? 'act' : 'element',
      };
      return;
    }
    out.push({ suspectId, statement: text, scope });
  };

  for (const v of verified) {
    const { id } = resolveSuspectRef(v.suspectId, caseData.suspects);
    if (id) push(id, v.quote, v.scope === 'act' && !mentionsViolence(v.quote) ? scopeOf(v.quote) : v.scope ?? scopeOf(v.quote));
  }
  if (Array.isArray(raw)) {
    for (const a of raw.slice(0, 6)) {
      const { id } = resolveSuspectRef((a as any)?.suspectId, caseData.suspects);
      const statement = humanizeRefs(String((a as any)?.statement ?? '').trim(), caseData);
      if (!id || !statement) continue;
      const said = messages
        .filter((m) => m.sender === 'suspect' && m.suspectId === id)
        .some((m) => quoteAppearsInText(statement, m.text));
      if (!said) {
        console.warn(`[VerdictReasoner] odrzucono przyznanie, którego nie ma w transkrypcie: ${describeRaw(statement)}`);
        continue;
      }
      push(id, statement, scopeOf(statement));
    }
  }
  // Przyznanie do czynu pierwsze — to ono jest cytowane jako główne, nie zabranie laptopa.
  return out.sort((a, b) => (a.scope === 'element' ? 1 : 0) - (b.scope === 'element' ? 1 : 0));
}

/** Słowa, które NAZYWAJĄ powód — im więcej trafień, tym mocniejszy cytat motywu. */
const MOTIVE_WORDS =
  /(udział|sukcesj|spadk|spadek|przetarg|pieniędz|pieniąc|dług|kredyt|firm|spółk|zysk|prowizj|zdrad|romans|kochank|upokorz|wyśmia|poniż|odrzuc|zwolni|wydziedzicz|testament|awans|konkurencj|rywal|szantaż|groźb|zazdro|zemst|odwet|oszuk|okrad|wyłudz|nienawi)/gi;

function motiveStrength(quote: string): number {
  return ((quote ?? '').match(MOTIVE_WORDS) ?? []).length;
}

/** Motyw: gdy wskazana osoba sama podała powód, a model zapisał domysł („można przypuszczać…")
 *  albo nic — w raporcie stoi powód jej słowami. Model pomijał dokładnie opisany spór o udziały
 *  i pisał o „konflikcie z pracodawcą". */
function settleMotive(
  model: string | null,
  accusedId: SuspectId | null,
  motives: VerdictExtras['motives'],
  caseData: CaseData
): { motive: string | null; motiveSource?: 'own_words' | 'inferred' } {
  // Motyw bez cytatu wskazanej osoby to wniosek z materiału — raport musi to powiedzieć, zamiast
  // stawiać ogólnik („trudności finansowe i napięcie") pod nagłówkiem „Ustalony motyw".
  const inferred = (text: string | null) => (text ? { motive: text, motiveSource: 'inferred' as const } : { motive: null });
  if (!accusedId) return inferred(model);
  // Cytaty uszeregowane po SILE, nie po kolejności: do raportu ma trafić ten, który naprawdę
  // nazywa powód (udziały, sukcesja, upokorzenie), a nie pierwszy z brzegu („dokończyć rozmowę").
  // Próg, nie sam ranking: cytat bez ANI JEDNEGO punktu nie wchodzi do raportu, choćby był
  // jedynym kandydatem. Inaczej przy motywie „spór o sukcesję" stało „Żeby nikt nie pomyślał,
  // że to ja" — zdanie o ukrywaniu czynu, nie o jego powodzie. Brak cytatu jest uczciwszy niż zły.
  const ranked = uniqueQuotes((motives ?? []).filter((m) => m.suspectId === accusedId).map((m) => m.quote))
    .map((quote) => ({ quote, score: motiveStrength(quote) + (model ? sharedTokenCount(quote, model) : 0) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  const own = ranked.slice(0, 2).map((r) => r.quote);
  if (own.length === 0) return inferred(model);
  const suspect = caseData.suspects.find((s) => s.id === accusedId);
  const f = suspect?.gender === 'F';
  const quoted = own.map((q) => `„${q}"`).join('; ');
  if (!model || HEDGED_MOTIVE.test(model)) {
    return { motive: `${suspect?.fullName ?? accusedId} ${f ? 'sama wskazała' : 'sam wskazał'} powód: ${quoted}.`, motiveSource: 'own_words' };
  }
  if (own.some((q) => quoteAppearsInText(q, model))) return { motive: model, motiveSource: 'own_words' };
  return { motive: `${model} W słowach ${f ? 'podejrzanej' : 'podejrzanego'}: ${quoted}.`, motiveSource: 'own_words' };
}

/** Odwołane wersje jako kłamstwa — deterministycznie, gdy model ich nie wypisał. Wzorzec
 *  „zaprzeczył, po okazaniu dowodu sam przyznał" to kłamstwo niezależnie od tego, czy dotyczy
 *  zabójstwa, czy sprawy ubocznej; wcześniej liczył się wyłącznie u osoby oskarżonej. */
function mergeRetractions(
  lies: VerdictReasoning['detectedLies'],
  retractions: VerdictExtras['retractions'],
  caseData: CaseData
): VerdictReasoning['detectedLies'] {
  const out = [...lies];
  for (const r of retractions ?? []) {
    const { id } = resolveSuspectRef(r.suspectId, caseData.suspects);
    if (!id) continue;
    const covered = out.some(
      (l) =>
        l.suspectId === id &&
        ((r.evidenceId && l.evidenceId === r.evidenceId) ||
          (r.earlierClaim && statementsMatch(l.statement, r.earlierClaim)) ||
          statementsMatch(l.statement, r.quote))
    );
    if (covered) continue;
    const f = caseData.suspects.find((s) => s.id === id)?.gender === 'F';
    const ev = r.evidenceId ? caseData.keyEvidence.find((e) => e.id === r.evidenceId) : undefined;
    const quote = (r.quote ?? '').trim();
    out.push({
      suspectId: id,
      statement: humanizeRefs(r.earlierClaim?.trim() || 'Wcześniejsza wersja, odwołana w trakcie przesłuchania', caseData).slice(0, LIE_LIMIT),
      // Bez cytatu: twierdzenie upadło pod dowodem, choć osoba się nie przyznała.
      evidenceContradicting: !quote
        ? ev
          ? `Dowód „${ev.label}" przeczy temu twierdzeniu`
          : 'Twierdzenie obalone materiałem sprawy'
        : ev
          ? `Po okazaniu dowodu „${ev.label}" ${f ? 'przyznała' : 'przyznał'}: „${quote}"`
          : `${f ? 'Sama przyznała' : 'Sam przyznał'}: „${quote}"`,
      evidenceId: ev ? ev.id : '',
      // Domyślnie poboczne: kłamstwo o romansie nie może obciążać w zarzucie zabójstwa. Istotność
      // podnosi wyłącznie wołający, gdy obalony dowód dotyczy samego czynu.
      relevance: r.relevance ?? 'side',
    });
  }
  return out.slice(0, 12);
}

/** Uwaga do kwalifikacji: wskazana osoba opisała nagłe wzburzenie albo brak zamiaru, a werdykt
 *  przyjął zabójstwo z zamiarem bez rozważenia łagodniejszej kwalifikacji. Nie zmieniamy przepisu
 *  za prokuratora — dopisujemy, że materiał wymaga jego rozważenia. */
function affectNote(accusedId: SuspectId | null, messages: Message[], charge: string, rationale: string): string {
  if (!accusedId) return '';
  // Łagodniejszy przepis wycisza uwagę tylko wtedy, gdy został PRZYJĘTY. Zdanie modelu „brak
  // podstaw do art. 148 §4" zamykało silnikowi usta dokładnie tam, gdzie miał się odezwać —
  // dlatego prozę sprawdzamy po usunięciu członów, które temu przepisowi przeczą.
  const lenient = /148\s*§\s*4|156\s*§\s*3|155\s*(?:KK|k\.k\.)/i;
  if (lenient.test(charge) || lenient.test(stripAffectDenials(rationale))) return '';
  const text = messages.filter((m) => m.sender === 'suspect' && m.suspectId === accusedId).map((m) => m.text).join(' ');
  const found = detectAffect(text);
  if (found.length === 0) return '';
  return `Uwaga: w wyjaśnieniach padły okoliczności wskazujące na nagłe wzburzenie albo brak zamiaru (${found
    .slice(0, 2)
    .map((q) => `„${q}"`)
    .join('; ')}) — przed przyjęciem art. 148 §1 KK należy rozważyć art. 148 §4 KK albo art. 156 §3 KK.`;
}

/** Id dowodu z katalogu: dokładne, bez wielkości liter albo rozpoznane po NAZWIE (model zamiast id
 *  wpisuje czasem etykietę). `null`, gdy takiego dowodu w aktach nie ma. */
function resolveEvidenceId(raw: string, caseData: CaseData): string | null {
  const value = raw.trim();
  if (!value) return null;
  const list = caseData.keyEvidence ?? [];
  const exact = list.find((e) => e.id === value) ?? list.find((e) => e.id.toLowerCase() === value.toLowerCase());
  if (exact) return exact.id;
  const byLabel = list.find((e) => statementsMatch(e.label, value));
  return byLabel ? byLabel.id : null;
}

/** Fakty z ustalonym źródłem. Źródło, którego nie ma w katalogu, WYPADA — raport pisał wtedy
 *  „(źródło: dowód spoza katalogu)" przy odcisku palca i logu kart, czyli przy prawdziwych
 *  dowodach z akt, bo model podał ich nazwy zamiast identyfikatorów. Fakt z samych zeznań po
 *  prostu nie ma dopisku o źródle. */
function normalizeFacts(raw: unknown, caseData: CaseData): EstablishedFact[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 8)
    .map((f: any) => {
      const resolved: string[] = Array.isArray(f?.sourceEvidenceIds)
        ? (f.sourceEvidenceIds as unknown[])
            .map((id) => resolveEvidenceId(String(id ?? ''), caseData))
            .filter((id): id is string => id !== null)
        : [];
      return {
        fact: humanizeRefs(String(f?.fact ?? ''), caseData).slice(0, FACT_LIMIT),
        sourceEvidenceIds: Array.from(new Set<string>(resolved)).slice(0, 5),
      };
    })
    .filter((f) => f.fact.length > 0);
}

/** Zdanie, które twierdzenie RELACJONUJE albo obala, zamiast je przyjmować jako prawdę. */
const REPORTS_CLAIM = /(twierdz|zezna|utrzymyw|według|deklarow|mówił|podawał|zaprzecz|obala|obalon|przeczy|wbrew|nieprawd|fałszyw|skłama|kłamstw|wersj)/i;

/** Czy zdanie przyjmuje za prawdę twierdzenie uznane za kłamstwo.
 *
 *  Warunek polaryzacji jest konieczny: prawda „kontaktował się z Cezarym" dzieli słowa z kłamstwem
 *  „nie kontaktowałem się z Cezarym", ale go nie powtarza — prostuje je. Zdanie, które kłamstwo
 *  relacjonuje („twierdził, że…", „wbrew jego wersji"), też zostaje. */
function restatesLie(text: string, lies: VerdictReasoning['detectedLies']): boolean {
  if (!text || REPORTS_CLAIM.test(text)) return false;
  return (lies ?? []).some(
    (l) => !!l.statement && statementsMatch(text, l.statement) && hasNegation(text) === hasNegation(l.statement)
  );
}

function clockMinutes(text: string): number[] {
  return (text.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g) ?? []).map((t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  });
}

/** Godziny faktu i godziny dowodu uznajemy za zgodne w granicach kilku minut — zapis „ok. 21:30"
 *  i dowód „21:35" to ta sama chwila. */
const SOURCE_TIME_TOLERANCE_MIN = 10;

/** Czy dowód może być źródłem faktu, który podaje godzinę. Gdy obie strony mają godziny i żadna się
 *  nie zgadza, dowód nie popiera faktu — przeczy mu. */
function sourceSupportsTimes(fact: string, evidence: CaseData['keyEvidence'][number]): boolean {
  const factTimes = clockMinutes(fact);
  if (factTimes.length === 0) return true;
  const evidenceTimes = clockMinutes(`${evidence.time ?? ''} ${evidence.label ?? ''} ${evidence.description ?? ''}`);
  if (evidenceTimes.length === 0) return true;
  return factTimes.some((f) =>
    evidenceTimes.some((e) => {
      const d = Math.abs(f - e);
      return Math.min(d, 1440 - d) <= SOURCE_TIME_TOLERANCE_MIN;
    })
  );
}

/** Ustalone fakty spójne z resztą werdyktu.
 *
 *  Powód istnienia: raport pokazał „Wiktor Sowa był w galerii o 20:00 (źródło: nagranie z kamery)",
 *  a nagranie ma godzinę 21:35 i właśnie tę wersję obala — to samo twierdzenie stało jednocześnie
 *  w „Wykrytych kłamstwach". Fakt powtarzający kłamstwo wypada; dowód, którego godzina przeczy
 *  faktowi, wypada ze źródeł, a fakt bez choć jednego prawdziwego źródła spośród podanych — w całości. */
function consistentFacts(
  facts: EstablishedFact[],
  lies: VerdictReasoning['detectedLies'],
  caseData: CaseData
): EstablishedFact[] {
  return facts.flatMap((f) => {
    if (restatesLie(f.fact, lies)) {
      console.warn(`[VerdictReasoner] usunięto fakt powtarzający wykryte kłamstwo: ${describeRaw(f.fact)}`);
      return [];
    }
    const sources = f.sourceEvidenceIds.filter((id) => {
      const evidence = (caseData.keyEvidence ?? []).find((e) => e.id === id);
      return !evidence || sourceSupportsTimes(f.fact, evidence);
    });
    if (f.sourceEvidenceIds.length > 0 && sources.length === 0) {
      console.warn(`[VerdictReasoner] usunięto fakt, któremu przeczą jego własne źródła: ${describeRaw(f.fact)}`);
      return [];
    }
    return [{ ...f, sourceEvidenceIds: sources }];
  });
}

/** Krok łańcucha powołujący się na zeznania innych osób. */
const WITNESS_CLAIM = /(zezna|świad|relacj)[a-ząćęłńóśźż]*[^.]{0,80}?(potwierdz|wskaz|dowodz|mówi|widzia)/i;

/** Łańcuch rozumowania bez kroków, których materiał nie niesie.
 *
 *  Powód istnienia: werdykt napisał „Zeznania innych osób wskazują na jego obecność w biurze
 *  w czasie zbrodni", choć żaden świadek tego nie zeznał — a raport brzmiał przez to mocniej, niż
 *  pozwalał materiał. Krok powołujący się na świadków zostaje tylko wtedy, gdy w werdykcie jest
 *  choć jedno potwierdzenie od innego świadka. Do tego znikają kroki powtarzające to samo. */
function pruneChain(chain: string[], support: VerdictReasoning['crossWitnessSupport']): string[] {
  const hasWitnessSupport = (support ?? []).some((c) => (c.confirmedBy ?? []).length > 0);
  const out: string[] = [];
  for (const step of chain) {
    if (!hasWitnessSupport && WITNESS_CLAIM.test(step)) {
      console.warn(`[VerdictReasoner] usunięto krok powołujący się na zeznania bez pokrycia: ${describeRaw(step)}`);
      continue;
    }
    if (out.some((kept) => statementsMatch(kept, step))) continue;
    out.push(step);
  }
  return out;
}

/** Atrybucja kłamstwa: najpierw to, co powiedział model, a gdy tego nie ma — dowód obalający,
 *  ale TYLKO gdy przypisano do niego dokładnie jedną osobę. */
function attributeLie(raw: unknown, evidenceId: string, caseData: CaseData): SuspectId | undefined {
  const { id, coerced, reason } = resolveSuspectRef(raw, caseData.suspects);
  if (coerced) {
    const outcome = id ? `rozpoznane jako ${id}` : 'NIEROZPOZNANE — atrybucja z dowodu';
    console.warn(`[VerdictReasoner] detectedLies.suspectId ${describeRaw(raw)} ${outcome} (powód: ${reason})`);
  }
  if (id) return id;
  const evidence = (caseData.keyEvidence ?? []).find((e) => e.id === evidenceId);
  const linked = resolveSuspectRefs(evidence?.suspectIds ?? [], caseData.suspects);
  return linked.length === 1 ? linked[0] : undefined;
}

function normalizeLies(raw: unknown, caseData: CaseData): VerdictReasoning['detectedLies'] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 8)
    .map((l: any) => {
      const evidenceId = String(l?.evidenceId ?? '').trim();
      const suspectId = attributeLie(l?.suspectId, evidenceId, caseData);
      const relevance = l?.relevance === 'charge' || l?.relevance === 'side' ? l.relevance : undefined;
      return {
        ...(suspectId ? { suspectId } : {}),
        statement: humanizeRefs(String(l?.statement ?? ''), caseData).slice(0, LIE_LIMIT),
        evidenceContradicting: humanizeRefs(String(l?.evidenceContradicting ?? ''), caseData).slice(0, LIE_LIMIT),
        evidenceId,
        ...(relevance ? { relevance } : {}),
      };
    })
    .filter((l) => l.statement.length > 0);
}

function normalizeCrossSupport(raw: unknown, caseData: CaseData): VerdictReasoning['crossWitnessSupport'] {
  if (!Array.isArray(raw)) return [];
  const people = [...caseData.suspects, { fullName: caseData.victim?.fullName ?? '' }];
  return raw
    .slice(0, 4)
    .map((c: any) => {
      const resolved = resolveSuspectRefs(c?.confirmedBy, caseData.suspects);
      const rawCount = Array.isArray(c?.confirmedBy) ? c.confirmedBy.length : c?.confirmedBy ? 1 : 0;
      if (resolved.length < rawCount) {
        console.warn(
          `[VerdictReasoner] crossWitnessSupport.confirmedBy ${describeRaw(c?.confirmedBy)} → [${resolved.join(', ')}] (odrzucono nierozpoznane wskazania)`
        );
      }
      const fact = humanizeRefs(String(c?.fact ?? ''), caseData).slice(0, FACT_LIMIT);
      // Potwierdzający nie może być podmiotem potwierdzanego faktu. „Agnieszka Rams była w galerii
      // o 19:45 (potwierdza: Agnieszka Rams)" to nie potwierdzenie przez innego świadka — a takie wpisy
      // potrafiły zmienić status osoby na „oczyszczona" i podtrzymać kroki łańcucha o świadkach.
      const confirmedBy = resolved.filter((id) => {
        const who = caseData.suspects.find((s) => s.id === id);
        const self = !!who && mentionsPerson(fact, who, people);
        if (self) console.warn(`[VerdictReasoner] crossWitnessSupport: ${id} nie może potwierdzać faktu o sobie: ${describeRaw(fact)}`);
        return !self;
      });
      return { fact, confirmedBy, selfOnly: resolved.length > 0 && confirmedBy.length === 0 };
    })
    .filter((c) => c.fact.length > 0 && !c.selfOnly)
    .map(({ selfOnly: _selfOnly, ...c }) => c);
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

/** Oceny osób — WYŁĄCZNIE te, które model faktycznie wydał, uzgodnione z decyzją (protokół nie
 *  może oskarżać jednej osoby i jednocześnie opisywać jej jako „cleared").
 *
 *  Brak wpisu zostaje brakiem. Wcześniej dorabialiśmy osobie pominiętej przez model stanowisko
 *  „unresolved" — a ocena karty brała ten dorobiony wpis przed regułą „sprawcą wskazano kogoś
 *  innego → brak podstaw wobec tej osoby". Osoba z żelaznym alibi wychodziła przez to jako
 *  „materiał niejednoznaczny". Nieznane stanowisko („guilty", puste) też jest brakiem. */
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
 *  Powód istnienia: model wpisał do uzasadnienia prawdziwej sprawy „Anna Zając i Marek Duda mają
 *  potwierdzone alibi" — Anna Zając to postać z przykładu. Zdanie „nie przenoś nazwisk z przykładu"
 *  w promptcie nie wystarczało. Test pilnuje, żeby każda para „Imię Nazwisko" z przykładu była tutaj. */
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
