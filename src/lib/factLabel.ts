/** Podpis faktu — jedna reguła dla osi czasu, grafu i raportu.
 *
 *  Podpis od modelu („fraza nominalna") zostaje, gdy jest nazwą faktu. Gdy go brak albo jest
 *  przepisanym zdaniem świadka, podpis składa się z pól faktu: rodzaj (predykat) i to, czego
 *  dotyczy (miejsce, osoba, przedmiot) — z rejestru sprawy, a nie ze słów odpowiedzi. */

import type { CaseData } from '../types';
import { sameWordForm, type CaseRegistry, type Fact } from './facts';
import { cap, isWeakLabel, sharedTokenCount } from './textLabels';

const DEFAULT_LABEL: Record<Fact['predicate'], string> = {
  presence: 'Pobyt',
  arrival: 'Przyjście',
  departure: 'Wyjście',
  contact: 'Kontakt',
  sighting: 'Obserwacja',
  possession: 'Przedmiot',
  action: 'Czynność',
  violence: 'Atak',
  knowledge: 'Wiedza',
  relation: 'Relacja',
};

/** Rodzaj czynności jako rzeczownik — ta sama nazwa na osi, w grafie i w raporcie. */
export const ACTION_KIND: Record<NonNullable<Fact['actionType']>, string> = {
  take: 'Zabranie',
  return: 'Zwrot',
  give: 'Przekazanie',
  conceal: 'Zacieranie śladów',
  send: 'Wysłanie',
  use: 'Użycie',
  other: 'Czynność',
};

/** Nazwa swobodna (`other:<nazwa>`) jest zapisana małymi literami — imiona i nazwiska osób sprawy wracają
 *  do wielkiej litery w każdej odmianie („samochód jana nowaka" → „samochód Jana Nowaka"). Słowa krótsze
 *  niż 4 litery pomijamy — przy krótkich nazwiskach podobieństwo odmiany myliłoby je ze zwykłymi słowami. */
export function restoreNames(text: string, caseData: CaseData): string {
  const parts = [...(caseData?.suspects ?? []).map((s) => s.fullName), caseData?.victim?.fullName ?? '']
    .flatMap((n) => (n ?? '').toLowerCase().split(/\s+/))
    .filter((w) => w.length >= 4);
  if (parts.length === 0) return text;
  return (text ?? '').replace(/[a-ząćęłńóśźż]+/g, (word) =>
    word.length <= 24 && parts.some((p) => sameWordForm(p, word) && Math.abs(p.length - word.length) <= 3)
      ? word.charAt(0).toLocaleUpperCase('pl-PL') + word.slice(1)
      : word
  );
}

/** Nazwa osoby po id faktu: podejrzany, ofiara albo osoba spoza listy (`other:<nazwa>`). */
export function personName(id: string | undefined, caseData: CaseData): string {
  if (!id || id === '*') return '';
  if (id === 'victim') return caseData.victim?.fullName ?? 'ofiara';
  if (id.startsWith('other:')) return restoreNames(id.slice(6), caseData);
  return caseData.suspects.find((s) => s.id === id)?.fullName ?? '';
}

/** Nazwa miejsca po kluczu: rejestr sprawy, dom osoby albo nazwa spoza rejestru. */
export function placeName(key: string | undefined, registry: CaseRegistry, caseData: CaseData): string {
  if (!key) return '';
  const home = /^dom:(.+)$/.exec(key);
  if (home) {
    // Dom, który akta znają z nazwy („dom Rudnickich"), nazywa się tak samo w każdym zeznaniu — także w zeznaniu
    // osoby, która w nim nie mieszka.
    const known = registry.places.find((p) => (p.homeOf ?? []).includes(home[1]));
    if (known) return known.name;
    const who = personName(home[1], caseData);
    return who ? `dom (${who})` : 'dom';
  }
  if (key.startsWith('other:')) return restoreNames(key.slice(6), caseData);
  return registry.places.find((p) => p.key === key)?.name ?? key;
}

function objectName(key: string | undefined, registry: CaseRegistry, caseData: CaseData): string {
  if (!key || key === '*') return '';
  const person = personName(key, caseData);
  if (person) return person;
  if (key.startsWith('other:')) return restoreNames(key.slice(6), caseData);
  return registry.objects.find((o) => o.key === key)?.name ?? '';
}

/** Podpis faktu. Miejsce ma pierwszeństwo przy położeniu, osoba/przedmiot przy pozostałych.
 *
 *  Położenie (pobyt, przyjście, wyjście) ma ZAWSZE podpis z pól faktu — rodzaj i miejsce z rejestru:
 *  model pisał tu czasowniki w złej formie („Wyszedł z domu" o kobiecie). Przy pozostałych podpis od
 *  modelu zostaje tylko wtedy, gdy dotyczy tego, co padło (ma wspólny rdzeń z cytatem) — podpis
 *  „szarpaczka" dla „szarpnąłem go" nie przechodzi. */
export function factLabel(f: Fact, registry: CaseRegistry, caseData: CaseData): string {
  const own = f.label?.trim();
  const location = f.predicate === 'presence' || f.predicate === 'arrival' || f.predicate === 'departure';
  if (own && !location && !isWeakLabel(own, f.quote) && sharedTokenCount(own, f.quote, 4) > 0) return cap(own);
  const where = placeName(f.place, registry, caseData);
  const what = objectName(f.object, registry, caseData);
  const detail = f.predicate === 'presence' || f.predicate === 'arrival' || f.predicate === 'departure' ? where || what : what || where;
  // Czynność nazwana rodzajem („Zabranie", „Zacieranie śladów"), a nie ogólnikiem „Czynność".
  const kind = f.predicate === 'action' && f.actionType ? ACTION_KIND[f.actionType] : DEFAULT_LABEL[f.predicate];
  return detail ? `${kind} — ${detail}` : kind;
}
