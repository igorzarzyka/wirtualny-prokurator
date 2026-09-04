import { Message, CaseData, CrossWitnessContradiction, SuspectId } from '../types';
import { callLLMJson, MODEL_PROSECUTOR } from './llmClient';

function groupBySpeaker(messages: Message[], caseData: CaseData): string {
  const ids = caseData.suspects.map((s) => s.id);
  const grouped: Record<string, string[]> = {};
  for (const id of ids) grouped[id] = [];
  for (const m of messages) {
    if (m.sender !== 'suspect') continue;
    if (m.suspectId in grouped) grouped[m.suspectId].push(m.text);
  }
  return ids
    .map((id) => {
      const name = caseData.suspects.find((s) => s.id === id)?.fullName ?? id;
      const texts = grouped[id];
      if (texts.length === 0) return `Świadek ${id} (${name}): brak wypowiedzi`;
      return `Świadek ${id} (${name}):\n${texts.map((t, i) => `  (${i + 1}) "${t}"`).join('\n')}`;
    })
    .join('\n\n');
}

/** Identyfikuje fakty wzajemnie sprzeczne między wypowiedziami świadków. */
export async function analyzeCrossWitness(
  messages: Message[],
  caseData: CaseData
): Promise<CrossWitnessContradiction[]> {
  const ids = caseData.suspects.map((s) => s.id);
  const speakerCounts: Record<string, number> = {};
  for (const id of ids) speakerCounts[id] = 0;
  for (const m of messages) {
    if (m.sender === 'suspect' && m.suspectId in speakerCounts) speakerCounts[m.suspectId]++;
  }
  const speakersWithStatements = Object.values(speakerCounts).filter((c) => c > 0).length;
  if (speakersWithStatements < 2) return [];

  const witnessGroups = groupBySpeaker(messages, caseData);
  const idUnion = ids.join('|');

  const system = `Otrzymujesz wypowiedzi ${ids.length} świadków w sprawie kryminalnej "${caseData.caseTitle}".
Ofiara: ${caseData.victim.fullName} (${caseData.victim.role}).
Twoje zadanie: zidentyfikuj fakty WZAJEMNIE SPRZECZNE — gdy jeden świadek twierdzi X, a drugi NOT X na ten sam temat.

${witnessGroups}

ZASADY:
- Sprzeczność = dwaj świadkowie podają wykluczające się fakty na ten SAM temat.
- NIE traktuj jako sprzeczność: różne perspektywy, brak wzmianki przez jednego świadka, ogólnikowe vs szczegółowe.
- Severity: "high" gdy dotyczy kluczowych faktów (alibi, lokalizacja w oknie zbrodni), "medium" gdy poboczne, "low" gdy detale.
- Maksymalnie 5 najważniejszych sprzeczności.
- Jeśli BRAK rzeczywistych sprzeczności → zwróć pustą listę [].

Odpowiadaj WYŁĄCZNIE surowym JSON w formacie:
[
  {
    "topic": "krótki opis tematu (max 50 znaków)",
    "statementA": { "suspectId": "${idUnion}", "text": "krótki cytat (max 100 znaków)" },
    "statementB": { "suspectId": "${idUnion}", "text": "krótki cytat (max 100 znaków)" },
    "severity": "high|medium|low",
    "reasoning": "krótkie wyjaśnienie konfliktu (max 120 znaków)"
  }
]`;

  try {
    const parsed = await callLLMJson<any[]>(
      system, 'Zidentyfikuj sprzeczności krzyżowe.', 0.2, 800, MODEL_PROSECUTOR, []
    );
    if (!Array.isArray(parsed)) return [];

    const validSuspectIds = new Set(ids);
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
          suspectId: c.statementA.suspectId as SuspectId,
          text: String(c.statementA.text ?? '').slice(0, 150),
        },
        statementB: {
          suspectId: c.statementB.suspectId as SuspectId,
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
