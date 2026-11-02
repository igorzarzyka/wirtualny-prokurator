/**
 * Podpis faktu — wspólny dla osi czasu, grafu i raportu. Podpis od modelu zostaje, gdy jest nazwą faktu;
 * inaczej składamy go z pól faktu i rejestru sprawy.
 */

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

/** Rodzaj czynności jako rzeczownik. */
export const ACTION_KIND: Record<NonNullable<Fact['actionType']>, string> = {
  take: 'Zabranie',
  return: 'Zwrot',
  give: 'Przekazanie',
  conceal: 'Zacieranie śladów',
  send: 'Wysłanie',
  use: 'Użycie',
  other: 'Czynność',
};

/**
 * Nazwy swobodne są zapisane małymi literami — imiona i nazwiska osób sprawy przywracamy wielką literą. Słowa
 * krótsze niż 4 litery pomijamy.
 */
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

/** Nazwa przedmiotu z rejestru ograniczona do słów, które padły w cytacie. Gdy żadne nie padło — pełna nazwa. */
export function spokenObjectName(f: Pick<Fact, 'object' | 'quote'>, registry: CaseRegistry): string {
  const entry = registry.objects.find((o) => o.key === f.object);
  if (!entry) return '';
  const said = (f.quote ?? '').toLowerCase().split(/[^a-ząćęłńóśźż0-9]+/).filter(Boolean);
  const words = entry.name.split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => said.some((x) => sameWordForm(w.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]/g, ''), x)));
  return kept.length > 0 ? kept.join(' ') : entry.name;
}

/** Nazwa osoby po id: podejrzany, ofiara albo osoba spoza listy. */
export function personName(id: string | undefined, caseData: CaseData): string {
  if (!id || id === '*') return '';
  if (id === 'victim') return caseData.victim?.fullName ?? 'ofiara';
  if (id.startsWith('other:')) return restoreNames(id.slice(6), caseData);
  return caseData.suspects.find((s) => s.id === id)?.fullName ?? '';
}

/** Nazwa miejsca po kluczu: rejestr, dom osoby albo nazwa swobodna. */
export function placeName(key: string | undefined, registry: CaseRegistry, caseData: CaseData): string {
  if (!key) return '';
  const home = /^dom:(.+)$/.exec(key);
  if (home) {
    // Dom znany z akt pod nazwą ma tę samą nazwę w każdym zeznaniu.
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

/** Nazwa przedmiotu w podpisie. */
function factObjectLabel(f: Fact, registry: CaseRegistry, caseData: CaseData): string {
  if (f.object && registry.objects.some((o) => o.key === f.object)) return spokenObjectName(f, registry);
  return objectName(f.object, registry, caseData);
}

/**
 * Podpis faktu. Położenie zawsze z pól faktu (rodzaj i miejsce). Przy pozostałych podpis od modelu zostaje,
 * jeśli ma wspólny rdzeń z cytatem.
 */
export function factLabel(f: Fact, registry: CaseRegistry, caseData: CaseData): string {
  const own = f.label?.trim();
  const location = f.predicate === 'presence' || f.predicate === 'arrival' || f.predicate === 'departure';
  if (own && !location && !isWeakLabel(own, f.quote) && sharedTokenCount(own, f.quote, 4) > 0) return cap(own);
  const where = placeName(f.place, registry, caseData);
  const what = f.predicate === 'action' || f.predicate === 'possession' ? factObjectLabel(f, registry, caseData) : objectName(f.object, registry, caseData);
  const detail = f.predicate === 'presence' || f.predicate === 'arrival' || f.predicate === 'departure' ? where || what : what || where;
  // Czynność nazwana rodzajem, a nie ogólnikiem „Czynność”.
  const kind = f.predicate === 'action' && f.actionType ? ACTION_KIND[f.actionType] : DEFAULT_LABEL[f.predicate];
  return detail ? `${kind} — ${detail}` : kind;
}
