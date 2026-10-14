/** Drugie spojrzenie na pytanie prokuratora — w sprawach, których reguła na słowach nie rozstrzygnie.
 *
 *  - Forma na „ty" w trybie rozkazującym („odnieś się do dowodu"). Form rozkaźnika nie da się wyliczyć
 *    bez fałszywych trafień, więc kod wskazuje tylko KANDYDATA — kształt rozkaźnika przed „się/sobie/mi/nam"
 *    (`imperativeCandidates`) — a rozstrzyga lżejszy model.
 *  - To samo pytanie innymi słowami do osoby, która już na nie odpowiedziała („czy widział Pan kogoś po
 *    20:30" trzy razy, za każdym razem inaczej sformułowane). Porównanie słów tego nie widzi. Kandydatem
 *    jest wcześniejsze pytanie do tej osoby, które ma z nowym wspólną godzinę albo co najmniej dwa wspólne
 *    rdzenie treści (bez imion i nazwisk osób sprawy) i na które padła odpowiedź; rozstrzyga lżejszy model,
 *    widząc pytania RAZEM z odpowiedziami.
 *
 *  Bez kandydata nie ma wywołania — zwykła tura nic nie kosztuje. Awaria odczytu zostawia pytanie. */

import type { Message } from '../types';
import { callLLMJson, MODEL_FAST } from './llmClient';
import { imperativeCandidates } from '../lib/politeness';
import { allClockTimes } from '../lib/polishClock';
import { contentTokens } from '../lib/textLabels';

export interface PriorExchange {
  question: string;
  answer: string;
}

export interface QuestionCheckInput {
  question: string;
  /** Fragmenty o kształcie trybu rozkazującego — kandydaci na formę na „ty". */
  informalHits: string[];
  /** Wcześniejsze pytania do tej osoby (z jej odpowiedziami), podobne do nowego. */
  previous: PriorExchange[];
}

export interface QuestionCheckResult {
  informal: boolean | null;
  /** Indeks pytania z `previous`, które nowe pytanie powtarza — albo `null`. */
  repeatOf: number | null;
}

export type QuestionReader = (input: QuestionCheckInput) => Promise<QuestionCheckResult>;

/** Najwięcej wcześniejszych wymian pokazywanych modelowi. */
const PRIOR_LIMIT = 6;
const CLIP = 320;

function clip(text: string): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > CLIP ? `${t.slice(0, CLIP)}…` : t;
}

/** Zwroty grzecznościowe — są w każdym pytaniu, więc o podobieństwie nie świadczą. */
const ADDRESS = 'Panie Pani Pana Panu Panią Panem Państwo Proszę';

/** Wcześniejsze pytania do tej osoby, na które odpowiedziała, i które mają z nowym pytaniem wspólną godzinę
 *  albo co najmniej dwa wspólne rdzenie treści. Imiona i nazwiska osób sprawy (`ignore`) się nie liczą —
 *  inaczej każde pytanie wymieniające ofiarę byłoby „podobne" do każdego innego. */
export function repeatCandidates(question: string, messages: Message[], targetId: string, ignore: string[] = []): PriorExchange[] {
  const skip = new Set([...ignore, ADDRESS].flatMap((t) => [...contentTokens(t, 5)]));
  const tokens = (t: string) => new Set([...contentTokens(t, 5)].filter((x) => !skip.has(x)));
  const asked = tokens(question);
  const askedTimes = new Set(allClockTimes(question));
  const out: PriorExchange[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.sender !== 'prosecutor' || m.suspectId !== targetId || m.isAdmonition) continue;
    let answer: Message | undefined;
    for (const x of messages.slice(i + 1)) {
      if (x.sender === 'prosecutor' && x.suspectId === targetId) break;
      if (x.sender === 'suspect' && x.suspectId === targetId) {
        answer = x;
        break;
      }
    }
    if (!answer) continue;
    const before = tokens(m.text);
    let shared = 0;
    for (const t of asked) if (before.has(t)) shared++;
    const sameTime = allClockTimes(m.text).some((t) => askedTimes.has(t));
    if (shared >= 2 || sameTime) out.push({ question: m.text, answer: answer.text });
  }
  return out.slice(-PRIOR_LIMIT);
}

export const readQuestion: QuestionReader = async ({ question, informalHits, previous }) => {
  const system = 'Oceniasz pytanie prokuratora w polskim procesie karnym. Odpowiadasz WYŁĄCZNIE surowym JSON.';
  const parts: string[] = [];
  if (informalHits.length > 0) {
    parts.push(`Pytanie A: czy NOWE pytanie zwraca się do świadka na „ty" — trybem rozkazującym drugiej osoby bez „proszę"
(sprawdź fragmenty: ${informalHits.map((h) => `„${h}"`).join(', ')})? Forma grzecznościowa („proszę się odnieść",
„niech Pan wyjaśni", „czy Pan pamięta") to NIE jest „ty". "informal": true albo false.`);
  }
  if (previous.length > 0) {
    parts.push(`Wcześniejsze pytania do tej osoby i jej odpowiedzi:
${previous.map((p, i) => `${i + 1}. Pytanie: "${clip(p.question)}"\n   Odpowiedź: "${clip(p.answer)}"`).join('\n')}
Pytanie B: czy NOWE pytanie prosi o informację, którą ta osoba JUŻ podała w odpowiedzi na któreś z powyższych pytań
(to samo pytanie innymi słowami)? Pytanie o NOWY szczegół, z nowym dowodem albo o nową sprzeczność NIE jest
powtórzeniem. "repeat": numer powtórzonego pytania albo 0.`);
  }
  const shape = `{${[informalHits.length > 0 ? '"informal": true|false' : '', previous.length > 0 ? '"repeat": 0' : '']
    .filter(Boolean)
    .join(', ')}}`;
  const user = `NOWE pytanie: "${question}"\n\n${parts.join('\n\n')}\n${shape}`;
  try {
    const parsed = await callLLMJson<{ informal?: unknown; repeat?: unknown }>(system, user, 0, 40, MODEL_FAST, {});
    const n = typeof parsed?.repeat === 'number' ? parsed.repeat : parseInt(String(parsed?.repeat ?? '0'), 10);
    return {
      informal: typeof parsed?.informal === 'boolean' ? parsed.informal : null,
      repeatOf: Number.isInteger(n) && n >= 1 && n <= previous.length ? n - 1 : null,
    };
  } catch (e) {
    console.warn('[QuestionCheck] odczyt nieudany — pytanie zostaje:', e);
    return { informal: null, repeatOf: null };
  }
};

export type SecondLook = { informal: string[] } | { repeat: string } | null;

/** Wynik drugiego spojrzenia: forma na „ty" (z fragmentami), powtórzone pytanie (jego treść) albo `null`. */
export async function secondLook(
  question: string,
  opts: { messages: Message[]; targetId: string; names: string[]; checkRepeat: boolean },
  reader: QuestionReader = readQuestion
): Promise<SecondLook> {
  const informalHits = imperativeCandidates(question);
  const previous = opts.checkRepeat ? repeatCandidates(question, opts.messages, opts.targetId, opts.names) : [];
  if (informalHits.length === 0 && previous.length === 0) return null;
  const r = await reader({ question, informalHits, previous });
  if (r.informal === true) return { informal: informalHits };
  if (r.repeatOf !== null && previous[r.repeatOf]) return { repeat: previous[r.repeatOf].question };
  return null;
}
