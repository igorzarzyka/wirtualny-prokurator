/**
 * Migracja zapisanej sprawy do aktualnego formatu (id oddzielone od caseCode, pole `kind`, nowe nazwy pól
 * scenariusza, współrzędne). Migracja jest idempotentna, bo biegnie przy każdym odczycie. Nie zgadujemy niczego
 * z tekstu autora — poza płcią sprzeczną z formą imienia i nazwiska (krok 6), której autor nie potwierdził.
 */

import type { CaseData } from '../types';
import { newCaseId } from './caseIdentity';
import { countLabel } from './plural';
import { genderSignal } from './polishNames';

type Evidence = CaseData['keyEvidence'][number];

/** Wynik migracji. `notes` opisuje tylko zmiany widoczne dla użytkownika. */
export interface CaseMigrationResult {
  case: CaseData;
  notes: string[];
}

/**
 * Id dowodu z miejscem znalezienia ciała w dwóch sprawach wbudowanych — tylko do jednorazowej naprawy zapisów
 * sprzed pola `kind`.
 */
const LEGACY_SCENE_EVIDENCE_ID = 'ev-ofiara';

/** Tolerancja porównania ze środkiem mapy (1e-6 stopnia ≈ 10 cm). */
const CENTRE_EPSILON = 1e-6;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

/** Liczba z pola JSON (także zapisana jako tekst). NaN i Infinity odpadają. */
function toFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function readPoint(v: unknown): { lat: number; lng: number } | null {
  if (!isPlainRecord(v)) return null;
  const lat = toFiniteNumber(v.lat);
  const lng = toFiniteNumber(v.lng);
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

/**
 * Minimalne sprawdzenie kształtu: odrzuca śmieci, a braki zostawia migracji. Wymagany tytuł albo sygnatura;
 * `suspects` i `keyEvidence`, jeśli są, muszą być tablicami.
 */
function isCaseShaped(raw: unknown): raw is Record<string, unknown> {
  if (!isPlainRecord(raw)) return false;
  if (!isNonEmptyString(raw.caseTitle) && !isNonEmptyString(raw.caseCode)) return false;
  if (raw.suspects !== undefined && raw.suspects !== null && !Array.isArray(raw.suspects)) return false;
  if (raw.keyEvidence !== undefined && raw.keyEvidence !== null && !Array.isArray(raw.keyEvidence)) return false;
  return true;
}

/** Krok 1 — truthful/privateNotes → scenarioTruthful/scenarioNotes. Wpis, który nie jest obiektem, jest pomijany. */
function migrateLegacySuspectFields(c: CaseData): CaseData {
  const suspects = (c.suspects ?? []).map((s: any) => {
    if (!s || typeof s !== 'object') return s;
    if (s.scenarioNotes !== undefined || s.scenarioTruthful !== undefined) return s;
    if (s.truthful === undefined && s.privateNotes === undefined) return s;
    const { truthful, privateNotes, ...rest } = s;
    return { ...rest, scenarioTruthful: truthful, scenarioNotes: privateNotes };
  });
  return { ...c, suspects };
}

/** Kroki 3–5 dla jednego dowodu. Zwraca dowód i informację, czy usunięto współrzędne. */
function migrateEvidence(raw: any, centre: { lat: number; lng: number } | null): { evidence: Evidence; coordsStripped: boolean } {
  const kind: Evidence['kind'] =
    raw.kind === 'scene' || raw.kind === 'exhibit'
      ? raw.kind
      : raw.id === LEGACY_SCENE_EVIDENCE_ID
        ? 'scene'
        : 'exhibit';

  const hasLocation = raw.location !== undefined && raw.location !== null;
  const point = readPoint(raw.location);
  const locationAddress = isPlainRecord(raw.location) && isNonEmptyString(raw.location.address) ? raw.location.address.trim() : null;

  // Współrzędne dokładnie w środku mapy wstawiał dawny edytor — usuwamy je, tak samo jak nieczytelne.
  const fabricated = hasLocation && (point === null || (centre !== null && Math.abs(point.lat - centre.lat) <= CENTRE_EPSILON && Math.abs(point.lng - centre.lng) <= CENTRE_EPSILON));

  const { location, ...rest } = raw;
  const out: any = { ...rest, kind };
  // Krok 4/5 — adres zostaje: najpierw wpisany przez autora, potem ten z lokalizacji.
  const address = isNonEmptyString(raw.address) ? raw.address : locationAddress;
  if (address !== null) out.address = address;
  else delete out.address;
  if (hasLocation && !fabricated) out.location = location;

  return { evidence: out as Evidence, coordsStripped: fabricated };
}

/** Doprowadza zapis sprawy do aktualnego formatu. `null`, gdy rekord nie jest sprawą. */
export function migrateCase(raw: unknown): CaseMigrationResult | null {
  if (!isCaseShaped(raw)) return null;

  const notes: string[] = [];
  const base = migrateLegacySuspectFields(raw as unknown as CaseData);

  // Krok 2 — brak id: zapis sprzed oddzielenia id od caseCode.
  const id = isNonEmptyString((base as any).id) ? (base as any).id : newCaseId();

  const centre = readPoint((base.mapConfig as any)?.center);

  const rawEvidence = Array.isArray(base.keyEvidence) ? base.keyEvidence : [];
  const usable = rawEvidence.filter((e: any) => isPlainRecord(e));
  const emptyEntries = rawEvidence.length - usable.length;

  let coordsStripped = 0;
  const keyEvidence = usable.map((e: any) => {
    const { evidence, coordsStripped: stripped } = migrateEvidence(e, centre);
    if (stripped) coordsStripped += 1;
    return evidence;
  });

  if (emptyEntries > 0) {
    notes.push(`Usunięto ${countLabel(emptyEntries, 'pusty wpis dowodowy', 'puste wpisy dowodowe', 'pustych wpisów dowodowych')}.`);
  }
  if (coordsStripped > 0) {
    notes.push(`${countLabel(coordsStripped, 'dowód', 'dowody', 'dowodów')}: adres bez potwierdzonych współrzędnych.`);
  }

  const suspects = Array.isArray(base.suspects) ? base.suspects.map((s) => migrateGender(s, notes)) : base.suspects;

  return { case: { ...base, id, keyEvidence, suspects }, notes };
}

/**
 * Krok 6 — płeć sprzeczna z formą imienia lub nazwiska (dawny formularz wstawiał domyślnie „mężczyzna”).
 * Poprawiamy tylko płeć niepotwierdzoną przez autora i zostawiamy notatkę.
 */
function migrateGender(s: CaseData['suspects'][number], notes: string[]): CaseData['suspects'][number] {
  if (!isPlainRecord(s) || s.genderConfirmed === true || typeof s.fullName !== 'string') return s;
  const signal = genderSignal(s.fullName);
  if (!signal || signal.strength !== 'strong' || signal.gender === s.gender) return s;
  const label = signal.gender === 'F' ? 'kobieta' : 'mężczyzna';
  notes.push(`${s.id} ${s.fullName}: płeć poprawiona na „${label}" — zapisana nie pasowała do imienia i nazwiska. Sprawdź w edytorze.`);
  return { ...s, gender: signal.gender };
}
