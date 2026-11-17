import React, { useCallback, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Popup, TileLayer, Tooltip } from 'react-leaflet';
import L from 'leaflet';
import type { CaseData, LocationMention } from '../../types';
import { crimeSceneEvidence } from '../../lib/caseAccess';
import { buildMapMarkers, mapSummary, SHARED_HEX, SUSPECT_HEX } from '../../lib/mapMarkers';
import { lastName } from '../../lib/personNames';
import { useLegendOpen } from '../../lib/legendState';
import { cn } from '../../lib/cn';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { FitBounds, FlyToSelected, SpreadShifts, fitToMarkers } from './MapControls';
import { MapLegend } from './MapLegend';
import { MapPlacesPanel } from './MapPlacesPanel';
import { MapPopupContent } from './MapPopupContent';
import { MapSummaryBar } from './MapSummaryBar';
import { pinIcon, type Shift } from './mapIcons';
import { useMapPlaces } from './useMapPlaces';

// Ścieżki domyślnych ikon Leafleta (po buildzie Vite się gubią).
delete (L.Icon.Default.prototype as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

/** Kafle OpenStreetMap; ciemny wygląd nadaje filtr w index.css. */
const TILES = {
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
};

interface Props {
  caseData: CaseData;
  /** Dowód → osoba, której go przedstawiono. Mapa rośnie razem z przesłuchaniem. */
  citedTargets: Record<string, string>;
  locationMentions: LocationMention[];
  /** Najechanie na pin — App podświetla powiązane wpisy osi czasu. */
  onMarkerHover?: (marker: { id: string; label: string } | null) => void;
}

export const CaseMap: React.FC<Props> = ({ caseData, citedTargets, locationMentions, onMarkerHover }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Najechanie na pozycję listy podświetla pinezkę, a najechanie na pinezkę — pozycję listy.
  const [listHoverId, setListHoverId] = useState<string | null>(null);
  const [pinHoverId, setPinHoverId] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [legendOpen, setLegendOpen] = useLegendOpen('map');
  const [shifts, setShifts] = useState<Map<string, Shift>>(new Map());
  const [map, setMap] = useState<L.Map | null>(null);
  const markerRefs = useRef<Map<string, L.Marker>>(new Map());

  const places = useMapPlaces(caseData, citedTargets, locationMentions);
  const citedKey = Object.keys(citedTargets).sort().join('|');
  const markers = useMemo(
    () =>
      buildMapMarkers({
        caseData,
        citedTargets,
        locationMentions,
        evidenceGeo: places.evidenceGeo,
        mentionGeo: places.mentionGeo,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [caseData, citedKey, locationMentions, places.mentionGeo, places.evidenceGeo]
  );

  const suspectById = useMemo(() => new Map(caseData.suspects.map((s) => [s.id as string, s])), [caseData]);
  const person = useCallback(
    (id: string) => {
      const s = suspectById.get(id);
      return { surname: s ? lastName(s.fullName) : id, hex: SUSPECT_HEX[s?.color ?? ''] ?? SHARED_HEX };
    },
    [suspectById]
  );
  const nameOf = useCallback((id: string) => suspectById.get(id)?.fullName ?? id, [suspectById]);

  const sceneId = crimeSceneEvidence(caseData)?.id;
  const summary = mapSummary(markers, {
    mentionNames: places.mentionNames,
    // Dowody przedstawione w przesłuchaniu, bez miejsca znalezienia ciała.
    presentedEvidence: Object.keys(citedTargets).filter((id) => id !== sceneId).length,
    unresolvedAddresses: places.unlocatedEvidence.filter((e) => e.geoStatus === 'not_found').length,
  });
  // Legenda wymienia tylko osoby z pinezką na mapie.
  const legendPeople = caseData.suspects
    .filter((s) => markers.some((m) => m.people.includes(s.id)))
    .map((s) => ({ id: s.id, name: lastName(s.fullName), hex: person(s.id).hex }));

  const center: L.LatLngExpression = caseData.mapConfig
    ? [caseData.mapConfig.center.lat, caseData.mapConfig.center.lng]
    : [52.23, 21.01];
  const zoom = caseData.mapConfig?.zoom ?? 12;
  const hasContent = markers.length > 0 || places.unlocatedEvidence.length > 0 || places.unlocatedMentions.length > 0;
  const panelOpen = hasContent && !panelCollapsed;

  return (
    <div className="case-map w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 relative overflow-hidden">
      <div
        className={cn('absolute top-3 left-14 z-[1000] pointer-events-none', panelOpen ? 'right-[316px]' : 'right-36')}
      >
        <MapSummaryBar summary={summary} />
      </div>

      <MapLegend people={legendPeople} open={legendOpen} onToggle={() => setLegendOpen(!legendOpen)} />

      {!hasContent && (
        <EmptyStateOverlay variant="pill">Oczekiwanie na wskazanie miejsc w zeznaniach…</EmptyStateOverlay>
      )}

      {hasContent && (
        <MapPlacesPanel
          markers={markers}
          selectedId={selectedId}
          highlightedId={pinHoverId}
          onSelect={setSelectedId}
          onHover={setListHoverId}
          onFitAll={() => map && fitToMarkers(map, markers, panelOpen)}
          unlocatedEvidence={places.unlocatedEvidence}
          unlocatedMentions={places.unlocatedMentions}
          person={person}
          collapsed={panelCollapsed}
          onToggle={() => setPanelCollapsed((v) => !v)}
        />
      )}

      <MapContainer ref={setMap} center={center} zoom={zoom} className="h-full w-full" scrollWheelZoom={true}>
        <TileLayer url={TILES.url} attribution={TILES.attribution} maxZoom={19} />
        <FitBounds markers={markers} panelOpen={panelOpen} />
        <FlyToSelected selectedId={selectedId} markers={markers} markerRefs={markerRefs} />
        <SpreadShifts markers={markers} onShifts={setShifts} />
        {/* Miejsce znalezienia ciała rysujemy na końcu. */}
        {[...markers]
          .sort((a, b) => (a.prominence === 'crime' ? 1 : 0) - (b.prominence === 'crime' ? 1 : 0))
          .map((m) => {
            const active = m.id === listHoverId || m.id === selectedId;
            return (
              <Marker
                key={m.id}
                position={[m.location.lat, m.location.lng]}
                icon={pinIcon(m, shifts.get(m.id), active)}
                // Miejsce znalezienia ciała zawsze na wierzchu, podświetlona pinezka zaraz pod nim.
                zIndexOffset={m.prominence === 'crime' ? 1000 : active ? 900 : 0}
                ref={(ref) => {
                  if (ref) markerRefs.current.set(m.id, ref);
                  else markerRefs.current.delete(m.id);
                }}
                eventHandlers={{
                  mouseover: () => {
                    setPinHoverId(m.id);
                    onMarkerHover?.({ id: m.id, label: m.label });
                  },
                  mouseout: () => {
                    setPinHoverId(null);
                    onMarkerHover?.(null);
                  },
                  popupclose: () => setSelectedId((id) => (id === m.id ? null : id)),
                }}
              >
                <Tooltip direction="top" offset={[0, -4]} opacity={1} className="map-tip">
                  {m.prominence === 'crime' ? m.label : `${m.index}. ${m.label}`}
                </Tooltip>
                <Popup
                  className="map-popup"
                  minWidth={240}
                  maxWidth={340}
                  // Mapa przesuwa się tak, żeby dymek nie wchodził pod liczniki ani pod listę miejsc.
                  autoPanPaddingTopLeft={[60, 64]}
                  autoPanPaddingBottomRight={[panelOpen ? 330 : 24, 24]}
                >
                  <MapPopupContent marker={m} nameOf={nameOf} />
                </Popup>
              </Marker>
            );
          })}
      </MapContainer>
    </div>
  );
};
