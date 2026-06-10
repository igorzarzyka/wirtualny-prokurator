const OPENROUTER_KEY = process.env.VITE_OPENROUTER_API_KEY;
const GROQ_KEY = process.env.VITE_GROQ_API_KEY;

const PROVIDER: 'openrouter' | 'groq' = OPENROUTER_KEY ? 'openrouter' : 'groq';

const ENDPOINT =
  PROVIDER === 'openrouter'
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.groq.com/openai/v1/chat/completions';

const API_KEY = PROVIDER === 'openrouter' ? OPENROUTER_KEY : GROQ_KEY;

export const MODEL_REASONING =
  PROVIDER === 'openrouter' ? 'meta-llama/llama-3.3-70b-instruct' : 'llama-3.3-70b-versatile';
export const MODEL_FAST =
  PROVIDER === 'openrouter' ? 'meta-llama/llama-3.1-8b-instruct' : 'llama-3.1-8b-instant';
export const MODEL_PROSECUTOR =
  PROVIDER === 'openrouter' ? 'anthropic/claude-sonnet-4.5' : MODEL_REASONING;

export const ACTIVE_PROVIDER = PROVIDER;

// Gdy Claude Sonnet 4.5 nie jest dostępny, próbujemy starszych wersji.
const CLAUDE_FALLBACK_CHAIN: Record<string, string[]> = {
  'anthropic/claude-sonnet-4.5': ['anthropic/claude-sonnet-4', 'anthropic/claude-3.5-sonnet'],
};

export async function callLLM(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  model: string
): Promise<string> {
  let attempt = 0;
  let currentModel = model;
  const fallbackChain = CLAUDE_FALLBACK_CHAIN[model] ?? [];
  let fallbackIdx = -1;

  while (true) {
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      };
      if (PROVIDER === 'openrouter') {
        headers['HTTP-Referer'] = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
        headers['X-Title'] = 'Wirtualny Prokurator';
      }

      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: currentModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
          temperature,
          max_tokens: maxTokens,
        }),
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
      return data?.choices?.[0]?.message?.content ?? '';
    } catch (err: any) {
      const isModelNotFound = err?.status === 400 || err?.status === 404;
      if (isModelNotFound && fallbackIdx + 1 < fallbackChain.length) {
        fallbackIdx++;
        currentModel = fallbackChain[fallbackIdx];
        continue;
      }
      const isRateLimit = err?.status === 429;
      if (!isRateLimit || attempt >= 2) {
        console.error(`[LLM] ${currentModel} błąd:`, err?.message ?? err);
        throw err;
      }
      const retryAfter = err?.headers?.['retry-after'];
      const retryMs = retryAfter ? parseFloat(retryAfter) * 1000 : 2000 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, Math.min(retryMs, 30000)));
      attempt++;
    }
  }
}

/** Wyciąga pierwszy obiekt JSON z odpowiedzi LLM (obsługuje opakowanie w markdown). */
export function extractJSON<T>(raw: string, fallback: T): T {
  try {
    const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end !== -1) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
  } catch {
    /* fall through */
  }
  return fallback;
}
