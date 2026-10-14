import { CaseData, CharacterBrief, CrossWitnessContradiction, FactSpec, FocusKind, Message } from '../types';
import { confrontableEvidence } from '../lib/caseAccess';
import { contradictionLabel } from '../lib/contradictionLabel';
import type { EngineLie } from '../lib/findings';
import { sessionFindings } from './sessionFacts';
import { hasRelationshipContext } from './caseContext';

/** Na czym ma się skupić pytanie pogłębiające.
 *
 *  Ranking idzie po tym, co NIEWYJAŚNIONE, a nie po tym, co niedopowiedziane: osoba, której centralne
 *  kłamstwo nie zostało jeszcze ruszone, ma dostać pytanie o nie, a nie o nazwę restauracji czy numer
 *  domu. Sama „ogólnikowość" ostatniej odpowiedzi nie wystarcza do wyboru tematu. */
export type FollowUpFocus =
  | { kind: 'cross_witness'; ref: string; contradiction: CrossWitnessContradiction }
  | { kind: 'evidence'; ref: string; evidence: CaseData['keyEvidence'][number] }
  | { kind: 'motive'; ref: string }
  | { kind: 'missing_fact'; ref: string; fact: FactSpec }
  | { kind: 'evasive'; ref: string; question: string; answer: string }
  /** `quote` — słowa przyznania, gdy wątek odtworzono z ustaleń tej odpowiedzi. */
  | { kind: 'admission_gap'; ref: string; quote?: string }
  /** Sprzeczność w odpowiedzi `ref`: z dowodem (`evidence`) albo z inną wersją tej osoby (`basis`). */
  | { kind: 'contradiction'; ref: string; claim: string; evidence?: CaseData['keyEvidence'][number]; basis?: string }
  | { kind: 'vague_detail'; ref: string };

export interface FollowUpInput {
  target: CharacterBrief;
  messages: Message[];
  caseData: CaseData;
  crossWitness?: CrossWitnessContradiction[];
  unknownFacts?: FactSpec[];
  /** Czy nieprzedstawiony dowód może być tematem. `false` w pytaniach szczegółowych: dowody
   *  i tak przedstawi faza konfrontacji, a gdyby wygrywały tu ranking, osoba z dowodami nigdy
   *  nie dostałaby pytania o relację z ofiarą i motyw. */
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

/** Sprzeczność odsłonięta przez KONKRETNĄ odpowiedź — ustalenie silnika faktów, a nie
 *  porównanie tekstu odpowiedzi z opisem dowodu. Zero wywołań modelu.
 *
 *  Pierwszeństwo ma dowód okazany w pytaniu, na które padła odpowiedź; potem inny dowód z akt;
 *  na końcu zmiana albo niespójność własnej wersji tej osoby (bez dowodu). */
export function contradictionInAnswer(
  messages: Message[],
  caseData: CaseData,
  answer: Message,
  lies: EngineLie[] = sessionFindings().lies
): { claim: string; evidence?: CaseData['keyEvidence'][number]; basis?: string } | null {
  const idx = messages.findIndex((m) => m.id === answer.id);
  if (idx < 0) return null;
  let citedId: string | undefined;
  for (let i = idx - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.sender === 'prosecutor' && !m.isAdmonition) {
      citedId = m.suspectId === answer.suspectId ? m.citedEvidenceId : undefined;
      break;
    }
  }
  const own = lies.filter(
    (l) => l.kind === 'evidence' && l.suspectId === answer.suspectId && l.messageId === answer.id && !!l.evidenceId
  );
  const lie = own.find((l) => l.evidenceId === citedId) ?? own[0];
  const evidence = lie ? (caseData.keyEvidence ?? []).find((e) => e.id === lie.evidenceId) : undefined;
  if (lie && evidence) return { claim: lie.statement, evidence };
  const versions = lies.find(
    (l) =>
      l.kind !== 'evidence' &&
      l.suspectId === answer.suspectId &&
      (l.messageId === answer.id || l.basisMessageId === answer.id || (l.messageIds ?? []).includes(answer.id))
  );
  return versions ? { claim: versions.statement, basis: versions.basis } : null;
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

  // 6. Fallback: heurystyka ogólnikowości. Zawsze dostępna, nigdy nie jest priorytetem —
  //    sama prowadzi do pytań o adres zamiast o sedno sprawy.
  return { kind: 'vague_detail', ref: `${target.id}-vague` };
}

/** Odtwarza pełny temat z trackera (`focusKind` + `focusRef`), który wybrała maszyna stanów.
 *
 *  Po co: w fazie doprecyzowania wątek wskazuje maszyna stanów, a pytanie formułuje prokurator.
 *  Prokurator wybierający temat sam od nowa mógłby podjąć INNY wątek niż wskazany — a wtedy
 *  wskazany zostałby otwarty i wracał w kolejnej turze. Zwraca `null`, gdy wątku nie da się
 *  odtworzyć (np. sprzeczność zniknęła z ponownej analizy) — wołający wybiera wtedy sam. */
export function resolveFocus(
  kind: FocusKind,
  ref: string,
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = [],
  messages: Message[] = [],
  lies: EngineLie[] = sessionFindings().lies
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
    case 'contradiction': {
      const answer = messages.find((m) => m.id === ref && m.sender === 'suspect');
      const found = answer ? contradictionInAnswer(messages, caseData, answer, lies) : null;
      return found ? { kind, ref, ...found } : null;
    }
    case 'admission_gap': {
      const admission = sessionFindings().admissions.find((a) => a.messageId === ref);
      return admission ? { kind, ref, quote: admission.quote } : { kind, ref };
    }
    case 'motive':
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
Sporna kwestia: ${contradictionLabel(c, caseData)}.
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
    case 'contradiction': {
      const e = focus.evidence;
      if (!e) {
        return `═══ DWIE WERSJE TEJ SAMEJ OSOBY ═══
Świadek powiedział: "${focus.claim}"
W innej odpowiedzi powiedział: "${focus.basis ?? ''}"
Te wersje się wykluczają. Zadaj JEDNO pytanie, które każe świadkowi wyjaśnić WPROST, która wersja jest
prawdziwa i skąd rozbieżność — zacytuj obie jego wypowiedzi. NIE zarzucaj kłamstwa i NIE sugeruj odpowiedzi.`;
      }
      return `═══ SPRZECZNOŚĆ W OSTATNIEJ ODPOWIEDZI ═══
Świadek powiedział przed chwilą: "${focus.claim}"
Okazany dowód: "${e.label}"${e.time ? ` (godz. ${e.time})` : ''} — ${e.description}
Tych dwóch rzeczy nie da się pogodzić. Zadaj JEDNO pytanie, które każe świadkowi wyjaśnić WPROST
tę rozbieżność: zacytuj jego własne słowa i treść dowodu, poproś o wyjaśnienie. NIE zarzucaj
kłamstwa i NIE sugeruj odpowiedzi — pytaj o to, jak świadek to wyjaśnia.`;
    }
    case 'admission_gap':
      if (focus.quote) {
        return `═══ PRZYZNANIE W OSTATNIEJ ODPOWIEDZI ═══
Świadek powiedział przed chwilą: "${focus.quote}"
Zadaj JEDNO pytanie o PRZEBIEG: kiedy dokładnie i jak do tego doszło, co działo się bezpośrednio przedtem
i potem. Zacytuj jego słowa. Nie sugeruj odpowiedzi i nie dopisuj niczego, czego nie powiedział.`;
      }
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
