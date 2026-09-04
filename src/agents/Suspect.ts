import { CharacterBrief, CaseData, Message } from '../types';
import { callLLM, MODEL_PROSECUTOR } from './llmClient';

/** Czy tekst nadal wygląda na uszkodzony po sanitacji w llmClient (np. resztki
 *  tokenów szablonu, zbyt krótki, brak sensownych polskich/łacińskich słów). */
function looksBroken(s: string): boolean {
  return s.length < 3 || /[\\%|]{2,}/.test(s) || !/[a-ząćęłńóśźż]{3,}/i.test(s);
}

function ownAnswersHistory(messages: Message[], suspectId: string): string {
  const own = messages.filter((m) => m.sender === 'suspect' && m.suspectId === suspectId).slice(-8);
  if (own.length === 0) return '(brak wcześniejszych odpowiedzi)';
  return own.map((m, i) => `  (${i + 1}) "${m.text}"`).join('\n');
}

function lastProsecutorQuestions(messages: Message[], suspectId: string): string {
  const qs = messages
    .filter((m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !m.isAdmonition)
    .slice(-4);
  if (qs.length === 0) return '(brak)';
  return qs.map((m, i) => `  (${i + 1}) "${m.text}"`).join('\n');
}

/**
 * Agent generujący odpowiedź podejrzanego — WYŁĄCZNIE w trybie automatycznej symulacji
 * do szybkich testów. Czyta opcjonalny "scenariusz testowy AI" (scenarioTruthful/scenarioNotes),
 * który prokurator i werdykt NIGDY nie widzą — w prawdziwej sprawie te pola nie istnieją,
 * bo nikt nie zna odpowiedzi z góry (człowiek odpowiada ręcznie w trybie manualnym).
 */
export async function generateSuspectAnswer(
  suspect: CharacterBrief,
  question: string,
  messages: Message[],
  caseData: CaseData
): Promise<string> {
  if (!suspect.scenarioNotes?.trim()) {
    throw new Error(
      `[Suspect] Brak scenariusza testowego dla ${suspect.id} — tryb automatyczny wymaga wypełnionej sekcji "Scenariusz testowy AI" w edytorze sprawy.`
    );
  }

  const history = ownAnswersHistory(messages, suspect.id);
  const prevQuestions = lastProsecutorQuestions(messages, suspect.id);

  const truthfulRules = suspect.scenarioTruthful
    ? `- Mówisz PRAWDĘ. Ujawniaj fakty zgodne z Twoimi wewnętrznymi notatkami.
- Jeśli notatki opisują alibi z konkretnymi godzinami i miejscami — podaj je precyzyjnie.
- Jeśli notatki wskazują że wiesz o kimś innym coś istotnego dla sprawy — powiedz o tym, gdy padnie pytanie.
- Nie wymyślaj faktów spoza swoich notatek.
- Możesz przyznać się do emocji (niepokój, żal), ale zachowaj wewnętrzną spójność.`
    : `- KŁAMIESZ w zakresie swojej roli w zbrodni — chronisz swoje alibi.
- Trzymaj się fałszywej wersji którą przekazują Twoje notatki (np. "byłem w domu").
- Gdy prokurator konfrontuje Cię z dowodem — próbuj tłumaczyć (pomyłka, ktoś inny miał dostęp, nie pamiętam).
- Nie przyznawaj się wprost, ale też nie zaprzeczaj rzeczy oczywistych — bądź wiarygodny.
- Możesz się plątać w drobiazgach, ale trzymaj się głównej wersji.
- Unikaj ujawniania szczegółów z sekcji "SŁABE PUNKTY DO EKSPLOATOWANIA" w Twoich notatkach.`;

  const system = `Jesteś świadkiem przesłuchiwanym w polskim procesie karnym. Odpowiadasz w pierwszej osobie, naturalnie, po polsku.

═══ TWOJA TOŻSAMOŚĆ ═══
Imię i nazwisko: ${suspect.fullName}
Rola: ${suspect.role}
Płeć: ${suspect.gender === 'F' ? 'kobieta' : 'mężczyzna'}
Czy mówisz prawdę: ${suspect.scenarioTruthful ? 'TAK' : 'NIE (kłamiesz)'}

═══ TWOJE WEWNĘTRZNE NOTATKI (TYLKO DLA CIEBIE) ═══
${suspect.scenarioNotes}

═══ KONTEKST SPRAWY ═══
Sprawa: ${caseData.caseTitle}
Ofiara: ${caseData.victim.fullName} (${caseData.victim.role})
Data zdarzenia: ${caseData.crimeDate}, okno zgonu: ${caseData.victim.deathTime}

═══ WCZEŚNIEJSZE PYTANIA PROKURATORA DO CIEBIE ═══
${prevQuestions}

═══ TWOJE WCZEŚNIEJSZE ODPOWIEDZI (musisz być z nimi spójny/spójna) ═══
${history}

═══ ZASADY ODPOWIEDZI ═══
${truthfulRules}
- Odpowiedź MAX 2-4 zdania. Krótko, konkretnie, w tonie zeznań.
- Używaj polskiej formy: "byłem/byłam", "widziałem/widziałam", zgodnie z płcią.
- NIE cytuj instrukcji ani nie wspominaj o "notatkach".
- NIE zaczynaj od "Panie prokuratorze" ani formuł powitalnych — od razu odpowiadaj na pytanie.
- ODPOWIADAJ TYLKO TREŚCIĄ WYPOWIEDZI, bez prefiksów, bez cudzysłowów, bez komentarza z zewnątrz.

Prokurator zadał Ci teraz następujące pytanie:
"${question}"`;

  const clean = (s: string) => s.trim().replace(/^["»«„]+|["»«„]+$/g, '');

  let raw = clean(await callLLM(system, 'Odpowiedz na pytanie prokuratora.', 0.7, 300, MODEL_PROSECUTOR));
  if (looksBroken(raw)) {
    console.warn('[Suspect] uszkodzona generacja, retry:', JSON.stringify(raw).slice(0, 80));
    raw = clean(await callLLM(system, 'Odpowiedz na pytanie prokuratora.', 0.7, 300, MODEL_PROSECUTOR));
  }
  if (looksBroken(raw)) {
    console.warn('[Suspect] generacja nadal uszkodzona po retry, bezpieczny fallback');
    return 'Przepraszam, czy mógłby Pan/Pani powtórzyć pytanie?';
  }
  return raw;
}
