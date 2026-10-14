/** Jednozdaniowe rozstrzygnięcie wyświetlane nad raportem — czysta funkcja wyniku werdyktu.
 *
 *  Nagłówek jest wyłącznie funkcją analizy przesłuchania — także w sprawach wbudowanych, które mają
 *  w danych werdykt napisany z góry: raport nie może ogłaszać skryptowego sprawcy, gdy prokurator
 *  z materiału doszedł do innego wniosku. Uzasadnienie ma w raporcie własną sekcję i się tu nie
 *  powtarza. */

import type { VerdictReasoning } from '../types';
import { CHARGE_UNSETTLED, namesLegalArticle } from './chargeText';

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
  // Kwalifikacja w nawiasie tylko wtedy, gdy NAZYWA przepis. Komunikat stanu („Brak
  // rozstrzygnięcia…") wstawiony w nawias dawał zdanie połamane gramatycznie.
  const settled = namesLegalArticle(charge);
  // Wskazanie z reguły przyznania mówi o swojej podstawie wprost — nie udaje pełnej analizy.
  const basis = reasoning.decisionSource === 'admission_rule' ? ' Podstawą wskazania jest przyznanie się do czynu.' : '';
  // Wskazanie z reguły silnika po awarii analizy nie może wyglądać jak wynik pełnej oceny
  // materiału — regułę stać na wskazanie, ale nie na rozważenie dowodów.
  const failed = reasoning.analysisFailed
    ? ' Pełnej analizy materiału nie udało się przeprowadzić z przyczyn technicznych.'
    : '';
  const head = settled
    ? `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name} (${charge}).`
    : `Po analizie zgromadzonego materiału dowodowego prokurator wnosi o postawienie zarzutu wobec: ${name}. ${CHARGE_UNSETTLED}`;
  return `${head}${basis}${failed}`;
}
