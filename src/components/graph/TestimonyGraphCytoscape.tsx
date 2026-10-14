import React, { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import fcose from 'cytoscape-fcose';
import CytoscapeComponent from 'react-cytoscapejs';
import { Core, ElementDefinition, StylesheetJson } from 'cytoscape';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { TestimonyNode, TestimonyLink, CaseData } from '../../types';
import { countLabel } from '../../lib/plural';
import { nodeRole, type NodeRole } from '../../lib/nodeRole';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { useLegendOpen } from '../../lib/legendState';
import { cn } from '../../lib/cn';

// Układ dla trybu „Wszyscy". Ręczne pozycjonowanie (`computePresetPositions`) zakłada JEDNEGO
// podejrzanego w centrum — przy czterech osobach i kilkudziesięciu węzłach trzy z nich wylądowałyby
// w tym samym punkcie awaryjnym. Rejestracja jest idempotentna i musi biec raz na moduł.
let fcoseRegistered = false;
function ensureFcose() {
  if (fcoseRegistered) return;
  try {
    cytoscape.use(fcose as any);
    fcoseRegistered = true;
  } catch {
    // Ponowna rejestracja tego samego rozszerzenia rzuca — to nie jest błąd, układ już działa.
    fcoseRegistered = true;
  }
}

interface Props {
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  focusedNodeId?: string | null;
  /** Licznik żądań fokusu — pozwala wskazać TEN SAM węzeł drugi raz. */
  focusSeq?: number;
  /** `suspect` = karta jednej osoby (układ ręczny), `all` = cały materiał (układ fcose). */
  scope?: 'suspect' | 'all';
  caseData: CaseData;
  activeSuspectName?: string;
  /** Wywoływane przy najechaniu/zjechaniu z węzła — App podświetla powiązane elementy osi czasu. */
  onNodeHover?: (nodeId: string | null) => void;
}

const SUSPECT_HEX: Record<string, string> = {
  amber: '#f59e0b',
  cyan: '#06b6d4',
  rose: '#f43f5e',
  violet: '#8b5cf6',
  emerald: '#10b981',
};

function colorFor(node: TestimonyNode, caseData: CaseData, role: NodeRole): string {
  if (role === 'victim') return '#dc2626';
  if (role === 'admission') return node.admissionScope === 'element' ? '#b45309' : '#b91c1c';
  if (role === 'contradiction') return '#ef4444';
  if (role === 'supporting') return '#22c55e';
  if (role === 'evidence') return '#475569';
  if (role === 'suspect') {
    const s = caseData.suspects.find((sus) => sus.id === node.id);
    return s ? SUSPECT_HEX[s.color] ?? '#94a3b8' : '#94a3b8';
  }
  // parsed — kolor podmiotu (jeśli wskazany), przygaszony względem węzła samej osoby.
  const subj = node.suspects[0];
  const subjSuspect = caseData.suspects.find((sus) => sus.id === subj);
  const hex = subjSuspect ? SUSPECT_HEX[subjSuspect.color] : undefined;
  return hex ? mixHex(hex, GRAPH_BACKGROUND_HEX, 0.8) : '#64748b';
}

/** Tło płótna grafu — do przygaszania kolorów bez kanału alfa. */
const GRAPH_BACKGROUND_HEX = '#020617';

/** Kolor `hex` nałożony z kryciem `alpha` na tło `bg` — wynik jako poprawny 7-znakowy kod. */
function mixHex(hex: string, bg: string, alpha: number): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(hex), rgb(bg)];
  return `#${a
    .map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Od tylu węzłów karta osoby przechodzi z ręcznego łuku na układ siłowy z wymiarami etykiet. */
const DENSE_CARD_NODES = 14;

/** Ramka osoby, do której należy węzeł w widoku całej sprawy: sama osoba albo węzeł dotyczący
 *  dokładnie jednej osoby. Ofiara i dowody wspólne kilku osobom stoją poza ramkami. */
function groupOf(node: TestimonyNode, caseData: CaseData): string | null {
  if (node.id === 'victim') return null;
  if (caseData.suspects.some((s) => s.id === node.id)) return `group:${node.id}`;
  const own = (node.suspects ?? []).filter((id) => caseData.suspects.some((s) => s.id === id));
  return own.length === 1 ? `group:${own[0]}` : null;
}

/** Siatka karty osoby: osoba po lewej (ofiara nad nią), dowody z akt w kolumnie po prawej, fakty
 *  w środku w kolejności CZASOWEJ (wiersz po wierszu), ważne dla zarzutu przed resztą w tej samej
 *  chwili. Komórka mieści etykietę, więc podpisy się nie nakładają, a graf zajmuje całą szerokość. */
function computeGridPositions(
  nodes: TestimonyNode[],
  caseData: CaseData,
  width: number,
  height: number
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};
  const isSuspect = (id: string) => caseData.suspects.some((s) => s.id === id);
  const person = nodes.find((n) => isSuspect(n.id));
  const victim = nodes.find((n) => n.id === 'victim');
  const evidence = nodes.filter((n) => n.type === 'evidence');
  const facts = nodes.filter((n) => n !== person && n !== victim && n.type !== 'evidence' && !isSuspect(n.id));
  const startMin = (caseData.timelineConfig?.startHour ?? 0) * 60;
  const minutes = (t?: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
    return m ? (Number(m[1]) * 60 + Number(m[2]) - startMin + 1440) % 1440 : 99999;
  };
  const rank = (n: TestimonyNode) => (n.weight === 'high' || n.admission ? 0 : n.weight === 'low' ? 2 : 1);
  facts.sort((a, b) => minutes(a.time) - minutes(b.time) || rank(a) - rank(b) || a.label.localeCompare(b.label));

  const CELL_W = 150;
  const CELL_H = 64;
  const left = width * 0.17;
  const right = width * (evidence.length > 0 ? 0.83 : 0.97);
  const cols = Math.max(2, Math.floor((right - left) / CELL_W));
  const rows = Math.max(1, Math.ceil(facts.length / cols));
  const cellW = (right - left) / cols;
  const cellH = Math.max(CELL_H, (height * 0.86) / rows);
  const top = height * 0.07;
  facts.forEach((n, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    positions[n.id] = { x: left + (c + 0.5) * cellW, y: top + (r + 0.5) * cellH };
  });
  const gridBottom = top + rows * cellH;
  if (person) positions[person.id] = { x: width * 0.07, y: (top + gridBottom) / 2 };
  if (victim) positions[victim.id] = { x: width * 0.07, y: top + cellH * 0.5 };
  evidence.forEach((n, i) => {
    const step = (gridBottom - top) / Math.max(1, evidence.length);
    positions[n.id] = { x: width * 0.92, y: top + (i + 0.5) * step };
  });
  return positions;
}

/** Layout preset — używamy własnych pozycji obliczanych w `computePresetPositions`. */
const presetLayout: any = { name: 'preset', fit: true, padding: 40, animate: false };

/** Oblicza pozycje wszystkich węzłów w oparciu o role: ofiara u góry, podejrzany w centrum,
 *  sprzeczności po bokach, encje z zeznań wachlarzem wokół podejrzanego. */
function computePresetPositions(
  nodes: TestimonyNode[],
  caseData: CaseData,
  width: number,
  height: number
): Record<string, { x: number; y: number }> {
  const cx = width / 2;
  const cy = height / 2;
  // Elipsa: osobne promienie dla szerokości i wysokości — graf wykorzystuje CAŁĄ przestrzeń panelu.
  const Rx = width * 0.4;
  const Ry = height * 0.4;

  const positions: Record<string, { x: number; y: number }> = {};
  const isSuspect = (id: string) => caseData.suspects.some((s) => s.id === id);

  const victim = nodes.find((n) => n.id === 'victim');
  const suspect = nodes.find((n) => isSuspect(n.id));
  // Rozmieszczenie idzie po TEJ SAMEJ roli, co kolor.
  const contradictions = nodes.filter((n) => nodeRole(n, caseData) === 'contradiction');
  const parsed = nodes.filter((n) => {
    const role = nodeRole(n, caseData);
    return role === 'parsed' || role === 'supporting' || role === 'evidence';
  });

  // Ofiara u góry środek.
  if (victim) positions[victim.id] = { x: cx, y: cy - Ry * 0.9 };
  // Podejrzany w centrum-dole — visual focus.
  if (suspect) positions[suspect.id] = { x: cx, y: cy + Ry * 0.1 };

  // Sprzeczności — szeroki łuk po lewej stronie; przy >4 druga warstwa dalej od środka.
  const cCount = contradictions.length;
  contradictions.forEach((n, i) => {
    const layer = Math.floor(i / 4);
    const idxInLayer = i % 4;
    const perLayer = Math.min(cCount - layer * 4, 4);
    const t = perLayer > 1 ? idxInLayer / (perLayer - 1) : 0.5;
    // Łuk 1.2 rad po lewej stronie (od góry-lewo do dołu-lewo).
    const angle = Math.PI * 0.75 + t * 1.2;
    const scale = 0.85 + layer * 0.3;
    positions[n.id] = {
      x: cx + Math.cos(angle) * Rx * scale,
      // 0.75 zamiast 0.5 — mniej spłaszczony klaster, etykiety rombów się nie nakładają.
      y: cy + Math.sin(angle) * Ry * 0.75 * scale,
    };
  });

  // Encje z zeznań — wachlarz otaczający podejrzanego, rozciągnięty na pełną szerokość.
  const pCount = parsed.length;
  parsed.forEach((n, i) => {
    if (pCount === 1) {
      // Pojedyncza encja — po prawej stronie środka.
      positions[n.id] = { x: cx + Rx * 0.9, y: cy + Ry * 0.1 };
      return;
    }
    // Rozkładamy w łuku 279° od lewo-dołu przez dół do prawo-dołu (unikamy góry gdzie jest ofiara).
    const startAngle = Math.PI * 0.6; // ~108° (lewo-dół)
    const totalAngle = Math.PI * 1.55; // ~279°
    const t = i / (pCount - 1);
    const angle = startAngle + t * totalAngle;
    positions[n.id] = {
      x: cx + Math.cos(angle) * Rx,
      y: cy + Ry * 0.1 + Math.sin(angle) * Ry * 0.8,
    };
  });

  // Fallback dla wszystkiego innego — po prawej ofiary.
  nodes.forEach((n) => {
    if (positions[n.id]) return;
    positions[n.id] = { x: cx + Rx * 0.5, y: cy };
  });

  resolveCollisions(positions, nodes, caseData);
  return positions;
}

/** Deterministyczny post-pass rozpychający kolizje węzłów.
 *  Elipsa kolizji musi pomieścić ETYKIETĘ: wrapowana etykieta ma do 170px szerokości
 *  i renderuje się pod węzłem, stąd półosie 150/84px.
 *  Kotwice (ofiara, aktywny podejrzany) są nieruchome — cały push idzie w ruchomy węzeł. */
function resolveCollisions(
  positions: Record<string, { x: number; y: number }>,
  nodes: TestimonyNode[],
  caseData: CaseData
) {
  const RX = 150;
  const RY = 84;
  const isAnchor = (id: string) => id === 'victim' || caseData.suspects.some((s) => s.id === id);
  const ids = nodes.map((n) => n.id).filter((id) => positions[id]);

  for (let iter = 0; iter < 40; iter++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions[ids[i]];
        const b = positions[ids[j]];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        // Węzły dokładnie w tym samym punkcie — sztuczne przesunięcie żeby dało się rozepchnąć.
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
          dx = (i % 2 === 0 ? 1 : -1) * 5;
          dy = (j % 2 === 0 ? 1 : -1) * 5;
        }
        const d = Math.sqrt((dx / RX) ** 2 + (dy / RY) ** 2);
        if (d >= 1) continue;
        const aFixed = isAnchor(ids[i]);
        const bFixed = isAnchor(ids[j]);
        if (aFixed && bFixed) continue;
        const push = (1 - d) / 2;
        const px = dx * push;
        const py = dy * push * 0.9;
        if (aFixed) {
          b.x += px * 2;
          b.y += py * 2;
        } else if (bFixed) {
          a.x -= px * 2;
          a.y -= py * 2;
        } else {
          a.x -= px;
          a.y -= py;
          b.x += px;
          b.y += py;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/** Widok całej sprawy jest z natury oddalony — bazowe 12 px po dopasowaniu dałoby podpisy po kilka
 *  pikseli. Tu podpisy są większe (skalują się razem z grafem) i zawsze widoczne. */
const ALL_SCOPE_STYLE: StylesheetJson = [
  {
    selector: 'node[role != "group"]',
    style: { 'font-size': 20, 'text-max-width': '200px', 'min-zoomed-font-size': 0 } as any,
  },
  {
    selector: 'node[role = "suspect"], node[role = "victim"]',
    style: { 'font-size': 28, 'font-weight': 800 } as any,
  },
  {
    selector: 'node[role = "group"]',
    style: { 'font-size': 28 } as any,
  },
];

const stylesheet: StylesheetJson = [
  {
    selector: 'node',
    style: {
      'background-color': 'data(bg)',
      label: 'data(label)',
      color: '#f1f5f9',
      'font-size': 12,
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'font-weight': 600,
      'text-outline-color': '#020617',
      'text-outline-width': 3,
      'text-valign': 'bottom',
      'text-margin-y': 6,
      'border-width': 2,
      'border-color': '#020617',
      'text-wrap': 'wrap',
      // 150px = pozioma półoś elipsy kolizji (RX w resolveCollisions) — etykiety
      // sąsiadujących węzłów fizycznie nie mogą się nałożyć w poziomie.
      'text-max-width': '150px',
      // Przy oddaleniu etykiety znikają zamiast zlewać się w „kulę nitek" — wracają przy
      // przybliżeniu. Dotyczy zwłaszcza zbiorczego widoku całej sprawy.
      'min-zoomed-font-size': 8,
      'transition-property': 'opacity, border-color, border-width',
      'transition-duration': 200,
    } as any,
  },
  {
    // Przyznanie się — najmocniejszy materiał w sprawie. Własny kształt i obwódka, żeby nie
    // ginęło jako zwykła szara encja między innymi wątkami.
    selector: 'node[role = "admission"]',
    style: {
      width: 46,
      height: 46,
      shape: 'star',
      'border-color': '#fbbf24',
      'border-width': 3,
      'font-size': 13,
      'font-weight': 700,
      color: '#fde68a',
      'z-index': 11,
    } as any,
  },
  {
    // Przyznanie do SAMEGO czynu — największy element grafu. Przyznanie do zabrania laptopa nie
    // może wyglądać ważniej niż przyznanie do zabicia.
    selector: 'node[role = "admission"][scope = "act"]',
    style: { width: 60, height: 60, 'border-width': 4, 'border-color': '#fde047', 'font-size': 14, 'z-index': 12 } as any,
  },
  {
    // Przyznanie do elementu pobocznego (zacieranie śladów) — mniejsza, bursztynowa gwiazda.
    selector: 'node[role = "admission"][scope = "element"]',
    style: { width: 36, height: 36, 'border-width': 2, 'border-color': '#f59e0b', 'font-size': 12, color: '#fcd34d' } as any,
  },
  {
    selector: 'node[role = "victim"]',
    style: {
      width: 56,
      height: 56,
      'border-color': '#fecaca',
      'border-width': 3,
      'font-size': 14,
      'font-weight': 700,
      'z-index': 10,
    } as any,
  },
  {
    selector: 'node[role = "suspect"]',
    style: {
      width: 48,
      height: 48,
      'border-color': '#f8fafc',
      'font-size': 13,
      'font-weight': 700,
      'z-index': 9,
    } as any,
  },
  {
    selector: 'node[role = "contradiction"]',
    style: {
      width: 36,
      height: 36,
      shape: 'diamond',
      'border-color': '#fecaca',
      'border-style': 'dashed',
      'border-width': 2,
      'font-size': 12,
      'z-index': 8,
    } as any,
  },
  {
    selector: 'node[role = "supporting"]',
    style: {
      width: 36,
      height: 36,
      shape: 'diamond',
      'border-color': '#bbf7d0',
      'border-style': 'solid',
      'border-width': 2,
      'font-size': 12,
      'z-index': 8,
    } as any,
  },
  {
    selector: 'node[role = "evidence"]',
    style: {
      width: 34,
      height: 26,
      shape: 'round-rectangle',
      'border-color': '#cbd5e1',
      'border-width': 2,
      'font-size': 12,
      'z-index': 7,
    } as any,
  },
  {
    selector: 'node[role = "parsed"]',
    style: {
      width: 30,
      height: 30,
      'font-size': 12,
    } as any,
  },
  {
    // Etykiety osób, ramek i węzłów istotnych (przyznania, sprzeczności, alibi) zostają widoczne
    // przy oddalonym widoku — inaczej „kto jest kim" wynikało wyłącznie z koloru.
    selector:
      'node[role = "group"], node[role = "suspect"], node[role = "victim"], node[role = "admission"], node[role = "contradiction"], node[role = "supporting"], node[weight = "high"]',
    style: { 'min-zoomed-font-size': 0 } as any,
  },
  {
    // Fakt bez żadnego ustalenia wycofuje się w tło: mniejszy i przygaszony.
    selector: 'node[weight = "low"]',
    style: { width: 20, height: 20, 'font-size': 10, opacity: 0.7, 'font-weight': 400 } as any,
  },
  {
    // Istotne dla zarzutu: większe, z grubszą obwódką, na wierzchu.
    selector: 'node[weight = "high"]',
    style: { width: 44, height: 44, 'border-width': 4, 'font-size': 13, 'font-weight': 800, 'z-index': 12 } as any,
  },
  {
    // Ramka osoby w widoku całej sprawy.
    selector: 'node[role = "group"]',
    style: {
      shape: 'round-rectangle',
      'background-color': 'data(bg)',
      'background-opacity': 0.06,
      'border-color': 'data(bg)',
      'border-width': 1.5,
      'border-style': 'dashed',
      label: 'data(label)',
      'text-valign': 'top',
      'text-halign': 'center',
      'text-margin-y': -4,
      'font-size': 18,
      'font-weight': 800,
      color: 'data(bg)',
      'text-outline-width': 4,
      padding: '18px',
    } as any,
  },
  {
    selector: 'edge',
    style: {
      width: 1.6,
      'line-color': 'data(color)',
      'curve-style': 'straight',
      'target-arrow-color': 'data(color)',
      opacity: 0.75,
      'transition-property': 'opacity, width',
      'transition-duration': 200,
    } as any,
  },
  {
    selector: 'edge[etype = "contradicts"]',
    style: {
      width: 2.6,
      'line-style': 'dashed',
      'target-arrow-shape': 'triangle',
    } as any,
  },
  {
    selector: 'edge[etype = "supports"]',
    style: {
      width: 2,
      'line-style': 'solid',
    } as any,
  },
  {
    selector: '.faded',
    style: { opacity: 0.15 } as any,
  },
  {
    selector: 'node.highlighted',
    style: {
      'border-color': '#22d3ee',
      'border-width': 4,
    } as any,
  },
  {
    selector: 'edge.highlighted',
    style: {
      'line-color': '#22d3ee',
      'target-arrow-color': '#22d3ee',
      opacity: 1,
      width: 3,
    } as any,
  },
];

const allScopeStylesheet: StylesheetJson = [...stylesheet, ...ALL_SCOPE_STYLE];

/** Najmniejszy rozmiar podpisu NA EKRANIE w widoku całej sprawy (piksele): materiał i osoby / ramki osób. */
const READABLE_PX = { fact: 12, person: 15 };

/** Podpisy w widoku całej sprawy rosną odwrotnie do powiększenia. Po dopasowaniu do panelu graf całej
 *  sprawy bywa mocno oddalony i stała czcionka dałaby podpisy po kilka pikseli — nieczytelne bez
 *  przybliżania. Rozmiar w jednostkach grafu: co najmniej bazowy, nie więcej niż 3× bazowego (przy limicie
 *  1,8× podpisy całej sprawy miałyby po 8 px). W karcie świadka — bez zmian (nadpisania są zdejmowane). */
function keepLabelsReadable(cy: Core, allScope: boolean): void {
  const zoom = Math.max(cy.zoom(), 0.05);
  cy.batch(() => {
    cy.nodes().forEach((n) => {
      if (!allScope) {
        n.removeStyle('font-size text-max-width');
        return;
      }
      const role = n.data('role');
      const person = role === 'suspect' || role === 'victim' || role === 'group';
      const base = person ? 28 : 22;
      const size = Math.min(base * 3, Math.max(base, (person ? READABLE_PX.person : READABLE_PX.fact) / zoom));
      n.style({ 'font-size': size, ...(person ? {} : { 'text-max-width': `${Math.round(230 * (size / base))}px` }) });
    });
  });
}

function edgeColor(t: TestimonyLink['type']): string {
  if (t === 'contradicts') return '#ef4444';
  if (t === 'supports') return '#22c55e';
  return '#475569';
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
  // attachEvents biega tylko raz — handlery czytają nody i callback przez refy,
  // inaczej zamykałyby się nad wartościami z pierwszego renderu (stale closure).
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const onNodeHoverRef = useRef(onNodeHover);
  onNodeHoverRef.current = onNodeHover;

  const elements = useMemo<ElementDefinition[]>(() => {
    const els: ElementDefinition[] = [];
    for (const n of nodes) {
      const role = nodeRole(n, caseData);
      els.push({
        data: {
          id: n.id,
          label: n.label,
          role,
          scope: n.admissionScope ?? '',
          type: n.type,
          bg: colorFor(n, caseData, role),
          weight: n.weight ?? '',
          // Widok całej sprawy: węzeł należący do jednej osoby leży w jej ramce.
          ...(scope === 'all' && groupOf(n, caseData) ? { parent: groupOf(n, caseData) } : {}),
        },
      });
    }
    // Ramki osób w widoku całej sprawy — grupowanie zamiast jednej płaskiej chmury węzłów.
    if (scope === 'all') {
      const used = new Set(nodes.map((n) => groupOf(n, caseData)).filter((g): g is string => !!g));
      for (const s of caseData.suspects) {
        const id = `group:${s.id}`;
        if (!used.has(id)) continue;
        // Ramka bez podpisu: osobę nazywa jej węzeł w środku ramki — podpis ramki powtarzał to samo nazwisko.
        els.unshift({ data: { id, label: '', role: 'group', bg: SUSPECT_HEX[s.color] ?? '#94a3b8' } });
      }
    }
    for (const l of links) {
      const s = typeof l.source === 'string' ? l.source : (l.source as any).id;
      const t = typeof l.target === 'string' ? l.target : (l.target as any).id;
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

  /** Aplikuje układ: ręczne pozycje na karcie jednego świadka, fcose dla całej sprawy. */
  const applyPresetLayout = (cy: Core, animate: boolean) => {
    const w = cy.width();
    const h = cy.height();
    if (w <= 0 || h <= 0) return;

    if (scope === 'all') {
      // Ręczny układ ma jedno centrum i jeden łuk — przy kilku podejrzanych naraz nie da się
      // z niego zrobić czytelnego obrazu. fcose rozkłada wiele skupisk siłowo, deterministycznie
      // (`randomize: false`), więc ten sam materiał daje ten sam obraz przy każdym otwarciu.
      cy.layout({
        name: 'fcose',
        quality: 'proof',
        randomize: false,
        animate,
        animationDuration: 400,
        fit: true,
        padding: 50,
        // Etykiety wliczone w rozmiar węzła — podpisy nie wchodzą na siebie.
        nodeDimensionsIncludeLabels: true,
        // Mocniejsze odpychanie i dłuższe krawędzie — przy kilkudziesięciu węzłach domyślne
        // wartości dają zbitą „kulę nitek". Skupiska osób rozkładają się osobno (packComponents).
        // Widok całej sprawy pokazuje tylko najważniejsze węzły — układ może być ciaśniejszy, dzięki
        // czemu po dopasowaniu podpisy są większe.
        nodeSeparation: 160,
        idealEdgeLength: 170,
        nodeRepulsion: 70000,
        gravity: 0.12,
        gravityRange: 4,
        numIter: 3000,
        packComponents: true,
        tile: true,
      } as any).run();
      return;
    }

    // Karta osoby z wieloma węzłami: siatka czasowa na całą szerokość panelu. Gwiazda (każdy węzeł
    // na osobnym promieniu) zajęłaby środek panelu, a etykiety po dopasowaniu miałyby kilka pikseli.
    const positions =
      nodes.length > DENSE_CARD_NODES ? computeGridPositions(nodes, caseData, w, h) : computePresetPositions(nodes, caseData, w, h);
    if (animate) {
      cy.nodes().forEach((n: any) => {
        const target = positions[n.id()];
        if (!target) return;
        n.animate({ position: target, duration: 400, easing: 'ease-in-out' });
      });
      setTimeout(() => smartFit(cy), 450);
    } else {
      cy.nodes().positions((n: any) => positions[n.id()] ?? n.position());
      smartFit(cy);
    }
  };

  // Ref na najświeższą wersję layoutu — ResizeObserver biega raz i nie może
  // zamknąć się nad przestarzałym `nodes`.
  const applyLayoutRef = useRef(applyPresetLayout);
  applyLayoutRef.current = applyPresetLayout;

  // Re-layout gdy zmieni się ZBIÓR węzłów (nie sama liczba!) — przełączenie karty
  // podejrzanego podmienia zbiór przy tej samej liczbie, a nowe elementy bez layoutu
  // lądowałyby wszystkie w punkcie (0,0).
  // Zakres wchodzi do sygnatury: przełączenie „Karta świadka" ↔ „Wszyscy" może zostawić ten sam
  // zbiór węzłów (sprawa o jednym podejrzanym), a mimo to wymaga innego układu.
  const nodeSignature = useMemo(
    () => `${scope}::${nodes.map((n) => n.id).sort().join('|')}`,
    [nodes, scope]
  );
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    if (nodeSignature !== lastLayoutSignature.current) {
      const wasInitial = lastLayoutSignature.current === '';
      lastLayoutSignature.current = nodeSignature;
      if (nodes.length > 0) {
        applyPresetLayout(cy, !wasInitial);
      }
    }
  }, [nodeSignature]);

  // Zmiana rozmiaru kontenera → przelicz pozycje (layout skaluje się z width/height panelu).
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

  // Focus zewnętrzny (klik w dowód w protokole). `focusSeq` w zależnościach pozwala wskazać
  // ten sam węzeł ponownie — bez niego drugi klik w ten sam dowód nie robił nic.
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
      // Ramka osoby (widok całej sprawy) nie jest węzłem materiału — najechanie na nią nie gasi grafu.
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
    // Auto-fit po każdym zakończonym re-layoucie — czekamy klatkę żeby animacja się skończyła.
    cy.on('layoutstop', () => {
      requestAnimationFrame(() => smartFit(cy));
    });
    // Przybliżanie i oddalanie w widoku całej sprawy — podpisy trzymają czytelny rozmiar na ekranie.
    cy.on('zoom', () => keepLabelsReadable(cy, scopeRef.current === 'all'));
  };

  /** Fit — pozwala cytoscape swobodnie dopasować widok, tak żeby wszystkie węzły były widoczne. */
  const smartFitRef = useRef<(cy: Core) => void>(() => undefined);
  const smartFit = (cy: Core) => {
    cy.fit(cy.elements(), 30);
    if (legendOpenRef.current) {
      // Legenda zajmuje prawy pas panelu — graf mieści się w pozostałej szerokości.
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

  // Skróty klawiaturowe: F = fit, +/- zoom, Escape = reset.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cy = cyRef.current;
      if (!cy) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'f' || e.key === 'F') {
        fitView();
      } else if (e.key === '+' || e.key === '=') {
        cy.zoom({ level: cy.zoom() * 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
      } else if (e.key === '-') {
        cy.zoom({ level: cy.zoom() / 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
      } else if (e.key === 'Escape') {
        fitView();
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
    <div ref={containerRef} className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 relative overflow-hidden">
      <div className="absolute top-3 left-4 z-20 pointer-events-none">
        <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2 font-mono">
          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.6)]" />
          Graf zeznań{activeSuspectName ? ` — ${activeSuspectName}` : scope === 'all' ? ' — cała sprawa' : ''} •{' '}
          {countLabel(nodes.length, 'węzeł', 'węzły', 'węzłów')} • {parsedCount} z zeznań
        </h3>
      </div>

      {/* Legenda: nakładka w rogu, zwijana jednym kliknięciem (stan zapamiętany). Na dole panelu
          zasłaniała węzły, a „Dopasuj widok" dopasowywał je pod nią. */}
      {legendOpen && (
        <div className="absolute bottom-3 right-4 z-30 w-[270px] max-h-[calc(100%-4.5rem)] overflow-y-auto flex flex-col gap-1.5 text-[9px] font-mono uppercase tracking-widest bg-slate-950/95 border border-slate-700 px-3 py-2 rounded-lg shadow-xl">
          <div className="flex items-center justify-between mb-0.5">
            <span className="text-slate-500 font-bold">Legenda</span>
            <button type="button" onClick={() => setLegendOpen(false)} className="text-slate-400 hover:text-white text-[11px]" title="Zwiń legendę">
              ✕
            </button>
          </div>

        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2 h-2 rounded-full bg-red-600" /> Ofiara
        </span>
        {/* Węzeł osoby ma JEJ kolor ze sprawy (ten sam co zakładka i karta), a nie jeden kolor
            kategorii — legenda pokazywała bursztyn i nie zgadzała się z grafem u nikogo poza osobą
            o bursztynowym kolorze. Próbka wymienia paletę, żeby opis odpowiadał regule. */}
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="flex">
            {['#f43f5e', '#06b6d4', '#f59e0b', '#8b5cf6', '#10b981'].map((hex) => (
              <span key={hex} className="w-1.5 h-2 first:rounded-l-full last:rounded-r-full" style={{ background: hex }} />
            ))}
          </span>{' '}
          Przesłuchiwany (kolor osoby)
        </span>
        <span className="flex items-center gap-1.5 text-amber-200">
          <span className="text-[13px] leading-none text-red-600">★</span> Przyznanie się do czynu
        </span>
        <span className="flex items-center gap-1.5 text-amber-200">
          <span className="text-[9px] leading-none text-amber-600">★</span> Przyznanie się do elementu czynu
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2 h-2 rotate-45 bg-rose-500" /> Sprzeczność / obalona wersja
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2 h-2 rotate-45 bg-green-500" /> Potwierdzenie / alibi
        </span>
        <span className="flex items-center gap-1.5 text-slate-300">
          <span className="w-2.5 h-2 rounded-sm bg-slate-600 border border-slate-300" /> Dowód okazany (bez rozstrzygnięcia)
        </span>
        <span className="flex items-center gap-1.5 text-slate-400">
          <span className="w-2 h-2 rounded-full bg-slate-500" /> Fakt z zeznań (przygaszony kolor osoby)
        </span>
        <span className="flex items-center gap-1.5 text-slate-400">
          <span className="text-slate-300">✗</span> Zaprzeczenie
        </span>
        <span className="flex items-center gap-1.5 text-slate-400">
          <span className="w-3 border-t-2 border-dashed border-red-500" /> Sprzeczność
        </span>
        <span className="flex items-center gap-1.5 text-slate-400">
          <span className="w-3 border-t-2 border-green-500" /> Potwierdzenie
        </span>
              </div>
      )}

      {/* Przyciski sterowania: zoom in/out + dopasuj widok. */}
      <div className="absolute top-3 right-4 z-30 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setLegendOpen(!legendOpen)}
          className={cn(
            'border rounded-lg px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-widest shadow-lg transition-all',
            legendOpen ? 'bg-cyan-600 border-cyan-500 text-white' : 'bg-slate-900/90 border-slate-700 text-slate-300 hover:text-white'
          )}
          title="Pokaż / zwiń legendę"
        >
          Legenda
        </button>
        <button
          type="button"
          onClick={zoomOut}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg p-1.5 text-slate-300 hover:text-white shadow-lg transition-all"
          title="Oddal (−)"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={zoomIn}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg p-1.5 text-slate-300 hover:text-white shadow-lg transition-all"
          title="Przybliż (+)"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitView}
          className="bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-[10px] font-mono uppercase tracking-widest text-slate-300 hover:text-white flex items-center gap-2 shadow-lg transition-all"
          title="Dopasuj widok (F)"
        >
          <Maximize2 className="w-3 h-3" /> Dopasuj widok
          <span className="text-slate-500 font-bold">F</span>
        </button>
      </div>

      {activeNode && (() => {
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
        // Kto to zeznał — węzeł o jednej osobie wypowiedziany przez inną stoi na jej karcie
        // i bez podpisu wyglądałby jak jej własne słowa.
        const speakers = (activeNode.saidBy ?? [])
          .map((sid) => caseData.suspects.find((s) => s.id === sid))
          .filter((s): s is (typeof caseData.suspects)[number] => Boolean(s));

        return (
          <div className="absolute top-14 right-4 z-20 max-w-sm bg-slate-900/95 border border-slate-700 rounded-lg px-3 py-2.5 shadow-xl pointer-events-none">
            <p className="text-[9px] font-mono uppercase tracking-widest text-cyan-400 mb-1">
              {roleLabel[role]} · {typeLabel[activeNode.type] ?? activeNode.type}
            </p>
            <p className="text-[13px] text-slate-100 font-bold leading-snug mb-1.5">{activeNode.label}</p>
            {speakers.length > 0 && role !== 'suspect' && role !== 'victim' && (
              <p className="text-[10px] text-slate-400 mb-0.5">
                Źródło — zeznanie:{' '}
                {speakers.map((s, i) => (
                  <span key={s.id}>
                    <span className="font-bold" style={{ color: SUSPECT_HEX[s.color] ?? '#94a3b8' }}>
                      {s.fullName}
                    </span>
                    {i < speakers.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </p>
            )}
            {role === 'parsed' && relatedSuspects.length > 0 && (
              <p className="text-[10px] text-slate-400 mb-0.5">
                Wspomniane w zeznaniach:{' '}
                {relatedSuspects.map((s, i) => (
                  <span key={s.id}>
                    <span
                      className="font-bold"
                      style={{ color: (SUSPECT_HEX[s.color] ?? '#94a3b8') }}
                    >
                      {s.fullName.split(/\s+/).slice(-1)[0]}
                    </span>
                    {i < relatedSuspects.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </p>
            )}
            {role === 'admission' && (
              <p className="text-[10px] text-amber-300 italic leading-snug">
                <span className="not-italic font-bold">
                  {activeNode.admissionScope === 'element' ? 'Przyznanie się do elementu czynu: ' : 'Przyznanie się do czynu: '}
                </span>
                {activeNode.quote ? `„${activeNode.quote}"` : '—'}
              </p>
            )}
            {(activeNode.refutesClaimOf ?? []).length > 0 && (
              <p className="text-[10px] text-rose-300 leading-snug mb-0.5">
                Obala wcześniejszą wersję:{' '}
                {(activeNode.refutesClaimOf ?? [])
                  .map((sid) => caseData.suspects.find((s) => s.id === sid)?.fullName ?? sid)
                  .join(', ')}
              </p>
            )}
            {role !== 'admission' && activeNode.type !== 'evidence' && activeNode.quote && (
              <p className="text-[10px] text-slate-300 italic leading-snug mb-0.5">„{activeNode.quote}"</p>
            )}
            {role === 'contradiction' && !(activeNode.refutesClaimOf ?? []).length && (
              <p className="text-[10px] text-rose-400/90 font-mono">Wersja obalona albo sprzeczna z inną wersją tej samej osoby</p>
            )}
            {role === 'supporting' && (
              <p className="text-[10px] text-green-400/90 font-mono">
                {activeNode.polarity === 'exculpatory' ? 'Alibi potwierdzone materiałem sprawy' : 'Potwierdzone dowodem albo zeznaniem innej osoby'}
              </p>
            )}
            {role === 'evidence' && (
              <p className="text-[10px] text-slate-400 font-mono">Okazany w przesłuchaniu — odpowiedź go nie potwierdziła ani nie obaliła</p>
            )}
            {role === 'suspect' && (
              <p className="text-[10px] text-slate-400">
                {scope === 'all'
                  ? 'Przesłuchiwany — jedno ze skupisk w sieci wątków.'
                  : 'Aktywny świadek grafu — centrum sieci wątków.'}
              </p>
            )}
            {role === 'victim' && (
              <p className="text-[10px] text-slate-400">
                Ofiara sprawy — wszystkie wątki prowadzą do niej.
              </p>
            )}
          </div>
        );
      })()}

      {nodes.length === 0 ? (
        <EmptyStateOverlay>Oczekiwanie na zeznania…</EmptyStateOverlay>
      ) : (
        <CytoscapeComponent
          elements={elements}
          style={{ width: '100%', height: '100%', background: 'transparent' }}
          stylesheet={scope === 'all' ? allScopeStylesheet : stylesheet}
          layout={presetLayout}
          cy={(cy) => {
            if (cyRef.current === cy) return;
            cyRef.current = cy;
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
