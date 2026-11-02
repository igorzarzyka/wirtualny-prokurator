/**
 * Słowa tła sprawy (miejsca, osoby, adresy, tytuł) — do etykiet rozbieżności. Relacje między faktami liczy
 * `factRelations.ts`.
 */

import type { CaseData } from '../types';

/** Słowa opisujące tło wypowiedzi. */
export interface CaseSetting {
  /** Nazwy miejsc, adresy, tytuł sprawy. */
  places: Set<string>;
  /** Imiona i nazwiska ofiary i przesłuchiwanych. */
  people: Set<string>;
  /** Suma obu zbiorów. */
  all: Set<string>;
}

/** Rdzenie 4- i 5-literowe tego samego słowa. */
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
    // Miejsce ujawnienia zwłok jest tłem każdej wypowiedzi.
    if (e.kind === 'scene') addPlace(e.label);
  }
  addPerson(caseData?.victim?.fullName);
  for (const s of caseData?.suspects ?? []) addPerson(s.fullName);

  return { places, people, all: new Set([...places, ...people]) };
}
