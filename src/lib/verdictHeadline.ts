/** Jednozdaniowe rozstrzygnięcie nad raportem — wynika tylko z analizy przesłuchania. */

import type { VerdictReasoning } from '../types';
import { CHARGE_UNSETTLED, namesLegalArticle } from './chargeText';

export function verdictHeadline(reasoning: VerdictReasoning | null): string {
  if (!reasoning) {
    // Awaria nie może wyglądać jak decyzja prokuratora.
    return 'Nie udało się przygotować uzasadnienia werdyktu z przyczyn technicznych — materiał dowodowy wymaga ponownej analizy.';
  }
  if (reasoning.accusedId === null) {
    return reasoning.decisionSource === 'technical'
      ? 'Nie udało się przeprowadzić pełnej analizy werdyktu z przyczyn technicznych — materiał dowodowy wymaga ponownej analizy.'
      : 'Po analizie zgromadzonego materiału prokurator nie znalazł podstaw do jednoznacznego wskazania sprawcy.';
  }
  const charge = (reasoning.charge ?? '').trim();
  const name = (reasoning.accusedName ?? '').trim() || String(reasoning.accusedId);
  // Kwalifikacja w nawiasie tylko wtedy, gdy nazywa przepis.
  const settled = namesLegalArticle(charge);
  // Wskazanie z reguły przyznania mówi o swojej podstawie.
  const basis =
    reasoning.decisionSource === 'admission_rule' ? ' Podstawą wskazania jest przyznanie się do czynu.' : '';
  // Wskazanie z reguły po awarii analizy — bez sugerowania pełnej oceny.
  const failed = reasoning.analysisFailed
    ? ' Pełnej analizy materiału nie udało się przeprowadzić z przyczyn technicznych.'
    : '';
  const head = settled
    ? `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name} (${charge}).`
    : `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name}. ${CHARGE_UNSETTLED}`;
  return `${head}${basis}${failed}`;
}
