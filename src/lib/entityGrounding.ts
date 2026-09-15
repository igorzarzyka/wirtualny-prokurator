/** Czy fakt zgłoszony przez Parser naprawdę pochodzi z odpowiedzi TEJ osoby.
 *
 *  Powód istnienia: pytanie prokuratora cytuje dosłownie zeznanie kogoś innego („Marek Duda
 *  zeznał, że przegrał przetarg — jak to Pan wyjaśni?"), a Parser dostaje to pytanie jako kontekst
 *  do rozwiązywania odniesień („tam", „wtedy"). Gdy model wyciągnie fakt z PYTANIA zamiast
 *  z odpowiedzi, cudzy wątek staje się węzłem na karcie przesłuchiwanego i wygląda jak jego własna
 *  sprawa — w grafie Kamila stanął „Konflikt o przetarg", który był wątkiem Marka Dudy.
 *  Komentarz w App.tsx obiecywał taką bramkę od dawna, ale w kodzie jej nie było.
 *
 *  Reguła jest celowo wąska, żeby nie kasować dobrych encji: odrzucamy WYŁĄCZNIE wtedy, gdy
 *  etykieta nie ma ani jednego wspólnego rdzenia z odpowiedzią i JEDNOCZEŚNIE wyraźnie pokrywa się
 *  z pytaniem. Etykieta przeformułowana — a taką każe tworzyć prompt — prawie zawsze dzieli
 *  z odpowiedzią rdzeń choć jednego znaczącego słowa. */

import { sharedTokenCount } from './textLabels';

/** Ile wspólnych rdzeni z pytaniem uznajemy za „to zdanie pochodzi z pytania". Jeden rdzeń bywa
 *  przypadkowy (pytanie i odpowiedź mówią o tej samej sprawie), dwa to już przepisana treść. */
const FROM_QUESTION_MIN = 2;

export function isGroundedInAnswer(label: string, answerText: string, questionText = ''): boolean {
  const text = (label ?? '').trim();
  if (!text) return false;
  // Bez odpowiedzi nie ma do czego porównywać — nie zgadujemy i niczego nie kasujemy.
  if (!(answerText ?? '').trim()) return true;
  if (sharedTokenCount(text, answerText, 4) > 0) return true;
  return sharedTokenCount(text, questionText ?? '', 4) < FROM_QUESTION_MIN;
}
