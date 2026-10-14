import React, { useMemo, useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import L from 'leaflet';
import { CaseData, GeoLocation, LocationMention } from '../../types';
import { resolveLocation, resolveMention } from '../../agents/Geocoder';
import { crimeSceneEvidence } from '../../lib/caseAccess';
import { countLabel, pluralize } from '../../lib/plural';
import {
  buildMapMarkers,
  caseCentre,
  CRIME_FILL_HEX,
  CRIME_HEX,
  CRIME_SCENE_LABEL,
  matchMentionToEvidence,
  SHARED_HEX,
  spreadOverlapping,
  SUSPECT_HEX,
  type MapMarker,
  type Prominence,
} from '../../lib/mapMarkers';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { cn } from '../../lib/cn';
import { useLegendOpen } from '../../lib/legendState';

// Ścieżki domyślnych ikon znaczników Leafleta (po zbudowaniu przez Vite lokalne ścieżki się gubią).
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

/** Ikona markera. Kolor przychodzi gotowy z `buildMapMarkers` — jedna reguła dla pinezki,
 *  listy i legendy. */
function coloredIcon(color: string, prominence: Prominence, shift: { dx: number; dy: number } = { dx: 0, dy: 0 }): L.DivIcon {
  // Miejsce znalezienia ciała: INNY KSZTAŁT (romb) i ciemne wypełnienie z ✖ — samą czerwienią
  // nie dało się go odróżnić od osoby w kolorze „rose".
  if (prominence === 'crime') {
    const size = 30;
    return L.divIcon({
      html: `<div style="
        width: ${size}px; height: ${size}px;
        background: ${CRIME_FILL_HEX};
        border: 3px solid ${CRIME_HEX};
        transform: rotate(45deg);
        /* Biały pierścień — znacznik musi zostać czytelny, gdy pinezka sąsiedniego adresu
           (kilkadziesiąt metrów dalej) styka się z nim przy oddaleniu mapy. */
        outline: 2px solid #f8fafc;
        box-shadow: 0 2px 10px rgba(0,0,0,0.85);
        display: flex; align-items: center; justify-content: center;
      "><span style="transform: rotate(-45deg); color: #f8fafc; font-weight: 900; font-size: 15px; line-height: 1;">✖</span></div>`,
      className: '',
      iconSize: [size, size],
      // Przesunięcie rozsuwające ikony, które na ekranie zachodzą na siebie — kotwica idzie
      // w przeciwną stronę, bo to ona ląduje na punkcie geograficznym.
      iconAnchor: [size / 2 - shift.dx, size / 2 - shift.dy],
      popupAnchor: [0, -size / 2],
    });
  }
  const size = prominence === 'cited' ? 32 : 28;
  const ring = '2px solid #f8fafc';
  const innerDot = `<div style="
      width: ${size / 3}px; height: ${size / 3}px;
      background: #f8fafc; border-radius: 50%;
      transform: rotate(45deg);
    "></div>`;
  return L.divIcon({
    html: `<div style="
      width: ${size}px; height: ${size}px;
      background: ${color};
      border: ${ring};
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      box-shadow: 0 2px 6px rgba(0,0,0,0.6);
      display: flex; align-items: center; justify-content: center;
    ">${innerDot}</div>`,
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2 - shift.dx, size - shift.dy],
    popupAnchor: [0, -size],
  });
}

/** Promień korpusu ikony w pikselach — do wykrywania kolizji na ekranie. */
function iconRadius(prominence: Prominence): number {
  // Znacznik miejsca znalezienia ciała jest duży (romb ~40 px) — przy promieniu 15 px rozsuwanie
  // zostawiało sąsiednią pinezkę (np. kawiarnia dwa budynki dalej) częściowo pod nim.
  return prominence === 'crime' ? 24 : prominence === 'cited' ? 16 : 14;
}

/** O ile pikseli środek korpusu leży NAD punktem geograficznym. Romb miejsca zbrodni siedzi na
 *  punkcie środkiem, zwykła pinezka dotyka go szpicem — przez tę różnicę kotwic romb może wylądować
 *  dokładnie na korpusie sąsiedniej pinezki. */
function iconCentreDy(prominence: Prominence): number {
  return prominence === 'crime' ? 0 : -iconRadius(prominence);
}

/** Miniatura znacznika miejsca znalezienia ciała — TA SAMA kompozycja co pinezka na mapie (ciemny romb, czerwona
 *  obwódka, biały ✖). */
function CrimeGlyph({ size = 12 }: { size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center shrink-0 rotate-45"
      style={{ width: size, height: size, background: CRIME_FILL_HEX, border: `2px solid ${CRIME_HEX}` }}
    >
      <span className="-rotate-45 text-white font-black leading-none" style={{ fontSize: Math.round(size * 0.65) }}>
        ✖
      </span>
    </span>
  );
}

interface Props {
  caseData: CaseData;
  /** Dowód → osoba, której go przedstawiono (z transkryptu). Dowody spoza tej mapy nie są
   *  jeszcze na mapie — mapa rośnie razem z przesłuchaniem. */
  citedTargets: Record<string, string>;
  locationMentions: LocationMention[];
  /** Najechanie na pin — App podświetla powiązane zdarzenia/pasma na osi czasu. */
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

/** Dolatuje do wybranego markera i otwiera jego popup — reaguje na kliknięcie karty w panelu. */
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

/** Liczy przesunięcia ikon, które na EKRANIE zachodzą na siebie, i oddaje je rodzicowi.
 *
 *  Scalanie geograficzne (60 m) rozwiązuje inny problem — ten sam budynek geokodowany dwa razy.
 *  Tu chodzi o dwa RÓŻNE adresy, słusznie nie scalone, które przy oddaleniu mapy zajmują ten sam
 *  punkt ekranu: romb miejsca zbrodni (kotwiczony środkiem) ląduje wtedy na korpusie sąsiedniej
 *  pinezki (kotwiczonej szpicem, więc leżącym NAD swoim punktem). Przeliczamy przy każdej zmianie
 *  widoku, bo kolizja zależy od zoomu, a nie od odległości w metrach. */
const SpreadShifts: React.FC<{
  markers: MapMarker[];
  onShifts: (shifts: Map<string, { dx: number; dy: number }>) => void;
}> = ({ markers, onShifts }) => {
  const map = useMap();
  useEffect(() => {
    const recompute = () => {
      onShifts(
        spreadOverlapping(
          markers.map((m) => {
            const point = map.latLngToLayerPoint([m.location.lat, m.location.lng]);
            return {
              id: m.id,
              x: point.x,
              y: point.y + iconCentreDy(m.prominence),
              radius: iconRadius(m.prominence),
              prominence: m.prominence,
            };
          })
        )
      );
    };
    recompute();
    map.on('zoomend', recompute);
    map.on('moveend', recompute);
    return () => {
      map.off('zoomend', recompute);
      map.off('moveend', recompute);
    };
  }, [map, markers, onShifts]);
  return null;
};

/** Ile razy wracamy do adresu, na który usługa geokodowania nie odpowiedziała, i po jakim czasie.
 *  Limit jest po to, żeby trwała awaria sieci nie zamieniła się w pętlę zapytań. */
const GEO_MAX_RETRIES = 3;
const GEO_RETRY_MS = 4000;

/** Dowody z adresem, które mają się pojawić na mapie, a nie mają jeszcze rozstrzygnięcia.
 *  Kolejność jest STAŁA (po identyfikatorze) — ta sama sprawa pyta usługę zawsze tak samo,
 *  więc wynik nie zależy od tego, która odpowiedź wróciła pierwsza. */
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

export const CaseMap: React.FC<Props> = ({ caseData, citedTargets, locationMentions, onMarkerHover }) => {
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [legendOpen, setLegendOpen] = useLegendOpen('map');
  const [markerShifts, setMarkerShifts] = useState<Map<string, { dx: number; dy: number }>>(new Map());
  const markerRefs = useRef<Map<string, L.Marker>>(new Map());
  const suspectById = useMemo(() => new Map(caseData.suspects.map((s) => [s.id as string, s])), [caseData]);

  const mentionNames = useMemo(() => Array.from(new Set(locationMentions.map((m) => m.name))), [locationMentions]);
  // Nazwa ze zeznania, którą opisuje dowód z akt, dostaje lokalizację TEGO dowodu — adres wpisany
  // ręcznie przez autora ma pierwszeństwo przed zgadywaniem geokodera.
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

  // Adresy dowodów bez współrzędnych geokodujemy w trakcie przesłuchania — tylko to, co ma się
  // pojawić na mapie (dowód przedstawiony, miejsce znalezienia ciała albo dowód opisujący miejsce
  // wymienione przez świadka). Stabilny klucz zamiast obiektu: App tworzy nową mapę przy każdym
  // renderze, a efekt restartowany co render przerywałby geokodowanie w połowie.
  const [evidenceGeo, setEvidenceGeo] = useState<Record<string, GeoLocation | null>>({});
  const citedKey = Object.keys(citedTargets).sort().join('|');
  // Ponowienia po awarii usługi, liczone OSOBNO DLA KAŻDEGO adresu. Wspólny budżet wyczerpałby
  // się na pierwszych kilku nieudanych zapytaniach i reszta adresów nie dostałaby już ani jednej
  // próby — liczba pinezek różniłaby się między uruchomieniami tej samej sprawy.
  const [geoAttempt, setGeoAttempt] = useState(0);
  const retriesLeft = useRef(new Map<string, number>());
  const scheduleRetry = (key: string) => {
    const left = retriesLeft.current.get(key) ?? GEO_MAX_RETRIES;
    if (left <= 0) return;
    retriesLeft.current.set(key, left - 1);
    window.setTimeout(() => setGeoAttempt((n) => n + 1), GEO_RETRY_MS);
  };
  useEffect(() => {
    // Stała kolejność zapytań: ta sama sprawa pyta usługę zawsze o to samo i w tej samej
    // kolejności, więc wynik nie zależy od tego, co akurat przyszło pierwsze.
    const pending = pendingEvidence(caseData, citedTargets, mentionEvidence, evidenceGeo);
    if (pending.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const e of pending) {
        const res = await resolveLocation(e.address as string, caseData.mapConfig?.center);
        if (cancelled) return;
        // Awaria usługi NIE jest odpowiedzią „nie znaleziono" — zostawiamy adres nierozstrzygnięty
        // i wracamy do niego, zamiast trwale gubić pinezkę.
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

  // Wolne nazwy z zeznań (bez dowodu, który by je opisywał) — geokodowane WYŁĄCZNIE w obszarze
  // sprawy. Bez środka sprawy czekamy (np. aż ustali się miejsce znalezienia ciała), zamiast
  // szukać po całym świecie. `undefined` = jeszcze nie sprawdzone, `null` = nie znaleziono.
  // Czy jakikolwiek adres z akt czeka jeszcze na rozstrzygnięcie — dopóki czeka, środek sprawy
  // może się jeszcze zmienić.
  const evidencePending = pendingEvidence(caseData, citedTargets, mentionEvidence, evidenceGeo).length > 0;
  const centre = caseCentre(caseData, evidenceGeo);
  const centreKey = centre ? `${centre.lat.toFixed(4)},${centre.lng.toFixed(4)}` : '';
  const [geocoded, setGeocoded] = useState<Record<string, GeoLocation | null>>({});
  useEffect(() => {
    // Środek sprawy musi być USTALONY, zanim zaczniemy szukać wolnych nazw: obszar wyszukiwania
    // liczy się od niego, a liczony w trakcie geokodowania dowodów bywał inny w każdym
    // uruchomieniu — stąd różna liczba znalezionych miejsc dla tych samych danych.
    if (!centre || evidencePending) return;
    const known = caseData.knownLocations ?? {};
    const pending = mentionNames
      .filter((name) => !known[name] && !mentionEvidence[name] && geocoded[name] === undefined)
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
        setGeocoded((prev) => ({ ...prev, [name]: res.kind === 'located' ? res.location : null }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionNames, mentionEvidenceKey, centreKey, caseData, evidencePending, geoAttempt]);

  // Wzmianki, dla których nie ma ani dowodu z adresem, ani wyniku w obszarze sprawy — wymienione
  // jawnie zamiast pinezki postawionej na ślepo w innym kraju.
  const unlocatedMentions = mentionNames.filter(
    (name) => !(caseData.knownLocations ?? {})[name] && !mentionEvidence[name] && (geocoded[name] === null || !centre)
  );

  const markers = useMemo(
    () => buildMapMarkers({ caseData, citedTargets, locationMentions, evidenceGeo, mentionGeo: geocoded }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [caseData, citedKey, locationMentions, geocoded, evidenceGeo]
  );

  const center: L.LatLngExpression = caseData.mapConfig
    ? [caseData.mapConfig.center.lat, caseData.mapConfig.center.lng]
    : [52.23, 21.01];
  const zoom = caseData.mapConfig?.zoom ?? 12;

  // Dowody, które powinny już stać na mapie, mają adres, ale współrzędnych nie udało się (jeszcze)
  // ustalić — jawnie wymienione jako materiał POZA mapą, z powodem.
  const unlocatedEvidence = useMemo(() => {
    const sceneId = crimeSceneEvidence(caseData)?.id;
    return (caseData.keyEvidence ?? [])
      .filter(
        (e) => (e.id in citedTargets || e.id === sceneId) && !e.location && (e.address ?? '').trim() !== '' && !evidenceGeo[e.id]
      )
      .map((e) => ({ ...e, geoStatus: evidenceGeo[e.id] === null ? ('not_found' as const) : ('pending' as const) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseData, citedKey, evidenceGeo]);
  const unresolvedCount = unlocatedEvidence.filter((e) => e.geoStatus === 'not_found').length;

  const points: L.LatLngExpression[] = markers.map((m) => [m.location.lat, m.location.lng]);
  // Liczymy WKŁADY, nie pinezki — kilka dowodów w jednym punkcie to jedna pinezka i kilka wkładów.
  const citedCount = markers.reduce((sum, m) => sum + m.contributions.filter((c) => c.kind === 'cited').length, 0);
  const mentionedCount = markers.reduce((sum, m) => sum + m.mentions.length, 0);
  const hexOf = (id: string) => SUSPECT_HEX[suspectById.get(id)?.color ?? ''] ?? SHARED_HEX;
  const pinnedSuspects = caseData.suspects.filter((s) => markers.some((m) => m.people.includes(s.id)));
  // Dowody przedstawione w przesłuchaniu (bez miejsca znalezienia ciała, które jest kontekstem).
  const presentedCount = Object.keys(citedTargets).filter((id) => id !== crimeSceneEvidence(caseData)?.id).length;

  return (
    <div className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 relative overflow-hidden">
      {/* Nagłówek mieści się obok panelu listy (zawija się zamiast uciekać pod przycisk) i mówi,
          ile z przedstawionych dowodów MA lokalizację — „10 przedstawionych" obok „11/11" nie mówiło,
          że jeden dowód (np. SMS) po prostu adresu nie ma. */}
      <div
        className={cn('absolute top-3 left-14 z-[1000] pointer-events-none', panelCollapsed ? 'right-16' : 'right-[320px]')}
      >
        <h3 className="text-[10px] font-bold text-slate-300 uppercase tracking-widest flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono bg-slate-950/80 px-2 py-1 rounded w-fit max-w-full">
          <span className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse" />
            {countLabel(markers.length, 'miejsce', 'miejsca', 'miejsc')}
          </span>
          <span className="text-slate-500 normal-case">
            ({markers.filter((mk) => mk.contributions.length > 0).length} z akt
            {markers.some((mk) => mk.contributions.length === 0)
              ? `, ${markers.filter((mk) => mk.contributions.length === 0).length} tylko ze wzmianek`
              : ''}
            )
          </span>
          <span>
            • {citedCount} z {presentedCount} {pluralize(presentedCount, 'przedstawionego dowodu', 'przedstawionych dowodów', 'przedstawionych dowodów')} ma lokalizację
          </span>
          <span>• {countLabel(mentionedCount, 'wzmianka', 'wzmianki', 'wzmianek')} w zeznaniach</span>
          {unresolvedCount > 0 && <span className="text-amber-400">• {unresolvedCount} bez współrzędnych</span>}
        </h3>
      </div>

      {/* Legenda opisuje DOKŁADNIE regułę z `buildMapMarkers` — jeden kolor = jedno znaczenie.
          Zwijana jednym kliknięciem (stan zapamiętany) — rozwinięta przykrywała lewy dolny róg mapy. */}
      <button
        type="button"
        onClick={() => setLegendOpen(!legendOpen)}
        className={cn(
          'absolute bottom-3 left-4 z-[1001] border rounded px-2 py-1 text-[9px] font-mono uppercase tracking-widest shadow',
          legendOpen ? 'bg-cyan-600 border-cyan-500 text-white' : 'bg-slate-950/90 border-slate-700 text-slate-300'
        )}
        title="Pokaż / zwiń legendę mapy"
      >
        Legenda
      </button>
      {legendOpen && (
      <div className="absolute bottom-10 left-4 z-[1000] pointer-events-none flex flex-col gap-1 bg-slate-950/85 px-2.5 py-2 rounded text-[9px] font-mono uppercase tracking-widest max-w-[260px]">
        <span className="flex items-center gap-1.5 text-slate-300">
          <CrimeGlyph size={13} /> {CRIME_SCENE_LABEL}
        </span>
        {/* Legenda wymienia tylko osoby, które MAJĄ pinezkę na mapie — lista wszystkich osób sprawy
            sugerowała miejsca, których nie ma. */}
        {pinnedSuspects.length > 0 && (
          <span className="text-slate-400 normal-case tracking-normal leading-snug">
            Kolor pinezki = osoba, której przedstawiono dowód albo która wspomniała miejsce:
          </span>
        )}
        <span className="flex flex-wrap gap-x-2 gap-y-0.5 text-slate-300 normal-case tracking-normal">
          {pinnedSuspects.map((s) => (
            <span key={s.id} className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full" style={{ background: hexOf(s.id) }} />
              {s.fullName.split(/\s+/).slice(-1)[0]}
            </span>
          ))}
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: SHARED_HEX }} /> Kilka osób w jednym miejscu
        </span>
      </div>
      )}

      {markers.length === 0 && unlocatedEvidence.length === 0 && unlocatedMentions.length === 0 && (
        <EmptyStateOverlay variant="pill">Oczekiwanie na wskazanie miejsc w zeznaniach…</EmptyStateOverlay>
      )}

      {(markers.length > 0 || unlocatedEvidence.length > 0 || unlocatedMentions.length > 0) && (
        <div
          className={cn('absolute top-3 right-4 z-[1000] transition-all', panelCollapsed ? 'w-8' : 'w-[290px] max-h-[calc(100%-5rem)]')}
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
              {markers.length === 0 && (
                <p className="text-[9px] text-slate-500 px-1">Żadne miejsce nie ma jeszcze współrzędnych.</p>
              )}
              {markers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMarkerId(m.id)}
                  className={cn(
                    'w-full text-left rounded-md border px-2 py-1.5 transition-colors',
                    selectedMarkerId === m.id ? 'border-cyan-500/60 bg-cyan-500/10' : 'border-slate-700 bg-slate-900/60 hover:bg-slate-800/60'
                  )}
                >
                  <div className="flex items-start gap-1.5">
                    {m.prominence === 'crime' ? (
                      <span className="mt-0.5">
                        <CrimeGlyph size={11} />
                      </span>
                    ) : (
                      <span className="w-2 h-2 rounded-full shrink-0 mt-1" style={{ background: m.color }} />
                    )}
                    <span className="text-[11px] font-bold text-slate-200 leading-snug break-words">{m.label}</span>
                  </div>
                  {/* Adres zawijany, nie ucinany w pół słowa. */}
                  <div className="text-[9px] text-slate-500 pl-3.5 leading-snug break-words line-clamp-2">{m.displayAddress}</div>
                  {m.contributions.length > 0 && (
                    <div className="pl-3.5 mt-1 space-y-0.5">
                      {/* Osoba przy KAŻDYM dowodzie osobno. Suma osób pod całą pinezką sugerowała, że
                          dowód bez przypisania (np. miejsce znalezienia ciała) dotyczy osób, którym
                          przedstawiono INNE dowody spod tego samego adresu. */}
                      {m.contributions.map((c, i) => (
                        <div key={i} className="text-[9px] text-slate-400 leading-snug break-words">
                          • {c.label}
                          {c.time ? ` (${c.time})` : ''}
                          {c.personId && (
                            <span className="inline-flex items-center gap-1 ml-1 text-slate-500">
                              <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: hexOf(c.personId) }} />
                              {suspectById.get(c.personId)?.fullName.split(/\s+/).slice(-1)[0] ?? c.personId}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {/* Kto wspomniał to miejsce w zeznaniach — tylko osoby ze wzmianek. */}
                  {m.mentions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-3.5 mt-1">
                      <span className="text-[9px] text-slate-500">Wspomnieli:</span>
                      {Array.from(new Set(m.mentions.map((mn) => mn.suspectId))).map((id) => (
                        <span key={id} className="flex items-center gap-1 text-[9px] text-slate-400">
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: hexOf(id) }} />
                          {suspectById.get(id)?.fullName.split(/\s+/).slice(-1)[0] ?? id}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              ))}

              {unlocatedEvidence.length > 0 && (
                <div className="pt-2 mt-2 border-t border-slate-700">
                  <div className="text-[9px] font-bold uppercase tracking-widest text-amber-500 px-1 mb-1">
                    Adres bez współrzędnych ({unlocatedEvidence.length})
                  </div>
                  {unlocatedEvidence.map((e) => (
                    <div key={e.id} className="rounded-md border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 mb-1">
                      <div className="text-[11px] font-bold text-slate-200 break-words">{e.label}</div>
                      <div className="text-[9px] text-amber-300/80 break-words">{e.address}</div>
                      <div className="text-[9px] text-slate-500">
                        {e.geoStatus === 'pending'
                          ? 'Ustalanie współrzędnych…'
                          : 'Adresu nie znaleziono w OpenStreetMap — popraw go w edytorze sprawy.'}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {unlocatedMentions.length > 0 && (
                <div className="pt-2 mt-2 border-t border-slate-700">
                  <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500 px-1 mb-1">
                    Wzmianki bez lokalizacji ({unlocatedMentions.length})
                  </div>
                  <p className="text-[9px] text-slate-500 px-1 mb-1 leading-snug">
                    Nazwy z zeznań, których nie opisuje żaden dowód z adresem i których nie znaleziono w obszarze sprawy —
                    bez pinezki stawianej na ślepo.
                  </p>
                  {unlocatedMentions.map((name) => (
                    <div key={name} className="text-[10px] text-slate-300 px-1 break-words">
                      • {name}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <MapContainer center={center} zoom={zoom} style={{ height: '100%', width: '100%' }} scrollWheelZoom={true}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={points} />
        <FlyToSelected selectedId={selectedMarkerId} markers={markers} markerRefs={markerRefs} />
        <SpreadShifts markers={markers} onShifts={setMarkerShifts} />
        {/* Znacznik miejsca znalezienia ciała rysowany JAKO OSTATNI — inaczej pinezka wzmianki
            z tego samego adresu potrafiła się na niego nałożyć i wyglądało to jak dwie ikony. */}
        {[...markers]
          .sort((a, b) => (a.prominence === 'crime' ? 1 : 0) - (b.prominence === 'crime' ? 1 : 0))
          .map((m) => (
          <Marker
            key={m.id}
            position={[m.location.lat, m.location.lng]}
            icon={coloredIcon(m.color, m.prominence, markerShifts.get(m.id))}
            // Miejsce znalezienia ciała zawsze na wierzchu — nie może się schować pod sąsiednią pinezką.
            zIndexOffset={m.prominence === 'crime' ? 1000 : 0}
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
              {/* `normal-case` jawnie: cytaty świadków to kilka zdań ciągłego tekstu i muszą być
                  czytelne, niezależnie od tego, co narzuca warstwa mapy. */}
              <div
                className="text-xs normal-case"
                style={{
                  minWidth: 240,
                  maxWidth: 320,
                  // Dymek dziedziczy krój i funkcje typograficzne spoza naszego drzewa (warstwa
                  // mapy ma własny font stack). Na czcionce zastępczej włączone „ss01/ss02"
                  // renderowały cytaty świadków KAPITALIKAMI — nieczytelnie przy kilku zdaniach.
                  fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
                  fontVariant: 'normal',
                  fontFeatureSettings: 'normal',
                  textTransform: 'none',
                }}
              >
                <div className="font-bold text-slate-900 mb-0.5">{m.label}</div>
                <div className="text-slate-600 text-[11px] mb-1">{m.displayAddress}</div>
                {m.time && <div className="text-[10px] text-slate-500 italic mb-1">Godzina zdarzenia: {m.time}</div>}
                {m.contributions.length > 0 && (
                  <div className="border-t border-slate-200 pt-1 space-y-1.5 mb-1">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                      {m.contributions.length > 1 ? `Znaleziono tutaj (${m.contributions.length}):` : 'Dowód:'}
                    </div>
                    {m.contributions.map((c, i) => (
                      <div key={i} className="text-[11px]">
                        <span className="font-bold text-slate-800">{c.label}</span>
                        {c.time && <span className="text-slate-500 italic"> ({c.time})</span>}
                        {c.personId && (
                          <span className="text-slate-500"> — przedstawiony: {suspectById.get(c.personId)?.fullName ?? c.personId}</span>
                        )}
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
                        <span className="font-bold mr-1" style={{ color: mn.suspectColorHex }}>
                          {mn.suspectName}:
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
