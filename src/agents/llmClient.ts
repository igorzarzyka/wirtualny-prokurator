// Klucze API i wybór dostawcy żyją WYŁĄCZNIE po stronie serwera (server/app.py) —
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
export const LLM_TIMEOUT_MS = 45_000;

/** Górna granica czasu, jaką wolno zadeklarować pojedynczemu wywołaniu — serwer przycina do tej
 *  samej wartości (server/app.py, MAX_TIMEOUT_SEC). */
export const LLM_MAX_TIMEOUT_MS = 150_000;

export interface LLMCallOptions {
  /** Czas na odpowiedź. Domyślnie LLM_TIMEOUT_MS. Werdykt (duży prompt, długi JSON) potrzebuje
   *  więcej — po przekroczeniu limitu cała analiza przepada i raport liczy się bez niej. */
  timeoutMs?: number;
}

/** Czas dla wywołania: domyślny, gdy nie podano, i nigdy powyżej granicy serwera. */
export function resolveTimeoutMs(options: LLMCallOptions = {}): number {
  const t = options.timeoutMs;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return LLM_TIMEOUT_MS;
  return Math.min(t, LLM_MAX_TIMEOUT_MS);
}

/** `tier` to abstrakcyjny poziom modelu ('reasoning'/'fast', patrz MODEL_REASONING/MODEL_FAST)
 *  — dostawcę, klucz i konkretny model dobiera serwer w server/app.py. */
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
        // Serwer musi czekać na dostawcę co najmniej tyle co przeglądarka na serwer — inaczej
        // jego własny limit ucina odpowiedź, na którą klient jeszcze by poczekał.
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
          `Serwer nie odpowiedział w ciągu ${timeoutMs / 1000}s. Spróbuj ponownie.`
        );
        // 504, nie 429 — inaczej wpadłby w pętlę retry rate-limitu poniżej zamiast rzucić od razu.
        timeoutErr.status = 504;
        timeoutErr.error = { message: timeoutErr.message };
        timeoutErr.headers = {};
        console.error(`[LLM] (${tier}) timeout po ${timeoutMs}ms`);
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

const BRACKET_PAIRS = [
  { open: '{', close: '}' },
  { open: '[', close: ']' },
] as const;

/** Pary nawiasów obecne w tekście, w kolejności wystąpienia OTWIERAJĄCEGO znaku.
 *  Kolejność ma znaczenie: dla `[{"a":1}]` sztywne "najpierw klamra" wzięłoby wycinek
 *  od pierwszego '{' do ostatniego '}' i zwróciło pojedynczy obiekt zamiast tablicy —
 *  cicha utrata pozostałych elementów. Wartość najwyższego poziomu to ta, której
 *  nawias otwiera się pierwszy. */
function orderedBracketStarts(cleaned: string) {
  return BRACKET_PAIRS.map((pair) => ({ ...pair, start: cleaned.indexOf(pair.open) }))
    .filter((pair) => pair.start !== -1)
    .sort((a, b) => a.start - b.start);
}

/** Kompletny literał JSON. Ogon typu "tru", "-" czy "1.2e" to token urwany w połowie —
 *  zostawiony w tekście przewraca całą naprawę, więc taki człon wycinamy. */
const COMPLETE_LITERAL = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)$/;

/** Ostatni „goły” token przyklejony do końca tekstu (bez znaków strukturalnych). */
const TRAILING_TOKEN = /[^\s,:{}[\]"]+$/;

/** Otwarty kontener podczas skanowania. */
interface JsonFrame {
  close: string;
  isObject: boolean;
  /** Indeks, do którego trzeba przyciąć, aby wyrzucić BIEŻĄCY człon razem z poprzedzającym
   *  go przecinkiem: pozycja tego przecinka albo pierwszy znak po nawiasie otwierającym. */
  memberCut: number;
  /** Czy w bieżącym członie padł już ':' — czyli czy urwany tekst to klucz, czy wartość. */
  sawColon: boolean;
}

function firstBracketIndex(text: string): number {
  const starts = BRACKET_PAIRS.map((pair) => text.indexOf(pair.open)).filter((i) => i !== -1);
  return starts.length === 0 ? -1 : Math.min(...starts);
}

/** Domyka JSON urwany w pół zdania limitem tokenów (na 70B przy dużym schemacie werdyktu
 *  to norma, nie wyjątek). Bez tego `tryParseJSON` zwróciłby undefined, wołający wziąłby fallback
 *  z `accusedId: null` i AWARIA TECHNICZNA udawałaby rozważny werdykt „sprawa nierozstrzygnięta”.
 *
 *  Jedno przejście od pierwszego '{' lub '[' ze stosem nawiasów, świadome literałów
 *  napisowych i escape'ów — '{' wewnątrz stringa NIE odkłada się na stos, inaczej treść
 *  uzasadnienia zawierająca nawias rozjeżdżałaby całą strukturę. Na końcu wejścia: domknięcie
 *  urwanego stringa (zachowując tyle treści, ile dojechało), wycięcie wiszącego `"klucz":`
 *  lub przecinka, potem domknięcia ze stosu w odwrotnej kolejności.
 *
 *  Dla wejścia KOMPLETNEGO zwraca zbalansowany wycinek (przycięty do miejsca, w którym
 *  wartość najwyższego poziomu się domyka) — dzięki temu proza doklejona przez model po JSON
 *  nie psuje parsowania. undefined tylko wtedy, gdy nie ma czego naprawiać (brak nawiasu). */
export function repairTruncatedJSON(cleaned: string): string | undefined {
  const text = typeof cleaned === 'string' ? cleaned : '';
  const start = firstBracketIndex(text);
  if (start === -1) return undefined;

  const stack: JsonFrame[] = [];
  let inString = false;
  let escaped = false;
  let hexLeft = 0;
  // Ostatnia pozycja, na której treść stringa jest KOMPLETNA — nigdy w środku "\" ani "\uXXXX".
  // Doklejenie cudzysłowu po połówce escape'u dałoby tekst, którego JSON.parse nie przyjmie.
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
      // Nawias nie do pary — od tego miejsca model pisze już coś innego niż nasz JSON.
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
      // Urwany KLUCZ: wartości nie ma i nie wolno jej zmyślać — leci cały człon.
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
      // Klucz bez ':', wiszące `"klucz":` i urwany literał ("tru") znaczą to samo:
      // człon jest niedokończony i musi zniknąć razem z poprzedzającym przecinkiem.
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

/** Usuwa przecinek wiszący przed nawiasem zamykającym (stały błąd Llamy). Świadomy stringów:
 *  naiwne `/,\s*([}\]])/g` trafiłoby też w ", ]" WEWNĄTRZ tekstu uzasadnienia i po cichu
 *  zepsuło treść werdyktu. */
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

/** Parsuje obiekt LUB tablicę JSON z odpowiedzi LLM; undefined gdy się nie da.
 *  Zdejmuje markdown, naprawia trailing commas i — jako ostatnią deskę ratunku — domyka
 *  odpowiedź uciętą limitem tokenów (patrz repairTruncatedJSON).
 *
 *  Kolejność prób dla każdej pary nawiasów: dokładny wycinek (nic nie zgadujemy) → wycinek
 *  naprawiony → druga para nawiasów. Wyeksportowane, bo to najbardziej awaryjny fragment
 *  całego klienta i musi być testowany bez sieci. */
export function tryParseJSON<T>(raw: string): T | undefined {
  const rawText = typeof raw === 'string' ? raw : String(raw ?? '');
  const cleaned = rawText.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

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

  // Bez tego logu porażka parsowania byłaby niewidoczna: wołający dostaje fallback i idzie dalej,
  // jakby model faktycznie tak odpowiedział. 400 znaków wystarcza, by rozpoznać kształt awarii.
  console.warn(
    `[LLM] nie udało się sparsować JSON (także po naprawie obcięcia). Początek odpowiedzi: ${rawText.slice(0, 400)}`
  );
  return undefined;
}

/** Odpowiedź zapętlona: ten sam znak (poza odstępem) powtórzony kilkadziesiąt razy z rzędu („!!!!!!…").
 *  Model potrafi tak zapełnić cały limit odpowiedzi, a naprawa urwanego JSON-a zrobiłaby z tego „poprawny"
 *  obiekt bez treści — np. rejestr akt bez ani jednego faktu. Taka odpowiedź to awaria formatu. */
export function degenerateOutput(raw: string): boolean {
  return /(\S)\1{39,}/.test(raw ?? '');
}

const JSON_RETRY_NUDGE = `

═══ UWAGA: POPRZEDNIA ODPOWIEDŹ NIE BYŁA POPRAWNYM JSON ═══
Zwróć WYŁĄCZNIE poprawny JSON zgodny ze schematem powyżej. Bez tekstu przed ani po,
bez markdown, bez \`\`\`, bez komentarzy, bez przecinka po ostatnim elemencie.`;

/** Dlaczego wywołanie JSON się nie udało — potrzebne wołającemu, żeby raport mógł nazwać
 *  przyczynę zamiast pisać ogólnikowe „przyczyny techniczne". */
export type LLMFailure = 'timeout' | 'format' | 'error';

export class LLMJsonError extends Error {
  readonly kind: LLMFailure;
  constructor(kind: LLMFailure, message: string) {
    super(message);
    this.kind = kind;
    this.name = 'LLMJsonError';
  }
}

/** Czy błąd transportu rokuje powodzenie przy ponowieniu: przekroczony czas i błędy serwera
 *  dostawcy są przejściowe, odmowa uwierzytelnienia nie. */
function worthRetrying(err: any): boolean {
  const status = err?.status;
  return status === 504 || status === 502 || status === 503 || status === 500 || status === 429;
}

/** Wywołuje LLM oczekując JSON.
 *
 *  KAŻDY rodzaj awarii ma jedno ponowienie: format — z korektą i niższą temperaturą, transport —
 *  z dłuższym limitem czasu. Przekroczony czas albo chwilowy błąd dostawcy nie może od razu spychać
 *  wołającego na siatkę bezpieczeństwa — prompt werdyktu jest największy w całej sesji niezależnie
 *  od tego, jak prosty jest materiał. Po drugiej porażce wołający dostaje wyjątek z nazwą przyczyny. */
export async function callLLMJson<T>(
  systemPrompt: string,
  userContent: string,
  temperature: number,
  maxTokens: number,
  model: string,
  fallback: T,
  options: LLMCallOptions = {}
): Promise<T> {
  let transportError: any = null;
  let looped = false;
  try {
    const raw1 = await callLLM(systemPrompt, userContent, temperature, maxTokens, model, options);
    looped = degenerateOutput(raw1);
    const parsed1 = looped ? undefined : tryParseJSON<T>(raw1);
    if (parsed1 !== undefined) return parsed1;
    console.warn(`[LLM] ${model}: ${looped ? 'odpowiedź zapętlona (powtarzany znak)' : 'niepoprawny JSON'}, retry z korektą`);
  } catch (err: any) {
    if (!worthRetrying(err)) {
      console.error(`[LLM] ${model}: awaria bez szans na ponowienie:`, err?.message ?? err);
      throw new LLMJsonError(err?.status === 504 ? 'timeout' : 'error', String(err?.message ?? err));
    }
    transportError = err;
    console.warn(`[LLM] ${model}: ${err?.status === 504 ? 'przekroczony czas' : 'błąd usługi'}, ponawiam`);
  }

  try {
    const raw2 = await callLLM(
      transportError ? systemPrompt : systemPrompt + JSON_RETRY_NUDGE,
      userContent,
      // Zapętlenie przy temperaturze 0 powtarza się przy tej samej temperaturze — ponowienie idzie wyżej.
      looped ? Math.min(temperature + 0.3, 1) : Math.max(temperature - 0.15, 0),
      maxTokens,
      model,
      // Ponowienie po przekroczeniu czasu dostaje PÓŁTORA raza dłuższy limit: pierwsza próba
      // bywa wolniejsza przez zimny start dostawcy, a druga zwykle mieści się w czasie.
      transportError ? { ...options, timeoutMs: Math.round(resolveTimeoutMs(options) * 1.5) } : options
    );
    const parsed2 = degenerateOutput(raw2) ? undefined : tryParseJSON<T>(raw2);
    if (parsed2 !== undefined) return parsed2;
    console.warn(`[LLM] ${model}: JSON nadal niepoprawny po retry — używam fallbacku`);
    if (transportError) throw new LLMJsonError('format', 'odpowiedź po ponowieniu nie była poprawnym JSON');
    return fallback;
  } catch (err: any) {
    if (err instanceof LLMJsonError) throw err;
    console.error(`[LLM] ${model}: awaria także przy ponowieniu:`, err?.message ?? err);
    throw new LLMJsonError(err?.status === 504 ? 'timeout' : 'error', String(err?.message ?? err));
  }
}
