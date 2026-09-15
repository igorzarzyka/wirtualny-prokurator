/** Pokrycie materiału dowodowego w przesłuchaniu — ile z zaplanowanych dowodów faktycznie
 *  poszło do konfrontacji, a co przepadło (czysta logika, bez Reacta/DOM).
 *
 *  Powód istnienia: raport liczył wyłącznie dowody skonfrontowane, BEZ mianownika. Liczba
 *  „4 dowody" wygląda tak samo, gdy sprawa miała ich cztery i gdy miała czternaście —
 *  a więc ciche zgubienie dziesięciu było niewykrywalne dla użytkownika. Mianownik
 *  (`planned`) i różnica (`skipped`) są jedyną drogą, żeby taka strata była widoczna. */

import type { CaseData, Message } from '../types';
import { effectiveConfrontationSequence } from '../agents/pipeline';

export interface EvidenceCoverage {
  /** Mianownik: dowody, które przesłuchanie zamierzało wykorzystać. */
  planned: string[];
  /** Zaplanowane dowody, które faktycznie padły w pytaniu prokuratora. */
  confronted: string[];
  /** Zaplanowane, a nigdy nieużyte — to jest ta cicha strata materiału. */
  skipped: string[];
  /** Zacytowane, choć nie było ich w planie (np. dowód sceny przywołany przez model). */
  extraCited: string[];
  /** Dowody-konteksty (miejsce znalezienia ciała) — nigdy nie są materiałem konfrontacji. */
  sceneEvidence: string[];
}

/** Zachowuje kolejność pierwszego wystąpienia. Sekwencja pisana ręcznie przez autora sprawy
 *  bywa zdublowana, a zdublowany wpis podbijałby mianownik i sam z siebie generował
 *  „brakujący" dowód w `skipped`. */
function dedupe(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Rozliczenie materiału dowodowego sprawy względem transkryptu.
 *
 *  Dwie decyzje, które trzymają ten licznik uczciwym w DOWOLNEJ sprawie:
 *  1. `planned` przechodzi przez `effectiveConfrontationSequence`, czyli tę samą kolejność,
 *     z której korzysta przesłuchanie — nie przez surowe `caseData.confrontationSequence`,
 *     puste w każdej sprawie z formularza (mianownik wychodziłby wtedy zerowy).
 *  2. Z planu wypadają dowody `kind === 'scene'` (kontekst, nie materiał) oraz id bez
 *     odpowiadającego dowodu w sprawie — skryptowa sekwencja może wskazywać dowód, który
 *     autor już usunął, a taki duch wisiałby na zawsze w `skipped` jako fałszywy alarm.
 *     Rozpoznanie po zadeklarowanym `kind`, NIGDY po treści etykiety. */
export function computeEvidenceCoverage(caseData: CaseData, messages: Message[]): EvidenceCoverage {
  const evidence = caseData?.keyEvidence ?? [];
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const sceneEvidence = evidence.filter((e) => e.kind === 'scene').map((e) => e.id);

  const planned = dedupe(effectiveConfrontationSequence(caseData)).filter((id) => {
    const e = byId.get(id);
    return !!e && e.kind !== 'scene';
  });

  // Cytowanie liczy się wyłącznie z pytania prokuratora: to prokurator przedstawia dowód,
  // wypowiedź świadka co najwyżej go komentuje.
  const cited = dedupe(
    (messages ?? [])
      .filter((m) => m.sender === 'prosecutor' && m.citedEvidenceId)
      .map((m) => m.citedEvidenceId as string)
  );
  const citedSet = new Set(cited);
  const plannedSet = new Set(planned);

  return {
    planned,
    confronted: planned.filter((id) => citedSet.has(id)),
    skipped: planned.filter((id) => !citedSet.has(id)),
    extraCited: cited.filter((id) => !plannedSet.has(id)),
    sceneEvidence,
  };
}
