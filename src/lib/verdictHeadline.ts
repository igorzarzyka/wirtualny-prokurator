/** Jednozdaniowe rozstrzygnięcie wyświetlane nad raportem — czysta funkcja wyniku werdyktu.
 *
 *  Powód istnienia: nagłówek raportu powstawał z dwóch źródeł, które mogły sobie przeczyć.
 *  Sprawy wbudowane miały napisany z góry werdykt z nazwiskiem sprawcy i to on trafiał na
 *  ekran, nawet gdy prokurator z materiału doszedł do innego wniosku. Sprawy z formularza
 *  dostawały w tym miejscu zlepek „ustalonych faktów". Teraz nagłówek jest wyłącznie funkcją
 *  analizy przesłuchania — a uzasadnienie ma w raporcie własną sekcję i się tu nie powtarza. */

import type { VerdictReasoning } from '../types';

export function verdictHeadline(reasoning: VerdictReasoning | null): string {
  if (!reasoning) {
    // Awaria techniczna nie może wyglądać jak rozważona decyzja prokuratora.
    return 'Nie udało się przygotować uzasadnienia werdyktu z przyczyn technicznych — materiał dowodowy wymaga ponownej analizy.';
  }
  if (reasoning.accusedId === null) {
    return reasoning.decisionSource === 'technical'
      ? 'Nie udało się przeprowadzić pełnej analizy werdyktu z przyczyn technicznych — materiał dowodowy wymaga ponownej analizy.'
      : 'Po analizie zgromadzonego materiału prokurator nie znalazł podstaw do jednoznacznego wskazania sprawcy.';
  }
  const charge = (reasoning.charge ?? '').trim();
  const name = (reasoning.accusedName ?? '').trim() || String(reasoning.accusedId);
  // Wskazanie z reguły przyznania mówi o swojej podstawie wprost — nie udaje pełnej analizy.
  const basis = reasoning.decisionSource === 'admission_rule' ? ' Podstawą wskazania jest przyznanie się do czynu.' : '';
  return charge
    ? `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name} (${charge}).${basis}`
    : `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name}.${basis}`;
}
