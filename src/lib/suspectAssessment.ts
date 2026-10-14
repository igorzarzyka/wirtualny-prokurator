/** Ocena KAŻDEJ przesłuchiwanej osoby osobno — materiał, który ją dotyczy, i wynikające
 *  z niego stanowisko prokuratora (czysta logika, bez Reacta/DOM).
 *
 *  Trzy reguły ogólne, ważne dla dowolnej sprawy autorskiej:
 *
 *  1. Status karty nie jest funkcją JEDNEGO globalnego `verdictReasoning.accusedId`. Przy braku
 *     wskazania sprawcy (poprawny, uczciwy wynik) każda osoba dostaje stanowisko wyprowadzone
 *     z WŁASNEGO materiału — osoba z trzema sprzecznościami i osoba nieprzesłuchana nie mogą mieć
 *     tej samej karty „Sprawa nierozstrzygnięta".
 *  2. Dowody dowiązuje się do osoby od faktu (kto realnie dostał ten dowód w transkrypcie), a dopiero
 *     potem po deklaracjach sprawy — edytor spraw nie tworzy pola `e.confrontation?.targetSuspectId`.
 *  3. Potwierdzone alibi jest węzłem `contradiction` (bo przeczy innej wersji) i jednocześnie
 *     `exculpatory`. Naiwne liczenie sprzeczności obciążałoby człowieka dowodem, który go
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
import { inQuotes } from './quoteParts';
import { quotedWithClock, toDetectedLies, toWitnessSupport, type EngineLie, type Findings } from './findings';
import { contradictionLabel } from './contradictionLabel';
import { cleanQuote } from './quoteClean';
import { CHARGE_UNSETTLED, namesLegalArticle } from './chargeText';
import { countLabel } from './plural';
import { genitiveOf } from './polishNames';
import { sameQuote, sharedTokenCount } from './textLabels';

/** Stanowisko wobec pojedynczej osoby. `not_interrogated` i `not_assessed` nie występują
 *  w werdykcie modelu — to stany wyprowadzane z transkryptu i ze statusu analizy:
 *  „brak wyjaśnień" to co innego niż „brak dowodów", a awaria analizy to co innego niż
 *  uczciwy wynik „materiał niejednoznaczny". */
export type Standing = 'accused' | 'cleared' | 'unresolved' | 'not_interrogated' | 'not_assessed';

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
  /** Kłamstwa obalone DOWODEM — podzbiór `liesAgainst`. Sprzeczności z własną wersją liczy
   *  `contradictionCount`; bez tego rozdziału ten sam wpis liczyłby się w obu miejscach. */
  evidenceLies?: number;
  confirmedFacts: VerdictReasoning['crossWitnessSupport'];
  crossWitnessConflicts: CrossWitnessContradiction[];
  /** Kłamstwa obalone dowodem, istotne dla zarzutu (czyn, alibi, obecność) — podzbiór `evidenceLies`. */
  chargeLies: number;
  /** Odpowiedzi wymijające na pytania o konkret — słaby sygnał, pokazywany osobno. */
  evasiveAnswers: number;
  /** Dosłowne cytaty przyznań (werdykt + węzły przyznania z grafu), przyznanie do czynu pierwsze. */
  admissions: string[];
  /** Czy wśród przyznań jest przyznanie do SAMEGO czynu (a nie tylko do elementu pobocznego). */
  actAdmitted: boolean;
  /** Fakty oczyszczające tę osobę (potwierdzone alibi, dowód na jej korzyść). */
  exculpatory: Array<{ id: string; label: string }>;
  /** Dowody, które potwierdzają ALIBI tej osoby (pobyt gdzie indziej w oknie zgonu) — podzbiór `exculpatory`. */
  alibi?: Array<{ id: string; label: string }>;
  /** Sprzeczności osoby rozpisane: co powiedziała i co temu przeczy. */
  contradictions: ContradictionDetail[];
}

/** Sprzeczność w zeznaniach jednej osoby, rozpisana tak samo jak kłamstwo: co zostało
 *  powiedziane i na jakiej podstawie uznano to za sprzeczność.
 *
 *  Sama liczba i etykieta nie pozwalają sprawdzić, czy wpis jest zasadny, a to jest warunek, żeby
 *  raport dało się w ogóle zweryfikować. */
export interface ContradictionDetail {
  /** Czego dotyczy — etykieta węzła. */
  label: string;
  /** Słowa osoby, jeśli węzeł je niesie. */
  said?: string;
  /** Co tej wersji przeczy: dowód z akt albo nota sprzeczności z przesłuchania. */
  basis?: string;
  /** Pozostałe wypowiedzi tej samej sprzeczności (po scaleniu powtórzeń). */
  more?: string[];
}

export interface ContradictionTally {
  /** Własne sprzeczności osoby: kłamstwa wobec dowodów, zmiany i niespójności wersji. */
  perSuspect: Record<string, number>;
  /** Suma kart — nagłówek „N sprzeczności". */
  total: number;
  /** Rozbieżności z innymi świadkami, w których osoba jest stroną. */
  crossPerSuspect: Record<string, number>;
  /** Rozbieżności między świadkami — każda RAZ na całą sprawę. */
  crossTotal: number;
}

/** Liczniki z JEDNEJ listy wpisów (`caseContradictions`).
 *
 *  Sprzeczności własne osoby: nagłówek jest SUMĄ kart. Rozbieżność między dwoma świadkami należy do
 *  obojga, więc ma osobny licznik i w nagłówku liczy się raz, a nie raz na każdej karcie. */
export function contradictionTally(list: CaseContradiction[], suspectIds: string[]): ContradictionTally {
  const perSuspect: Record<string, number> = Object.fromEntries(suspectIds.map((id) => [id, 0]));
  const crossPerSuspect: Record<string, number> = Object.fromEntries(suspectIds.map((id) => [id, 0]));
  let crossTotal = 0;
  for (const c of list) {
    if (c.kind === 'cross') {
      crossTotal++;
      for (const id of new Set(c.suspectIds)) if (id in crossPerSuspect) crossPerSuspect[id]++;
      continue;
    }
    for (const id of new Set(c.suspectIds)) if (id in perSuspect) perSuspect[id]++;
  }
  return { perSuspect, total: Object.values(perSuspect).reduce((a, b) => a + b, 0), crossPerSuspect, crossTotal };
}

export function contradictionDetails(
  nodes: TestimonyNode[],
  messages: Message[],
  caseData: CaseData,
  suspectId: string
): ContradictionDetail[] {
  const evidence = caseData?.keyEvidence ?? [];
  const notes = (messages ?? []).filter(
    (m) => m.sender === 'prosecutor' && m.suspectId === suspectId && !!m.contradictionNote
  );
  return contradictionsFor(nodes, suspectId).map((n) => {
    const fromCase = evidence.find((e) => e.id === n.id);
    // Nota z przesłuchania opisuje sprzeczność słowami prokuratora. Dopasowanie po dwóch wspólnych
    // rdzeniach bywa za ostre i wpis zostawałby z ogólnikiem „wersja niezgodna z pozostałym
    // materiałem", którego nie da się zweryfikować. Wystarcza jeden wspólny rdzeń, a gdy i to
    // nie trafia — bierzemy OSTATNIĄ notę tej osoby, bo to ona opisuje bieżący spór.
    const matched = notes.find((m) => sharedTokenCount(m.contradictionNote ?? '', n.label, 4) >= 1);
    const note = (matched ?? notes[notes.length - 1])?.contradictionNote;
    const basis = fromCase
      ? `Dowód ${inQuotes(fromCase.label)} przeczy tej wersji.`
      : note ??
        ((n.refutesClaimOf ?? []).includes(suspectId)
          ? 'Twierdzenie obalone materiałem sprawy.'
          : 'Wersja niezgodna z pozostałym materiałem.');
    return { label: n.label, ...(n.quote ? { said: n.quote } : {}), basis };
  });
}

/** Węzły oczyszczające osobę: polaryzacja `exculpatory`, przypisane po tym, KTO był konfrontowany (`outcomeBy`), a
 *  gdy tego brak — po tym, kogo fakt dotyczy. */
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
 *  kart osób i protokołu, żeby ta sama sprzeczność nie liczyła się na karcie dwa razy. */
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

/** Jedna sprzeczność sprawy — wpis sekcji „Wykryte sprzeczności" i jednostka licznika w nagłówku. */
export interface CaseContradiction {
  id: string;
  kind: EngineLie['kind'] | 'cross';
  /** Czego dotyczy wpis. */
  label: string;
  /** Kogo dotyczy (kto złożył sprzeczne twierdzenie; przy rozbieżności — obie strony). */
  suspectIds: string[];
  /** Co zostało powiedziane. */
  said: string;
  /** Co temu przeczy. */
  basis: string;
  /** Pozostałe wypowiedzi (albo fragmenty akt) tej samej sprzeczności — po scaleniu powtórzeń. */
  more?: string[];
}

const LIE_LABEL: Record<EngineLie['kind'], string> = {
  evidence: 'Wersja obalona dowodem',
  internal: 'Zmiana wersji',
  inconsistency: 'Dwie wykluczające się wersje',
};

/** Sprzeczności sprawy z ustaleń silnika — każda z treścią i podstawą.
 *
 *  Licznik w nagłówku i sekcja to ta sama lista ustaleń, a każdy wpis mówi, co powiedziano i co temu
 *  przeczy — nie ma liczby sprzeczności, której nie dałoby się sprawdzić. */
export function caseContradictions(findings: Findings | undefined, caseData: CaseData): CaseContradiction[] {
  const name = (id: string) => (caseData?.suspects ?? []).find((s) => s.id === id)?.fullName ?? id;
  const out: CaseContradiction[] = [];
  for (const l of findings?.lies ?? []) {
    const evidence = (caseData?.keyEvidence ?? []).find((e) => e.id === l.evidenceId);
    const id = `${l.kind}:${l.claimId}|${l.basisFactId}`;
    if (out.some((x) => x.id === id)) continue;
    out.push({
      id,
      kind: l.kind,
      label: LIE_LABEL[l.kind],
      suspectIds: [l.suspectId],
      said: quotedWithClock(l.statement, l.statementClock),
      basis:
        l.kind === 'evidence'
          ? `Dowód ${inQuotes(evidence?.label ?? l.evidenceId)}: ${cleanQuote(l.basis)}`
          : l.kind === 'internal'
            ? `W dalszej części przesłuchania: ${quotedWithClock(l.basis, l.basisClock)}`
            : `W innej odpowiedzi: ${quotedWithClock(l.basis, l.basisClock)}`,
      ...((l.more ?? []).length > 0 ? { more: (l.more ?? []).map((q) => cleanQuote(q)) } : {}),
    });
  }
  for (const c of findings?.crossWitness ?? []) {
    out.push({
      id: c.id,
      kind: 'cross',
      label: contradictionLabel(c, caseData),
      suspectIds: [c.statementA.suspectId, c.statementB.suspectId],
      said: `${name(c.statementA.suspectId)}: ${quotedWithClock(c.statementA.text, c.statementA.time)}`,
      basis: `${name(c.statementB.suspectId)}: ${quotedWithClock(c.statementB.text, c.statementB.time)}`,
      ...((c.more ?? []).length > 0 ? { more: (c.more ?? []).map((m) => `${name(m.suspectId)}: ${m.text}`) } : {}),
    });
  }
  return out;
}

export interface AssessSuspectsInput {
  caseData: CaseData;
  messages: Message[];
  nodes: TestimonyNode[];
  crossWitness: CrossWitnessContradiction[];
  reasoning: VerdictReasoning | null;
  /** Ustalenia silnika faktów. Gdy są, karta liczy z nich — tak samo jak raport i graf — a nie
   *  z kolorów węzłów, które bywały oceną modelu z jednej tury. */
  findings?: Findings;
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
 *  Sekcja „Przyznanie się" i „Wnioski wobec przesłuchiwanych" nie mogą mówić dwóch różnych rzeczy
 *  o tym samym zdaniu (raz [ELEMENT CZYNU], raz „przyznał się do czynu"). `admissionsFor` sortuje czyn
 *  przed elementem, więc `actAdmitted` opisuje dokładnie ten cytat, który trafia do raportu. */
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
    parts.push(`${countLabel(a.contradictionCount, 'sprzeczność', 'sprzeczności', 'sprzeczności')} w zeznaniach`);
  }
  const evidenceLies = a.evidenceLies ?? a.liesAgainst.length;
  if (evidenceLies > 0) {
    parts.push(`${countLabel(evidenceLies, 'kłamstwo', 'kłamstwa', 'kłamstw')} w konfrontacji z dowodami`);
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
        ? 'Nie zadano żadnego pytania — brak zeznań w protokole.'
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

  if ((a.alibi ?? []).length > 0) {
    return { standing: 'cleared', summary: `Alibi potwierdzone dowodem: ${a.alibi!.map((e) => e.label).join(', ')}.` };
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

/** Osoba z przyznaniem DO CZYNU, której werdykt nie wskazał — nigdy „oczyszczona". Przyznanie do
 *  elementu (zabranie rzeczy, zacieranie śladów) nie nadpisuje stanowiska werdyktu — ktoś mógł
 *  zacierać ślady po cudzym czynie; zdanie o nim jest dopisywane do opisu (`withElementAdmission`). */
function admissionNotChosen(a: SuspectAssessment): { standing: Standing; summary: string } {
  return {
    standing: 'unresolved',
    summary: `Zarejestrowano przyznanie się ${admissionScopePhrase(a.actAdmitted)} („${a.admissions[0]}"), ale werdykt nie wskazał tej osoby — przyznanie wymaga weryfikacji.`,
  };
}

/** Przyznanie do elementu czynu nie znika z karty osoby, której werdykt nie wskazał — opis mówi
 *  o nim wprost, choć stanowiska nie zmienia. */
function withElementAdmission(a: SuspectAssessment, r: { standing: Standing; summary: string }): { standing: Standing; summary: string } {
  if (a.actAdmitted || a.admissions.length === 0 || r.standing === 'accused') return r;
  if (r.summary.includes(a.admissions[0])) return r;
  return { ...r, summary: `${r.summary} Zarejestrowano przyznanie się do elementu czynu: „${a.admissions[0]}".` };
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

/** Stanowisko po AWARII analizy — pipeline nie zwrócił wyniku, więc nie ma czego oceniać.
 *
 *  Awaria modelu (błąd, przekroczony czas) i poprawny wynik „materiał niejednoznaczny" nie mogą
 *  dzielić jednego badge'a — to dwa różne stany: tam prokurator zważył materiał i nie rozstrzygnął,
 *  tutaj nie zważył go wcale. Zdanie wymienia to, co silnik ustalił z protokołu sam, bez modelu —
 *  ta część materiału nie przepada. Reguła działa tak samo w każdej sprawie. */
function notAssessed(a: SuspectAssessment): { standing: Standing; summary: string } {
  const parts = incriminatingParts(a);
  const head = 'Nie zajęto stanowiska: pełna analiza materiału nie powstała (błąd albo przekroczony czas).';
  return {
    standing: 'not_assessed',
    summary:
      parts.length > 0
        ? `${head} Z samego protokołu ustalono: ${parts.join(', ')}. Ocena wymaga ponownego wygenerowania analizy.`
        : `${head} Z samego protokołu nie wynika ani materiał obciążający, ani potwierdzenie wersji tej osoby.`,
  };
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

  // Analiza padła: żadne stanowisko merytoryczne nie ma pokrycia. Brak wyjaśnień zostaje
  // (to fakt z protokołu, nie ocena), wskazanie z reguły przyznania zostaje (cytat sprawdzony
  // w protokole) — wszystko inne dostaje własny, rozróżnialny stan. Bez tego osoba, której
  // materiału nikt nie zważył, wyszłaby jako „oczyszczona" tylko dlatego, że lista kłamstw
  // jest pusta — a jest pusta, bo analiza się nie odbyła.
  if (reasoning.analysisFailed && reasoning.accusedId !== a.suspectId) {
    return derived.standing === 'not_interrogated' ? derived : notAssessed(a);
  }

  const entry = (reasoning.perSuspect ?? []).find((p) => p?.suspectId === a.suspectId);
  if (entry && MODEL_STANDINGS.has(entry.standing)) {
    if (entry.standing === 'cleared' && a.actAdmitted) return admissionNotChosen(a);
    // Model zostawił „nierozstrzygnięte" osobie, której cały materiał ją oczyszcza, a sprawcą
    // wskazał kogoś innego — to sprzeczność wewnątrz werdyktu, nie ostrożność.
    if (entry.standing === 'unresolved' && otherAccused && onlyExculpatory(a, reasoning.accusedId as string)) {
      return { standing: 'cleared', summary: clearedByOtherSummary(a, caseData, reasoning) };
    }
    return withElementAdmission(a, { standing: entry.standing as Standing, summary: entry.summary?.trim() || derived.summary });
  }

  if (reasoning.accusedId && reasoning.accusedId === a.suspectId) {
    const charge = reasoning.charge?.trim();
    return {
      standing: 'accused',
      summary: namesLegalArticle(charge)
        ? `Prokurator wskazał tę osobę jako sprawcę — ${charge}.`
        : `Prokurator wskazał tę osobę jako sprawcę. ${CHARGE_UNSETTLED}`,
    };
  }

  if (otherAccused) {
    if (a.actAdmitted) return admissionNotChosen(a);
    return withElementAdmission(a, {
      standing: 'cleared',
      summary: `Prokurator wskazał inną osobę (${accusedDisplayName(caseData, reasoning)}); brak podstaw do zarzutu zabójstwa wobec tej osoby.`,
    });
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

  const findings = input.findings;
  // Przed werdyktem karta pokazuje ustalenia silnika wprost — to te same wpisy, które werdykt
  // przejmie jako kłamstwa, więc karta i raport nie mogą się rozjechać.
  const lieSource = reasoning ? reasoning.detectedLies ?? [] : findings ? toDetectedLies(findings, caseData) : [];
  const lies = lieSource.map((lie) => ({
    lie,
    owner: lieOwner(lie, known, runtimeTargets, byId),
  }));
  const support = reasoning ? reasoning.crossWitnessSupport ?? [] : findings ? toWitnessSupport(findings, caseData) : [];

  return suspects.map((s) => {
    const confrontedEvidence: Array<{ id: string; label: string }> = [];
    const unconfrontedEvidence: Array<{ id: string; label: string }> = [];
    for (const e of candidates) {
      const source = joinSource(e, s.id, runtimeTargets.get(e.id));
      if (!source) continue;
      (source === 'runtime' ? confrontedEvidence : unconfrontedEvidence).push({ id: e.id, label: e.label });
    }

    const ownLies = lies.filter((l) => l.owner === s.id);
    const ownInternal = ownLies.filter((l) => !l.lie.evidenceId);
    // Dwie twierdzące, wykluczające się wersje tej samej osoby — sprzeczność do wyjaśnienia (nie
    // kłamstwo: nie wiadomo, która wersja jest nieprawdziwa), ale należy do jej karty.
    const ownInconsistencies = (findings?.lies ?? []).filter((l) => l.kind === 'inconsistency' && l.suspectId === s.id);
    const ownConfirmations = (findings?.confirmations ?? []).filter((c) => c.suspectId === s.id);
    const asEvidence = (list: typeof ownConfirmations) =>
      list
        .map((c) => ({ id: c.evidenceId, label: byId.get(c.evidenceId)?.label ?? c.evidenceId }))
        .filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i);
    const confirmedByEvidence = asEvidence(ownConfirmations);
    const alibiEvidence = asEvidence(ownConfirmations.filter((c) => c.alibi));

    const assessment: SuspectAssessment = {
      suspectId: s.id,
      standing: 'unresolved',
      summary: '',
      questionsAsked: countProsecutorQuestionsTo(messages, s.id),
      answersGiven: countAnswersFrom(messages, s.id),
      confrontedEvidence,
      unconfrontedEvidence,
      // Z ustaleniami: sprzeczność w wyjaśnieniach = własna wersja obalona późniejszą wersją tej
      // samej osoby, z cytatem i podstawą. Bez nich (dane historyczne) — z węzłów grafu.
      contradictionCount: findings ? ownInternal.length + ownInconsistencies.length : contradictionsFor(nodes, s.id).length,
      contradictions: findings
        ? [
            ...ownInternal.map((l) => ({ label: LIE_LABEL.internal, said: l.lie.statement, basis: l.lie.evidenceContradicting })),
            ...ownInconsistencies.map((l) => ({
              label: LIE_LABEL.inconsistency,
              said: quotedWithClock(l.statement, l.statementClock).slice(1, -1),
              basis: `W innej odpowiedzi: ${quotedWithClock(l.basis, l.basisClock)}`,
              ...((l.more ?? []).length > 0 ? { more: (l.more ?? []).map((q) => cleanQuote(q)) } : {}),
            })),
          ]
        : contradictionDetails(nodes, messages, caseData, s.id),
      liesAgainst: ownLies.map((l) => l.lie),
      ...(findings ? { evidenceLies: ownLies.length - ownInternal.length } : {}),
      // Podzbiór kłamstw obalonych DOWODEM — karta pisze „Kłamstwa wobec dowodów: N (istotne dla zarzutu: M)", więc
      // M nie może liczyć zmian wersji (bez dowodu), bo wychodziło „1 (istotne: 3)".
      chargeLies: ownLies.filter((l) => !!l.lie.evidenceId && l.lie.relevance === 'charge').length,
      evasiveAnswers: messages.filter((m) => m.sender === 'suspect' && m.suspectId === s.id && m.isEvasive).length,
      ...(() => {
        const { quotes, actAdmitted } = admissionsFor(s.id, nodes, reasoning ?? null);
        return { admissions: quotes, actAdmitted };
      })(),
      exculpatory: findings ? confirmedByEvidence : exculpatoryFor(nodes, s.id).map((n) => ({ id: n.id, label: n.label })),
      ...(findings && alibiEvidence.length > 0 ? { alibi: alibiEvidence } : {}),
      // Potwierdzenie liczy się osobie, której wersję potwierdzono (`about`), a nie potwierdzającej.
      confirmedFacts: support.filter((f) => (f.about ? f.about === s.id : (f.confirmedBy ?? []).includes(s.id))),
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
  // „Podejrzany" wyłącznie przy wniosku o zarzut — pozostałe osoby przesłuchiwano jako świadków.
  const osoba = a.standing === 'accused' ? (f ? 'podejrzanej' : 'podejrzanego') : 'świadka';
  // „Wobec" wymaga dopełniacza. Gdy odmiana jest pewna — „Wobec Kamila Grabowskiego…"; gdy nie
  // (nazwisko nieregularne, obce) — konstrukcja bez przypadka „Kamil Grabowski: …". Nigdy
  // mianownik po przyimku („Wobec Alicja Sońska").
  const genitive = suspect ? genitiveOf(fullName, suspect.gender) : null;
  const wobec = (rest: string) => (genitive ? `Wobec ${genitive} ${rest}` : `${fullName}: ${rest}`);

  if (a.standing === 'not_interrogated') {
    const head = `${fullName} nie ${f ? 'złożyła' : 'złożył'} zeznań w tym przesłuchaniu.`;
    return a.questionsAsked > 0
      ? `${head} Zadano ${countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')} bez odpowiedzi.`
      : head;
  }

  if (a.standing === 'not_assessed') {
    const parts = incriminatingParts(a);
    const head = wobec('nie zajęto stanowiska — pełnej analizy materiału nie udało się przeprowadzić z przyczyn technicznych.');
    return parts.length > 0
      ? `${head} Z samego protokołu ustalono: ${parts.join(', ')}.`
      : `${head} Materiał wymaga ponownego wygenerowania analizy.`;
  }

  if (a.standing === 'accused') {
    const byVerdict = reasoning?.accusedId === a.suspectId;
    const charge = byVerdict ? reasoning?.charge?.trim() : undefined;
    // Przed werdyktem stanowisko „oskarżenie" pochodzi wyłącznie z przyznania — zdanie mówi to
    // wprost, zamiast przypisywać prokuratorowi wniosek, którego jeszcze nie złożył.
    const head = !byVerdict
      ? wobec('zarejestrowano przyznanie się do czynu; werdykt nie został jeszcze wydany.')
      : namesLegalArticle(charge)
        ? wobec(`prokurator wnosi o postawienie zarzutu — ${charge}.`)
        : wobec('prokurator wnosi o postawienie zarzutu; kwalifikacja czynu pozostaje do ustalenia.');
    const admission =
      a.admissions.length > 0
        ? ` ${f ? 'Podejrzana przyznała' : 'Podejrzany przyznał'} się ${admissionScopePhrase(a.actAdmitted)}: „${a.admissions[0]}".`
        : '';
    const refuting = Array.from(
      new Set(
        a.liesAgainst
          .filter((l) => l.evidenceId)
          .map((l) => (caseData?.keyEvidence ?? []).find((e) => e.id === l.evidenceId)?.label)
          .filter((x): x is string => !!x)
      )
    );
    if (refuting.length > 0) {
      return `${head}${admission} Dowody, które obaliły zeznania ${f ? 'podejrzanej' : 'podejrzanego'}: ${refuting.join(', ')}.`;
    }
    if (admission) return `${head}${admission}`;
    const parts = incriminatingParts(a);
    if (parts.length > 0) return `${head} Podstawa: ${parts.join(', ')}.`;
    // Dowody przedstawiono, ale żaden nie obalił wyjaśnień — to trzeba powiedzieć dokładnie tak,
    // a nie „nie przedstawiono żadnego dowodu" (fałsz) ani „materiał obciążający" (nadużycie).
    if (a.confrontedEvidence.length > 0) {
      return `${head} Przedstawione dowody: ${a.confrontedEvidence.map((e) => e.label).join(', ')} — żaden nie obalił zeznań ${osoba}; zarzut opiera się na ocenie prokuratora.`;
    }
    // Uczciwie: oskarżenie bez jednego skonfrontowanego dowodu i bez sprzeczności musi
    // powiedzieć wprost, że materiału w tym przesłuchaniu nie przedstawiono.
    return `${head} W przesłuchaniu nie przedstawiono ${osoba} żadnego dowodu ani sprzeczności.`;
  }

  if (a.standing === 'cleared') {
    const head = wobec('nie stwierdzono podstaw do postawienia zarzutu.');
    if ((a.alibi ?? []).length > 0) return `${head} Alibi potwierdza dowód: ${a.alibi!.map((e) => e.label).join(', ')}.`;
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
  // Zdanie nie może przeczyć ustaleniom: gdy wersję osoby potwierdza dowód albo świadek, raport
  // mówi to wprost, nawet jeśli prokurator nie uznał tego za wystarczające do oczyszczenia.
  const support = [
    ...((a.alibi ?? []).length > 0 ? [`alibi potwierdza dowód: ${a.alibi!.map((e) => e.label).join(', ')}`] : []),
    ...(a.exculpatory.length > (a.alibi ?? []).length
      ? [`wersję potwierdza dowód: ${a.exculpatory.filter((e) => !(a.alibi ?? []).some((x) => x.id === e.id)).map((e) => e.label).join(', ')}`]
      : []),
    ...(a.confirmedFacts.length > 0 ? [`wersję potwierdzają inni świadkowie (${countLabel(a.confirmedFacts.length, 'fakt', 'fakty', 'faktów')})`] : []),
  ];
  if (parts.length === 0 && support.length > 0) {
    return wobec(`brak materiału obciążającego; ${support.join('; ')}. Prokurator nie uznał tego za wystarczające do oczyszczenia.`);
  }
  const head =
    parts.length > 0
      ? wobec(`materiał pozostaje niejednoznaczny: ${parts.join(', ')}${support.length > 0 ? `; zarazem ${support.join('; ')}` : ''}.`)
      : wobec('materiał pozostaje niejednoznaczny — brak materiału obciążającego i brak niezależnego potwierdzenia.');
  return `${head} Nie pozwala on ani obciążyć, ani oczyścić ${osoba}.`;
}
