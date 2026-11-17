/** Współrzędne miejsc mapy: adresy dowodów i nazwy z zeznań, ustalane w trakcie przesłuchania. */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaseData, GeoLocation, LocationMention } from '../../types';
import { resolveLocation, resolveMention } from '../../agents/Geocoder';
import { crimeSceneEvidence } from '../../lib/caseAccess';
import { caseCentre, matchMentionToEvidence } from '../../lib/mapMarkers';
import type { UnlocatedEvidence } from './MapPlacesPanel';

/** Ile razy i po jakim czasie ponawiamy geokodowanie adresu po błędzie usługi. */
const GEO_MAX_RETRIES = 3;
const GEO_RETRY_MS = 4000;

/** Dowody z adresem, które mają być na mapie, a nie mają jeszcze wyniku. Kolejność stała (po id). */
function pendingEvidence(
  caseData: CaseData,
  citedTargets: Record<string, string>,
  mentionEvidence: Record<string, string>,
  evidenceGeo: Record<string, GeoLocation | null>
): CaseData['keyEvidence'] {
  const sceneId = crimeSceneEvidence(caseData)?.id;
  const wanted = new Set(Object.values(mentionEvidence));
  return (caseData.keyEvidence ?? [])
    .filter(
      (e) =>
        !e.location &&
        (e.address ?? '').trim() !== '' &&
        (e.id in citedTargets || e.id === sceneId || wanted.has(e.id)) &&
        evidenceGeo[e.id] === undefined
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

export interface MapPlaces {
  evidenceGeo: Record<string, GeoLocation | null>;
  mentionGeo: Record<string, GeoLocation | null>;
  /** Nazwy miejsc z zeznań, bez powtórzeń. */
  mentionNames: string[];
  /** Nazwy bez dowodu i bez wyniku w obszarze sprawy. */
  unlocatedMentions: string[];
  /** Dowody z adresem bez ustalonych współrzędnych. */
  unlocatedEvidence: UnlocatedEvidence[];
}

export function useMapPlaces(
  caseData: CaseData,
  citedTargets: Record<string, string>,
  locationMentions: LocationMention[]
): MapPlaces {
  const mentionNames = useMemo(() => Array.from(new Set(locationMentions.map((m) => m.name))), [locationMentions]);
  // Nazwa ze zeznania opisana dowodem dostaje lokalizację tego dowodu.
  const mentionEvidence = useMemo(() => {
    const out: Record<string, string> = {};
    const known = caseData.knownLocations ?? {};
    for (const name of mentionNames) {
      if (known[name]) continue;
      const ev = matchMentionToEvidence(name, caseData);
      if (ev) out[name] = ev.id;
    }
    return out;
  }, [mentionNames, caseData]);
  const mentionEvidenceKey = Object.values(mentionEvidence).sort().join('|');

  // Adresy dowodów geokodujemy w trakcie przesłuchania — tylko te, które mają się pojawić na mapie.
  const [evidenceGeo, setEvidenceGeo] = useState<Record<string, GeoLocation | null>>({});
  const citedKey = Object.keys(citedTargets).sort().join('|');
  // Ponowienia liczone osobno dla każdego adresu.
  const [geoAttempt, setGeoAttempt] = useState(0);
  const retriesLeft = useRef(new Map<string, number>());
  const scheduleRetry = (key: string) => {
    const left = retriesLeft.current.get(key) ?? GEO_MAX_RETRIES;
    if (left <= 0) return;
    retriesLeft.current.set(key, left - 1);
    window.setTimeout(() => setGeoAttempt((n) => n + 1), GEO_RETRY_MS);
  };
  useEffect(() => {
    const pending = pendingEvidence(caseData, citedTargets, mentionEvidence, evidenceGeo);
    if (pending.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const e of pending) {
        const res = await resolveLocation(e.address as string, caseData.mapConfig?.center);
        if (cancelled) return;
        // Błąd usługi to nie „nie znaleziono” — wracamy do adresu później.
        if (res.kind === 'retry') {
          scheduleRetry(`ev:${e.id}`);
          return;
        }
        setEvidenceGeo((prev) => ({ ...prev, [e.id]: res.kind === 'located' ? res.location : null }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseData, citedKey, mentionEvidenceKey, geoAttempt]);

  // Nazwy z zeznań bez dowodu geokodujemy tylko w obszarze sprawy.
  const evidencePending = pendingEvidence(caseData, citedTargets, mentionEvidence, evidenceGeo).length > 0;
  const centre = caseCentre(caseData, evidenceGeo);
  const centreKey = centre ? `${centre.lat.toFixed(4)},${centre.lng.toFixed(4)}` : '';
  const [mentionGeo, setMentionGeo] = useState<Record<string, GeoLocation | null>>({});
  useEffect(() => {
    // Środek sprawy musi być ustalony przed szukaniem nazw z zeznań.
    if (!centre || evidencePending) return;
    const known = caseData.knownLocations ?? {};
    const pending = mentionNames
      .filter((name) => !known[name] && !mentionEvidence[name] && mentionGeo[name] === undefined)
      .sort();
    if (pending.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const name of pending) {
        const res = await resolveMention(name, centre);
        if (cancelled) return;
        if (res.kind === 'retry') {
          scheduleRetry(`name:${name}`);
          return;
        }
        setMentionGeo((prev) => ({ ...prev, [name]: res.kind === 'located' ? res.location : null }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionNames, mentionEvidenceKey, centreKey, caseData, evidencePending, geoAttempt]);

  const unlocatedMentions = mentionNames.filter(
    (name) => !(caseData.knownLocations ?? {})[name] && !mentionEvidence[name] && (mentionGeo[name] === null || !centre)
  );

  const unlocatedEvidence = useMemo(() => {
    const sceneId = crimeSceneEvidence(caseData)?.id;
    return (caseData.keyEvidence ?? [])
      .filter(
        (e) =>
          (e.id in citedTargets || e.id === sceneId) &&
          !e.location &&
          (e.address ?? '').trim() !== '' &&
          !evidenceGeo[e.id]
      )
      .map((e): UnlocatedEvidence => ({
        id: e.id,
        label: e.label,
        address: e.address,
        geoStatus: evidenceGeo[e.id] === null ? 'not_found' : 'pending',
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseData, citedKey, evidenceGeo]);

  return { evidenceGeo, mentionGeo, mentionNames, unlocatedMentions, unlocatedEvidence };
}
