import { Message, CaseData, CrossWitnessContradiction } from '../types';
import { callLLM, extractJSON, MODEL_PROSECUTOR } from './llmClient';

function groupBySpeaker(messages: Message[], caseData: CaseData): string {
  const grouped: Record<string, string[]> = { S1: [], S2: [], S3: [] };
  for (const m of messages) {
    if (m.sender !== 'suspect') continue;
    if (m.suspectId in grouped) grouped[m.suspectId].push(m.text);
  }
  return (['S1', 'S2', 'S3'] as const)
    .map((id) => {
      const name = caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
      const texts = grouped[id];
      if (texts.length === 0) return `Świadek ${id} (${name}): brak wypowiedzi`;
      return `Świadek ${id} (${name}):\n${texts.map((t, i) => `  (${i + 1}) "${t}"`).join('\n')}`;
    })
    .join('\n\n');
}

/** Identyfikuje fakty wzajemnie sprzeczne między wypowiedziami trzech świadków. */
export async function analyzeCrossWitness(
  messages: Message[],
  caseData: CaseData
): Promise<CrossWitnessContradiction[]> {
  // Nie ma co porównywać jeśli mniej niż 2 świadków się wypowiedziało.
  const speakerCounts: Record<string, number> = { S1: 0, S2: 0, S3: 0 };
  for (const m of messages) {
    if (m.sender === 'suspect' && m.suspectId in speakerCounts) speakerCounts[m.suspectId]++;
  }
  const speakersWithStatements = Object.values(speakerCounts).filter((c) => c > 0).length;
  if (speakersWithStatements < 2) return [];

  const witnessGroups = groupBySpeaker(messages, caseData);

  const system = `Otrzymujesz wypowiedzi 3 świadków w sprawie kryminalnej "${caseData.caseTitle}".
Twoje zadanie: zidentyfikuj fakty WZAJEMNIE SPRZECZNE — gdy jeden świadek twierdzi X, a drugi NOT X na ten sam temat.

${witnessGroups}

ZASADY:
- Sprzeczność = dwa świadków podaje wykluczające się fakty na ten SAM temat.
- Przykład: S1 mówi "Wiktor był spokojny w piątek", S3 mówi "Wiktor był wzburzony cały tydzień" → sprzeczność.
- NIE traktuj jako sprzeczność: różne perspektywy na to samo wydarzenie, brak wzmianki przez jednego świadka, ogólnikowe vs szczegółowe opisy.
- Severity: "high" gdy dotyczy kluczowych faktów (alibi, lokalizacja w oknie zbrodni), "medium" gdy okoliczności poboczne, "low" gdy detale.
- Maksymalnie 5 najważniejszych sprzeczności.
- Jeśli BRAK rzeczywistych sprzeczności → zwróć pustą listę [].

Odpowiadaj WYŁĄCZNIE surowym JSON w formacie:
[
  {
    "topic": "krótki opis tematu (max 50 znaków)",
    "statementA": { "suspectId": "S1|S2|S3", "text": "krótki cytat (max 100 znaków)" },
    "statementB": { "suspectId": "S1|S2|S3", "text": "krótki cytat (max 100 znaków)" },
    "severity": "high|medium|low",
    "reasoning": "krótkie wyjaśnienie konfliktu (max 120 znaków)"
  }
]`;

  try {
    const raw = await callLLM(system, 'Zidentyfikuj sprzeczności krzyżowe.', 0.2, 800, MODEL_PROSECUTOR);
    // LLM zwraca tablicę, więc ręcznie wyciągamy ją z odpowiedzi.
    const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const arrayStart = cleaned.indexOf('[');
    const arrayEnd = cleaned.lastIndexOf(']');
    if (arrayStart < 0 || arrayEnd < 0) return [];
    const parsed = JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1));
    if (!Array.isArray(parsed)) return [];

    const validSuspectIds = new Set(['S1', 'S2', 'S3']);
    const validSeverities = new Set(['high', 'medium', 'low']);

    return parsed
      .filter(
        (c: any) =>
          c &&
          typeof c === 'object' &&
          c.statementA &&
          c.statementB &&
          validSuspectIds.has(c.statementA.suspectId) &&
          validSuspectIds.has(c.statementB.suspectId) &&
          c.statementA.suspectId !== c.statementB.suspectId &&
          validSeverities.has(c.severity)
      )
      .slice(0, 5)
      .map((c: any, i: number) => ({
        id: `xwit-${Date.now()}-${i}`,
        topic: String(c.topic ?? '').slice(0, 60),
        statementA: {
          suspectId: c.statementA.suspectId,
          text: String(c.statementA.text ?? '').slice(0, 150),
        },
        statementB: {
          suspectId: c.statementB.suspectId,
          text: String(c.statementB.text ?? '').slice(0, 150),
        },
        severity: c.severity,
        reasoning: String(c.reasoning ?? '').slice(0, 200),
      }));
  } catch (e) {
    console.warn('[CrossWitnessAnalyzer] failed:', e);
    return [];
  }
}
