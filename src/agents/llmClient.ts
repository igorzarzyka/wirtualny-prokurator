// Klucze API i dostawca są tylko na serwerze (server/config.py).
export const MODEL_REASONING = 'reasoning' as const;
export const MODEL_FAST = 'fast' as const;
// Prokurator, ocena faktów, werdykt i podejrzany działają na Llama 3.3 70B.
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

interface ProviderUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

/** Błąd HTTP z serwera razem ze statusem i nagłówkami (`retry-after`). */
export class LLMHttpError extends Error {
  status: number;
  error?: { message?: string };
  headers: Record<string, string>;
  constructor(message: string, status: number, error?: { message?: string }, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.error = error;
    this.headers = headers;
  }
}

interface ErrorLike {
  name?: string;
  message?: string;
  status?: number;
  headers?: Record<string, string>;
  error?: { message?: string };
}

/** Pola błędu bez założeń o jego typie (fetch rzuca też DOMException). */
export function asErrorLike(err: unknown): ErrorLike {
  return typeof err === 'object' && err !== null ? (err as ErrorLike) : {};
}

function trackUsage(model: string, usage: ProviderUsage): void {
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

/** Usuwa tokeny szablonu czatu (np. „<|start_header_id|>”) i znaczniki roli, które przeszły do treści. */
function stripTemplateArtifacts(text: string): string {
  return text
    .replace(/<\|[^|<>]{1,40}\|>/g, ' ')
    .replace(/^\s*(assistant|user|system)\s*[:>]?\s*/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Limit czasu, żeby wiszące zapytanie nie zablokowało sesji. 45 s to więcej niż wolna odpowiedź modelu.
export const LLM_TIMEOUT_MS = 45_000;

/** Najdłuższy dozwolony czas wywołania (serwer: MAX_TIMEOUT_SEC). */
export const LLM_MAX_TIMEOUT_MS = 150_000;

export interface LLMCallOptions {
  /** Czas na odpowiedź; domyślnie LLM_TIMEOUT_MS. Werdykt potrzebuje więcej. */
  timeoutMs?: number;
}

/** Czas wywołania: domyślny, gdy nie podano, i nie więcej niż limit serwera. */
export function resolveTimeoutMs(options: LLMCallOptions = {}): number {
  const t = options.timeoutMs;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return LLM_TIMEOUT_MS;
  return Math.min(t, LLM_MAX_TIMEOUT_MS);
}

/** `tier` to poziom modelu ('reasoning'/'fast'); dostawcę i model wybiera serwer. */
export async function callLLM(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  tier: string,
  options: LLMCallOptions = {}
): Promise<string> {
  let attempt = 0;
  const timeoutMs = resolveTimeoutMs(options);

  while (true) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Serwer czeka na dostawcę co najmniej tyle, ile przeglądarka na serwer.
        body: JSON.stringify({
          tier,
          systemPrompt,
          userContent,
          temperature,
          maxTokens,
          timeoutSec: Math.ceil(timeoutMs / 1000),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody: { error?: { message?: string } } = await res.json().catch(() => ({}));
        throw new LLMHttpError(
          errBody?.error?.message ?? `HTTP ${res.status}`,
          res.status,
          errBody?.error,
          Object.fromEntries(res.headers.entries())
        );
      }

      const data = await res.json();
      if (data?.usage) trackUsage(data?.model ?? tier, data.usage);
      return stripTemplateArtifacts(data?.choices?.[0]?.message?.content ?? '');
    } catch (err: unknown) {
      const e = asErrorLike(err);
      if (e.name === 'AbortError') {
        const message = `Serwer nie odpowiedział w ciągu ${timeoutMs / 1000}s. Spróbuj ponownie.`;
        console.error(`[LLM] (${tier}) timeout po ${timeoutMs}ms`);
        // 504, a nie 429 — żeby nie wejść w ponowienia limitu zapytań.
        throw new LLMHttpError(message, 504, { message });
      }
      const isRateLimit = e.status === 429;
      if (!isRateLimit || attempt >= 2) {
        console.error(`[LLM] (${tier}) błąd:`, e.message ?? err);
        throw err;
      }
      const retryAfter = e.headers?.['retry-after'];
      const retryMs = retryAfter ? parseFloat(retryAfter) * 1000 : 2000 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, Math.min(retryMs, 30000)));
      attempt++;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

const BRACKET_PAIRS = [
  { open: '{', close: '}' },
  { open: '[', close: ']' },
] as const;

/** Pary nawiasów w kolejności znaku otwierającego. */
function orderedBracketStarts(cleaned: string) {
  return BRACKET_PAIRS.map((pair) => ({ ...pair, start: cleaned.indexOf(pair.open) }))
    .filter((pair) => pair.start !== -1)
    .sort((a, b) => a.start - b.start);
}

/** Kompletny literał JSON. Urwany token („tru”, „1.2e”) wycinamy. */
const COMPLETE_LITERAL = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)$/;

/** Ostatni token na końcu tekstu (bez znaków strukturalnych). */
const TRAILING_TOKEN = /[^\s,:{}[\]"]+$/;

/** Otwarty kontener podczas skanowania. */
interface JsonFrame {
  close: string;
  isObject: boolean;
  /** Indeks, do którego przycinamy, żeby usunąć bieżący człon razem z przecinkiem przed nim. */
  memberCut: number;
  /** Czy w bieżącym członie padł już ':' (klucz czy wartość). */
  sawColon: boolean;
}

function firstBracketIndex(text: string): number {
  const starts = BRACKET_PAIRS.map((pair) => text.indexOf(pair.open)).filter((i) => i !== -1);
  return starts.length === 0 ? -1 : Math.min(...starts);
}

/** Domyka JSON urwany limitem tokenów. */
export function repairTruncatedJSON(cleaned: string): string | undefined {
  const text = typeof cleaned === 'string' ? cleaned : '';
  const start = firstBracketIndex(text);
  if (start === -1) return undefined;

  const stack: JsonFrame[] = [];
  let inString = false;
  let escaped = false;
  let hexLeft = 0;
  // Ostatnia pozycja, w której string jest kompletny (nie w środku escape'u).
  let safeStringEnd = start;
  let end = text.length;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (hexLeft > 0) {
        hexLeft--;
        if (hexLeft === 0) safeStringEnd = i + 1;
        continue;
      }
      if (escaped) {
        escaped = false;
        if (ch === 'u') hexLeft = 4;
        else safeStringEnd = i + 1;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      else safeStringEnd = i + 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      safeStringEnd = i + 1;
      continue;
    }

    if (ch === '{' || ch === '[') {
      stack.push({
        close: ch === '{' ? '}' : ']',
        isObject: ch === '{',
        memberCut: i + 1,
        sawColon: false,
      });
      continue;
    }

    if (ch === '}' || ch === ']') {
      const frame = stack[stack.length - 1];
      // Nawias bez pary — dalej nie ma już naszego JSON-a.
      if (!frame || frame.close !== ch) {
        end = i;
        break;
      }
      stack.pop();
      if (stack.length === 0) {
        end = i + 1;
        break;
      }
      continue;
    }

    const current = stack[stack.length - 1];
    if (!current) continue;
    if (ch === ',') {
      current.memberCut = i;
      current.sawColon = false;
    } else if (ch === ':') {
      current.sawColon = true;
    }
  }

  if (stack.length === 0) return text.slice(start, end);

  const top = stack[stack.length - 1];
  let cut = end;
  let closeQuote = '';

  if (inString) {
    if (top.isObject && !top.sawColon) {
      // Urwany klucz — usuwamy cały człon.
      cut = top.memberCut;
    } else {
      cut = safeStringEnd;
      closeQuote = '"';
    }
  } else {
    while (cut > start && /\s/.test(text[cut - 1])) cut--;
    while (cut > start && text[cut - 1] === ',') {
      cut--;
      while (cut > start && /\s/.test(text[cut - 1])) cut--;
    }
    const member = text.slice(Math.min(top.memberCut, cut), cut).replace(/^,/, '').trim();
    if (member !== '') {
      const token = TRAILING_TOKEN.exec(text.slice(start, cut));
      const brokenToken = token !== null && !COMPLETE_LITERAL.test(token[0]);
      // Klucz bez ':', wiszący `"klucz":` albo urwany literał — człon znika razem z przecinkiem.
      if ((top.isObject && !top.sawColon) || member.endsWith(':') || brokenToken) {
        cut = top.memberCut;
      }
    }
  }

  if (cut <= start) return undefined;
  let body = text.slice(start, cut) + closeQuote;
  for (let depth = stack.length - 1; depth >= 0; depth--) body += stack[depth].close;
  return body;
}

/** Usuwa przecinek przed nawiasem zamykającym, z pominięciem treści stringów. */
function stripTrailingCommas(json: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < json.length; i++) {
    const ch = json[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < json.length && /\s/.test(json[j])) j++;
      if (json[j] === '}' || json[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function parseOrUndefined<T>(candidate: string): T | undefined {
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return undefined;
  }
}

/** Parsuje obiekt albo tablicę JSON z odpowiedzi modelu; `undefined`, gdy się nie da. */
export function tryParseJSON<T>(raw: string): T | undefined {
  const rawText = typeof raw === 'string' ? raw : String(raw ?? '');
  const cleaned = rawText
    .replace(/```json\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();

  for (const { close, start } of orderedBracketStarts(cleaned)) {
    const end = cleaned.lastIndexOf(close);
    if (end > start) {
      const exact = parseOrUndefined<T>(stripTrailingCommas(cleaned.slice(start, end + 1)));
      if (exact !== undefined) return exact;
    }
    const repaired = repairTruncatedJSON(cleaned.slice(start));
    if (repaired !== undefined) {
      const fixed = parseOrUndefined<T>(stripTrailingCommas(repaired));
      if (fixed !== undefined) return fixed;
    }
  }

  // Log nieudanego parsowania (pierwsze 400 znaków).
  console.warn(
    `[LLM] nie udało się sparsować JSON (także po naprawie obcięcia). Początek odpowiedzi: ${rawText.slice(0, 400)}`
  );
  return undefined;
}

/** Odpowiedź zapętlona: ten sam znak powtórzony kilkadziesiąt razy z rzędu. Traktujemy to jako błąd formatu. */
export function degenerateOutput(raw: string): boolean {
  return /(\S)\1{39,}/.test(raw ?? '');
}

const JSON_RETRY_NUDGE = `

═══ UWAGA: POPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON ═══
Zwróć WYŁĄCZNIE poprawny JSON zgodny ze schematem powyżej. Bez tekstu przed ani po,
bez markdown, bez \`\`\`, bez komentarzy, bez przecinka po ostatnim elemencie.`;

/** Przyczyna nieudanego wywołania — do komunikatu w raporcie. */
export type LLMFailure = 'timeout' | 'format' | 'error';

export class LLMJsonError extends Error {
  readonly kind: LLMFailure;
  constructor(kind: LLMFailure, message: string) {
    super(message);
    this.kind = kind;
    this.name = 'LLMJsonError';
  }
}

/** Czy warto ponowić: przekroczony czas i błędy serwera tak, odmowa uwierzytelnienia nie. */
function worthRetrying(err: unknown): boolean {
  const status = asErrorLike(err).status;
  return status === 504 || status === 502 || status === 503 || status === 500 || status === 429;
}

/** Wywołanie modelu z odpowiedzią JSON. */
export async function callLLMJson<T>(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  model: string,
  fallback: T,
  options: LLMCallOptions = {}
): Promise<T> {
  let transportError: unknown = null;
  let looped = false;
  try {
    const raw1 = await callLLM(systemPrompt, userContent, temperature, maxTokens, model, options);
    looped = degenerateOutput(raw1);
    const parsed1 = looped ? undefined : tryParseJSON<T>(raw1);
    if (parsed1 !== undefined) return parsed1;
    console.warn(
      `[LLM] ${model}: ${looped ? 'odpowiedź zapętlona (powtarzany znak)' : 'niepoprawny JSON'}, retry z korektą`
    );
  } catch (err: unknown) {
    const e = asErrorLike(err);
    if (!worthRetrying(err)) {
      console.error(`[LLM] ${model}: awaria bez szans na ponowienie:`, e.message ?? err);
      throw new LLMJsonError(e.status === 504 ? 'timeout' : 'error', String(e.message ?? err));
    }
    transportError = err;
    console.warn(`[LLM] ${model}: ${e.status === 504 ? 'przekroczony czas' : 'błąd usługi'}, ponawiam`);
  }

  try {
    const raw2 = await callLLM(
      transportError ? systemPrompt : systemPrompt + JSON_RETRY_NUDGE,
      userContent,
      // Zapętlenie przy temperaturze 0 — ponawiamy z wyższą.
      looped ? Math.min(temperature + 0.3, 1) : Math.max(temperature - 0.15, 0),
      maxTokens,
      model,
      // Po przekroczeniu czasu ponowienie dostaje 1,5× dłuższy limit.
      transportError ? { ...options, timeoutMs: Math.round(resolveTimeoutMs(options) * 1.5) } : options
    );
    const parsed2 = degenerateOutput(raw2) ? undefined : tryParseJSON<T>(raw2);
    if (parsed2 !== undefined) return parsed2;
    console.warn(`[LLM] ${model}: JSON nadal niepoprawny po retry — używam fallbacku`);
    if (transportError) throw new LLMJsonError('format', 'odpowiedź po ponowieniu nie była poprawnym JSON');
    return fallback;
  } catch (err: unknown) {
    if (err instanceof LLMJsonError) throw err;
    const e = asErrorLike(err);
    console.error(`[LLM] ${model}: awaria także przy ponowieniu:`, e.message ?? err);
    throw new LLMJsonError(e.status === 504 ? 'timeout' : 'error', String(e.message ?? err));
  }
}
