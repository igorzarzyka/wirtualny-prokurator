/** Ocena KAŻDEJ przesłuchiwanej osoby osobno — materiał, który ją dotyczy, i wynikające
 *  z niego stanowisko prokuratora (czysta logika, bez Reacta/DOM).
 *
 *  Trzy pułapki, przez które raport wcześniej kłamał — i które ten moduł zamyka na poziomie
 *  reguły ogólnej, ważnej dla dowolnej sprawy autorskiej:
 *
 *  1. Status karty podejrzanego był funkcją JEDNEGO globalnego `verdictReasoning.accusedId`.
 *     Gdy wyszedł `null` (poprawny, uczciwy wynik!), wszystkie karty drukowały identyczne
 *     „Sprawa nierozstrzygnięta" — mimo że o jednej osobie ustalono trzy sprzeczności,
 *     a drugiej w ogóle nie zdążono przesłuchać. Tutaj przy braku wskazania sprawcy każda
 *     osoba dostaje stanowisko wyprowadzone z WŁASNEGO materiału.
 *  2. Dowody dowiązywano do osoby przez `e.confrontation?.targetSuspectId` — pole, którego
 *     edytor spraw NIGDY nie tworzy. W każdej sprawie z formularza ta lista była trwale pusta.
 *     Złączenie idzie teraz od faktu (kto realnie dostał ten dowód w transkrypcie), a dopiero
 *     potem po deklaracjach sprawy.
 *  3. Potwierdzone alibi jest węzłem `contradiction` (bo przeczy innej wersji) i jednocześnie
 *     `exculpatory`. Naiwne liczenie sprzeczności obciążało człowieka dowodem, który go
 *     oczyszcza — dlatego polaryzacja `exculpatory` jest z licznika wykluczona. */

import type {
  CaseData,
  CharacterBrief,
  CrossWitnessContradiction,
  Message,
  TestimonyNode,
  VerdictReasoning,
} from '../types';
import { countAnswersFrom, countProsecutorQuestionsTo } from '../agents/pipeline';
import { countLabel } from './plural';
import { genitiveOf } from './polishNames';
import { sameQuote } from './textLabels';

/** Stanowisko wobec pojedynczej osoby. `not_interrogated` nie występuje w werdykcie modelu —
 *  to stan wyprowadzany z transkryptu, bo „brak wyjaśnień" to co innego niż „brak dowodów". */
export type Standing = 'accused' | 'cleared' | 'unresolved' | 'not_interrogated';

export interface SuspectAssessment {
  suspectId: string;
  standing: Standing;
  summary: string;
  questionsAsked: number;
  answersGiven: number;
  confrontedEvidence: Array<{ id: string; label: string }>;
  unconfrontedEvidence: Array<{ id: string; label: string }>;
  contradictionCount: number;
  liesAgainst: VerdictReasoning['detectedLies'];
  confirmedFacts: VerdictReasoning['crossWitnessSupport'];
  crossWitnessConflicts: CrossWitnessContradiction[];
  /** Kłamstwa istotne dla zarzutu (czyn, alibi, obecność) — podzbiór `liesAgainst`. */
  chargeLies: number;
  /** Odpowiedzi wymijające na pytania o konkret — słaby sygnał, pokazywany osobno. */
  evasiveAnswers: number;
  /** Dosłowne cytaty przyznań (werdykt + węzły przyznania z grafu), przyznanie do czynu pierwsze. */
  admissions: string[];
  /** Czy wśród przyznań jest przyznanie do SAMEGO czynu (a nie tylko do elementu pobocznego). */
  actAdmitted: boolean;
  /** Fakty oczyszczające tę osobę (potwierdzone alibi, dowód na jej korzyść). */
  exculpatory: Array<{ id: string; label: string }>;
}

/** Węzły oczyszczające osobę: polaryzacja `exculpatory`, przypisane po tym, KTO był konfrontowany
 *  (`outcomeBy`), a gdy tego brak — po tym, kogo fakt dotyczy. Wcześniej ocena karty w ogóle ich
 *  nie widziała, więc osoba z potwierdzonym alibi i bez niezależnego świadka wychodziła jako
 *  „brak niezależnego potwierdzenia" — choć potwierdzał ją dowód. */
export function exculpatoryFor(nodes: TestimonyNode[], suspectId: string): TestimonyNode[] {
  return (nodes ?? []).filter(
    (n) =>
      n.polarity === 'exculpatory' &&
      !n.admission &&
      // Dowód, który obalił twierdzenie tej osoby, nie może jednocześnie figurować na jej karcie jako
      // oczyszczający — nawet gdy w trakcie przesłuchania model ocenił go na jej korzyść.
      !(n.refutesClaimOf ?? []).includes(suspectId) &&
      (n.outcomeBy && n.outcomeBy.length > 0 ? n.outcomeBy : n.suspects ?? []).includes(suspectId)
  );
}

/** Przyznania osoby: z werdyktu i z węzłów przyznania, które TA osoba wypowiedziała. Ta sama
 *  wypowiedź w wersji uciętej i pełnej liczy się raz; przyznanie do czynu stoi pierwsze. */
function admissionsFor(
  suspectId: string,
  nodes: TestimonyNode[],
  reasoning: VerdictReasoning | null
): { quotes: string[]; actAdmitted: boolean } {
  const found: Array<{ quote: string; act: boolean }> = [];
  const push = (quote: string | undefined, act: boolean) => {
    const q = (quote ?? '').trim();
    if (!q) return;
    const i = found.findIndex((x) => sameQuote(x.quote, q));
    if (i >= 0) {
      if (q.length > found[i].quote.length) found[i].quote = q;
      found[i].act = found[i].act || act;
      return;
    }
    found.push({ quote: q, act });
  };
  for (const a of reasoning?.admissions ?? []) if (a.suspectId === suspectId) push(a.statement, a.scope !== 'element');
  for (const n of nodes ?? []) if (n.admission && (n.saidBy ?? []).includes(suspectId)) push(n.quote, n.admissionScope !== 'element');
  found.sort((a, b) => Number(b.act) - Number(a.act));
  return { quotes: found.map((x) => x.quote), actAdmitted: found.some((x) => x.act) };
}

/** Węzły realnie obciążające: sporne i nie oczyszczające. Jedno źródło dla nagłówka raportu,
 *  kart osób i protokołu — wcześniej nagłówek liczył węzły, a karta węzły PLUS flagi wiadomości,
 *  więc ta sama sprzeczność liczyła się na karcie dwa razy i karta pokazywała więcej niż cała sprawa. */
export function incriminatingContradictions(nodes: TestimonyNode[]): TestimonyNode[] {
  return (nodes ?? []).filter((n) => n.status === 'contradiction' && n.polarity !== 'exculpatory');
}

/** Sprzeczności przypisane osobie: po tym, KTO wszedł w sprzeczność (`outcomeBy`), a dopiero gdy
 *  tej informacji brak — po tym, kogo fakt dotyczy. Podzbiór `incriminatingContradictions`,
 *  więc licznik osoby nigdy nie przekroczy licznika sprawy. */
export function contradictionsFor(nodes: TestimonyNode[], suspectId: string): TestimonyNode[] {
  return incriminatingContradictions(nodes).filter((n) =>
    (n.outcomeBy && n.outcomeBy.length > 0 ? n.outcomeBy : n.suspects ?? []).includes(suspectId)
  );
}

export interface AssessSuspectsInput {
  caseData: CaseData;
  messages: Message[];
  nodes: TestimonyNode[];
  crossWitness: CrossWitnessContradiction[];
  reasoning: VerdictReasoning | null;
}

type Evidence = CaseData['keyEvidence'][number];

/** Stanowiska, jakie model może zadeklarować w `perSuspect`. Wartość spoza tej listy
 *  (Llama potrafi oddać „guilty", „nierozstrzygnięte" albo puste pole) traktujemy jak brak
 *  wpisu i schodzimy do wyprowadzenia z danych — zamiast wpisywać na kartę śmieć. */
const MODEL_STANDINGS = new Set<string>(['accused', 'cleared', 'unresolved']);

/** Kto realnie dostał dany dowód w przesłuchaniu: podejrzany z PIERWSZEGO pytania prokuratora,
 *  które ten dowód cytuje. To jedyna prawda naocznie potwierdzona przez transkrypt —
 *  deklaracje sprawy mówią tylko o zamiarze. */
function runtimeEvidenceTargets(messages: Message[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of messages ?? []) {
    if (m.sender !== 'prosecutor' || !m.citedEvidenceId || !m.suspectId) continue;
    if (!out.has(m.citedEvidenceId)) out.set(m.citedEvidenceId, m.suspectId);
  }
  return out;
}

/** Złączenie dowód → osoba, w ścisłej kolejności priorytetów. Zwraca źródło dowiązania
 *  (albo `null`, gdy dowód tej osoby nie dotyczy), żeby priorytet był widoczny w kodzie,
 *  a nie tylko w komentarzu.
 *
 *  Kluczowe: gdy dowód ma cel RUNTIME'owy, rozstrzyga on wyłącznie — dowód przedstawiony
 *  S2 nie może jednocześnie wisieć na karcie S1 tylko dlatego, że sprawa wymienia obie
 *  osoby w `suspectIds`. Dopiero brak faktu otwiera drogę deklaracjom. */
function joinSource(
  e: Evidence,
  suspectId: string,
  runtimeTarget: string | undefined
): 'runtime' | 'declared' | 'scripted' | null {
  if (runtimeTarget !== undefined) return runtimeTarget === suspectId ? 'runtime' : null;
  if ((e.suspectIds ?? []).includes(suspectId)) return 'declared';
  if (e.confrontation?.targetSuspectId === suspectId) return 'scripted';
  return null;
}

/** Czyje jest kłamstwo, którego model nie podpisał (`suspectId` bywa pominięte lub
 *  zhalucynowane jako id spoza sprawy). Ta sama kaskada co przy dowodach — a przy dowodzie
 *  wskazującym kilka osób NIE zgadujemy: nieprzypisane kłamstwo nie trafia na żadną kartę,
 *  bo przypisanie go niewłaściwej osobie jest gorsze niż brak przypisania. */
function lieOwner(
  lie: VerdictReasoning['detectedLies'][number],
  known: Set<string>,
  runtimeTargets: Map<string, string>,
  byId: Map<string, Evidence>
): string | null {
  if (lie.suspectId && known.has(lie.suspectId)) return lie.suspectId;
  const runtime = runtimeTargets.get(lie.evidenceId);
  if (runtime && known.has(runtime)) return runtime;
  const e = byId.get(lie.evidenceId);
  if (!e) return null;
  const declared = e.suspectIds ?? [];
  if (declared.length === 1 && known.has(declared[0])) return declared[0];
  const scripted = e.confrontation?.targetSuspectId;
  if (scripted && known.has(scripted)) return scripted;
  return null;
}

/** Jak nazwać przyznanie w prozie raportu — JEDNO źródło dla wszystkich zdań.
 *
 *  Powód istnienia: sekcja „Przyznanie się" poprawnie tagowała cytat jako [ELEMENT CZYNU], ale
 *  „Wnioski wobec przesłuchiwanych" o tym samym cytacie pisały „przyznał się do czynu" — jeden
 *  dokument mówił dwie różne rzeczy o tym samym zdaniu. `admissionsFor` sortuje czyn przed
 *  elementem, więc `actAdmitted` opisuje dokładnie ten cytat, który trafia do raportu. */
export function admissionScopePhrase(actAdmitted: boolean): string {
  return actAdmitted ? 'do czynu' : 'do elementu czynu';
}

/** Człony opisujące materiał obciążający — bez imiesłowów, bo te musiałyby zgadzać się
 *  liczbą z policzonym rzeczownikiem („5 kłamstw wykazanych", ale „1 kłamstwo wykazane").
 *  Frazy przyimkowe są odporne na każdą z trzech polskich form. */
function incriminatingParts(a: SuspectAssessment): string[] {
  const parts: string[] = [];
  if (a.admissions.length > 0) parts.push(`przyznanie się ${admissionScopePhrase(a.actAdmitted)}`);
  if (a.contradictionCount > 0) {
    parts.push(`${countLabel(a.contradictionCount, 'sprzeczność', 'sprzeczności', 'sprzeczności')} w wyjaśnieniach`);
  }
  if (a.liesAgainst.length > 0) {
    parts.push(`${countLabel(a.liesAgainst.length, 'kłamstwo', 'kłamstwa', 'kłamstw')} w konfrontacji z dowodami`);
  }
  if (a.crossWitnessConflicts.length > 0) {
    parts.push(`${countLabel(a.crossWitnessConflicts.length, 'rozbieżność', 'rozbieżności', 'rozbieżności')} z innymi świadkami`);
  }
  return parts;
}

/** Stanowisko wyprowadzone WYŁĄCZNIE z żywych danych — używane, gdy werdykt nie ocenił
 *  tej osoby z osobna (albo gdy werdyktu jeszcze nie ma). */
function deriveStanding(a: SuspectAssessment): { standing: Standing; summary: string } {
  if (a.answersGiven === 0) {
    const summary =
      a.questionsAsked === 0
        ? 'Nie zadano żadnego pytania — brak wyjaśnień w protokole.'
        : `Zadano ${countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')}, brak odpowiedzi w protokole.`;
    return { standing: 'not_interrogated', summary };
  }

  // Przyznanie się do czynu to najmocniejszy materiał w sprawie — nigdy „niejednoznaczny".
  if (a.actAdmitted) {
    return { standing: 'accused', summary: `Przyznanie się do czynu: „${a.admissions[0]}".` };
  }

  const parts = incriminatingParts(a);
  if (parts.length > 0) {
    return { standing: 'unresolved', summary: `Materiał niejednoznaczny: ${parts.join(', ')}.` };
  }

  if (a.confirmedFacts.length > 0 && a.contradictionCount === 0) {
    return {
      standing: 'cleared',
      summary: `Brak materiału obciążającego; potwierdzenie u innych świadków: ${countLabel(
        a.confirmedFacts.length,
        'fakt',
        'fakty',
        'faktów'
      )}.`,
    };
  }

  if (a.exculpatory.length > 0) {
    return {
      standing: 'cleared',
      summary: `Brak materiału obciążającego; materiał potwierdza wersję tej osoby: ${a.exculpatory.map((e) => e.label).join(', ')}.`,
    };
  }

  return { standing: 'unresolved', summary: 'Brak materiału obciążającego, brak niezależnego potwierdzenia.' };
}

/** Materiał osoby wyłącznie ją oczyszcza: jest potwierdzenie (dowód albo świadek), nie ma
 *  obciążających sprzeczności, kłamstw o czyn ani przyznania. Rozbieżność ze wskazanym sprawcą
 *  jej nie obciąża — sprawca kłamie o innych z definicji. */
function onlyExculpatory(a: SuspectAssessment, accusedId: string): boolean {
  if (a.exculpatory.length === 0 && a.confirmedFacts.length === 0) return false;
  if (a.contradictionCount > 0 || a.chargeLies > 0 || a.admissions.length > 0) return false;
  return a.crossWitnessConflicts.every(
    (c) => c.statementA?.suspectId === accusedId || c.statementB?.suspectId === accusedId
  );
}

/** Osoba z przyznaniem, której werdykt nie wskazał — nigdy „oczyszczona". Zakres przyznania musi
 *  paść wprost: „przyznanie się do elementu czynu, ale werdykt nie wskazał tej osoby" to zupełnie
 *  inna informacja niż to samo zdanie o przyznaniu do zabójstwa. */
function admissionNotChosen(a: SuspectAssessment): { standing: Standing; summary: string } {
  return {
    standing: 'unresolved',
    summary: `Zarejestrowano przyznanie się ${admissionScopePhrase(a.actAdmitted)} („${a.admissions[0]}"), ale werdykt nie wskazał tej osoby — przyznanie wymaga weryfikacji.`,
  };
}

/** Zdanie o osobie oczyszczonej wskazaniem kogoś innego — z NAZWISKAMI, bez zaimków.
 *  „materiał dotyczący tej osoby ją oczyszcza" nie mówiło, o kim mowa: o wskazanym sprawcy czy
 *  o osobie, której karta jest opisywana. */
function clearedByOtherSummary(a: SuspectAssessment, caseData: CaseData, reasoning: VerdictReasoning): string {
  const suspect = (caseData?.suspects ?? []).find((s) => s.id === a.suspectId);
  const name = suspect?.fullName?.trim() || a.suspectId;
  const about = (suspect ? genitiveOf(name, suspect.gender) : null) ?? name;
  return `Prokurator wskazał jako sprawcę: ${accusedDisplayName(caseData, reasoning)}. Materiał zebrany wobec ${about} nie daje podstaw do zarzutu.`;
}

function accusedDisplayName(caseData: CaseData, reasoning: VerdictReasoning): string {
  const fromCase = (caseData?.suspects ?? []).find((s) => s.id === reasoning.accusedId);
  return fromCase?.fullName?.trim() || reasoning.accusedName?.trim() || String(reasoning.accusedId);
}

/** Stanowisko wobec osoby — kolejność priorytetów jest tu całą treścią funkcji:
 *  1. własna ocena modelu dla TEJ osoby (`perSuspect`) — najbogatsza informacja, jaką mamy;
 *  2. wskazanie sprawcy;
 *  3. wskazanie KOGO INNEGO (wtedy ta osoba jest oczyszczona przez sam werdykt);
 *  4. wyprowadzenie z materiału. Punkt 4 jest tym, co ratuje raport przy `accusedId === null`. */
function resolveStanding(
  a: SuspectAssessment,
  caseData: CaseData,
  reasoning: VerdictReasoning | null
): { standing: Standing; summary: string } {
  const derived = deriveStanding(a);
  if (!reasoning) return derived;
  const otherAccused = !!reasoning.accusedId && reasoning.accusedId !== a.suspectId;

  const entry = (reasoning.perSuspect ?? []).find((p) => p?.suspectId === a.suspectId);
  if (entry && MODEL_STANDINGS.has(entry.standing)) {
    if (entry.standing === 'cleared' && a.admissions.length > 0) return admissionNotChosen(a);
    // Model zostawił „nierozstrzygnięte" osobie, której cały materiał ją oczyszcza, a sprawcą
    // wskazał kogoś innego — to sprzeczność wewnątrz werdyktu, nie ostrożność.
    if (entry.standing === 'unresolved' && otherAccused && onlyExculpatory(a, reasoning.accusedId as string)) {
      return { standing: 'cleared', summary: clearedByOtherSummary(a, caseData, reasoning) };
    }
    return { standing: entry.standing as Standing, summary: entry.summary?.trim() || derived.summary };
  }

  if (reasoning.accusedId && reasoning.accusedId === a.suspectId) {
    const charge = reasoning.charge?.trim();
    return {
      standing: 'accused',
      summary: charge
        ? `Prokurator wskazał tę osobę jako sprawcę — ${charge}.`
        : 'Prokurator wskazał tę osobę jako sprawcę.',
    };
  }

  if (otherAccused) {
    if (a.admissions.length > 0) return admissionNotChosen(a);
    return {
      standing: 'cleared',
      summary: `Prokurator wskazał inną osobę (${accusedDisplayName(caseData, reasoning)}); brak podstaw do zarzutu wobec tej osoby.`,
    };
  }

  // Werdykt jest i nikogo nie wskazał (np. przyznania kilku osób się wykluczają) — wyprowadzone
  // „oskarżenie" z samego przyznania byłoby sprzeczne z werdyktem.
  if (derived.standing === 'accused') return admissionNotChosen(a);
  return derived;
}

/** Ocena wszystkich przesłuchiwanych, w kolejności z `caseData.suspects`. */
export function assessSuspects(input: AssessSuspectsInput): SuspectAssessment[] {
  const { caseData, reasoning } = input;
  const messages = input.messages ?? [];
  const nodes = input.nodes ?? [];
  const crossWitness = input.crossWitness ?? [];
  const suspects: CharacterBrief[] = caseData?.suspects ?? [];
  const known = new Set<string>(suspects.map((s) => s.id));

  const evidence = caseData?.keyEvidence ?? [];
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const runtimeTargets = runtimeEvidenceTargets(messages);
  // Dowód sceny to kontekst, nie materiał konfrontacji — na kartę trafia TYLKO wtedy, gdy
  // prokurator faktycznie go komuś przedstawił (wtedy przemilczenie tego byłoby kłamstwem).
  const candidates = evidence.filter((e) => e.kind !== 'scene' || runtimeTargets.has(e.id));

  const lies = (reasoning?.detectedLies ?? []).map((lie) => ({
    lie,
    owner: lieOwner(lie, known, runtimeTargets, byId),
  }));

  return suspects.map((s) => {
    const confrontedEvidence: Array<{ id: string; label: string }> = [];
    const unconfrontedEvidence: Array<{ id: string; label: string }> = [];
    for (const e of candidates) {
      const source = joinSource(e, s.id, runtimeTargets.get(e.id));
      if (!source) continue;
      (source === 'runtime' ? confrontedEvidence : unconfrontedEvidence).push({ id: e.id, label: e.label });
    }

    const ownLies = lies.filter((l) => l.owner === s.id);

    const assessment: SuspectAssessment = {
      suspectId: s.id,
      standing: 'unresolved',
      summary: '',
      questionsAsked: countProsecutorQuestionsTo(messages, s.id),
      answersGiven: countAnswersFrom(messages, s.id),
      confrontedEvidence,
      unconfrontedEvidence,
      contradictionCount: contradictionsFor(nodes, s.id).length,
      liesAgainst: ownLies.map((l) => l.lie),
      chargeLies: ownLies.filter((l) => l.lie.relevance === 'charge').length,
      evasiveAnswers: messages.filter((m) => m.sender === 'suspect' && m.suspectId === s.id && m.isEvasive).length,
      ...(() => {
        const { quotes, actAdmitted } = admissionsFor(s.id, nodes, reasoning ?? null);
        return { admissions: quotes, actAdmitted };
      })(),
      exculpatory: exculpatoryFor(nodes, s.id).map((n) => ({ id: n.id, label: n.label })),
      confirmedFacts: (reasoning?.crossWitnessSupport ?? []).filter((f) => (f.confirmedBy ?? []).includes(s.id)),
      crossWitnessConflicts: crossWitness.filter(
        (c) => c.statementA?.suspectId === s.id || c.statementB?.suspectId === s.id
      ),
    };

    const { standing, summary } = resolveStanding(assessment, caseData, reasoning ?? null);
    assessment.standing = standing;
    assessment.summary = summary;
    return assessment;
  });
}

/** Zdanie zamykające dla jednej osoby — deterministyczny szablon, ODMIENIONY według `gender`
 *  ze sprawy. Werdykt prozą pisze model, ale to zdanie musi brzmieć tak samo przy każdym
 *  wygenerowaniu raportu, więc nie ma tu ani jednego wywołania LLM. Brak osoby w sprawie
 *  (dane niespójne) nie może wysadzić raportu — wtedy zamiast nazwiska idzie samo id. */
export function closingStatement(
  a: SuspectAssessment,
  caseData: CaseData,
  reasoning: VerdictReasoning | null
): string {
  const suspect = (caseData?.suspects ?? []).find((s) => s.id === a.suspectId);
  const fullName = suspect?.fullName?.trim() || a.suspectId;
  const f = suspect?.gender === 'F';
  const osoba = f ? 'podejrzanej' : 'podejrzanego';
  // „Wobec" wymaga dopełniacza. Gdy odmiana jest pewna — „Wobec Kamila Grabowskiego…"; gdy nie
  // (nazwisko nieregularne, obce) — konstrukcja bez przypadka „Kamil Grabowski: …". Nigdy
  // mianownik po przyimku, jak wcześniej („Wobec Alicja Sońska").
  const genitive = suspect ? genitiveOf(fullName, suspect.gender) : null;
  const wobec = (rest: string) => (genitive ? `Wobec ${genitive} ${rest}` : `${fullName}: ${rest}`);

  if (a.standing === 'not_interrogated') {
    const head = `${fullName} nie ${f ? 'złożyła' : 'złożył'} wyjaśnień w tym przesłuchaniu.`;
    return a.questionsAsked > 0
      ? `${head} Zadano ${countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')} bez odpowiedzi.`
      : head;
  }

  if (a.standing === 'accused') {
    const byVerdict = reasoning?.accusedId === a.suspectId;
    const charge = byVerdict ? reasoning?.charge?.trim() : undefined;
    // Przed werdyktem stanowisko „oskarżenie" pochodzi wyłącznie z przyznania — zdanie mówi to
    // wprost, zamiast przypisywać prokuratorowi wniosek, którego jeszcze nie złożył.
    const head = !byVerdict
      ? wobec('zarejestrowano przyznanie się do czynu; werdykt nie został jeszcze wydany.')
      : charge
        ? wobec(`prokurator wnosi o postawienie zarzutu — ${charge}.`)
        : wobec('prokurator wnosi o postawienie zarzutu; kwalifikacja czynu nie została nazwana w werdykcie.');
    const admission =
      a.admissions.length > 0
        ? ` ${f ? 'Podejrzana przyznała' : 'Podejrzany przyznał'} się ${admissionScopePhrase(a.actAdmitted)}: „${a.admissions[0]}".`
        : '';
    if (a.confrontedEvidence.length > 0) {
      return `${head}${admission} Materiał obciążający ${f ? 'podejrzaną' : 'podejrzanego'}: ${a.confrontedEvidence
        .map((e) => e.label)
        .join(', ')}.`;
    }
    if (admission) return `${head}${admission}`;
    const parts = incriminatingParts(a);
    if (parts.length > 0) return `${head} Podstawa: ${parts.join(', ')}.`;
    // Uczciwie: oskarżenie bez jednego skonfrontowanego dowodu i bez sprzeczności musi
    // powiedzieć wprost, że materiału w tym przesłuchaniu nie przedstawiono.
    return `${head} W przesłuchaniu nie przedstawiono ${osoba} żadnego dowodu ani sprzeczności.`;
  }

  if (a.standing === 'cleared') {
    const head = wobec('nie stwierdzono podstaw do postawienia zarzutu.');
    return a.confirmedFacts.length > 0
      ? `${head} Wersję ${osoba} potwierdzają inni świadkowie — ${countLabel(
          a.confirmedFacts.length,
          'fakt',
          'fakty',
          'faktów'
        )}.`
      : `${head} Zebrany materiał nie podważył wersji ${osoba}.`;
  }

  const parts = incriminatingParts(a);
  const head =
    parts.length > 0
      ? wobec(`materiał pozostaje niejednoznaczny: ${parts.join(', ')}.`)
      : wobec('materiał pozostaje niejednoznaczny — brak materiału obciążającego i brak niezależnego potwierdzenia.');
  return `${head} Nie pozwala on ani obciążyć, ani oczyścić ${osoba}.`;
}
