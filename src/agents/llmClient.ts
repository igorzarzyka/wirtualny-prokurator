// Klucze API i wybór dostawcy żyją WYŁĄCZNIE po stronie serwera (server/llmProxyPlugin.ts) —
// klient zna tylko abstrakcyjny poziom modelu ('reasoning'/'fast'), nigdy klucza ani
// konkretnego dostawcy. Zapobiega to wyciekowi klucza do bundla przeglądarki.
export const MODEL_REASONING = 'reasoning' as const;
export const MODEL_FAST = 'fast' as const;
// Cała logika prokuratorska (pytania, sędzia faktów, analiza krzyżowa, werdykt, podejrzany)
// działa na Llama 3.3 70B — ten sam poziom co MODEL_REASONING.
export const MODEL_PROSECUTOR = MODEL_REASONING;

export interface LLMUsage {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  byModel: Record<string, { calls: number; promptTokens: number; completionTokens: number }>;
}

let sessionUsage: LLMUsage = { calls: 0, promptTokens: 0, completionTokens: 0, byModel: {} };

export const getSessionUsage = (): LLMUsage => sessionUsage;
export const resetSessionUsage = (): void => {
  sessionUsage = { calls: 0, promptTokens: 0, completionTokens: 0, byModel: {} };
};

function trackUsage(model: string, usage: any): void {
  const promptTok = usage?.prompt_tokens ?? 0;
  const completionTok = usage?.completion_tokens ?? 0;
  sessionUsage.calls++;
  sessionUsage.promptTokens += promptTok;
  sessionUsage.completionTokens += completionTok;
  const m = (sessionUsage.byModel[model] ??= { calls: 0, promptTokens: 0, completionTokens: 0 });
  m.calls++;
  m.promptTokens += promptTok;
  m.completionTokens += completionTok;
  console.log(
    `[LLM usage] ${model}: ${promptTok}→${completionTok} tok | sesja: ${sessionUsage.promptTokens}→${sessionUsage.completionTokens} tok, ${sessionUsage.calls} wywołań`
  );
}

/** Usuwa wyciekłe tokeny szablonu czatu (np. Llama "<|start_header_id|>...") oraz
 *  osierocone znaczniki roli, które czasem przedostają się do treści odpowiedzi
 *  mimo `stop` w zapytaniu — druga, niezależna warstwa zabezpieczenia. */
function stripTemplateArtifacts(text: string): string {
  return text
    .replace(/<\|[^|<>]{1,40}\|>/g, ' ')
    .replace(/^\s*(assistant|user|system)\s*[:>]?\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Zawieszony (nie błędny — po prostu wolny) fetch bez timeoutu potrafił trwale zablokować
// sesję: pętla w App.tsx czeka na `await callLLM(...)` w nieskończoność, a re-entrancy guard
// zwalnia się dopiero gdy ten await się rozstrzygnie. 45s to kompromis — dłużej niż normalna,
// choćby wolna odpowiedź LLM, krócej niż cierpliwość użytkownika.
const LLM_TIMEOUT_MS = 45_000;

/** `tier` to abstrakcyjny poziom modelu ('reasoning'/'fast', patrz MODEL_REASONING/MODEL_FAST)
 *  — dostawcę, klucz i konkretny model dobiera serwer w server/llmProxyPlugin.ts. */
export async function callLLM(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  tier: string
): Promise<string> {
  let attempt = 0;

  while (true) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
    try {
      const res = await fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, systemPrompt, userContent, temperature, maxTokens }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({} as any));
        const err: any = new Error(errBody?.error?.message ?? `HTTP ${res.status}`);
        err.status = res.status;
        err.error = errBody?.error;
        err.headers = Object.fromEntries(res.headers.entries());
        throw err;
      }

      const data = await res.json();
      if (data?.usage) trackUsage(data?.model ?? tier, data.usage);
      return stripTemplateArtifacts(data?.choices?.[0]?.message?.content ?? '');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        const timeoutErr: any = new Error(
          `Serwer nie odpowiedział w ciągu ${LLM_TIMEOUT_MS / 1000}s. Spróbuj ponownie.`
        );
        // 504, nie 429 — inaczej wpadłby w pętlę retry rate-limitu poniżej zamiast rzucić od razu.
        timeoutErr.status = 504;
        timeoutErr.error = { message: timeoutErr.message };
        timeoutErr.headers = {};
        console.error(`[LLM] (${tier}) timeout po ${LLM_TIMEOUT_MS}ms`);
        throw timeoutErr;
      }
      const isRateLimit = err?.status === 429;
      if (!isRateLimit || attempt >= 2) {
        console.error(`[LLM] (${tier}) błąd:`, err?.message ?? err);
        throw err;
      }
      const retryAfter = err?.headers?.['retry-after'];
      const retryMs = retryAfter ? parseFloat(retryAfter) * 1000 : 2000 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, Math.min(retryMs, 30000)));
      attempt++;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

/** Parsuje obiekt LUB tablicę JSON z odpowiedzi LLM; undefined gdy się nie da.
 *  Zdejmuje markdown i naprawia trailing commas (częsty błąd Llamy). */
function tryParseJSON<T>(raw: string): T | undefined {
  const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const start = cleaned.indexOf(open);
    const end = cleaned.lastIndexOf(close);
    if (start !== -1 && end > start) {
      const slice = cleaned.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1');
      try {
        return JSON.parse(slice) as T;
      } catch {
        /* próbuj drugą parę nawiasów */
      }
    }
  }
  return undefined;
}

const JSON_RETRY_NUDGE = `

═══ UWAGA: POPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON ═══
Zwróć WYŁĄCZNIE poprawny JSON zgodny ze schematem powyżej. Bez tekstu przed ani po,
bez markdown, bez \`\`\`, bez komentarzy, bez przecinka po ostatnim elemencie.`;

/** Wywołuje LLM oczekując JSON. Przy niepoprawnym JSON: jeden retry z korektą
 *  i niższą temperaturą; po drugiej porażce zwraca fallback. */
export async function callLLMJson<T>(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  model: string,
  fallback: T
): Promise<T> {
  const raw1 = await callLLM(systemPrompt, userContent, temperature, maxTokens, model);
  const parsed1 = tryParseJSON<T>(raw1);
  if (parsed1 !== undefined) return parsed1;
  console.warn(`[LLM] ${model}: niepoprawny JSON, retry z korektą`);
  const raw2 = await callLLM(
    systemPrompt + JSON_RETRY_NUDGE,
    userContent,
    Math.max(temperature - 0.15, 0),
    maxTokens,
    model
  );
  const parsed2 = tryParseJSON<T>(raw2);
  if (parsed2 !== undefined) return parsed2;
  console.warn(`[LLM] ${model}: JSON nadal niepoprawny po retry — używam fallbacku`);
  return fallback;
}
