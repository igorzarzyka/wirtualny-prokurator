import { CaseData, ParseResult, TimelineRange } from '../types';
import { callLLMJson, MODEL_REASONING } from './llmClient';

/** Poprawna godzina zegarowa 00:00–23:59 — odrzuca artefakty typu "27:00" (data odczytana jako godzina). */
const CLOCK_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;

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
  "detectedContradiction": null
}

POLE "suspectIds" — KTO POWIEDZIAŁ (źródło wypowiedzi): zawsze ["${suspectId}"].
POLE "subjectSuspectIds" — KOGO DOTYCZY merytorycznie wydarzenie. Przykłady:
  - Świadek mówi "słyszałem rozmowę Wiktora z Arturem o 22:00" → subjectSuspectIds: [ID Artura]
  - Świadek mówi "byłam w barze Neon" → subjectSuspectIds: [własne ID]
  - Świadek mówi "Artur kłócił się z mężem" → subjectSuspectIds: [ID Artura]
Jeśli zdarzenie jest o mówiącym → użyj jego ID. Jeśli o kimś innym → ID tej osoby. Jeśli niejasne → użyj suspectIds.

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

  const parsed = await callLLMJson<any>(system, userContent, 0.25, 700, MODEL_REASONING, {
    extractedEntities: [],
    extractedTimeRanges: [],
    extractedLocations: [],
    detectedContradiction: null,
  });

  const extractedEntities = (Array.isArray(parsed.extractedEntities) ? parsed.extractedEntities : [])
    .slice(0, 3)
    .map((e: any) => ({
      label: String(e.label ?? '').slice(0, 48),
      type: (['event', 'person', 'location', 'evidence'] as const).includes(e.type)
        ? e.type
        : ('evidence' as const),
      ...(e.time && CLOCK_RE.test(String(e.time)) ? { time: e.time } : {}),
      suspectIds: Array.isArray(e.suspectIds) ? e.suspectIds : [suspectId],
      ...(Array.isArray(e.subjectSuspectIds) && e.subjectSuspectIds.length > 0
        ? { subjectSuspectIds: e.subjectSuspectIds }
        : {}),
      isContradiction: !!e.isContradiction,
      ...(e.relatedNodeId ? { relatedNodeId: e.relatedNodeId } : {}),
    }));

  const timeRegex = CLOCK_RE;
  const extractedTimeRanges: TimelineRange[] = (
    Array.isArray(parsed.extractedTimeRanges) ? parsed.extractedTimeRanges : []
  )
    .slice(0, 3)
    .filter(
      (r: any) =>
        r &&
        typeof r.startTime === 'string' &&
        typeof r.endTime === 'string' &&
        timeRegex.test(r.startTime) &&
        timeRegex.test(r.endTime)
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
  // do kanonicznej nazwy (LLM czasem parafrazuje, "Marriott" zamiast "Hotel Marriott") żeby trafić
  // w szybką ścieżkę CaseMap bez sieci. Nazwa BEZ dopasowania idzie dalej surowa — CaseMap
  // zageokoduje ją samodzielnie na żywo, bez potrzeby jakiejkolwiek z góry wpisanej listy.
  const knownNames = Object.keys(caseData.knownLocations ?? {});
  const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
  const knownNorm = knownNames.map((name) => ({ name, n: normLoc(name) }));

  const extractedLocations: string[] = (
    Array.isArray(parsed.extractedLocations) ? parsed.extractedLocations : []
  )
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
    detectedContradiction: parsed.detectedContradiction ?? null,
  };
}
