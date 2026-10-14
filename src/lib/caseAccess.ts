import { CaseData } from '../types';

type Evidence = CaseData['keyEvidence'][number];

/** Dowód opisujący miejsce/okoliczności znalezienia ciała — kontekst sprawy, nie materiał
 *  do konfrontacji. Rozpoznawany WYŁĄCZNIE po zadeklarowanym polu `kind`.
 *
 *  Zgadywanie roli z treści (`e.label.includes('ofiar')`) to pułapka dla każdej sprawy: „Telefon
 *  ofiary" czy „Rana ofiary" znikałyby z całego przesłuchania, a w sprawach z formularza czerwona
 *  pinezka „miejsce zbrodni" lądowałaby na pierwszym lepszym dowodzie z adresem.
 *  Brak zadeklarowanego `scene` znaczy: sprawa nie ma miejsca ujawnienia — i tyle. */
export function crimeSceneEvidence(caseData: CaseData): Evidence | undefined {
  return caseData.keyEvidence?.find((e) => e.kind === 'scene');
}

/** Dowody, które mogą trafić do konfrontacji — czyli wszystkie poza `scene`.
 *  Dowody bez przypisanego podejrzanego NIE są tu odsiewane — nie mogą po cichu przepaść.
 *  Kolejnością zajmuje się `effectiveConfrontationSequence`. */
export function confrontableEvidence(caseData: CaseData): Evidence[] {
  return (caseData.keyEvidence ?? []).filter((e) => e.kind !== 'scene');
}
