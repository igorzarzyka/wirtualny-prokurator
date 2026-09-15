import { AdmissionFinding, AdmissionScope, CaseData, NodePolarity, ParseResult, RetractionFinding, TimelineRange } from '../types';
import { callLLMJson, MODEL_REASONING } from './llmClient';
import { quoteAppearsInText } from '../lib/textLabels';
import { acceptEvasive } from '../lib/evasiveness';
import { detectActAdmission, detectRetraction, mentionsConcealment, mentionsViolence, relatesToAct } from '../lib/confessionSignals';
import { crimeSceneEvidence } from '../lib/caseAccess';

/** Etykieta encji opisującej przemoc — ta encja staje się węzłem przyznania do czynu, zamiast
 *  wisieć obok jako szary bliźniak („Uderzenie ofiary" bez gwiazdy obok gwiazdy na laptopie). */
const VIOLENCE_LABEL = /(uderz|cios|zabi|zabój|morder|pchni|popchn|strzał|strzel|dusz|udusz|otru|dźgn|ugodz|atak|napa)/i;

interface AdmissionCandidate extends AdmissionFinding {
  /** Encja, z której wzięto etykietę — znika z listy encji, bo jej miejsce zajmuje węzeł przyznania. */
  entityIndex?: number;
}

/** Zakres przyznania. Deklaracja modelu („scope": "czyn") obowiązuje TYLKO wtedy, gdy cytat
 *  naprawdę mówi o akcie przemocy — inaczej „zrobiłem to, żeby wyglądało na włamanie" trafiało do
 *  raportu i grafu jako przyznanie do zabójstwa. Bez pokrycia w słowach schodzimy do elementu. */
function resolveScope(raw: unknown, quote: string, victimName?: string): AdmissionScope {
  if (detectActAdmission(quote, victimName)) return 'act';
  const value = String(raw ?? '').trim().toLowerCase();
  if ((value === 'czyn' || value === 'act') && mentionsViolence(quote)) return 'act';
  return 'element';
}

/** Przyznania z odpowiedzi: od modelu (pole odpowiedzi i — dla zgodności — flagi przy encjach) oraz
 *  z deterministycznego wykrywacza. Każdy cytat musi naprawdę paść w odpowiedzi. Wynik: najwyżej
 *  jedno przyznanie każdego zakresu, CZYN przed ELEMENTEM. Wcześniej brane było pierwsze oznaczone
 *  z listy — i przyznanie do zabrania laptopa wypierało przyznanie do samego uderzenia. */
function collectAdmissions(
  p: any,
  rawEntities: any[],
  answerText: string,
  victimName?: string,
  placeHints: string[] = []
): AdmissionCandidate[] {
  const candidates: AdmissionCandidate[] = [];
  const push = (quote: unknown, scopeRaw: unknown, label: unknown, relatedNodeId: unknown, entityIndex?: number) => {
    const q = typeof quote === 'string' ? quote.trim() : '';
    if (!q || !quoteAppearsInText(q, answerText)) return;
    // Przyznanie musi dotyczyć ZARZUCANEGO CZYNU albo jego elementu. Model oznaczał jako
    // przyznanie każdy ukrywany fakt — romans, kłótnię, zatajony kontakt — a taki wpis stawiał
    // gwiazdę w grafie i blokował oczyszczenie osoby, która z zabójstwem nie miała nic wspólnego.
    if (!relatesToAct(q, placeHints)) return;
    candidates.push({
      quote: q.slice(0, 220),
      scope: resolveScope(scopeRaw, q, victimName),
      label: String(label ?? '').trim().slice(0, 48),
      ...(relatedNodeId ? { relatedNodeId: String(relatedNodeId) } : {}),
      ...(entityIndex !== undefined ? { entityIndex } : {}),
    });
  };
  if (p.admission && typeof p.admission === 'object') {
    push(p.admission.quote, p.admission.scope, p.admission.label, p.admission.relatedNodeId);
  }
  rawEntities.forEach((e: any, i: number) => {
    if (e?.admission === true) push(e.admissionQuote, e.admissionScope, e.label, e.relatedNodeId, i);
  });
  // Niezależnie od modelu: zdanie z przyznaniem do samego ataku („uderzyłem go", „chwyciłem
  // statuetkę i… jedno uderzenie") jest przyznaniem do czynu, nawet gdy model go nie oznaczył.
  const act = detectActAdmission(answerText, victimName);
  if (act && !candidates.some((c) => c.scope === 'act')) candidates.push({ quote: act, scope: 'act', label: '' });

  const out: AdmissionCandidate[] = [];
  for (const scope of ['act', 'element'] as const) {
    const c = candidates.find((x) => x.scope === scope);
    if (!c) continue;
    if (scope === 'act' && (!c.label || !VIOLENCE_LABEL.test(c.label))) {
      const idx = rawEntities.findIndex((e: any) => VIOLENCE_LABEL.test(String(e?.label ?? '')));
      if (idx >= 0) {
        c.label = String(rawEntities[idx].label).slice(0, 48);
        c.entityIndex = idx;
        if (!c.relatedNodeId && rawEntities[idx]?.relatedNodeId) c.relatedNodeId = String(rawEntities[idx].relatedNodeId);
      }
    }
    if (!c.label) c.label = scope === 'act' ? 'Przyznanie się do czynu' : 'Przyznanie się do elementu czynu';
    out.push(c);
  }
  return out;
}

function quoteField(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') return String((raw as any).quote ?? '').trim();
  return '';
}

/** Poprawna godzina zegarowa 00:00–23:59 — odrzuca artefakty typu "27:00" (data odczytana jako godzina). */
const CLOCK_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** Wydźwięk spoza dozwolonego zbioru traktujemy jak brak zdania. Świadome domyślne `neutral`:
 *  błędne „incriminating" przemalowałoby na czerwono węzeł, który nikogo nie obciąża, a błędne
 *  „exculpatory" wybieliłoby realny problem — cisza jest tańsza od obu pomyłek. */
function normalizePolarity(raw: unknown): NodePolarity {
  return raw === 'incriminating' || raw === 'exculpatory' ? raw : 'neutral';
}

/** Wyciąga encje (czasy, osoby, miejsca, przedziały czasowe) i wykrywa sprzeczności.
 *  `lastQuestion` (pytanie prokuratora) służy do rozwiązywania odniesień w odpowiedzi
 *  ("byłem tam" → konkretne miejsce z pytania). */
export async function runParser(
  answerText: string,
  suspectId: string,
  caseData: CaseData,
  lastQuestion?: string
): Promise<ParseResult> {
  const nodeList = caseData.keyEvidence
    .map((e) => `  ${e.id}: ${e.label} — ${e.description}`)
    .join('\n');

  const knownSuspectIds = caseData.suspects.map((s) => s.id).join(' | ');

  const questionBlock = lastQuestion?.trim()
    ? `
═══ PYTANIE PROKURATORA (kontekst odpowiedzi) ═══
"${lastQuestion.trim()}"
Świadek odpowiada NA TO pytanie i może używać odniesień ("tam", "wtedy", "z nim", "tego dnia").
ROZWIĄZUJ odniesienia na podstawie pytania:
  pytanie o restaurację Belvedere + odpowiedź "byłem tam od 20:00 do 23:30"
    → {startTime:"20:00", endTime:"23:30", label:"pobyt w Belvedere"} — NIGDY label "byłem tam".
ZAKAZ etykiet deiktycznych (dotyczy encji ORAZ extractedTimeRanges): "byłem tam", "byłam wtedy",
"to", "tam", "wtedy" — label ZAWSZE nazywa konkretną czynność lub miejsce.
Z pytania używaj WYŁĄCZNIE nazw/miejsc do rozwiązania odniesień — NIE wyciągaj z niego faktów.
Fakty pochodzą tylko z ZEZNANIA świadka.
Jeśli pytanie PRZEDSTAWIAŁO świadkowi dowód z listy DOSTĘPNE WĘZŁY GRAFU — encja opisująca odpowiedź
świadka na ten dowód MUSI mieć relatedNodeId równe id tego dowodu, a jej "polarity" mówi, czy po tej
odpowiedzi dowód OBCIĄŻA świadka ("incriminating"), czy go OCZYSZCZA ("exculpatory", np. dowód
potwierdza jego alibi i świadek to potwierdza). Gdy nie da się tego ocenić — "neutral".
Jeśli pytanie prokuratora WPROST prosiło o adres/dokładne miejsce, a świadek je podał (nawet jeśli to
cała treść odpowiedzi, np. sam adres) — TEN adres/miejsce MUSI trafić do "extractedLocations" dosłownie
tak, jak podał świadek. Nie pomijaj go tylko dlatego, że odpowiedź nie zawiera innych faktów.
`
    : '';

  const system = `Jesteś parserem zeznań. Wyodrębniasz fakty z zeznania i sprawdzasz czy są sprzeczne z dowodami.
${questionBlock}
═══ PRIORYTET #1: PRZEDZIAŁY CZASOWE ═══
Zanim wyodrębnisz cokolwiek innego, przeszukaj zeznanie pod kątem WSZYSTKICH przedziałów czasowych ("od X do Y", "między X a Y", "od X przez Z godzin", "do godziny Y", "od X-tej do Y-tej"). Każdy taki przedział MUSI trafić do "extractedTimeRanges" jako {startTime,endTime,label}. To najważniejsze pole tego parsera.

Przykłady (NORMALIZUJ godziny do HH:MM):
  "byłem na kolacji od 20:00 do 23:30 w Belvedere"
    → {startTime:"20:00", endTime:"23:30", label:"kolacja w Belvedere"}
  "grałem w golfa między 17:00 a 22:00 w Konstancinie"
    → {startTime:"17:00", endTime:"22:00", label:"gra w golfa w Konstancinie"}
  "widziałem go od 21 do 22:15"
    → {startTime:"21:00", endTime:"22:15", label:"obserwacja"}
  "od osiemnastej do dwudziestej trzeciej byłem w domu"
    → {startTime:"18:00", endTime:"23:00", label:"pobyt w domu"}
  "wróciłem koło północy" — NIE range (brak startu), zostaw jako extractedEntities.time="00:00"

Jeśli label zawiera nazwę miejsca (np. "kolacja w Belvedere"), OBOWIĄZKOWO dodaj też tę nazwę do "extractedLocations" — dokładnie tak, jak padła w zeznaniu (system geokoduje ją automatycznie, nie musisz dopasowywać do żadnej listy).

DOSTĘPNE WĘZŁY GRAFU (lista REFERENCYJNA — używasz wyłącznie do mapowania relatedNodeId, NIE jako źródło faktów):
${nodeList}

Odpowiadaj WYŁĄCZNIE surowym JSON:
{
  "extractedEntities": [
    {
      "label": "nazwa encji max 45 znaków",
      "type": "event" lub "person" lub "location" lub "evidence",
      "time": "HH:MM lub pomiń pole",
      "suspectIds": ["${suspectId}"],
      "subjectSuspectIds": ["${knownSuspectIds}"],
      "isContradiction": false,
      "polarity": "neutral",
      "relatedNodeId": "ID węzła z listy powyżej — najbardziej powiązany"
    }
  ],
  "extractedTimeRanges": [
    {
      "startTime": "HH:MM",
      "endTime": "HH:MM",
      "label": "opis okresu (np. 'obecność w barze') max 30 znaków"
    }
  ],
  "extractedLocations": ["nazwa/adres miejsca dokładnie jak padł w zeznaniu"],
  "detectedContradiction": null,
  "contradictionPolarity": "neutral",
  "evasive": false,
  "admission": null,
  "motive": null,
  "retraction": null
}

POLE "suspectIds" — KTO POWIEDZIAŁ (źródło wypowiedzi): zawsze ["${suspectId}"].
POLE "subjectSuspectIds" — KOGO DOTYCZY merytorycznie wydarzenie. Przykłady:
  - Świadek mówi "słyszałem rozmowę Wiktora z Arturem o 22:00" → subjectSuspectIds: [ID Artura]
  - Świadek mówi "byłam w barze Neon" → subjectSuspectIds: [własne ID]
  - Świadek mówi "Artur kłócił się z mężem" → subjectSuspectIds: [ID Artura]
Jeśli zdarzenie jest o mówiącym → użyj jego ID. Jeśli o kimś innym → ID tej osoby. Jeśli niejasne → użyj suspectIds.

POLE "polarity" — WYDŹWIĘK faktu dla osoby, której DOTYCZY (subjectSuspectIds):
  "incriminating" — fakt utrudnia jej wytłumaczenie się (obecność w miejscu lub czasie zdarzenia,
      niezgodność z dowodem, alibi bez potwierdzenia, ukrywany kontakt z ofiarą)
  "exculpatory"   — fakt ją oczyszcza (potwierdzone alibi, świadek potwierdzający, paragon albo
      bilet umieszczający ją gdzie indziej)
  "neutral"       — bez wydźwięku. TO JEST DOMYŚLNE — używaj zawsze, gdy nie masz pewności.
PRZYKŁADY:
  "byłem w barze do 23:00, barman mnie zna"   → "exculpatory"
  "wróciłem po torbę o 23:04"                 → "incriminating"
  "pracuję tam od pięciu lat"                 → "neutral"

POLE "admission" (dla całej odpowiedzi) — PRZYZNANIE SIĘ MÓWIĄCEGO DO WŁASNEGO CZYNU, albo null:
  {"quote": "DOSŁOWNY fragment zeznania, max 200 znaków", "scope": "czyn" albo "element", "label": "fraza nominalna"}
  scope "czyn"    — sam atak na ofiarę: „uderzyłem go", „chwyciłem statuetkę i… to było jedno uderzenie",
                    „to ja go zabiłem", „pchnąłem ją".
  scope "element" — element poboczny: zacieranie śladów, zabranie rzeczy, upozorowanie, obecność na miejscu
                    („zabrałem laptopa, żeby wyglądało na włamanie").
  Gdy w odpowiedzi jest i czyn, i element — zwróć CZYN. Label np. "Uderzenie ofiary statuetką".
  Przyznanie się do czegoś innego (romans, kłótnia, wcześniejsze kłamstwo o godzinie) to NIE admission.

POLE "motive" — POWÓD, który mówiący SAM podaje, albo null:
  {"quote": "DOSŁOWNY fragment, max 200 znaków"} — gdy mówiący wyjaśnia, DLACZEGO doszło do konfliktu
  z ofiarą albo do czynu (spór o pieniądze, udziały, sukcesję, spadek; zazdrość; upokorzenie,
  wyśmianie; zdrada; groźby). Samo „pokłóciliśmy się" bez powodu to null.

POLE "retraction" — ODWOŁANIE WŁASNEJ WCZEŚNIEJSZEJ WERSJI, albo null:
  {"quote": "DOSŁOWNY fragment z przyznaniem", "earlierClaim": "co wcześniej twierdził, krótko"}
  — gdy mówiący w TEJ odpowiedzi przyznaje fakt, któremu wcześniej zaprzeczał, albo mówi, że wcześniej
  mówił nieprawdę (np. po okazaniu dowodu: „tak, wysłałem ten e-mail", „dobrze, łączył nas romans",
  „skłamałem, byłem w biurze"). earlierClaim weź z pytania prokuratora, jeśli je przytacza.

POLE "evasive" (dla całej odpowiedzi) — true, gdy prokurator pytał o KONKRET (kto, kiedy, gdzie, o czym,
  ile, jaką treść), a świadek odpowiedział ogólnikiem bez żadnego konkretu („rozmawialiśmy o różnych
  sprawach", „nic szczególnego", „nie pamiętam szczegółów"). Odmowa składania wyjaśnień to prawo świadka,
  NIE evasive. W razie wątpliwości — false.

POLE "extractedTimeRanges" — patrz PRIORYTET #1 powyżej. Maksymalnie 3 przedziały na wypowiedź.
  Pamiętaj: pominięcie przedziału gdy jest w tekście = BŁĄD parsera.

POLE "extractedLocations" — NAZWY MIEJSC:
  - Wypisz nazwę/adres KAŻDEGO miejsca, które świadek dosłownie wymienił (np. "restauracja Belvedere",
    "ul. Grzybowska", "u siostry na Mokotowie") — dokładnie tak, jak padło w zeznaniu.
  - System geokoduje nazwy automatycznie na żywo — NIE musisz dopasowywać do żadnej z góry znanej listy.
  - Nie wymyślaj miejsc, które nie padły w zeznaniu. Jeśli brak — zwróć pustą tablicę [].

KRYTYCZNE ZASADY ŹRÓDŁA:
- Wyodrębniaj WYŁĄCZNIE fakty LITERALNIE wypowiedziane w zeznaniu.
- NIE używaj listy DOSTĘPNE WĘZŁY jako źródła faktów. Lista służy WYŁĄCZNIE do wybrania relatedNodeId.
- Jeśli podejrzany nie wymienił żadnego konkretu czasowego — NIE wymyślaj. Pomiń pole "time".
- Jeśli zeznanie jest krótkie ("rozumiem", "tak", "nie pamiętam") — zwróć puste listy entities/timeRanges/locations.
- POLE "time" — akceptowane formaty: "HH:MM", "HH", "około HH", "godz HH", "HHh", "HH-tej", "po HH",
  "od HH". NORMALIZUJ do "HH:MM" — jeśli brak minut, dopisz ":00".
- Pole "time" dodawaj TYLKO gdy jakaś forma godziny faktycznie pojawia się w tekście zeznania.
- DATY (np. "27.06", "25 czerwca", "27.06.1998") NIE są godzinami. "zarezerwowane na 27.06"
  → BRAK pola time. Poprawne godziny to wyłącznie zakres 00:00–23:59.

KRYTYCZNE ZASADY KONSOLIDACJI ENCJI:
- Wyodrębnij 1-3 encje. DOMYŚLNIE JEDNĄ. Mniej znaczy lepiej.
- ZŁOTA ZASADA: jeden spójny kontekst (to samo miejsce + ciągły odcinek czasu + te same osoby)
  = JEDNA encja, nawet jeśli świadek wymienia kilka czynności.
  Przykład: "spędziliśmy spokojny wieczór w domu, zjedliśmy kolację, oglądaliśmy telewizję, poszliśmy spać"
    → JEDNA encja: {"label": "wieczór w domu — kolacja, TV, sen", "type": "event"}
    → BŁĄD: osobne encje "kolacja", "telewizja", "sen", "spokojny wieczór".
- ROZDZIEL na osobne encje TYLKO gdy fragmenty zeznania różnią się przynajmniej jednym z:
  (a) MIEJSCEM (np. praca vs dom vs restauracja),
  (b) CZASEM (osobne godziny lub wyraźna przerwa między nimi),
  (c) OSOBAMI (raz sam, raz z kimś),
  (d) MOŻLIWOŚCIĄ NIEZALEŻNEJ WERYFIKACJI (paragon, billing, monitoring, zewnętrzny świadek).
  Przykład: "do 17:30 byłem w firmie na Ochocie, potem od 20:00 w domu z żoną"
    → DWIE encje: {"label": "praca w firmie na Ochocie", "time": "17:30"}
                  {"label": "wieczór w domu z żoną", "time": "20:00"}.
- Osoby i miejsca będące częścią skonsolidowanego wydarzenia NIE są osobnymi encjami
  (żona przy kolacji ≠ encja "żona"; nazwa miejsca idzie do extractedLocations, nie do encji).

KRYTYCZNE ZASADY ETYKIET (label):
- Label to FRAZA NOMINALNA (rzeczownik + ewentualnie dopełnienie) opisująca CO SIĘ STAŁO / CZEGO DOTYCZY.
- Dla encji skonsolidowanej użyj wzoru "kontekst — czynność1, czynność2" (np. "wieczór w domu — kolacja, TV, sen").
- Max 45 znaków.
- NIE zaczynaj od czasownika ani pierwszej osoby. ZAKAZANE prefiksy:
  "mówiłam", "mówiłem", "powiedziałem", "powiedziałam", "wspomniał", "wspomniała",
  "widziałem", "widziałam", "wracałam", "wracałem", "byłem", "byłam", "pamiętam",
  "twierdzę", "odczytałem", "usłyszałam", oraz: "od ", "do ", "około ", "przed ", "po ".
- NIE powtarzaj czasu (HH:MM) w label — czas jest osobnym polem "time".
- Etykieta NIGDY nie jest początkiem ani fragmentem zdania świadka — zawsze przeformułowana
  fraza nominalna, nawet jeśli oznacza przeformułowanie czegoś prostego.
- Zabronione formy: "byłem/byłam/widziałem/widziałam/mówiłem/słyszałam" itd. GDZIEKOLWIEK
  w etykiecie, nie tylko na początku frazy.

ZASADY SPRZECZNOŚCI:
- isContradiction=true TYLKO gdy zeznanie literalnie przeczy konkretnie wymienionemu dowodowi.
- W detectedContradiction opisz DOKŁADNIE: "X twierdzi [Y] a dowód [Z] mówi [W]".`;

  const userContent = `PODEJRZANY: ${suspectId}\nZEZNANIE: ${answerText}`;

  const parsed = await callLLMJson<any>(system, userContent, 0.25, 1000, MODEL_REASONING, {
    extractedEntities: [],
    extractedTimeRanges: [],
    extractedLocations: [],
    detectedContradiction: null,
  });

  return normalizeParseResult(parsed, { answerText, suspectId, caseData, lastQuestion });
}

export interface ParseContext {
  answerText: string;
  suspectId: string;
  caseData: CaseData;
  lastQuestion?: string;
}

/** Doprowadza surową odpowiedź modelu do bezpiecznego kształtu. Eksportowane do testów: tu mieszkają
 *  reguły, które nie mogą zależeć od dobrej woli modelu — przyznanie się tylko z cytatem, który naprawdę
 *  padł, i odpowiedź wymijająca tylko wtedy, gdy pytanie żądało konkretu, a odpowiedź go nie ma. */
export function normalizeParseResult(parsed: any, ctx: ParseContext): ParseResult {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const { answerText, suspectId, caseData, lastQuestion } = ctx;

  const rawEntities: any[] = (Array.isArray(p.extractedEntities) ? p.extractedEntities : []).slice(0, 4);

  // Przyznanie się bez cytatu, który naprawdę padł w odpowiedzi, jest halucynacją — a to
  // najmocniejszy materiał w sprawie, więc błąd kosztowałby najwięcej.
  const scene = caseData ? crimeSceneEvidence(caseData) : undefined;
  const placeHints = [scene?.label ?? '', scene?.address ?? '', scene?.description ?? ''].filter(Boolean);
  const admissionCandidates = collectAdmissions(p, rawEntities, answerText, caseData?.victim?.fullName, placeHints);
  const consumed = new Set(admissionCandidates.map((a) => a.entityIndex).filter((i): i is number => i !== undefined));
  const admissions: AdmissionFinding[] = admissionCandidates.map(({ entityIndex: _i, ...a }) => a);

  const extractedEntities = rawEntities
    .filter((_e: any, i: number) => !consumed.has(i))
    .slice(0, 3)
    .map((e: any) => ({
      label: String(e?.label ?? '').slice(0, 48),
      type: (['event', 'person', 'location', 'evidence'] as const).includes(e?.type) ? e.type : ('evidence' as const),
      ...(e?.time && CLOCK_RE.test(String(e.time)) ? { time: e.time } : {}),
      suspectIds: Array.isArray(e?.suspectIds) ? e.suspectIds : [suspectId],
      ...(Array.isArray(e?.subjectSuspectIds) && e.subjectSuspectIds.length > 0 ? { subjectSuspectIds: e.subjectSuspectIds } : {}),
      isContradiction: !!e?.isContradiction,
      // Wartość spoza zbioru spada do 'neutral' — niepewność ma kosztować zero.
      polarity: normalizePolarity(e?.polarity),
      ...(e?.relatedNodeId ? { relatedNodeId: e.relatedNodeId } : {}),
    }));

  // Motyw w słowach samej osoby — cytat musi paść w odpowiedzi ORAZ nazywać powód. Zdanie
  // o ukrywaniu czynu („Żeby nikt nie pomyślał, że to ja") wyjaśnia, po co upozorowano włamanie,
  // a nie dlaczego doszło do zabójstwa — w raporcie stało jako uzasadnienie motywu „spór o
  // sukcesję". Ta sama bramka treści co przy przyznaniach, tylko z drugiej strony.
  const motiveQuote = quoteField(p.motive);
  const motive =
    motiveQuote && quoteAppearsInText(motiveQuote, answerText) && !mentionsConcealment(motiveQuote)
      ? { quote: motiveQuote.slice(0, 220) }
      : undefined;

  // Odwołanie wcześniejszej wersji: od modelu (widzi pytanie z okazanym dowodem) z cytatem, który
  // padł, albo — niezależnie od modelu — jawne „skłamałem", „nie mówiłam całej prawdy".
  let retraction: RetractionFinding | undefined;
  const retractionQuote = quoteField(p.retraction);
  if (retractionQuote && quoteAppearsInText(retractionQuote, answerText)) {
    const claim = typeof p.retraction?.earlierClaim === 'string' ? p.retraction.earlierClaim.trim() : '';
    retraction = { quote: retractionQuote.slice(0, 220), ...(claim ? { earlierClaim: claim.slice(0, 200) } : {}) };
  } else {
    const explicit = detectRetraction(answerText);
    if (explicit) retraction = { quote: explicit };
  }

  const extractedTimeRanges: TimelineRange[] = (Array.isArray(p.extractedTimeRanges) ? p.extractedTimeRanges : [])
    .slice(0, 3)
    .filter(
      (r: any) =>
        r &&
        typeof r.startTime === 'string' &&
        typeof r.endTime === 'string' &&
        CLOCK_RE.test(r.startTime) &&
        CLOCK_RE.test(r.endTime)
    )
    .map((r: any, i: number) => ({
      id: `range-${Date.now()}-${i}`,
      startTime: r.startTime,
      endTime: r.endTime,
      label: String(r.label ?? '').slice(0, 40),
      color: 'slate' as const,
      description: String(r.label ?? '').slice(0, 100),
      suspectId: suspectId as any,
    }));

  // Sprawa może (opcjonalnie, np. stare demo) mieć wpisane knownLocations — wtedy normalizujemy
  // do kanonicznej nazwy, żeby trafić w szybką ścieżkę mapy bez sieci. Nazwa BEZ dopasowania idzie
  // dalej surowa — mapa zageokoduje ją sama, bez żadnej z góry wpisanej listy.
  const knownNames = Object.keys(caseData.knownLocations ?? {});
  const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
  const knownNorm = knownNames.map((name) => ({ name, n: normLoc(name) }));

  const extractedLocations: string[] = (Array.isArray(p.extractedLocations) ? p.extractedLocations : [])
    .slice(0, 6)
    .map((l: any) => String(l ?? '').trim())
    .filter((raw: string) => raw.length >= 4 && raw.length <= 60)
    .map((raw: string): string => {
      const rawN = normLoc(raw);
      const exact = knownNorm.find((k) => k.n === rawN);
      if (exact) return exact.name;
      const partial = knownNorm.find((k) => k.n.includes(rawN) || rawN.includes(k.n));
      return partial ? partial.name : raw;
    })
    .filter((v: string, i: number, arr: string[]) => arr.indexOf(v) === i);

  return {
    extractedEntities,
    extractedTimeRanges,
    extractedLocations,
    detectedContradiction: p.detectedContradiction ?? null,
    contradictionPolarity: normalizePolarity(p.contradictionPolarity),
    evasive: acceptEvasive(lastQuestion, answerText, p.evasive === true),
    ...(admissions.length > 0 ? { admissions } : {}),
    ...(motive ? { motive } : {}),
    ...(retraction ? { retraction } : {}),
  };
}
