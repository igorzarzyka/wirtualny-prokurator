import React, { useMemo, useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import L from 'leaflet';
import { CaseData, GeoLocation } from '../../types';
import { LocationMention } from '../../App';
import { geocodeLocation } from '../../agents/Geocoder';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { cn } from '../../lib/cn';

// Fix default marker icon paths (Vite/Leaflet interop).
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const SUSPECT_HEX: Record<string, string> = {
  amber: '#f59e0b',
  cyan: '#06b6d4',
  rose: '#f43f5e',
  violet: '#8b5cf6',
  emerald: '#10b981',
};

type Prominence = 'mentioned' | 'cited' | 'crime';

/** Buduje kolorową ikonę markera SVG. Kolor przekazujemy w hex (kolor osoby). */
function coloredIcon(color: string, prominence: Prominence): L.DivIcon {
  const sizeMap = { mentioned: 28, cited: 32, crime: 38 };
  const size = sizeMap[prominence];
  const ring = prominence === 'crime' ? '3px solid #fecaca' : '2px solid #f8fafc';
  const bg = prominence === 'crime' ? '#dc2626' : color;
  const innerDot = `<div style="
      width: ${size / 3}px; height: ${size / 3}px;
      background: #f8fafc; border-radius: 50%;
      transform: rotate(45deg);
    "></div>`;
  return L.divIcon({
    html: `<div style="
      width: ${size}px; height: ${size}px;
      background: ${bg};
      border: ${ring};
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      box-shadow: 0 2px 6px rgba(0,0,0,0.6);
      display: flex; align-items: center; justify-content: center;
    ">${innerDot}</div>`,
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size],
  });
}

interface MentionEntry {
  suspectId: string;
  suspectName: string;
  suspectColorKey: string;
  suspectColorHex: string;
  quote: string;
}

/** Jeden dowód/zdarzenie znalezione w tym miejscu — kilka może współistnieć na jednym pinie. */
interface EvidenceContribution {
  label: string;
  description: string;
  time?: string;
}

interface MapMarker {
  id: string;
  location: GeoLocation;
  label: string;
  color: string;                 // hex — kolor markera
  prominence: Prominence;
  time?: string;
  mentions: MentionEntry[];              // pełna historia wspomnień z cytatami
  contributions: EvidenceContribution[]; // WSZYSTKIE dowody/zdarzenia znalezione w tym miejscu
}

interface Props {
  caseData: CaseData;
  citedEvidenceIds: string[];
  locationMentions: LocationMention[];
  /** Najechanie na pin — App podświetla powiązane zdarzenia/pasma na osi czasu,
   *  tym samym mechanizmem co hover na węźle grafu. */
  onMarkerHover?: (marker: { id: string; label: string } | null) => void;
}

const FitBounds: React.FC<{ points: L.LatLngExpression[] }> = ({ points }) => {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 13);
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  }, [points, map]);
  return null;
};

/** Dolatuje do wybranego markera i otwiera jego popup — reaguje na kliknięcie karty
 *  w panelu listy miejsc, więc użytkownik nie musi trafić w małą pinezkę na mapie. */
const FlyToSelected: React.FC<{
  selectedId: string | null;
  markers: MapMarker[];
  markerRefs: React.MutableRefObject<Map<string, L.Marker>>;
}> = ({ selectedId, markers, markerRefs }) => {
  const map = useMap();
  useEffect(() => {
    if (!selectedId) return;
    const marker = markers.find((m) => m.id === selectedId);
    if (!marker) return;
    map.flyTo([marker.location.lat, marker.location.lng], 16, { duration: 0.6 });
    const t = setTimeout(() => markerRefs.current.get(selectedId)?.openPopup(), 400);
    return () => clearTimeout(t);
  }, [selectedId, markers, map, markerRefs]);
  return null;
};

/** Znajduje evidence miejsca zbrodni (heurystyka po id/label). */
function findCrimeEvidence(caseData: CaseData) {
  return (
    caseData.keyEvidence.find((e) => e.id === 'ev-ofiara') ??
    caseData.keyEvidence.find((e) => e.label.toLowerCase().includes('ofiar')) ??
    caseData.keyEvidence.find((e) => e.location)
  );
}

export const CaseMap: React.FC<Props> = ({ caseData, citedEvidenceIds, locationMentions, onMarkerHover }) => {
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const markerRefs = useRef<Map<string, L.Marker>>(new Map());

  // Geokodowanie na żywo: świadek wspomina miejsce, którego nikt nie wpisał z góry do sprawy —
  // prokurator (Parser) je wyłapuje z zeznania, a tu zamieniamy nazwę na współrzędne przez
  // darmowe Nominatim. `undefined` = jeszcze nie sprawdzone, `null` = nie znaleziono.
  const [geocoded, setGeocoded] = useState<Record<string, GeoLocation | null>>({});
  useEffect(() => {
    const known = caseData.knownLocations ?? {};
    const names: string[] = Array.from(new Set(locationMentions.map((m) => m.name)));
    const pending: string[] = names.filter((name) => !known[name] && geocoded[name] === undefined);
    if (pending.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const name of pending) {
        const loc = await geocodeLocation(name, caseData.mapConfig?.center);
        if (cancelled) return;
        setGeocoded((prev) => ({ ...prev, [name]: loc }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationMentions, caseData]);

  const markers = useMemo<MapMarker[]>(() => {
    const cited = new Set(citedEvidenceIds);
    const crimeEv = findCrimeEvidence(caseData);
    const suspectById = new Map<string, (typeof caseData.suspects)[number]>(
      caseData.suspects.map((s) => [s.id, s] as const)
    );
    const known: Record<string, GeoLocation> = caseData.knownLocations ?? {};

    // Grupuj wspomnienia po nazwie miejsca (zachowując kolejność).
    const mentionsByLocation = new Map<string, MentionEntry[]>();
    for (const m of locationMentions) {
      const suspect = suspectById.get(m.suspectId);
      if (!suspect) continue;
      const entry: MentionEntry = {
        suspectId: m.suspectId,
        suspectName: suspect.fullName.split(' ')[0],
        suspectColorKey: suspect.color,
        suspectColorHex: SUSPECT_HEX[suspect.color] ?? '#94a3b8',
        quote: m.quote,
      };
      const arr = mentionsByLocation.get(m.name) ?? [];
      arr.push(entry);
      mentionsByLocation.set(m.name, arr);
    }

    // Wkłady przy tej samej współrzędnej SCALAJĄ SIĘ w jeden pin zamiast znikać —
    // gęsta lokalizacja zbrodni (np. jedno piętro biurowca z kilkoma dowodami) to normalny
    // przypadek, nie wyjątek; poprzednia wersja milcząco gubiła wszystko poza pierwszym wkładem.
    const keyOf = (loc: GeoLocation) => `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
    const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
    const byCoord = new Map<string, MapMarker>();

    const ensureMarker = (loc: GeoLocation, id: string): MapMarker => {
      const key = keyOf(loc);
      let m = byCoord.get(key);
      if (!m) {
        m = { id, location: loc, label: '', color: '#94a3b8', prominence: 'mentioned', mentions: [], contributions: [] };
        byCoord.set(key, m);
      }
      return m;
    };
    const promote = (m: MapMarker, prominence: Prominence, label: string, color: string, time: string | undefined) => {
      if (m.label === '' || rank[prominence] > rank[m.prominence]) {
        m.prominence = prominence;
        m.label = label;
        m.color = color;
        m.time = time;
      }
    };

    // 1. Miejsce odnalezienia ciała — anchor sprawy, zawsze najsilniejszy wkład w danym miejscu.
    if (crimeEv?.location) {
      const m = ensureMarker(crimeEv.location, crimeEv.id);
      promote(m, 'crime', 'Miejsce odnalezienia ciała', '#dc2626', crimeEv.time);
      m.contributions.push({ label: crimeEv.label, description: crimeEv.description, time: crimeEv.time });
    }

    // 2. Cytowane dowody z lokalizacją — kolor podejrzanego; dopisują się do istniejącego pinu.
    for (const e of caseData.keyEvidence) {
      if (!e.location) continue;
      if (e.id === crimeEv?.id) continue;
      if (!cited.has(e.id)) continue;
      const primarySuspect = caseData.suspects.find((s) => e.suspectIds.includes(s.id));
      const color = primarySuspect ? SUSPECT_HEX[primarySuspect.color] ?? '#94a3b8' : '#94a3b8';
      const m = ensureMarker(e.location, e.id);
      promote(m, 'cited', e.label, color, e.time);
      m.contributions.push({ label: e.label, description: e.description, time: e.time });
    }

    // 3. Wymienione przez świadków — dopisują cytaty do istniejącego pinu w tym miejscu
    //    (np. to samo biuro co miejsce zbrodni) albo tworzą nowy, gdy miejsce jest odrębne.
    //    `known` = szybka ścieżka (stare/demo sprawy z wpisanymi miejscami), `geocoded` = żywe
    //    geokodowanie nazw, których nikt nie wpisał z góry — normalny przypadek dla realnej sprawy.
    for (const [name, entries] of mentionsByLocation) {
      const loc = known[name] ?? geocoded[name];
      if (!loc) continue;
      const last = entries[entries.length - 1];
      const m = ensureMarker(loc, `loc-${name}`);
      promote(m, 'mentioned', name, last.suspectColorHex, undefined);
      m.mentions.push(...entries);
    }

    return Array.from(byCoord.values());
  }, [caseData, citedEvidenceIds, locationMentions, geocoded]);

  const center: L.LatLngExpression = caseData.mapConfig
    ? [caseData.mapConfig.center.lat, caseData.mapConfig.center.lng]
    : [52.23, 21.01];
  const zoom = caseData.mapConfig?.zoom ?? 12;

  const points: L.LatLngExpression[] = markers.map((m) => [m.location.lat, m.location.lng]);
  const citedCount = markers.filter((m) => m.prominence === 'cited').length;
  const mentionedCount = markers.filter((m) => m.prominence === 'mentioned').length;

  return (
    <div className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 relative overflow-hidden">
      <div className="absolute top-3 left-4 z-[1000] pointer-events-none">
        <h3 className="text-[10px] font-bold text-slate-300 uppercase tracking-widest flex items-center gap-2 font-mono bg-slate-950/80 px-2 py-1 rounded">
          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
          Mapa Sprawy — {markers.length} miejsc • {citedCount} cytowanych • {mentionedCount} wymienionych
        </h3>
      </div>

      {/* Legenda */}
      <div className="absolute bottom-3 left-4 z-[1000] pointer-events-none flex flex-col gap-1 bg-slate-950/80 px-2 py-1.5 rounded text-[9px] font-mono uppercase tracking-widest">
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600" /> Miejsce zbrodni
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Dowód konfrontacji
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          Kolor osoby = kto wspomniał
        </span>
      </div>

      {markers.length === 0 && (
        <EmptyStateOverlay variant="pill">Oczekiwanie na wskazanie miejsc w zeznaniach…</EmptyStateOverlay>
      )}

      {/* Stały panel listy miejsc — bez niego trzeba zgadnąć, że warto kliknąć małą pinezkę,
          żeby zobaczyć np. 5 dowodów scalonych w jednym punkcie (jedna lokalizacja zbrodni). */}
      {markers.length > 0 && (
        <div
          className={cn(
            'absolute top-3 right-4 z-[1000] transition-all',
            panelCollapsed ? 'w-8' : 'w-[280px] max-h-[calc(100%-5rem)]'
          )}
        >
          <button
            type="button"
            onClick={() => setPanelCollapsed((v) => !v)}
            className="absolute -left-3 top-0 z-10 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-full p-1 text-slate-300"
            title={panelCollapsed ? 'Pokaż listę miejsc' : 'Zwiń listę miejsc'}
          >
            {panelCollapsed ? <ChevronLeft className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
          {!panelCollapsed && (
            <div className="bg-slate-950/90 border border-slate-700 rounded-lg p-2 pl-4 space-y-2 overflow-y-auto max-h-[calc(100vh-8rem)] shadow-xl">
              <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500 px-1">
                Miejsca na mapie ({markers.length})
              </div>
              {markers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMarkerId(m.id)}
                  className={cn(
                    'w-full text-left rounded-md border px-2 py-1.5 transition-colors',
                    selectedMarkerId === m.id
                      ? 'border-cyan-500/60 bg-cyan-500/10'
                      : 'border-slate-700 bg-slate-900/60 hover:bg-slate-800/60'
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: m.prominence === 'crime' ? '#dc2626' : m.color }}
                    />
                    <span className="text-[11px] font-bold text-slate-200 truncate">{m.label}</span>
                  </div>
                  <div className="text-[9px] text-slate-500 truncate pl-3.5">{m.location.address}</div>
                  {m.contributions.length > 0 && (
                    <div className="pl-3.5 mt-1 space-y-0.5">
                      {m.contributions.map((c, i) => (
                        <div key={i} className="text-[9px] text-slate-400 truncate">
                          • {c.label}{c.time ? ` (${c.time})` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                  {m.mentions.length > 0 && (
                    <div className="text-[9px] text-slate-500 pl-3.5 mt-0.5">
                      Wspomnieli: {m.mentions.map((mn) => mn.suspectName).join(', ')}
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <MapContainer
        center={center}
        zoom={zoom}
        style={{ height: '100%', width: '100%' }}
        scrollWheelZoom={true}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={points} />
        <FlyToSelected selectedId={selectedMarkerId} markers={markers} markerRefs={markerRefs} />
        {markers.map((m) => (
          <Marker
            key={m.id}
            position={[m.location.lat, m.location.lng]}
            icon={coloredIcon(m.color, m.prominence)}
            ref={(ref) => {
              if (ref) markerRefs.current.set(m.id, ref);
              else markerRefs.current.delete(m.id);
            }}
            eventHandlers={{
              mouseover: () => onMarkerHover?.({ id: m.id, label: m.label }),
              mouseout: () => onMarkerHover?.(null),
            }}
          >
            <Popup>
              <div className="text-xs" style={{ minWidth: 240, maxWidth: 320 }}>
                <div className="font-bold text-slate-900 mb-0.5">{m.label}</div>
                <div className="text-slate-600 text-[11px] mb-1">{m.location.address}</div>
                {m.time && (
                  <div className="text-[10px] text-slate-500 italic mb-1">Godzina zdarzenia: {m.time}</div>
                )}
                {m.contributions.length > 0 && (
                  <div className="border-t border-slate-200 pt-1 space-y-1.5 mb-1">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                      {m.contributions.length > 1 ? `Znaleziono tutaj (${m.contributions.length}):` : 'Dowód:'}
                    </div>
                    {m.contributions.map((c, i) => (
                      <div key={i} className="text-[11px]">
                        <span className="font-bold text-slate-800">{c.label}</span>
                        {c.time && <span className="text-slate-500 italic"> ({c.time})</span>}
                        <div className="text-slate-700">{c.description}</div>
                      </div>
                    ))}
                  </div>
                )}
                {m.mentions.length > 0 && (
                  <div className="border-t border-slate-200 pt-1 space-y-1.5">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">Wspomnieli:</div>
                    {m.mentions.map((mn, i) => (
                      <div key={i} className="text-[11px]">
                        <span
                          className="font-bold mr-1"
                          style={{ color: mn.suspectColorHex }}
                        >
                          [{mn.suspectId}] {mn.suspectName}:
                        </span>
                        <span className="text-slate-700 italic">„{mn.quote}"</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
};
