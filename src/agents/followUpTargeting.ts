import { CaseData, CharacterBrief, CrossWitnessContradiction, FactSpec, FocusKind, Message } from '../types';
import { confrontableEvidence } from '../lib/caseAccess';
import { hasRelationshipContext } from './caseContext';

/** Na czym ma się skupić pytanie pogłębiające.
 *
 *  Powód istnienia tego modułu: temat pytania wybierała dotąd wyłącznie heurystyka
 *  „ogólnikowości" (Typ A / Typ B) na OSTATNIEJ odpowiedzi świadka, z jawną instrukcją, że
 *  dopytanie o dokładny adres jest priorytetem nad wszystkim innym. Skutek był taki, że osoba,
 *  której centralne kłamstwo nigdy nie zostało ruszone, dostawała pytania o nazwę restauracji
 *  i numer domu. Ranking musi iść po tym, co NIEWYJAŚNIONE, a nie po tym, co niedopowiedziane. */
export type FollowUpFocus =
  | { kind: 'cross_witness'; ref: string; contradiction: CrossWitnessContradiction }
  | { kind: 'evidence'; ref: string; evidence: CaseData['keyEvidence'][number] }
  | { kind: 'motive'; ref: string }
  | { kind: 'missing_fact'; ref: string; fact: FactSpec }
  | { kind: 'evasive'; ref: string; question: string; answer: string }
  | { kind: 'admission_gap'; ref: string }
  | { kind: 'vague_detail'; ref: string };

export interface FollowUpInput {
  target: CharacterBrief;
  messages: Message[];
  caseData: CaseData;
  crossWitness?: CrossWitnessContradiction[];
  unknownFacts?: FactSpec[];
  /** Czy nieprzedstawiony dowód może być tematem. `false` w pytaniach szczegółowych: dowody
   *  i tak przedstawi faza konfrontacji, a gdy wygrywały tu ranking, osoba z dowodami NIGDY
   *  nie dostawała pytania o relację z ofiarą i motyw — bo dowód zawsze był wyżej. */
  includeEvidence?: boolean;
}

/** Wątki już podjęte przy tym świadku — czytane z deterministycznego trackera na wiadomości,
 *  nigdy przez dopasowywanie tekstu pytania. */
function raisedRefs(messages: Message[], targetId: string, kind: FollowUpFocus['kind']): Set<string> {
  const refs = new Set<string>();
  for (const m of messages) {
    if (m.sender !== 'prosecutor' || m.isAdmonition) continue;
    if (m.suspectId !== targetId) continue;
    if (m.focusKind === kind && m.focusRef) refs.add(m.focusRef);
  }
  return refs;
}

function involves(c: CrossWitnessContradiction, suspectId: string): boolean {
  return c.statementA.suspectId === suspectId || c.statementB.suspectId === suspectId;
}

/** Pytanie prokuratora, na które padła dana odpowiedź świadka. */
function precedingQuestion(messages: Message[], answer: Message): string {
  const idx = messages.findIndex((m) => m.id === answer.id);
  for (let i = idx - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition && m.suspectId === answer.suspectId) return m.text;
  }
  return '';
}

function evasiveFocus(messages: Message[], answer: Message): FollowUpFocus {
  return { kind: 'evasive', ref: answer.id, question: precedingQuestion(messages, answer), answer: answer.text };
}

/** Wybiera temat kolejnego pytania. Deterministyczne, działa również dla sprawy BEZ żadnych
 *  danych skryptowych — wtedy po prostu schodzi niżej w priorytetach aż do fallbacku. */
export function pickFollowUpFocus(input: FollowUpInput): FollowUpFocus | null {
  const { target, messages, caseData } = input;
  const crossWitness = input.crossWitness ?? [];
  const unknownFacts = input.unknownFacts ?? [];

  const raisedCross = raisedRefs(messages, target.id, 'cross_witness');
  const mine = crossWitness.filter((c) => involves(c, target.id) && !raisedCross.has(c.id));

  // 1. Sprzeczność krzyżowa wysokiej wagi — najmocniejszy sygnał, że wersja się nie spina.
  const high = mine.find((c) => c.severity === 'high');
  if (high) return { kind: 'cross_witness', ref: high.id, contradiction: high };

  // 2. Dowód wskazujący na tę osobę, którego jeszcze jej nie przedstawiono.
  const cited = new Set(
    messages.filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId).map((m) => m.citedEvidenceId!)
  );
  const pending =
    input.includeEvidence === false
      ? undefined
      : confrontableEvidence(caseData).find(
          (e) =>
            !cited.has(e.id) &&
            (e.suspectIds.includes(target.id) || e.confrontation?.targetSuspectId === target.id)
        );
  if (pending) return { kind: 'evidence', ref: pending.id, evidence: pending };

  // 2b. Odpowiedź wymijająca tej osoby, której jeszcze nie dociśnięto — żądanie konkretu.
  const pressed = raisedRefs(messages, target.id, 'evasive');
  const evasiveAnswer = [...messages]
    .reverse()
    .find((m) => m.sender === 'suspect' && m.suspectId === target.id && m.isEvasive && !pressed.has(m.id));
  if (evasiveAnswer) return evasiveFocus(messages, evasiveAnswer);

  // 3. Motyw — raz na osobę i tylko wtedy, gdy z danych sprawy w ogóle wynika jakaś relacja.
  //    Bez tego warunku prokurator zmyślałby relację, której autor nigdy nie opisał.
  const motiveRaised = raisedRefs(messages, target.id, 'motive').size > 0;
  if (!motiveRaised && hasRelationshipContext(caseData, target)) {
    return { kind: 'motive', ref: target.id };
  }

  // 4. Fakt, którego FactJudge nie uznał za ustalony (dotyczy tylko spraw ze skryptem).
  const raisedFacts = raisedRefs(messages, target.id, 'missing_fact');
  const missing = unknownFacts.find((f) => !raisedFacts.has(f.key));
  if (missing) return { kind: 'missing_fact', ref: missing.key, fact: missing };

  // 5. Sprzeczność krzyżowa niższej wagi.
  const lower = mine[0];
  if (lower) return { kind: 'cross_witness', ref: lower.id, contradiction: lower };

  // 6. Fallback: dotychczasowa heurystyka ogólnikowości. Zawsze dostępna, nigdy nie jest
  //    priorytetem — to ona produkowała pytania o adres zamiast o sedno sprawy.
  return { kind: 'vague_detail', ref: `${target.id}-vague` };
}

/** Odtwarza pełny temat z trackera (`focusKind` + `focusRef`), który wybrała maszyna stanów.
 *
 *  Po co: w fazie doprecyzowania wątek wskazuje maszyna stanów, a pytanie formułuje prokurator.
 *  Gdy prokurator wybierał temat sam od nowa, potrafił podjąć INNY wątek niż wskazany — wtedy
 *  wskazany zostawał otwarty i wracał w kolejnej turze. Zwraca `null`, gdy wątku nie da się
 *  odtworzyć (np. sprzeczność zniknęła z ponownej analizy) — wołający wybiera wtedy sam. */
export function resolveFocus(
  kind: FocusKind,
  ref: string,
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  messages: Message[] = []
): FollowUpFocus | null {
  switch (kind) {
    case 'evasive': {
      const answer = messages.find((m) => m.id === ref && m.sender === 'suspect');
      return answer ? evasiveFocus(messages, answer) : null;
    }
    case 'evidence': {
      const evidence = (caseData.keyEvidence ?? []).find((e) => e.id === ref);
      return evidence ? { kind, ref, evidence } : null;
    }
    case 'cross_witness': {
      const contradiction = crossWitness.find((c) => c.id === ref);
      return contradiction ? { kind, ref, contradiction } : null;
    }
    case 'motive':
    case 'admission_gap':
    case 'vague_detail':
      return { kind, ref };
    default:
      // missing_fact wymaga pełnej specyfikacji faktu, której tracker nie przenosi.
      return null;
  }
}

/** Wiodąca instrukcja dla LLM zależna od wybranego wątku. Reszta promptu (adresowanie,
 *  kontekst sprawy, rejestr) zostaje wspólna — zmienia się wyłącznie CEL pytania. */
export function focusInstruction(focus: FollowUpFocus, caseData: CaseData, target: CharacterBrief): string {
  switch (focus.kind) {
    case 'cross_witness': {
      const c = focus.contradiction;
      const other = c.statementA.suspectId === target.id ? c.statementB : c.statementA;
      const otherName = caseData.suspects.find((s) => s.id === other.suspectId)?.fullName ?? other.suspectId;
      return `═══ NIEWYJAŚNIONA ROZBIEŻNOŚĆ ═══
Temat: ${c.topic}${c.subject ? ` (dotyczy: ${c.subject})` : ''}.
Inny świadek, ${otherName}, zeznał: "${other.text}".
Ten świadek twierdzi co innego. Zadaj JEDNO pytanie, które każe mu odnieść się WPROST do tej
rozbieżności — cytuj, co powiedział tamten świadek. NIE sugeruj, kto kłamie.`;
    }
    case 'evidence': {
      const e = focus.evidence;
      return `═══ NIEPRZEDSTAWIONY DOWÓD ═══
W aktach jest dowód, którego ten świadek jeszcze nie komentował: "${e.label}"${e.time ? ` (godz. ${e.time})` : ''} — ${e.description}
Zadaj JEDNO pytanie, które konfrontuje go z tym dowodem i pozwala mu go wyjaśnić.`;
    }
    case 'motive':
      return `═══ RELACJA Z OFIARĄ ═══
Rola świadka: ${target.role}. Rola ofiary: ${caseData.victim.role}.${target.publicProfile ? ` Co o nim wiadomo: ${target.publicProfile}` : ''}
Jeśli z powyższego wynika JAKAKOLWIEK relacja (zawodowa, rodzinna, finansowa, sąsiedzka) — zadaj JEDNO
pytanie o TĘ relację: na czym polegała, co świadek na zdarzeniu zyskuje lub traci, kiedy ostatni raz
kontaktował się z ofiarą i w jakiej sprawie.
NIE zakładaj winy ani motywu — PYTAJ o relację i o interes. Jeśli z danych nie wynika żadna relacja,
nie wymyślaj jej: zapytaj o coś, czego świadek nie doprecyzował.`;
    case 'missing_fact':
      return `═══ NIEUSTALONY FAKT ═══
Nie ustalono jeszcze: ${focus.fact.label}.
Zadaj JEDNO pytanie, które to ustala. Podpowiedź do sformułowania: ${focus.fact.questionFragment}`;
    case 'evasive':
      return `═══ ODPOWIEDŹ WYMIJAJĄCA ═══
Na pytanie: "${focus.question}"
świadek odpowiedział: "${focus.answer}"
Ta odpowiedź nie zawiera żadnego konkretu — nazwiska, godziny, miejsca, kwoty ani treści rozmowy.
Zadaj JEDNO pytanie, które wprost żąda tego konkretu (z kim dokładnie, o której godzinie, jakimi słowami,
jaką kwotę). Uprzejmie, ale stanowczo. NIE sugeruj, że świadek kłamie — pytaj o fakty.`;
    case 'admission_gap':
      return `═══ PRZYZNANIE NIEPEŁNE ═══
Ten świadek przyznał się już do elementu pobocznego (np. zabranie rzeczy, upozorowanie włamania,
zacieranie śladów), ale NIE opisał samego zdarzenia.
Zadaj JEDNO pytanie o PRZEBIEG: co dokładnie wydarzyło się w chwili zdarzenia i co je poprzedziło.
Nie sugeruj odpowiedzi, nie przypisuj mu sprawstwa — pytaj o przebieg i o to, jak do tego doszło.`;
    case 'vague_detail':
    default:
      return `═══ NIEDOPOWIEDZIANY SZCZEGÓŁ ═══
Wybierz z ostatniej wypowiedzi element, który NAJBARDZIEJ utrudnia zweryfikowanie wersji świadka:
  1. element, którego NIKT I NIC nie może potwierdzić (był sam, brak paragonu, brak świadka),
  2. element umieszczający świadka blisko miejsca lub czasu zdarzenia,
  3. element, w którym świadek sam się zawahał albo uogólnił.
O dokładny adres pytaj TYLKO wtedy, gdy jest jednym z powyższych — nie jako cel sam w sobie.`;
  }
}
