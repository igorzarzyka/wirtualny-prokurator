/** Pamięć faktów dowodów — ten sam materiał daje te same fakty w każdym przebiegu.
 *
 *  Fakty z akt ustala model jeden raz na sprawę. Gdyby liczyć je od nowa przy każdym przebiegu,
 *  ten sam dowód mógłby raz potwierdzać, a raz obalać tę samą wersję, a kolory i istotność
 *  zmieniałyby się między przebiegami. Klucz to skrót TREŚCI dowodów, osób i ofiary:
 *  zmiana opisu dowodu w edytorze daje nowy klucz i nową ekstrakcję, a nic innego jej nie wywołuje.
 *
 *  `localStorage` bywa niedostępny (tryb prywatny, zablokowane dane) — każdy dostęp jest w try,
 *  a brak pamięci znaczy po prostu jedną ekstrakcję na sesję. */

import type { CaseData } from '../types';
import { withPlaceSites, type CaseRegistry, type Fact } from './facts';
import { groundEvidencePersons, withEvidenceMeetings } from './factNormalize';

export interface EvidenceFactsData {
  registry: CaseRegistry;
  facts: Fact[];
}

/** Wersja schematu faktów — zmiana reguł ekstrakcji unieważnia stare wpisy. */
const SCHEMA_VERSION = 8;
const PREFIX = 'wp:evidenceFacts:';

/** FNV-1a 32-bit — krótki, deterministyczny skrót tekstu. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Klucz pamięci: wersja schematu + skrót treści, od której zależą fakty. */
export function evidenceFactsKey(caseData: CaseData): string {
  const material = {
    victim: caseData?.victim?.fullName ?? '',
    suspects: (caseData?.suspects ?? []).map((s) => [s.id, s.fullName]),
    evidence: (caseData?.keyEvidence ?? []).map((e) => [e.id, e.label, e.description, e.time ?? '', e.address ?? '', e.kind ?? '']),
  };
  return `${PREFIX}v${SCHEMA_VERSION}:${caseData?.id ?? ''}:${fnv1a(JSON.stringify(material))}`;
}

function storage(): Storage | null {
  try {
    return (globalThis as unknown as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

const memory = new Map<string, EvidenceFactsData>();

export function readEvidenceFacts(caseData: CaseData): EvidenceFactsData | null {
  const key = evidenceFactsKey(caseData);
  const hit = memory.get(key);
  if (hit) return hit;
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EvidenceFactsData;
    if (!parsed || !Array.isArray(parsed.facts) || !parsed.registry || !Array.isArray(parsed.registry.places)) return null;
    // Teren miejsc liczony od nowa z adresów akt — poprawiona reguła działa także dla faktów zapisanych
    // przed nią, bez ponownego (płatnego) odczytu dowodów przez model.
    // Tak samo osoby: fakt z akt dotyczy osoby sprawy tylko wtedy, gdy dowód ją wymienia.
    const grounded = groundEvidencePersons(parsed.facts, caseData);
    const registry = withPlaceSites(parsed.registry, grounded, caseData?.keyEvidence ?? []);
    const facts = withEvidenceMeetings(grounded.filter((f) => !f.id.includes('~')), registry);
    const data: EvidenceFactsData = { ...parsed, facts, registry };
    memory.set(key, data);
    return data;
  } catch {
    return null;
  }
}

/** `persist: false` — wynik tylko na tę sesję (niepełny odczyt akt: następna sesja spróbuje jeszcze raz). */
export function writeEvidenceFacts(caseData: CaseData, data: EvidenceFactsData, persist = true): void {
  const key = evidenceFactsKey(caseData);
  memory.set(key, data);
  if (!persist) return;
  try {
    storage()?.setItem(key, JSON.stringify(data));
  } catch {
    // Brak miejsca albo zablokowana pamięć — zostaje wpis w pamięci sesji.
  }
}

