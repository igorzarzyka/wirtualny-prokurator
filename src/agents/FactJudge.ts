import { Message, FactSpec } from '../types';
import { callLLM, extractJSON, MODEL_PROSECUTOR } from './llmClient';

export interface FactJudgeResult {
  [key: string]: { answered: boolean; evidence: string };
}

/** Ocenia semantycznie czy fakty z listy zostały już wymienione przez świadka. */
export async function judgeFactCoverage(
  factSpecs: FactSpec[],
  messages: Message[],
  targetId: string
): Promise<FactJudgeResult> {
  if (factSpecs.length === 0) return {};

  const priorText = messages
    .filter((m) => m.sender === 'suspect' && m.suspectId === targetId)
    .map((m, i) => `Wypowiedź ${i + 1}: "${m.text}"`)
    .join('\n');

  if (!priorText.trim()) return {}; // brak wypowiedzi targetu → wszystko unknown

  const factsList = factSpecs.map((f) => `  - key="${f.key}": ${f.label}`).join('\n');

  const system = `Oceniasz czy świadek odpowiedział już na pewne fakty.

Wypowiedzi świadka:
${priorText}

Lista faktów do oceny:
${factsList}

ZASADY:
- Dla KAŻDEGO faktu z listy oceń: czy świadek odpowiedział? (true/false)
- Odpowiedział = wprost wymienił LUB w sposób oczywisty parafrazował (np. "pisze na paragonie" = potwierdza istnienie paragonu).
- "evidence" to krótki cytat z wypowiedzi (max 60 znaków) lub jego parafraza pokazująca dlaczego uznajesz fact za answered. Pusty string jeśli answered=false.

Odpowiadaj WYŁĄCZNIE surowym JSON w formacie:
{
  "key_1": { "answered": true, "evidence": "krótki cytat" },
  "key_2": { "answered": false, "evidence": "" }
}`;

  const userContent = `Oceń coverage faktów dla świadka ${targetId}.`;

  try {
    const raw = await callLLM(system, userContent, 0.1, 400, MODEL_PROSECUTOR);
    const parsed = extractJSON<FactJudgeResult>(raw, {});
    // Validate: ensure each entry has answered + evidence shape; drop bogus keys
    const result: FactJudgeResult = {};
    const validKeys = new Set(factSpecs.map((f) => f.key));
    for (const [k, v] of Object.entries(parsed)) {
      if (!validKeys.has(k)) continue;
      if (typeof v !== 'object' || v == null) continue;
      result[k] = {
        answered: !!(v as any).answered,
        evidence: String((v as any).evidence ?? ''),
      };
    }
    return result;
  } catch (e) {
    console.warn('[FactJudge] LLM call failed, fallback to all-unknown:', e);
    return {};
  }
}
