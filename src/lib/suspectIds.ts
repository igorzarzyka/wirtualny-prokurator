/**
 * Rozpoznawanie odwołań do podejrzanego w odpowiedzi modelu („S1 — Jan Kowalski”, „s1”, ["S1"], {id:"S1"}, samo
 * nazwisko). Kolejne reguły, pierwsze trafienie wygrywa. Przy niejednoznacznym dopasowaniu zwraca null; zwraca
 * tylko id z listy podejrzanych.
 */

import type { CharacterBrief, SuspectId } from '../types';

/** Wynik rozpoznania. `coerced` — wejście nie było czystym id. */
export interface SuspectRefResolution {
  id: SuspectId | null;
  coerced: boolean;
  reason: string;
}

/** Świadome „nikogo nie wskazuję” — poprawna odpowiedź (`coerced: false`). */
const EXPLICIT_NULL = new Set(['', 'null', 'brak', 'none', '-', 'nieustalony']);

/** Interpunkcja zamieniana na spację, żeby „S1—Jan” dało ["s1", "jan"]. */
const PUNCTUATION = /[—–\-,.:;"'«»„“”‘’()[\]]/g;

const ID_ONLY = /^s[1-4]$/;
const LEADING_ID = /^(s[1-4])\b/;

/** Normalizacja: bez diakrytyków, małe litery, bez interpunkcji. „ł” mapujemy ręcznie (NFD go nie rozkłada). */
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

/** Zdejmuje opakowania id: ["S1"], {id:"S1"}, {suspectId:"S1"}. Obiekt bez id zostaje. */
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
      // {id: null} to „nikogo nie wskazuję”.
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

/** Token → id, tylko gdy taki podejrzany istnieje. */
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

/**
 * Rozpoznaje odwołanie do podejrzanego: id → id na początku → id w tekście → imię i nazwisko → nazwisko → imię.
 * Dopasowanie po nazwisku i imieniu musi być jednoznaczne.
 */
export function resolveSuspectRef(raw: unknown, suspects: CharacterBrief[]): SuspectRefResolution {
  const list = Array.isArray(suspects) ? suspects.filter((s) => s && typeof s.id === 'string') : [];
  const available = new Set<SuspectId>(list.map((s) => s.id));
  // Czyste, poprawne id.
  const wasExact = typeof raw === 'string' && available.has(raw as SuspectId);
  const hit = (id: SuspectId, reason: string): SuspectRefResolution => ({ id, coerced: !wasExact, reason });

  const normalized = normalizeRef(stringifyRef(unwrapRef(raw)));
  // „-”, „—”, „Brak.” i „” to ten sam przypadek.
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
