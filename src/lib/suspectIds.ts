/** Tolerancyjne rozpoznawanie odwołań do podejrzanego zwracanych przez LLM (Llama 3.3 70B).
 *  Model proszony o czyste id ("S1") regularnie oddaje "S1 — Jan Kowalski", "s1", ["S1"],
 *  {id:"S1"} albo samo nazwisko. Naiwna walidacja przez porównanie z listą id zamienia takie
 *  wskazanie na null, czyli PRAWDZIWE oskarżenie ląduje w werdykcie jako "sprawa
 *  nierozstrzygnięta" — to nie jest ostrożność, to zgubiona treść odpowiedzi modelu.
 *
 *  Moduł rozstrzyga kaskadowo (pierwsze trafienie wygrywa) i NIGDY nie zgaduje: przy dwóch
 *  podejrzanych pasujących nazwiskiem/imieniem zwraca null z powodem 'ambiguous_*'.
 *  Zwrócić może wyłącznie id faktycznie obecne w przekazanej liście podejrzanych —
 *  halucynacja typu "S4" w sprawie trzyosobowej zostaje nierozpoznana. */

import type { CharacterBrief, SuspectId } from '../types';

/** Wynik rozpoznania. `coerced` = wejście NIE było już czystym, poprawnym id — sygnał dla
 *  warstwy wyżej (telemetria jakości modelu), a nie powód do odrzucenia wskazania. */
export interface SuspectRefResolution {
  id: SuspectId | null;
  coerced: boolean;
  reason: string;
}

/** Świadome "nie wskazuję nikogo" — odróżniamy je od śmieci, bo to poprawna odpowiedź
 *  prokuratora, nie błąd parsowania (stąd `coerced: false`). */
const EXPLICIT_NULL = new Set(['', 'null', 'brak', 'none', '-', 'nieustalony']);

/** Interpunkcja zamieniana na spację, a nie kasowana: "S1—Jan" musi rozpaść się na
 *  ["s1", "jan"], żeby zadziałał wzorzec wiodącego id. Kasowanie skleiłoby to w "s1jan". */
const PUNCTUATION = /[—–\-,.:;"'«»„“”‘’()[\]]/g;

const ID_ONLY = /^s[1-4]$/;
const LEADING_ID = /^(s[1-4])\b/;

/** Normalizacja do porównań: bez znaków diakrytycznych, małymi literami, bez interpunkcji,
 *  ze zwiniętymi spacjami. NFD nie rozkłada "ł" (to osobna litera, nie l + kreska), więc
 *  mapujemy ją ręcznie — inaczej "Malinowski" od modelu nie trafiłby w "Malinowski" ze sprawy. */
function normalizeRef(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .replace(PUNCTUATION, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Zdejmuje opakowania, w które model lubi ubrać id: ["S1"], {id:"S1"}, {suspectId:"S1"},
 *  a nawet [{id:"S1"}]. Obiekt BEZ pola id zostaje nietknięty — po stringify wyjdzie z niego
 *  "[object Object]" i trafi do 'unmatched', bo śmieci nie wolno mylić z "brak wskazania". */
function unwrapRef(raw: unknown): unknown {
  let current: unknown = raw;
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(current)) {
      if (current.length === 0) return '';
      current = current[0];
      continue;
    }
    if (current !== null && typeof current === 'object') {
      const obj = current as Record<string, unknown>;
      const hasKey = 'id' in obj || 'suspectId' in obj;
      if (!hasKey) return current;
      const inner = obj.id ?? obj.suspectId;
      // {id: null} to jawne "nikogo nie wskazuję", nie uszkodzony obiekt.
      if (inner === null || inner === undefined) return '';
      current = inner;
      continue;
    }
    return current;
  }
  return current;
}

function stringifyRef(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

/** Zamienia znormalizowany token na id, ale TYLKO gdy taki podejrzany istnieje w sprawie. */
function idFromToken(token: string, available: Set<SuspectId>): SuspectId | null {
  if (!ID_ONLY.test(token)) return null;
  const id = token.toUpperCase() as SuspectId;
  return available.has(id) ? id : null;
}

function firstToken(name: string): string {
  return name.split(' ')[0] ?? '';
}

function lastToken(name: string): string {
  const parts = name.split(' ');
  return parts[parts.length - 1] ?? '';
}

/** Rozpoznaje odwołanie do podejrzanego. Kaskada: id → wiodące id → id w środku tekstu →
 *  pełne imię i nazwisko → nazwisko → imię. Dopasowania po nazwisku i imieniu wymagają
 *  JEDNOZNACZNOŚCI — dwóch braci Nowaków daje 'ambiguous_surname' i null, bo oskarżenie
 *  niewłaściwej osoby jest gorsze niż brak oskarżenia. */
export function resolveSuspectRef(raw: unknown, suspects: CharacterBrief[]): SuspectRefResolution {
  const list = Array.isArray(suspects) ? suspects.filter((s) => s && typeof s.id === 'string') : [];
  const available = new Set<SuspectId>(list.map((s) => s.id));
  // Czyste, poprawne id — jedyny przypadek, w którym niczego nie naginamy.
  const wasExact = typeof raw === 'string' && available.has(raw as SuspectId);
  const hit = (id: SuspectId, reason: string): SuspectRefResolution => ({ id, coerced: !wasExact, reason });

  const normalized = normalizeRef(stringifyRef(unwrapRef(raw)));
  // Sentinele sprawdzamy po normalizacji: "-", "—", "Brak." i "" to ten sam przypadek.
  if (EXPLICIT_NULL.has(normalized)) return { id: null, coerced: false, reason: 'explicit_null' };

  const direct = idFromToken(normalized, available);
  if (direct) return hit(direct, 'exact');

  const leading = LEADING_ID.exec(normalized);
  if (leading) {
    const id = idFromToken(leading[1], available);
    if (id) return hit(id, 'id_prefix');
  }

  const tokens = normalized.split(' ');
  for (const token of tokens) {
    const id = idFromToken(token, available);
    if (id) return hit(id, 'id_token');
  }

  const named = list
    .map((s) => ({ id: s.id, full: normalizeRef(String(s.fullName ?? '')) }))
    .filter((s) => s.full.length > 0);

  const byFullName = named.filter((s) => s.full === normalized);
  if (byFullName.length === 1) return hit(byFullName[0].id, 'full_name');

  const bySurname = named.filter((s) => lastToken(s.full) === normalized);
  if (bySurname.length === 1) return hit(bySurname[0].id, 'surname');
  if (bySurname.length > 1) return { id: null, coerced: true, reason: 'ambiguous_surname' };

  const byFirstName = named.filter((s) => firstToken(s.full) === normalized);
  if (byFirstName.length === 1) return hit(byFirstName[0].id, 'first_name');
  if (byFirstName.length > 1) return { id: null, coerced: true, reason: 'ambiguous_first_name' };

  return { id: null, coerced: true, reason: 'unmatched' };
}

/** Lista id z pola, które powinno być tablicą (np. crossWitnessSupport.confirmedBy), ale bywa
 *  pojedynczą wartością. Nierozpoznane wpisy wypadają cicho — jeden zepsuty element nie może
 *  unieważnić pozostałych. Kolejność zachowana, duplikaty usunięte. */
export function resolveSuspectRefs(raw: unknown, suspects: CharacterBrief[]): SuspectId[] {
  const items = Array.isArray(raw) ? raw : [raw];
  const out: SuspectId[] = [];
  for (const item of items) {
    const { id } = resolveSuspectRef(item, suspects);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
