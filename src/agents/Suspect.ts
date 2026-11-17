import { CharacterBrief, CaseData, Message } from '../types';
import { callLLM, MODEL_PROSECUTOR } from './llmClient';
import { answerIntegrityIssue, type IntegrityIssue } from '../lib/answerIntegrity';

function integrityWarning(issue: IntegrityIssue, suspect: CharacterBrief, caseData: CaseData): string {
  if (issue.kind === 'informal') {
    return `\n\n═══ POPRZEDNIA ODPOWIEDŹ ZWRACAŁA SIĘ DO PROKURATORA NA „TY” (${issue.forms.join(', ')}) ═══
Do prokuratora mówisz wyłącznie per „Pan” (np. „czy mógłby Pan…”, „jak Pan wie…”), nigdy na „ty”.`;
  }
  if (issue.kind === 'repeat') {
    return `\n\n═══ POPRZEDNIA ODPOWIEDŹ POWTARZAŁA SŁOWO W SŁOWO TWOJĄ WCZEŚNIEJSZĄ ═══
Odpowiedz na to konkretne pytanie własnymi słowami i odnieś się do tego, o co pyta. Możesz podtrzymać swoją wersję,
ale nie kopiuj wcześniejszej odpowiedzi.`;
  }
  if (issue.kind === 'foreign_quote') {
    const other = caseData.suspects.find((s) => s.id === issue.speakerId)?.fullName ?? 'inna osoba';
    return `\n\n═══ POPRZEDNIA ODPOWIEDŹ POWTARZAŁA SŁOWA INNEJ OSOBY (${other}) ═══
To NIE są Twoje słowa. Odpowiadasz wyłącznie jako ${suspect.fullName}, z własnej wiedzy i własnymi słowami.
Jeśli pytanie przytacza cudze zeznanie — odnieś się do niego w trzeciej osobie („${other} twierdzi…"), nigdy go nie powtarzaj jako swojego.`;
  }
  const forms = suspect.gender === 'F' ? '„byłam", „widziałam", „zrobiłam"' : '„byłem", „widziałem", „zrobiłem"';
  return `\n\n═══ POPRZEDNIA ODPOWIEDŹ MIAŁA ZŁĄ FORMĘ GRAMATYCZNĄ (${issue.forms.join(', ')}) ═══
Jesteś ${suspect.gender === 'F' ? 'kobietą' : 'mężczyzną'}. Mów o sobie wyłącznie w formach: ${forms}.`;
}

/** Czy tekst nadal wygląda na uszkodzony (resztki szablonu, za krótki, brak sensownych słów). */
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

/** Odpowiedzi podejrzanego w trybie Auto (do testów). */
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
- Unikaj ujawniania szczegółów z sekcji "SŁABE PUNKTY DO EKSPLOATOWANIA" w Twoich notatkach.
- WYJĄTEK: jeśli Twoje notatki opisują, KIEDY i DO CZEGO się przyznajesz albo jaki powód podajesz pod naciskiem
  (np. po okazaniu konkretnego dowodu) — postępuj dokładnie według notatek. Ten opis ma pierwszeństwo przed
  regułą „nie przyznawaj się wprost".`;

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
- Do prokuratora zwracasz się per „Pan” (np. „czy mógłby Pan…”), nigdy na „ty”.
- Nie powtarzaj słowo w słowo wcześniejszych odpowiedzi — odpowiadaj na treść bieżącego pytania.
- ODPOWIADAJ TYLKO TREŚCIĄ WYPOWIEDZI, bez prefiksów, bez cudzysłowów, bez komentarza z zewnątrz.
- Pytanie może przytaczać słowa INNYCH osób — to NIE są Twoje słowa. Mówisz wyłącznie jako
  ${suspect.fullName}; o innych osobach mówisz w trzeciej osobie i nigdy nie powtarzasz ich zdań jako swoich.

Prokurator zadał Ci teraz następujące pytanie:
"${question}"`;

  const clean = (s: string) => s.trim().replace(/^["»«„]+|["»«„]+$/g, '');
  const ask = (prompt: string) => callLLM(prompt, 'Odpowiedz na pytanie prokuratora.', 0.7, 300, MODEL_PROSECUTOR);

  let raw = clean(await ask(system));
  // Jedno ponowienie przy uszkodzonym tekście albo odpowiedzi, która nie jest głosem tego świadka.
  const issue = looksBroken(raw) ? null : answerIntegrityIssue(raw, suspect, messages, question);
  if (looksBroken(raw) || issue) {
    console.warn(
      '[Suspect] odpowiedź odrzucona, retry:',
      issue?.kind ?? 'uszkodzona',
      JSON.stringify(raw).slice(0, 80)
    );
    raw = clean(await ask(issue ? system + integrityWarning(issue, suspect, caseData) : system));
  }
  if (looksBroken(raw)) {
    console.warn('[Suspect] generacja nadal uszkodzona po retry, bezpieczny fallback');
    return suspect.gender === 'F'
      ? 'Przepraszam, nie zrozumiałam pytania — czy może je Pan powtórzyć?'
      : 'Przepraszam, nie zrozumiałem pytania — czy może je Pan powtórzyć?';
  }
  // Cudzego cytatu nie wpuszczamy do protokołu także po ponowieniu.
  const stillForeign = answerIntegrityIssue(raw, suspect, messages, question);
  if (stillForeign?.kind === 'foreign_quote') {
    console.warn('[Suspect] ponowiona odpowiedź nadal powtarza cudze słowa — bezpieczny fallback');
    // Pierwsze pytanie do świadka to zawsze pouczenie.
    const firstAnswer = !messages.some((m) => m.sender === 'suspect' && m.suspectId === suspect.id);
    if (firstAnswer) return 'Rozumiem pouczenie.';
    return `Nie potrafię się do tego odnieść — mogę mówić tylko o tym, co ${suspect.gender === 'F' ? 'sama' : 'sam'} wiem.`;
  }
  return raw;
}
