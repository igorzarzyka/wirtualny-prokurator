import { Message, CaseData, CrossWitnessContradiction, VerdictReasoning, SuspectId } from '../types';
import { callLLMJson, MODEL_PROSECUTOR } from './llmClient';
import { buildCaseContextBlock } from './caseContext';
import { resolveSuspectRef, resolveSuspectRefs } from '../lib/suspectIds';
import { humanizeRefs } from '../lib/evidenceRefs';
import { allSuspectLinks } from '../lib/suspectLinks';
import { quoteAppearsInText } from '../lib/textLabels';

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
  'Nie udało się zbudować uzasadnienia — odpowiedź modelu była niekompletna. ' +
  'Werdykt nierozstrzygnięty z przyczyn technicznych, nie merytorycznych.';

/** Dodatkowy materiał spoza transkryptu, zebrany deterministycznie przez aplikację. */
export interface VerdictExtras {
  /** Przyznania się zarejestrowane w przesłuchaniu (Parser, z cytatem sprawdzonym w odpowiedzi). */
  admissions?: Array<{ suspectId: string; quote: string }>;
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
        ? 'miejsce ujawnienia ofiary — kontekst zdarzenia'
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
  const list = admissions ?? [];
  if (list.length === 0) return '  (nikt się nie przyznał)';
  return list.map((a) => `  • ${nameOf(caseData, a.suspectId)} [${a.suspectId}]: „${a.quote}"`).join('\n');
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
Art. 9 §1 KK (umyślność) wpisuj do legalBasis tylko wtedy, gdy przyjmujesz zamiar.`;

/** JEDEN przykład, nie dwa: przy dwóch 70B dopasowuje sprawę do bliższego wzorca. Przykład celowo
 *  oskarża DRUGĄ osobę z listy, ma motive: null i pokazuje kłamstwo osoby OCZYSZCZONEJ w sprawie
 *  ubocznej — żeby kłamstwa były wypisywane dla wszystkich, nie tylko dla oskarżonego. */
const WORKED_EXAMPLE = `═══ PRZYKŁAD (fikcyjny — NIE dotyczy tej sprawy, pokazuje wyłącznie sposób liczenia i format) ═══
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
  "chargeRationale": "Sprawca wrócił do biura po godzinach i przez całe przesłuchanie zaprzeczał obecności; materiał nie opisuje nagłego wzburzenia, więc przyjęto zamiar.",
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
  const suspectsBlock = caseData.suspects.map((s) => `  ${s.id}: ${s.fullName} (${s.role})`).join('\n');
  const idUnion = caseData.suspects.map((s) => `"${s.id}"`).join(' | ');
  // Szablon JSON musi używać id, które w TEJ sprawie naprawdę istnieją.
  const templateId = caseData.suspects[0]?.id ?? 'S1';
  const templateOtherId = caseData.suspects[1]?.id ?? templateId;
  const perSuspectTemplate = caseData.suspects
    .map((s) => `    { "suspectId": "${s.id}", "standing": "unresolved", "summary": "Jedno zdanie o tej osobie." }`)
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
5. justification — 3-6 zdań prozą: DLACZEGO ta osoba (albo dlaczego nikt), z nazwami konkretnych dowodów
   i konkretnymi sprzecznościami. Jeśli osoba przyznała się — napisz to wprost. Najważniejsze pole odpowiedzi.
6. motive — motyw ustalony z materiału, ze WSZYSTKICH wątków (finansowy, rodzinny, uczuciowy), także z faktów
   ujawnionych przez INNYCH świadków, jeśli dotyczą relacji wskazanej osoby z ofiarą (blok POWIĄZANIA).
   Gdy wątków jest kilka, wymień każdy. null, gdy materiał motywu nie ujawnił. NIE wymyślaj motywu.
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
- Zwróć dokładnie te 13 pól, w kolejności z szablonu, bez żadnych dodatkowych.
- Odpowiadaj WYŁĄCZNIE surowym JSON: bez markdown, bez \`\`\`, bez komentarzy wewnątrz JSON,
  bez tekstu przed i po.`;

  // Obiekt fallbacku trzymany w zmiennej, bo callLLMJson zwraca DOKŁADNIE tę instancję, gdy
  // parsowanie padło dwa razy — porównanie referencji odróżnia awarię od merytorycznego null.
  const fallback: VerdictReasoning = {
    charge: 'Brak rozstrzygnięcia — odpowiedź modelu była niekompletna.',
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
      fallback
    );
    const parseFailed = parsed === fallback;
    if (parseFailed) console.warn('[VerdictReasoner] model nie zwrócił poprawnego JSON — werdykt techniczny');
    return normalizeVerdictReasoning(parsed, caseData, { parseFailed, messages, admissions: extras.admissions });
  } catch (e) {
    console.warn('[VerdictReasoner] failed:', e);
    return null;
  }
}

export interface NormalizeOptions {
  parseFailed?: boolean;
  /** Transkrypt — do sprawdzenia, czy przyznanie zgłoszone przez model naprawdę padło. */
  messages?: Message[];
  /** Przyznania potwierdzone już przez Parser — dołączane zawsze. */
  admissions?: VerdictExtras['admissions'];
}

/** Doprowadza odpowiedź modelu do bezpiecznego kształtu. Eksportowane do testów. Każde pole prozy
 *  przechodzi przez `humanizeRefs`: w tekście czytanym przez człowieka nie zostaje żaden
 *  identyfikator dowodu ani osoby, nawet gdy model go wpisał. */
export function normalizeVerdictReasoning(parsed: any, caseData: CaseData, options: NormalizeOptions = {}): VerdictReasoning {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const human = (text: string) => humanizeRefs(text, caseData);

  const accusedId = normalizeAccusedId(p.accusedId, caseData);
  const accusedName = accusedId
    ? caseData.suspects.find((s) => s.id === accusedId)?.fullName ?? String(p.accusedName ?? '').slice(0, 80)
    : NO_ACCUSED_NAME;
  const establishedFacts = normalizeFacts(p.establishedFacts, caseData);
  const logicalChain = normalizeLines(p.logicalChain, CHAIN_LIMIT, 8).map(human);

  return {
    accusedId,
    accusedName,
    charge: human(String(p.charge ?? 'Brak rozstrzygnięcia — odpowiedź modelu była niekompletna.')).slice(0, CHARGE_LIMIT),
    chargeRationale: accusedId ? normalizeText(p.chargeRationale, RATIONALE_LIMIT, caseData) : '',
    justification: options.parseFailed
      ? TECHNICAL_JUSTIFICATION
      : ensureJustification(p.justification, logicalChain, establishedFacts, caseData),
    motive: normalizeMotive(p.motive, caseData),
    admissions: normalizeAdmissions(p.admissions, caseData, options.messages ?? [], options.admissions ?? []),
    establishedFacts,
    detectedLies: normalizeLies(p.detectedLies, caseData),
    crossWitnessSupport: normalizeCrossSupport(p.crossWitnessSupport, caseData),
    perSuspect: normalizePerSuspect(p.perSuspect, caseData, accusedId),
    logicalChain,
    legalBasis: normalizeLines(p.legalBasis, LEGAL_LIMIT, 5),
  };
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
  verified: Array<{ suspectId: string; quote: string }>
): NonNullable<VerdictReasoning['admissions']> {
  const out: NonNullable<VerdictReasoning['admissions']> = [];
  const seen = new Set<string>();
  const push = (suspectId: SuspectId, statement: string) => {
    const key = `${suspectId}|${statement.toLowerCase()}`;
    if (!statement || seen.has(key)) return;
    seen.add(key);
    out.push({ suspectId, statement: statement.slice(0, ADMISSION_LIMIT) });
  };

  for (const v of verified) {
    const { id } = resolveSuspectRef(v.suspectId, caseData.suspects);
    if (id) push(id, v.quote.trim());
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
      push(id, statement);
    }
  }
  return out;
}

function normalizeFacts(raw: unknown, caseData: CaseData): EstablishedFact[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 8)
    .map((f: any) => ({
      fact: humanizeRefs(String(f?.fact ?? ''), caseData).slice(0, FACT_LIMIT),
      sourceEvidenceIds: Array.isArray(f?.sourceEvidenceIds)
        ? f.sourceEvidenceIds.map((id: unknown) => String(id ?? '').trim()).filter((id: string) => id.length > 0).slice(0, 5)
        : [],
    }))
    .filter((f) => f.fact.length > 0);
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
  return raw
    .slice(0, 4)
    .map((c: any) => {
      const confirmedBy = resolveSuspectRefs(c?.confirmedBy, caseData.suspects);
      const rawCount = Array.isArray(c?.confirmedBy) ? c.confirmedBy.length : c?.confirmedBy ? 1 : 0;
      if (confirmedBy.length < rawCount) {
        console.warn(
          `[VerdictReasoner] crossWitnessSupport.confirmedBy ${describeRaw(c?.confirmedBy)} → [${confirmedBy.join(', ')}] (odrzucono nierozpoznane wskazania)`
        );
      }
      return { fact: humanizeRefs(String(c?.fact ?? ''), caseData).slice(0, FACT_LIMIT), confirmedBy };
    })
    .filter((c) => c.fact.length > 0);
}

function normalizeLines(raw: unknown, limit: number, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, max)
    .map((s: unknown) => String(s ?? '').trim().slice(0, limit))
    .filter((s) => s.length > 0);
}

function normalizeStanding(raw: unknown): Standing {
  const value = String(raw ?? '').trim().toLowerCase();
  return STANDINGS.has(value) ? (value as Standing) : 'unresolved';
}

/** Ocena każdej osoby musi pokrywać CAŁĄ listę przesłuchiwanych, a standing jest uzgadniany
 *  z decyzją: protokół nie może oskarżać jednej osoby i jednocześnie opisywać jej jako „cleared". */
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
      byId.set(id, {
        suspectId: id,
        standing: normalizeStanding((entry as any)?.standing),
        summary: humanizeRefs(String((entry as any)?.summary ?? '').trim(), caseData).slice(0, SUMMARY_LIMIT),
      });
    }
  }

  return caseData.suspects.map((s) => {
    const entry = byId.get(s.id) ?? { suspectId: s.id, standing: 'unresolved' as Standing, summary: '' };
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
