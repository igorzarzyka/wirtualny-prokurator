import React, { useEffect, useMemo, useRef, useState } from 'react';
import CytoscapeComponent from 'react-cytoscapejs';
import { Core, ElementDefinition, NodeSingular } from 'cytoscape';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { TestimonyNode, TestimonyLink, CaseData } from '../../types';
import { countLabel } from '../../lib/plural';
import { nodeRole, type NodeRole } from '../../lib/nodeRole';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { useLegendOpen } from '../../lib/legendState';
import { cn } from '../../lib/cn';
import { linkEndId } from '../../lib/graphLinks';
import { NEUTRAL_HEX, SUSPECT_HEX } from '../../lib/palette';
import {
  DENSE_CARD_NODES,
  FcoseLayoutOptions,
  computeGridPositions,
  computePresetPositions,
  ensureFcose,
  groupOf,
  presetLayout,
} from './graphLayout';
import { MAX_FIT_ZOOM, allScopeStylesheet, colorFor, edgeColor, keepLabelsReadable, stylesheet } from './graphStyles';
import { truncateAtWord } from '../../lib/timelineExtraction';

/** Najdłuższy podpis węzła w widoku całej sprawy. */
const ALL_SCOPE_LABEL = 34;

interface Props {
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  focusedNodeId?: string | null;
  /** Licznik żądań fokusu — pozwala wskazać ten sam węzeł drugi raz. */
  focusSeq?: number;
  /** `suspect` — karta jednej osoby (układ ręczny), `all` — cały materiał (fcose). */
  scope?: 'suspect' | 'all';
  caseData: CaseData;
  activeSuspectName?: string;
  /** Najechanie na węzeł — App podświetla powiązane elementy osi czasu. */
  onNodeHover?: (nodeId: string | null) => void;
}

export const TestimonyGraphCytoscape: React.FC<Props> = ({
  nodes,
  links,
  caseData,
  focusedNodeId,
  focusSeq,
  scope = 'suspect',
  activeSuspectName,
  onNodeHover,
}) => {
  ensureFcose();
  const [legendOpen, setLegendOpen] = useLegendOpen('graph');
  const legendOpenRef = useRef(legendOpen);
  legendOpenRef.current = legendOpen;
  useEffect(() => {
    const cy = cyRef.current;
    if (cy && cy.elements().length > 0) smartFitRef.current(cy);
  }, [legendOpen]);
  const cyRef = useRef<Core | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    const cy = cyRef.current;
    if (cy) keepLabelsReadable(cy, scope === 'all');
  }, [scope]);
  const [activeNode, setActiveNode] = useState<TestimonyNode | null>(null);
  const lastLayoutSignature = useRef('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  // attachEvents działa raz, więc handlery czytają dane przez refy.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const onNodeHoverRef = useRef(onNodeHover);
  onNodeHoverRef.current = onNodeHover;

  const elements = useMemo<ElementDefinition[]>(() => {
    const els: ElementDefinition[] = [];
    for (const n of nodes) {
      const role = nodeRole(n, caseData);
      // Widok całej sprawy: węzeł jednej osoby leży w jej ramce.
      const group = scope === 'all' ? groupOf(n, caseData) : null;
      els.push({
        data: {
          id: n.id,
          // W widoku całej sprawy krótki podpis; pełny jest w panelu po kliknięciu.
          label: scope === 'all' ? truncateAtWord(n.label, ALL_SCOPE_LABEL) : n.label,
          role,
          scope: n.admissionScope ?? '',
          type: n.type,
          bg: colorFor(n, caseData, role),
          weight: n.weight ?? '',
          ...(group ? { parent: group } : {}),
        },
      });
    }
    // Ramki osób w widoku całej sprawy.
    if (scope === 'all') {
      const used = new Set(nodes.map((n) => groupOf(n, caseData)).filter((g): g is string => !!g));
      for (const s of caseData.suspects) {
        const id = `group:${s.id}`;
        if (!used.has(id)) continue;
        // Ramka bez podpisu — osobę nazywa jej węzeł.
        els.unshift({ data: { id, label: '', role: 'group', bg: SUSPECT_HEX[s.color] ?? NEUTRAL_HEX } });
      }
    }
    for (const l of links) {
      const s = linkEndId(l.source);
      const t = linkEndId(l.target);
      els.push({
        data: {
          id: `e-${s}-${t}-${l.type}`,
          source: s,
          target: t,
          etype: l.type,
          color: edgeColor(l.type),
        },
      });
    }
    return els;
  }, [nodes, links, caseData, scope]);

  /** Układ: ręczne pozycje na karcie świadka, fcose dla całej sprawy. */
  const applyPresetLayout = (cy: Core, animate: boolean) => {
    const w = cy.width();
    const h = cy.height();
    if (w <= 0 || h <= 0) return;

    if (scope === 'all') {
      // Kilka osób naraz rozkłada fcose; `randomize: false` daje ten sam obraz za każdym razem.
      const fcoseOptions: FcoseLayoutOptions = {
        name: 'fcose',
        quality: 'proof',
        randomize: false,
        animate,
        animationDuration: 400,
        fit: true,
        padding: 50,
        // Etykiety wliczone w rozmiar węzła.
        nodeDimensionsIncludeLabels: true,
        // Mocniejsze odpychanie i dłuższe krawędzie; skupiska osób osobno (packComponents).
        nodeSeparation: 200,
        idealEdgeLength: 200,
        nodeRepulsion: 70000,
        gravity: 0.12,
        gravityRange: 4,
        numIter: 3000,
        packComponents: true,
        tile: true,
      };
      cy.layout(fcoseOptions).run();
      return;
    }

    // Karta osoby z wieloma węzłami — siatka czasowa na całą szerokość.
    const positions =
      nodes.length > DENSE_CARD_NODES
        ? computeGridPositions(nodes, caseData, w, h)
        : computePresetPositions(nodes, caseData, w, h);
    if (animate) {
      cy.nodes().forEach((n: NodeSingular) => {
        const target = positions[n.id()];
        if (!target) return;
        n.animate({ position: target, duration: 400, easing: 'ease-in-out' });
      });
      setTimeout(() => smartFit(cy), 450);
    } else {
      cy.nodes().positions((n: NodeSingular) => positions[n.id()] ?? n.position());
      smartFit(cy);
    }
  };

  // Ref na aktualny layout dla ResizeObservera.
  const applyLayoutRef = useRef(applyPresetLayout);
  applyLayoutRef.current = applyPresetLayout;

  // Nowy layout przy zmianie zbioru węzłów (nie tylko liczby) albo zakresu widoku.
  const nodeSignature = useMemo(
    () =>
      `${scope}::${nodes
        .map((n) => n.id)
        .sort()
        .join('|')}`,
    [nodes, scope]
  );
  const hasNodes = nodes.length > 0;
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    if (nodeSignature !== lastLayoutSignature.current) {
      const wasInitial = lastLayoutSignature.current === '';
      lastLayoutSignature.current = nodeSignature;
      if (hasNodes) {
        applyLayoutRef.current(cy, !wasInitial);
      }
    }
  }, [nodeSignature, hasNodes]);

  // Zmiana rozmiaru kontenera — przeliczenie pozycji.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        raf = requestAnimationFrame(() => {
          const cy = cyRef.current;
          if (!cy) return;
          cy.resize();
          applyLayoutRef.current(cy, false);
        });
      }, 150);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timeout) clearTimeout(timeout);
      cancelAnimationFrame(raf);
    };
  }, []);

  // Fokus z zewnątrz (klik w dowód). `focusSeq` pozwala wskazać ten sam węzeł ponownie.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !focusedNodeId) return;
    const node = cy.getElementById(focusedNodeId);
    if (node && node.length > 0) {
      cy.animate({ center: { eles: node }, zoom: 1.4, duration: 500 });
      node.flashClass('highlighted', 1200);
    }
  }, [focusedNodeId, focusSeq]);

  const attachEvents = (cy: Core) => {
    cy.on('mouseover', 'node', (evt) => {
      const node = evt.target;
      // Ramka osoby nie jest węzłem materiału — najechanie nie przygasza grafu.
      if (node.data('role') === 'group') return;
      const neighborhood = node.closedNeighborhood();
      cy.elements().addClass('faded');
      neighborhood.removeClass('faded').addClass('highlighted');
      node.removeClass('faded');
      const data = node.data();
      onNodeHoverRef.current?.(data.id);
      const tNode = nodesRef.current.find((n) => n.id === data.id);
      if (tNode) setActiveNode(tNode);
    });
    cy.on('mouseout', 'node', () => {
      cy.elements().removeClass('faded').removeClass('highlighted');
      onNodeHoverRef.current?.(null);
      setActiveNode(null);
    });
    cy.on('tap', 'node', (evt) => {
      const data = evt.target.data();
      const tNode = nodesRef.current.find((n) => n.id === data.id);
      if (tNode) setActiveNode(tNode);
    });
    cy.on('tap', (evt) => {
      if (evt.target === cy) setActiveNode(null);
    });
    // Dopasowanie widoku po każdym layoucie (po klatce animacji).
    cy.on('layoutstop', () => {
      requestAnimationFrame(() => smartFit(cy));
    });
    // Zoom w widoku całej sprawy — podpisy trzymają czytelny rozmiar.
    cy.on('zoom', () => keepLabelsReadable(cy, scopeRef.current === 'all'));
  };

  /** Dopasowanie widoku do wszystkich węzłów. */
  const smartFitRef = useRef<(cy: Core) => void>(() => undefined);
  const smartFit = (cy: Core) => {
    cy.fit(cy.elements(), 30);
    if (cy.zoom() > MAX_FIT_ZOOM) {
      cy.zoom(MAX_FIT_ZOOM);
      cy.center();
    }
    if (legendOpenRef.current) {
      // Legenda zajmuje prawy pas panelu.
      const w = cy.width();
      const lw = Math.min(290, w * 0.4);
      cy.zoom({ level: (cy.zoom() * (w - lw)) / w, renderedPosition: { x: 0, y: cy.height() / 2 } });
    }
    keepLabelsReadable(cy, scopeRef.current === 'all');
  };
  smartFitRef.current = smartFit;

  const fitView = () => {
    const cy = cyRef.current;
    if (!cy) return;
    smartFit(cy);
  };

  const zoomIn = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() * 1.3, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };

  const zoomOut = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() / 1.3, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };

  // Skróty: F — dopasuj, +/- zoom, Escape — reset.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cy = cyRef.current;
      if (!cy) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'f' || e.key === 'F') {
        smartFitRef.current(cy);
      } else if (e.key === '+' || e.key === '=') {
        cy.zoom({ level: cy.zoom() * 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
      } else if (e.key === '-') {
        cy.zoom({ level: cy.zoom() / 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
      } else if (e.key === 'Escape') {
        smartFitRef.current(cy);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const parsedCount = nodes.filter((n) => {
    if (n.id === 'victim') return false;
    return !caseData.suspects.some((s) => s.id === n.id);
  }).length;

  return (
    <div
      ref={containerRef}
      className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 relative overflow-hidden"
    >
      <div className="absolute top-3 left-4 z-20 pointer-events-none">
        <h2 className="text-[12px] font-medium flex items-center gap-2">
          <div className="w-1.5 h-1.5 rounded-full bg-brass-500" />
          <span className="text-slate-200">
            Graf zeznań{activeSuspectName ? ` — ${activeSuspectName}` : scope === 'all' ? ' — cała sprawa' : ''}
          </span>
          <span className="hidden sm:inline text-slate-500">
            · {countLabel(nodes.length, 'węzeł', 'węzły', 'węzłów')} · {parsedCount} z zeznań
          </span>
        </h2>
      </div>

      {/* Legenda w rogu, zwijana (stan zapamiętany). */}
      {legendOpen && (
        <div className="absolute bottom-3 right-4 z-30 w-[270px] max-h-[calc(100%-4.5rem)] overflow-y-auto flex flex-col gap-1.5 text-[11px] bg-slate-950/95 border border-slate-700 px-3 py-2 rounded-lg shadow-xl">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-slate-300 font-medium">Legenda</span>
            <button
              type="button"
              onClick={() => setLegendOpen(false)}
              className="text-slate-400 hover:text-slate-50 text-[12px]"
              title="Zwiń legendę"
              aria-label="Zwiń legendę"
            >
              ✕
            </button>
          </div>

          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-blood-500" /> Ofiara
          </span>
          {/* Węzeł osoby ma jej kolor ze sprawy; próbka w legendzie pokazuje paletę. */}
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="flex">
              {['#d46286', '#63afcc', '#f89a43', '#866dd3', '#53b389'].map((hex) => (
                <span
                  key={hex}
                  className="w-1.5 h-2 first:rounded-l-full last:rounded-r-full"
                  style={{ background: hex }}
                />
              ))}
            </span>{' '}
            Przesłuchiwany (kolor osoby)
          </span>
          <span className="flex items-center gap-1.5 text-amber-200">
            <span className="text-[13px] leading-none text-blood-500">★</span> Przyznanie się do czynu
          </span>
          <span className="flex items-center gap-1.5 text-amber-200">
            <span className="text-[10px] leading-none text-amber-600">★</span> Przyznanie się do elementu czynu
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rotate-45 bg-blood-500" /> Sprzeczność / obalona wersja
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rotate-45 bg-green-500" /> Potwierdzenie / alibi
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2.5 h-2 rounded-sm bg-slate-600 border border-slate-300" /> Dowód okazany (bez
            rozstrzygnięcia)
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="w-2 h-2 rounded-full bg-slate-500" /> Fakt z zeznań (przygaszony kolor osoby)
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="text-slate-300">✗</span> Zaprzeczenie
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="w-3 border-t-2 border-dashed border-blood-400" /> Sprzeczność
          </span>
          <span className="flex items-center gap-1.5 text-slate-400">
            <span className="w-3 border-t-2 border-green-500" /> Potwierdzenie
          </span>
        </div>
      )}

      {/* Przyciski: zoom i dopasowanie widoku. */}
      <div className="absolute top-3 right-4 z-30 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setLegendOpen(!legendOpen)}
          className={cn(
            'border rounded-lg px-2.5 py-1.5 text-[11.5px] shadow-lg transition-all',
            legendOpen
              ? 'bg-slate-900/95 border-brass-500/60 text-brass-200'
              : 'bg-slate-900/90 border-slate-700 text-slate-300 hover:text-slate-50'
          )}
          title="Pokaż / zwiń legendę"
        >
          Legenda
        </button>
        <button
          type="button"
          onClick={zoomOut}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg p-1.5 text-slate-300 hover:text-slate-50 shadow-lg transition-all"
          title="Oddal (−)"
          aria-label="Oddal"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={zoomIn}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg p-1.5 text-slate-300 hover:text-slate-50 shadow-lg transition-all"
          title="Przybliż (+)"
          aria-label="Przybliż"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitView}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-[11.5px] text-slate-300 hover:text-slate-50 flex items-center gap-2 shadow-lg transition-all"
          title="Dopasuj widok (F)"
          aria-label="Dopasuj widok"
        >
          <Maximize2 className="w-3 h-3" /> <span className="hidden sm:inline">Dopasuj widok</span>
          <kbd className="hidden sm:inline font-mono text-[10.5px] text-slate-400 border border-slate-700 rounded px-1 leading-4">
            F
          </kbd>
        </button>
      </div>

      {activeNode &&
        (() => {
          const role = nodeRole(activeNode, caseData);
          const roleLabel: Record<NodeRole, string> = {
            victim: 'Ofiara',
            suspect: 'Przesłuchiwany',
            admission: 'Przyznanie się',
            contradiction: 'Sprzeczność',
            supporting: 'Potwierdzenie',
            evidence: 'Dowód okazany',
            parsed: 'Fakt z zeznania',
          };
          const typeLabel: Record<string, string> = {
            event: 'zdarzenie',
            person: 'osoba',
            location: 'miejsce',
            evidence: 'dowód',
          };
          const relatedSuspects = activeNode.suspects
            .map((sid) => caseData.suspects.find((s) => s.id === sid))
            .filter((s): s is (typeof caseData.suspects)[number] => Boolean(s));
          // Kto to zeznał — gdy węzeł o jednej osobie pochodzi od innej.
          const speakers = (activeNode.saidBy ?? [])
            .map((sid) => caseData.suspects.find((s) => s.id === sid))
            .filter((s): s is (typeof caseData.suspects)[number] => Boolean(s));

          return (
            <div className="absolute top-14 right-4 z-20 max-w-sm bg-slate-900/95 border border-slate-700 rounded-xl px-3.5 py-3 shadow-xl shadow-black/40 pointer-events-none">
              <p className="text-[11.5px] text-brass-300 mb-1">
                {roleLabel[role]} · {typeLabel[activeNode.type] ?? activeNode.type}
              </p>
              <p className="text-[16px] text-slate-50 font-display font-medium leading-snug mb-1.5">
                {activeNode.label}
              </p>
              {speakers.length > 0 && role !== 'suspect' && role !== 'victim' && (
                <p className="text-[12px] text-slate-400 mb-0.5">
                  Źródło — zeznanie:{' '}
                  {speakers.map((s, i) => (
                    <span key={s.id}>
                      <span className="font-bold" style={{ color: SUSPECT_HEX[s.color] ?? NEUTRAL_HEX }}>
                        {s.fullName}
                      </span>
                      {i < speakers.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </p>
              )}
              {role === 'parsed' && relatedSuspects.length > 0 && (
                <p className="text-[12px] text-slate-400 mb-0.5">
                  Wspomniane w zeznaniach:{' '}
                  {relatedSuspects.map((s, i) => (
                    <span key={s.id}>
                      <span className="font-bold" style={{ color: SUSPECT_HEX[s.color] ?? NEUTRAL_HEX }}>
                        {s.fullName.split(/\s+/).slice(-1)[0]}
                      </span>
                      {i < relatedSuspects.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </p>
              )}
              {role === 'admission' && (
                <p className="text-[12px] text-amber-300 italic leading-snug">
                  <span className="not-italic font-bold">
                    {activeNode.admissionScope === 'element'
                      ? 'Przyznanie się do elementu czynu: '
                      : 'Przyznanie się do czynu: '}
                  </span>
                  {activeNode.quote ? `„${activeNode.quote}”` : '—'}
                </p>
              )}
              {(activeNode.refutesClaimOf ?? []).length > 0 && (
                <p className="text-[12px] text-blood-300 leading-snug mb-0.5">
                  Obala wcześniejszą wersję:{' '}
                  {(activeNode.refutesClaimOf ?? [])
                    .map((sid) => caseData.suspects.find((s) => s.id === sid)?.fullName ?? sid)
                    .join(', ')}
                </p>
              )}
              {role !== 'admission' && activeNode.type !== 'evidence' && activeNode.quote && (
                <p className="text-[12px] text-slate-300 italic leading-snug mb-0.5">„{activeNode.quote}”</p>
              )}
              {role === 'contradiction' && !(activeNode.refutesClaimOf ?? []).length && (
                <p className="text-[12px] text-blood-400/90">
                  Wersja obalona albo sprzeczna z inną wersją tej samej osoby
                </p>
              )}
              {role === 'supporting' && (
                <p className="text-[12px] text-green-300">
                  {activeNode.polarity === 'exculpatory'
                    ? 'Alibi potwierdzone materiałem sprawy'
                    : 'Potwierdzone dowodem albo zeznaniem innej osoby'}
                </p>
              )}
              {role === 'evidence' && (
                <p className="text-[12px] text-slate-400">
                  Okazany w przesłuchaniu — odpowiedź go nie potwierdziła ani nie obaliła
                </p>
              )}
              {role === 'suspect' && (
                <p className="text-[12px] text-slate-400">
                  {scope === 'all'
                    ? 'Przesłuchiwany — jedno ze skupisk w sieci wątków.'
                    : 'Aktywny świadek grafu — centrum sieci wątków.'}
                </p>
              )}
              {role === 'victim' && (
                <p className="text-[12px] text-slate-400">Ofiara sprawy — wszystkie wątki prowadzą do niej.</p>
              )}
            </div>
          );
        })()}

      {nodes.length === 0 ? (
        <EmptyStateOverlay>Oczekiwanie na zeznania…</EmptyStateOverlay>
      ) : (
        <CytoscapeComponent
          // Każdy zakres ma własną instancję: usunięcie ramki osoby usuwa też węzły w niej.
          key={scope}
          elements={elements}
          style={{ width: '100%', height: '100%', background: 'transparent' }}
          stylesheet={scope === 'all' ? allScopeStylesheet : stylesheet}
          layout={presetLayout}
          cy={(cy) => {
            if (cyRef.current === cy) return;
            cyRef.current = cy;
            // Nowa instancja dostaje układ od zera, bez animacji.
            lastLayoutSignature.current = '';
            attachEvents(cy);
          }}
          wheelSensitivity={0.2}
          minZoom={0.2}
          maxZoom={4}
        />
      )}
    </div>
  );
};
