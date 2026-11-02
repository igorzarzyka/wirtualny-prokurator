
import { callLLMJson, MODEL_REASONING } from './llmClient';

export interface AdmissionReadingInput {
  /** Zdanie z przyznaniem (przy `intent` puste — czytana jest cała odpowiedź). */
  sentence: string;
  /** Zdania przed nim — do rozwiązania zaimków. */
  context?: string;
  /** Pytanie, na które odpowiadał. */
  question: string;
  speakerName: string;
  victimName: string;
  /** Czego dotyczy przyznanie. */
  claim: string;
  scope: 'act' | 'element' | 'intent' | 'kind';
  /** Cytat uznany przez Parser za opis stanu sprawcy przy ataku (tylko `act`). */
  mannerQuote?: string;
  /** Cała odpowiedź (przy `intent`). */
  answer?: string;
}

export interface AdmissionReading {
  /** `true` — przyznanie, `false` — nie, `null` — brak odczytu. */
  admits: boolean | null;
  /** Czy `mannerQuote` opisuje chwilę ataku (`null` — nie pytano albo brak odczytu). */
  mannerAtAct?: boolean | null;
  /** Fragment o braku zamiaru albo `null`. */
  noIntent?: string | null;
  /** Rodzaj czynności: ukrycie, zabranie albo inny (`null` — brak odczytu). */
  kind?: ElementKind | null;
}

export type ElementKind = 'hide' | 'take' | 'other';
const ELEMENT_KINDS: readonly ElementKind[] = ['hide', 'take', 'other'];

/** Wynik odczytu: przyznanie i ewentualnie ocena cytatu o okolicznościach. */
export type AdmissionReader = (input: AdmissionReadingInput) => Promise<boolean | null | AdmissionReading>;

/** Ujednolica wynik (starsze czytniki zwracają `boolean`). */
export function asReading(value: boolean | null | AdmissionReading): AdmissionReading {
  if (value === null) return { admits: null };
  if (value === true || value === false) return { admits: value };
  return value;
}

/** Odpowiedź przycięta do pytania o zamiar. */
const ANSWER_LIMIT = 1800;

const SYSTEM = `Czytasz fragment protokołu przesłuchania i odpowiadasz na pytania. Odpowiadasz WYŁĄCZNIE surowym JSON.`;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().toLowerCase() !== 'null' ? value.trim() : null;
}

async function ask<T>(user: string, maxTokens: number): Promise<T | null> {
  try {
    return await callLLMJson<T>(SYSTEM, user, 0, maxTokens, MODEL_REASONING, {} as T);
  } catch (e) {
    console.warn('[AdmissionCheck] drugie odczytanie nieudane — zostaje odczytanie Parsera:', e);
    return null;
  }
}

const NO_INTENT = (victimName: string) =>
  `że NIE chciał śmierci osoby: ${victimName} ani zrobienia jej krzywdy — albo że w chwili ataku chciał czegoś INNEGO niż jej
skrzywdzenie (np. tylko ją przestraszyć albo zatrzymać). Same emocje (złość, strach, panika) to nie jest zamiar;
to, czego nie chciał PO zdarzeniu (np. żeby ktoś się dowiedział), też nie.`;

export const readsAsOwnAct: AdmissionReader = async ({ sentence, context, question, speakerName, victimName, claim, scope, mannerQuote, answer }) => {
  const fullAnswer = answer ? answer.slice(0, ANSWER_LIMIT) : '';

  if (scope === 'intent') {
    const parsed = await ask<{ noIntent?: unknown }>(
      `Pytanie prokuratora: "${question}"
Odpowiedź przesłuchiwanego (${speakerName}): "${fullAnswer}"

Czy w tej odpowiedzi przesłuchiwany mówi, ${NO_INTENT(victimName)}
Jeśli tak — przepisz DOSŁOWNIE ten fragment (jedno zdanie albo jego część). Jeśli nie — null.
{"noIntent": "fragment"} albo {"noIntent": null}`,
      120
    );
    return { admits: null, noIntent: text(parsed?.noIntent) };
  }

  if (scope === 'kind') {
    const parsed = await ask<{ kind?: unknown }>(
      `Pytanie prokuratora: "${question}"
${context ? `Wcześniej w tej samej odpowiedzi: "${context}"\n` : ''}Zdanie przesłuchiwanego (${speakerName}): "${sentence}"

Czym jest czynność „${claim}" opisana w tym zdaniu?
"hide" — przesłuchiwany CELOWO ukrył, zniszczył, usunął, wyrzucił albo przeniósł coś (ślad, ciało, przedmiot, nagranie,
wiadomości) albo coś upozorował, żeby zatrzeć ślady lub ukryć przebieg zdarzeń;
"take" — przesłuchiwany zabrał coś;
"other" — wszystko inne: uwolnienie się, pomoc albo ratowanie osoby, zwykła czynność, coś, co mu się przydarzyło
(wypadło, upadło), a także słowa — kłamstwo, zeznanie, milczenie, wymyślenie albo zmyślenie historii („to wymyśliłem").
{"kind": "hide"} albo {"kind": "take"} albo {"kind": "other"}`,
      20
    );
    const kind = typeof parsed?.kind === 'string' && ELEMENT_KINDS.includes(parsed.kind as ElementKind) ? (parsed.kind as ElementKind) : null;
    return { admits: null, kind };
  }

  if (scope === 'element') {
    const parsed = await ask<{ veto?: unknown }>(
      `Pytanie prokuratora: "${question}"
${context ? `Wcześniej w tej samej odpowiedzi: "${context}"\n` : ''}Zdanie przesłuchiwanego (${speakerName}): "${sentence}"
Zaimki („go", „jego", „mu", „on") odnoszą się do osób z kontekstu i z pytania.

Czy to zdanie ZAPRZECZA czynności „${claim}" (także pośrednio, np. „to nie znaczy, że…"), jest hipotezą albo pytaniem,
albo opisuje czynność wykonaną przez KOGOŚ INNEGO niż przesłuchiwany? "veto": true — tak; "veto": false — zdanie mówi,
że tę czynność wykonał przesłuchiwany.
{"veto": true} albo {"veto": false}`,
      20
    );
    return typeof parsed?.veto === 'boolean' ? !parsed.veto : null;
  }

  // scope === 'act'
  const mannerBlock = mannerQuote
    ? `
Pytanie 2: czy fragment „${mannerQuote}" mówi o STANIE lub ZAMIARZE przesłuchiwanego (emocje, brak zamiaru, plan) w chwili,
gdy użył siły wobec osoby: ${victimName}? "false", gdy opisuje coś innego — to, co robił przed albo po zdarzeniu (wysłanie
wiadomości, ucieczkę, zacieranie śladów) — albo gdy tylko opisuje sam ruch lub cios, bez stanu i zamiaru.`
    : '';
  // Przy ataku pytamy tylko o weto: zaprzeczenie, hipotezę albo cudzy czyn. Pytamy o samo użycie siły i sprawcę
  // — obrona czy brak zamiaru to okoliczności czynu, a nie zaprzeczenie.
  const parsed = await ask<{ veto?: unknown; mannerAtAct?: unknown }>(
    `Pytanie prokuratora: "${question}"
${context ? `Wcześniej w tej samej odpowiedzi: "${context}"\n` : ''}Zdanie przesłuchiwanego (${speakerName}): "${sentence}"
Zaimki („go", „jego", „mu", „on") odnoszą się do osób z kontekstu i z pytania.

Pytanie 1: czy to zdanie ZAPRZECZA, że przesłuchiwany SAM użył siły fizycznej wobec osoby: ${victimName} (także pośrednio,
np. „to nie znaczy, że…"), albo jest hipotezą, pytaniem lub opisem czynu KOGOŚ INNEGO? Nie oceniaj, czy to była obrona,
przypadek albo czy chciał skutku — o to nie pytamy. "veto": true — tak; "veto": false — zdanie mówi, że to on sam użył
wobec tej osoby siły.${mannerBlock}
${mannerBlock ? '{"veto": true|false, "mannerAtAct": true|false}' : '{"veto": true} albo {"veto": false}'}`,
    60
  );
  const admits = typeof parsed?.veto === 'boolean' ? !parsed.veto : null;
  if (!mannerBlock) return admits;
  return { admits, mannerAtAct: typeof parsed?.mannerAtAct === 'boolean' ? parsed.mannerAtAct : null };
};
