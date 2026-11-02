/**
 * Pamięć faktów z akt, żeby ten sam materiał dawał te same fakty w każdym przebiegu. Klucz to skrót treści
 * dowodów, osób i ofiary — zmiana dowodu w edytorze daje nowy odczyt. Bez localStorage odczyt odbywa się raz na
 * sesję.
 */

import type { CaseData } from '../types';
import { withPlaceSites, type CaseRegistry, type Fact } from './facts';
import { groundEvidencePersons, withEvidenceMeetings } from './factNormalize';

export interface EvidenceFactsData {
  registry: CaseRegistry;
  facts: Fact[];
}

/** Wersja schematu faktów — zmiana unieważnia stare wpisy. */
const SCHEMA_VERSION = 8;
const PREFIX = 'wp:evidenceFacts:';

/** FNV-1a 32-bit — krótki skrót tekstu. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Klucz: wersja schematu i skrót treści. */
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
    // Teren miejsc i osoby w faktach z akt liczymy od nowa, więc zmiana reguł działa też dla zapisanych faktów.
    const grounded = groundEvidencePersons(parsed.facts, caseData);
    const registry = withPlaceSites(parsed.registry, grounded, caseData?.keyEvidence ?? []);
    const facts = withEvidenceMeetings(grounded.filter((f) => !f.id.includes('~')), registry, caseData);
    const data: EvidenceFactsData = { ...parsed, facts, registry };
    memory.set(key, data);
    return data;
  } catch {
    return null;
  }
}

/** `persist: false` — wynik tylko na tę sesję. */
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
