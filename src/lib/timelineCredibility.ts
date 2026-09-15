/** Czy wpis chronologii to fakt, czy twierdzenie świadka, które materiał obalił (czysta logika).
 *
 *  Powód istnienia: chronologia w raporcie wypisywała jednym ciągiem wszystko, co ktokolwiek
 *  zeznał z godziną — obok siebie potwierdzone fakty i alibi, które dowód już obalił. Czytelnik
 *  raportu nie miał jak odróżnić jednego od drugiego. Tutaj wpis świadka jest zestawiany z tym,
 *  co o jego wiarygodności ustalono: kłamstwa z werdyktu, obciążające sprzeczności osoby
 *  i rozbieżności z innymi świadkami.
 *
 *  Rozbieżność krzyżowa to „sporne", nie „obalone": z samego konfliktu dwóch wersji nie wynika,
 *  KTÓRA jest nieprawdziwa — skreślenie wersji prawdomównego świadka byłoby krzywdzące. */

import type { CrossWitnessContradiction, TestimonyNode, VerdictReasoning } from '../types';
import { contradictionsFor } from './suspectAssessment';
import { statementsMatch } from './textLabels';

export { statementsMatch };

export interface TimelineClaim {
  label: string;
  description?: string;
  witnesses: string[];
  source?: 'testimony' | 'evidence';
}

export interface CredibilityInputs {
  lies?: VerdictReasoning['detectedLies'];
  nodes?: TestimonyNode[];
  crossWitness?: CrossWitnessContradiction[];
}

export interface Refutation {
  kind: 'refuted' | 'disputed';
  reason: string;
}

/** Status wpisu chronologii: obalony, sporny albo `null` (nic mu nie przeczy). */
export function refutation(entry: TimelineClaim, inputs: CredibilityInputs): Refutation | null {
  if (entry.source === 'evidence') return null;
  const text = `${entry.label} ${entry.description ?? ''}`;
  for (const w of entry.witnesses) {
    for (const lie of inputs.lies ?? []) {
      if (lie.suspectId !== w || !statementsMatch(lie.statement, text)) continue;
      return {
        kind: 'refuted',
        reason: lie.evidenceContradicting ? `obalone: ${lie.evidenceContradicting}` : 'odwołane przez samą osobę',
      };
    }
    for (const n of contradictionsFor(inputs.nodes ?? [], w)) {
      if (statementsMatch(n.label, text)) return { kind: 'refuted', reason: `sprzeczne z materiałem: ${n.label}` };
    }
  }
  for (const w of entry.witnesses) {
    for (const c of inputs.crossWitness ?? []) {
      const own = c.statementA?.suspectId === w ? c.statementA : c.statementB?.suspectId === w ? c.statementB : null;
      if (own && statementsMatch(own.text, text)) {
        return { kind: 'disputed', reason: `rozbieżne z zeznaniem innego świadka (${c.topic})` };
      }
    }
  }
  return null;
}
