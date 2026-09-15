/** Czy dowód dotyczy SAMEGO zarzucanego czynu, czy sprawy ubocznej.
 *
 *  Powód istnienia: kłamstwo wykryte przy okazaniu dowodu trafiało do raportu zawsze jako poboczne
 *  („KŁAMSTWA: 1, ISTOTNE DLA ZARZUTU: 0"), niezależnie od tego, czy osoba zaprzeczyła obecności na
 *  miejscu zbrodni w czasie zgonu, czy zatajała romans. To dwie zupełnie różne rzeczy i raport musi
 *  je rozróżniać.
 *
 *  Reguła jest CELOWO wąska i konserwatywna: „istotne dla zarzutu" wymaga wyraźnego związku
 *  z czynem, a przy jakiejkolwiek niepewności wynikiem jest „poboczne". Pomyłka w tę stronę
 *  niedoszacowuje wagi kłamstwa; pomyłka w drugą odebrałaby niewinnej osobie status „brak podstaw
 *  do zarzutu" — a to błąd znacznie droższy. */

import type { CaseData } from '../types';
import { addressKey } from './addressKey';
import { crimeSceneEvidence } from './caseAccess';
import { mentionsViolence } from './confessionSignals';
import { sharedTokenCount } from './textLabels';
import { timeToMinutes } from './timelineMerge';

type Evidence = CaseData['keyEvidence'][number];

/** Istotność kłamstwa dla zarzutu — ten sam zbiór wartości, co `detectedLies[].relevance`. */
export type EvidenceRelevance = 'charge' | 'side';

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

/** Czy godzina mieści się w oknie zgonu. Okno przechodzące przez północ („23:30–00:30") ma
 *  `from > to` i wtedy warunek jest sumą dwóch przedziałów, a nie pustym zbiorem. */
export function isWithinDeathWindow(time: string | undefined, caseData: CaseData): boolean {
  const window = deathWindowMinutes(caseData);
  const at = timeToMinutes((time ?? '').trim());
  if (!window || at === null) return false;
  return window.from <= window.to ? at >= window.from && at <= window.to : at >= window.from || at <= window.to;
}

/** Czy dowód opisuje miejsce zdarzenia.
 *
 *  1. Ten sam adres (ulica i numer, w dowolnym zapisie) — dowód jest z miejsca zdarzenia.
 *  2. Inaczej porównanie treści: etykieta i opis dowodu z etykietą i opisem miejsca ujawnienia,
 *     rdzenie 4-literowe („biuro" i „biura" to to samo miejsce). Pola adresu są tu CELOWO pominięte —
 *     to przez nie sąsiedni budynek na tej samej ulicy liczył się jako miejsce zbrodni. Wymagane DWA
 *     wspólne elementy: jeden bywa przypadkowy. */
function describesCrimeScene(evidence: Evidence, caseData: CaseData): boolean {
  const scene = crimeSceneEvidence(caseData);
  if (!scene || scene.id === evidence.id) return false;
  // Sprawy wbudowane trzymają adres tylko w `location.address`, sprawy z edytora — w `address`.
  const sceneKey = addressKey(scene.address ?? scene.location?.address);
  if (sceneKey && addressKey(evidence.address ?? evidence.location?.address) === sceneKey) return true;
  const place = `${scene.label ?? ''} ${scene.description ?? ''}`;
  if (!place.trim()) return false;
  const text = `${evidence.label ?? ''} ${evidence.description ?? ''}`;
  return sharedTokenCount(text, place, 4) >= 2;
}

/** Istotność dowodu dla zarzutu. `charge` tylko wtedy, gdy dowód wiąże się z samym czynem:
 *  opisuje przemoc, wskazuje miejsce zdarzenia albo jest umiejscowiony w oknie zgonu. */
export function evidenceRelevance(evidence: Evidence | undefined, caseData: CaseData): EvidenceRelevance {
  if (!evidence) return 'side';
  const text = `${evidence.label ?? ''} ${evidence.description ?? ''}`;
  if (mentionsViolence(text)) return 'charge';
  if (describesCrimeScene(evidence, caseData)) return 'charge';
  if (isWithinDeathWindow(evidence.time, caseData)) return 'charge';
  return 'side';
}
