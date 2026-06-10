import { CaseData, ParseResult } from '../types';
import { callLLM, extractJSON, MODEL_FAST } from './llmClient';

/** Wyciąga encje (czasy, osoby, miejsca) i wykrywa sprzeczności w pojedynczej wypowiedzi świadka. */
export async function runParser(
  answerText: string,
  suspectId: string,
  caseData: CaseData
): Promise<ParseResult> {
  const nodeList = caseData.keyEvidence
    .map((e) => `  ${e.id}: ${e.label} — ${e.description}`)
    .join('\n');

  const system = `Jesteś parserem zeznań. Wyodrębniasz fakty z zeznania i sprawdzasz czy są sprzeczne z dowodami.

DOSTĘPNE WĘZŁY GRAFU (lista REFERENCYJNA — używasz wyłącznie do mapowania relatedNodeId, NIE jako źródło faktów):
${nodeList}

Odpowiadaj WYŁĄCZNIE surowym JSON:
{
  "extractedEntities": [
    {
      "label": "nazwa encji max 35 znaków",
      "type": "event" lub "person" lub "location" lub "evidence",
      "time": "HH:MM lub pomiń pole",
      "suspectIds": ["${suspectId}"],
      "subjectSuspectIds": ["S1" lub "S2" lub "S3"],
      "isContradiction": false,
      "relatedNodeId": "ID węzła z listy powyżej — najbardziej powiązany"
    }
  ],
  "detectedContradiction": null
}

POLE "suspectIds" — KTO POWIEDZIAŁ (źródło wypowiedzi): zawsze ["${suspectId}"].
POLE "subjectSuspectIds" — KOGO DOTYCZY merytorycznie wydarzenie. Przykłady:
  - Tomasz mówi "słyszałem rozmowę Wiktora z Arturem o 22:00" → subjectSuspectIds: ["S3"] (rozmowa o Arturze)
  - Joanna mówi "byłam w barze Neon" → subjectSuspectIds: ["S1"] (zdarzenie o niej samej)
  - Tomasz mówi "wróciłem do mieszkania 23:20" → subjectSuspectIds: ["S2"] (zdarzenie o nim)
  - Joanna mówi "Artur kłócił się z mężem" → subjectSuspectIds: ["S3"] (zdarzenie o Arturze)
Jeśli zdarzenie jest o mówiącym → użyj jego ID. Jeśli o kimś innym → ID tej osoby. Jeśli niejasne → użyj suspectIds.

KRYTYCZNE ZASADY ŹRÓDŁA:
- Wyodrębniaj WYŁĄCZNIE fakty LITERALNIE wypowiedziane w zeznaniu.
- NIE używaj listy DOSTĘPNE WĘZŁY jako źródła faktów. Lista służy WYŁĄCZNIE do wybrania relatedNodeId.
- Jeśli podejrzany nie wymienił żadnego konkretu czasowego — NIE wymyślaj. Pomiń pole "time".
- Jeśli zeznanie jest krótkie ("rozumiem", "tak", "nie pamiętam") — zwróć pustą listę extractedEntities.
- POLE "time" — akceptowane formaty: "HH:MM", "HH", "około HH", "godz HH", "HHh", "HH-tej", "po HH",
  "od HH". NORMALIZUJ do "HH:MM" — jeśli brak minut, dopisz ":00". Przykłady:
    "o 21 oglądałem TV" → time: "21:00"
    "około 22 wyszedłem" → time: "22:00"
    "23:30 wróciłem" → time: "23:30"
    "przed 22:45 spotkałem" → time: "22:45"
- Pole "time" dodawaj TYLKO gdy jakaś forma godziny faktycznie pojawia się w tekście zeznania.
- Wyodrębnij 1-4 najważniejsze encje (nie każde słowo, tylko fakty weryfikowalne).

KRYTYCZNE ZASADY ETYKIET (label):
- Label to FRAZA NOMINALNA (rzeczownik + ewentualnie dopełnienie) opisująca CO SIĘ STAŁO / CZEGO DOTYCZY.
- Max 25 znaków.
- NIE zaczynaj od czasownika ani pierwszej osoby. ZAKAZANE prefiksy:
  "mówiłam", "mówiłem", "powiedziałem", "powiedziałam", "wspomniał", "wspomniała",
  "widziałem", "widziałam", "wracałam", "wracałem", "byłem", "byłam", "pamiętam",
  "twierdzę", "odczytałem", "usłyszałam", oraz: "od ", "do ", "około ", "przed ", "po ".
- NIE powtarzaj czasu (HH:MM) w label — czas jest osobnym polem "time".
- Przykłady POPRAWNE: "Bar Neon", "Paragon Żabka", "Taksówka Bolt", "Audi KR 7744U",
  "Sąsiad Kowalski", "Telefon Wiktora", "Wieczór panieński".
- Przykłady NIEPOPRAWNE: "mówiłam już wcześniej", "od 21:00 oglądałem TV", "23:41 wróciłam",
  "byłem w domu", "wspomniała o mężu".

ZASADY SPRZECZNOŚCI:
- isContradiction=true TYLKO gdy zeznanie literalnie przeczy konkretnie wymienionemu dowodowi.
- W detectedContradiction opisz DOKŁADNIE: "X twierdzi [Y] a dowód [Z] mówi [W]".`;

  const userContent = `PODEJRZANY: ${suspectId}\nZEZNANIE: ${answerText}`;

  const raw = await callLLM(system, userContent, 0.25, 500, MODEL_FAST);
  const parsed = extractJSON<ParseResult>(raw, { extractedEntities: [], detectedContradiction: null });

  parsed.extractedEntities = (Array.isArray(parsed.extractedEntities) ? parsed.extractedEntities : [])
    .slice(0, 4)
    .map((e: any) => ({
      label: String(e.label ?? '').slice(0, 35),
      type: (['event', 'person', 'location', 'evidence'] as const).includes(e.type)
        ? e.type
        : ('evidence' as const),
      ...(e.time ? { time: e.time } : {}),
      suspectIds: Array.isArray(e.suspectIds) ? e.suspectIds : [suspectId],
      ...(Array.isArray(e.subjectSuspectIds) && e.subjectSuspectIds.length > 0
        ? { subjectSuspectIds: e.subjectSuspectIds }
        : {}),
      isContradiction: !!e.isContradiction,
      ...(e.relatedNodeId ? { relatedNodeId: e.relatedNodeId } : {}),
    }));

  return parsed;
}
