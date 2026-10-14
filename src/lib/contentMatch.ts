/** Sceneria sprawy — słowa, które opisują TŁO wypowiedzi (miejsca, osoby, adresy, tytuł sprawy).
 *
 *  Moduł NIE decyduje, czy dowód „obala" twierdzenie ani czy dwie wypowiedzi dotyczą tego samego
 *  faktu — porównanie słów rozpoznaje wspólny temat, a nie sprzeczność. Relacje liczy silnik faktów
 *  (`factRelations.ts`). Tu jest wyłącznie słownik scenerii, którego potrzebują etykiety
 *  rozbieżności: czy podpis wiersza to sama nazwa osoby. */

import type { CaseData } from '../types';

/** Sceneria sprawy: słowa, które opisują TŁO wypowiedzi, a nie jej treść. */
export interface CaseSetting {
  /** Nazwy miejsc, adresy, tytuł sprawy. */
  places: Set<string>;
  /** Imiona i nazwiska osób sprawy — ofiary i przesłuchiwanych. */
  people: Set<string>;
  /** Suma obu zbiorów — do szybkiego sprawdzenia „czy to tylko tło". */
  all: Set<string>;
}

/** Rdzenie 4- i 5-literowe tego samego słowa. Porównania w silniku używają obu długości,
 *  więc zbiór scenerii musi rozpoznawać jedną i drugą. */
function stemsOf(text: string): string[] {
  const out: string[] = [];
  for (const word of (text ?? '').toLowerCase().split(/[^a-ząćęłńóśźż]+/)) {
    if (word.length < 4) continue;
    out.push(word.slice(0, 4), word.slice(0, 5));
  }
  return out;
}

export function caseSetting(caseData: CaseData): CaseSetting {
  const places = new Set<string>();
  const people = new Set<string>();

  const addPlace = (text: string | undefined) => {
    for (const s of stemsOf(text ?? '')) places.add(s);
  };
  const addPerson = (text: string | undefined) => {
    for (const s of stemsOf(text ?? '')) people.add(s);
  };

  addPlace(caseData?.caseTitle);
  for (const [name, loc] of Object.entries(caseData?.knownLocations ?? {})) {
    addPlace(name);
    addPlace(loc?.address);
  }
  for (const e of caseData?.keyEvidence ?? []) {
    addPlace(e.address);
    addPlace(e.location?.address);
    // Miejsce ujawnienia zwłok jest tłem każdej wypowiedzi w sprawie — sama jego nazwa nie
    // czyni dwóch zdań zdaniami o tym samym fakcie.
    if (e.kind === 'scene') addPlace(e.label);
  }
  addPerson(caseData?.victim?.fullName);
  for (const s of caseData?.suspects ?? []) addPerson(s.fullName);

  return { places, people, all: new Set([...places, ...people]) };
}
