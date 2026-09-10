import { Message, CaseData, CrossWitnessContradiction, SuspectId } from '../types';
import { callLLMJson, MODEL_PROSECUTOR } from './llmClient';
import { buildCaseContextBlock } from './caseContext';
import { resolveSuspectRef } from '../lib/suspectIds';

/** Normalizacja do porównań treści: bez interpunkcji, bez wielkości liter, bez zwielokrotnionych
 *  spacji. Model cytuje z pamięci i potrafi zmienić przecinek albo wielkość litery — porównanie
 *  „znak w znak" odrzucałoby cytaty prawdziwe. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,;:!?„”"'()\[\]—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantWords(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter((w) => w.length >= 4);
}

function answersOf(messages: Message[], suspectId: string): string[] {
  return messages.filter((m) => m.sender === 'suspect' && m.suspectId === suspectId).map((m) => m.text);
}

/** Czy cytat naprawdę padł z ust TEGO świadka.
 *  Model potrafi „zacytować" zdanie, którego nikt nie powiedział, albo przypisać świadkowi
 *  słowa kogoś innego — a takie zmyślenie trafiało prosto do pytania prokuratora. Akceptujemy
 *  też cytat skrócony wielokropkiem, bo to normalny sposób skracania przez model: wtedy
 *  wymagamy, żeby większość znaczących słów znalazła się w JEDNEJ wypowiedzi tego świadka. */
export function quoteAppearsInTranscript(quote: string, messages: Message[], suspectId: string): boolean {
  const q = normalize(quote);
  if (q.length < 3) return false;
  const answers = answersOf(messages, suspectId).map(normalize);
  if (answers.some((a) => a.includes(q))) return true;

  const words = significantWords(quote);
  if (words.length === 0) return false;
  return answers.some((a) => {
    const hits = words.filter((w) => a.includes(w)).length;
    return hits / words.length >= 0.7;
  });
}

/** Czy przedmiot sporu pojawia się u OBU świadków.
 *  To jest strukturalny zabójca fałszywek typu „A o 22:00 w Krakowie, B o 22:00 w Gdańsku":
 *  jeśli nie da się wskazać jednej rzeczy, o której mówią obaj, to nie ma o co się spierać. */
export function subjectMentionedByBoth(
  subject: string,
  messages: Message[],
  idA: string,
  idB: string
): boolean {
  const s = normalize(subject);
  if (s.length < 3) return false;
  const words = significantWords(subject);
  const mentions = (id: string) => {
    const answers = answersOf(messages, id).map(normalize);
    if (answers.some((a) => a.includes(s))) return true;
    // Przedmiot bywa nazwany inaczej niż w zeznaniu („samochód Piotra" vs „auto Piotra") —
    // wystarczy jedno znaczące słowo wspólne, żeby uznać, że mowa o tym samym.
    return words.length > 0 && answers.some((a) => words.some((w) => a.includes(w)));
  };
  return mentions(idA) && mentions(idB);
}

/** Wypowiedzi w parach pytanie→odpowiedź, w kolejności tur.
 *  Wcześniej model dostawał płaski worek cytatów bez pytań i bez kolejności, więc jedyną
 *  wspólną osią, jaką potrafił znaleźć, bywała zbieżność godzin — stąd „sprzeczności" między
 *  osobami, które nigdy się nie spotkały. */
function buildDialogueBlocks(messages: Message[], caseData: CaseData): string {
  return caseData.suspects
    .map((s) => {
      const lines: string[] = [];
      let n = 0;
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        if (m.sender !== 'suspect' || m.suspectId !== s.id) continue;
        let question = '';
        for (let j = i - 1; j >= 0; j--) {
          const prev = messages[j];
          if (prev.sender === 'prosecutor' && prev.suspectId === s.id && !prev.isAdmonition) {
            question = prev.text;
            break;
          }
        }
        n += 1;
        lines.push(`  (${n}) Pytanie: "${question}"\n      Odpowiedź: "${m.text}"`);
      }
      const header = `Świadek ${s.id} — ${s.fullName} (${s.role}):`;
      return lines.length === 0 ? `${header}\n  brak wypowiedzi` : `${header}\n${lines.join('\n')}`;
    })
    .join('\n\n');
}

/** Identyfikuje fakty wzajemnie sprzeczne między wypowiedziami świadków. */
export async function analyzeCrossWitness(
  messages: Message[],
  caseData: CaseData
): Promise<CrossWitnessContradiction[]> {
  const ids = caseData.suspects.map((s) => s.id);
  const speakersWithStatements = ids.filter((id) => answersOf(messages, id).length > 0).length;
  if (speakersWithStatements < 2) return [];

  const idUnion = ids.join('|');

  const system = `Analizujesz zeznania świadków w sprawie karnej pod kątem WZAJEMNYCH SPRZECZNOŚCI.

${buildCaseContextBlock(caseData)}

═══ MATERIAŁ ═══
${buildDialogueBlocks(messages, caseData)}

═══ CO JEST SPRZECZNOŚCIĄ ═══
Sprzeczność istnieje TYLKO wtedy, gdy oba zeznania mówią o TYM SAMYM (to samo zdarzenie ALBO
ta sama osoba ALBO to samo miejsce ALBO ten sam przedmiot) i NIE MOGĄ być jednocześnie prawdziwe.

TEST — muszą przejść WSZYSTKIE trzy punkty:
  1. WSPÓLNY PRZEDMIOT — potrafisz nazwać JEDNĄ rzecz (osobę, miejsce, zdarzenie, przedmiot),
     o której mówią OBAJ świadkowie. Nie potrafisz jej nazwać → to NIE jest sprzeczność.
  2. WYKLUCZANIE — jedno twierdzenie czyni drugie niemożliwym
     (X tam był / X tam nie był; spotkanie o 21:00 / o 23:00; auto czerwone / niebieskie).
  3. CYTATY — obie wypowiedzi cytujesz DOSŁOWNIE z materiału powyżej.

TO NIE SĄ SPRZECZNOŚCI:
  • "A był o 22:00 w Krakowie, B o 22:00 w Gdańsku" → dwie różne osoby w dwóch różnych miejscach.
    Nic się nie wyklucza. NIE zgłaszaj.
  • A mówi o kolacji, B jej nie wspomina → brak wzmianki to nie zaprzeczenie.
  • A podaje szczegół, B mówi ogólnie → różny poziom szczegółowości.
  • A i B różnie oceniają czyjś nastrój → opinia, nie fakt.
  • Zbieżność godzin sama w sobie NIE jest sprzecznością.

SEVERITY (liczona po wspólnym przedmiocie, nie po godzinie):
  "high"   — gdzie była KONKRETNA OSOBA w oknie zdarzenia, albo KTO Z KIM się kontaktował
  "medium" — inne fakty weryfikowalne
  "low"    — szczegóły

Maksymalnie 5 sprzeczności. Jeśli żadna nie przechodzi testu → zwróć pustą listę [].

Odpowiadaj WYŁĄCZNIE surowym JSON:
[
  {
    "subject": "jedna nazwa: kogo lub czego dotyczy spór",
    "topic": "krótki opis tematu (max 50 znaków)",
    "statementA": { "suspectId": "${idUnion}", "text": "dosłowny cytat" },
    "statementB": { "suspectId": "${idUnion}", "text": "dosłowny cytat" },
    "severity": "high|medium|low",
    "reasoning": "dlaczego oba nie mogą być prawdziwe (max 120 znaków)"
  }
]`;

  try {
    const parsed = await callLLMJson<any[]>(
      system,
      'Zidentyfikuj sprzeczności krzyżowe.',
      0.2,
      900,
      MODEL_PROSECUTOR,
      []
    );
    if (!Array.isArray(parsed)) return [];

    const validSeverities = new Set(['high', 'medium', 'low']);
    const result: CrossWitnessContradiction[] = [];

    parsed.forEach((c: any, i: number) => {
      const reject = (reason: string) =>
        console.info('[CrossWitness] odrzucono zgłoszenie:', reason, c?.topic ?? c?.subject ?? '(bez tematu)');

      if (!c || typeof c !== 'object' || !c.statementA || !c.statementB) return reject('zły kształt');

      const a = resolveSuspectRef(c.statementA.suspectId, caseData.suspects).id;
      const b = resolveSuspectRef(c.statementB.suspectId, caseData.suspects).id;
      if (!a || !b) return reject('nierozpoznany świadek');
      if (a === b) return reject('ten sam świadek po obu stronach');
      if (!validSeverities.has(c.severity)) return reject('zła waga');

      const subject = String(c.subject ?? '').trim();
      if (subject.length < 3) return reject('brak przedmiotu sporu');

      // Filtry kodowe — prompt sam tego nie gwarantuje na modelu 70B.
      if (!subjectMentionedByBoth(subject, messages, a, b)) {
        return reject(`przedmiot "${subject}" nie występuje u obu świadków`);
      }
      const textA = String(c.statementA.text ?? '');
      const textB = String(c.statementB.text ?? '');
      if (!quoteAppearsInTranscript(textA, messages, a)) return reject('cytat A nie padł w zeznaniu');
      if (!quoteAppearsInTranscript(textB, messages, b)) return reject('cytat B nie padł w zeznaniu');

      result.push({
        id: `xwit-${Date.now()}-${i}`,
        subject: subject.slice(0, 60),
        topic: String(c.topic ?? subject).slice(0, 60),
        statementA: { suspectId: a as SuspectId, text: textA.slice(0, 150) },
        statementB: { suspectId: b as SuspectId, text: textB.slice(0, 150) },
        severity: c.severity,
        reasoning: String(c.reasoning ?? '').slice(0, 200),
      });
    });

    return result.slice(0, 5);
  } catch (e) {
    console.warn('[CrossWitnessAnalyzer] failed:', e);
    return [];
  }
}
