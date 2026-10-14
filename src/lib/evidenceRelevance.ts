/** Okno zgonu sprawy — z niego silnik faktów liczy, czy obecność albo kontakt dotyczą czynu.
 *
 *  Istotności kłamstwa moduł nie ocenia ze słów twierdzenia i dowodu — liczy ją `chargeRelevance`
 *  w `factRelations.ts` ze slotów faktu (miejsce zdarzenia, okno zgonu, przemoc, narzędzie), dzięki
 *  czemu ta sama treść daje tę samą istotność w każdym przebiegu. */

import type { CaseData } from '../types';
import { timeToMinutes } from './timelineMerge';

/** Okno zgonu w minutach od północy.
 *
 *  `victim.deathTime` to pole TEKSTOWE wypełniane w edytorze i w praktyce zawsze jest zakresem
 *  („22:30–23:30", domyślnie „21:00–23:00"), a bywa też pojedynczą godziną albo tekstem z dopiskiem.
 *  `timeToMinutes` przyjmuje wyłącznie czyste „HH:MM”, więc wyławiamy godziny regexem zamiast
 *  zakładać jeden format. Gdy nie da się odczytać żadnej godziny — `null`, czyli warunek czasu po
 *  prostu nie zachodzi. Nie zgadujemy. */
export function deathWindowMinutes(caseData: CaseData): { from: number; to: number } | null {
  const raw = caseData?.victim?.deathTime ?? '';
  const found = (raw.match(/\d{1,2}:\d{2}/g) ?? [])
    .map((t) => timeToMinutes(t))
    .filter((m): m is number => m !== null);
  if (found.length === 0) return null;
  return { from: found[0], to: found.length > 1 ? found[1] : found[0] };
}

