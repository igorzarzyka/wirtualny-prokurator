import type { Core, StylesheetJson } from 'cytoscape';
import type { CaseData, TestimonyLink, TestimonyNode } from '../../types';
import type { NodeRole } from '../../lib/nodeRole';
import { NEUTRAL_HEX, SUSPECT_HEX } from '../../lib/palette';

export function colorFor(node: TestimonyNode, caseData: CaseData, role: NodeRole): string {
  if (role === 'victim') return '#ba524d';
  if (role === 'admission') return node.admissionScope === 'element' ? '#b15434' : '#9b3e3b';
  if (role === 'contradiction') return '#d4716b';
  if (role === 'supporting') return '#71b262';
  if (role === 'evidence') return '#5c5752';
  if (role === 'suspect') {
    const s = caseData.suspects.find((sus) => sus.id === node.id);
    return s ? (SUSPECT_HEX[s.color] ?? NEUTRAL_HEX) : NEUTRAL_HEX;
  }
  // Kolor podmiotu, przygaszony względem węzła osoby.
  const subj = node.suspects[0];
  const subjSuspect = caseData.suspects.find((sus) => sus.id === subj);
  const hex = subjSuspect ? SUSPECT_HEX[subjSuspect.color] : undefined;
  return hex ? mixHex(hex, GRAPH_BACKGROUND_HEX, 0.8) : '#7c7670';
}

/** Największe powiększenie po dopasowaniu widoku (pojedynczy węzeł nie wypełnia panelu). */
export const MAX_FIT_ZOOM = 1.5;

/** Tło grafu — do przygaszania kolorów bez kanału alfa. */
export const GRAPH_BACKGROUND_HEX = '#161411';

/** Kolor `hex` z kryciem `alpha` na tle `bg`, jako 7-znakowy kod. */
export function mixHex(hex: string, bg: string, alpha: number): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(hex), rgb(bg)];
  return `#${a
    .map((v, i) =>
      Math.round(v * alpha + b[i] * (1 - alpha))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

/** Widok całej sprawy jest oddalony, więc podpisy są większe i zawsze widoczne. */
export const ALL_SCOPE_STYLE: StylesheetJson = [
  {
    selector: 'node[role != "group"]',
    style: { 'font-size': 20, 'text-max-width': '200px', 'min-zoomed-font-size': 0 },
  },
  {
    selector: 'node[role = "suspect"], node[role = "victim"]',
    style: { 'font-size': 28, 'font-weight': 800 },
  },
  {
    selector: 'node[role = "group"]',
    style: { 'font-size': 28 },
  },
];

export const stylesheet: StylesheetJson = [
  {
    selector: 'node',
    style: {
      'background-color': 'data(bg)',
      label: 'data(label)',
      color: '#f1eeea',
      'font-size': 12,
      'font-family': '"IBM Plex Sans", ui-sans-serif, system-ui, sans-serif',
      'font-weight': 500,
      'text-outline-color': '#110f0c',
      'text-outline-width': 3,
      'text-valign': 'bottom',
      'text-margin-y': 6,
      'border-width': 2,
      'border-color': '#110f0c',
      'text-wrap': 'wrap',
      // 150 px = pozioma półoś elipsy kolizji.
      'text-max-width': '150px',
      // Przy oddaleniu etykiety znikają i wracają przy przybliżeniu.
      'min-zoomed-font-size': 8,
      'transition-property': 'opacity, border-color, border-width',
      'transition-duration': 200,
    },
  },
  {
    // Przyznanie — własny kształt i obwódka.
    selector: 'node[role = "admission"]',
    style: {
      width: 46,
      height: 46,
      shape: 'star',
      'border-color': '#ffb644',
      'border-width': 3,
      'font-size': 13,
      'font-weight': 600,
      color: '#ffe29b',
      'z-index': 11,
    },
  },
  {
    // Przyznanie do samego czynu — największy element grafu.
    selector: 'node[role = "admission"][scope = "act"]',
    style: { width: 60, height: 60, 'border-width': 4, 'border-color': '#ffce66', 'font-size': 14, 'z-index': 12 },
  },
  {
    // Przyznanie do elementu czynu — mniejsza, bursztynowa gwiazda.
    selector: 'node[role = "admission"][scope = "element"]',
    style: { width: 36, height: 36, 'border-width': 2, 'border-color': '#f89a43', 'font-size': 12, color: '#ffce66' },
  },
  {
    selector: 'node[role = "victim"]',
    style: {
      width: 56,
      height: 56,
      'border-color': '#f5b9b4',
      'border-width': 3,
      'font-size': 14,
      'font-weight': 600,
      'z-index': 10,
    },
  },
  {
    selector: 'node[role = "suspect"]',
    style: {
      width: 48,
      height: 48,
      'border-color': '#f8f6f4',
      'font-size': 13,
      'font-weight': 600,
      'z-index': 9,
    },
  },
  {
    selector: 'node[role = "contradiction"]',
    style: {
      width: 36,
      height: 36,
      shape: 'diamond',
      'border-color': '#f5b9b4',
      'border-style': 'dashed',
      'border-width': 2,
      'font-size': 12,
      'z-index': 8,
    },
  },
  {
    selector: 'node[role = "supporting"]',
    style: {
      width: 36,
      height: 36,
      shape: 'diamond',
      'border-color': '#cae8c3',
      'border-style': 'solid',
      'border-width': 2,
      'font-size': 12,
      'z-index': 8,
    },
  },
  {
    selector: 'node[role = "evidence"]',
    style: {
      width: 34,
      height: 26,
      shape: 'round-rectangle',
      'border-color': '#d2cdc7',
      'border-width': 2,
      'font-size': 12,
      'z-index': 7,
    },
  },
  {
    selector: 'node[role = "parsed"]',
    style: {
      width: 30,
      height: 30,
      'font-size': 12,
    },
  },
  {
    // Etykiety osób, ramek i węzłów istotnych zostają widoczne przy oddaleniu.
    selector:
      'node[role = "group"], node[role = "suspect"], node[role = "victim"], node[role = "admission"], node[role = "contradiction"], node[role = "supporting"], node[weight = "high"]',
    style: { 'min-zoomed-font-size': 0 },
  },
  {
    // Fakt bez ustalenia — mniejszy i przygaszony.
    selector: 'node[weight = "low"]',
    style: { width: 20, height: 20, 'font-size': 10, opacity: 0.7, 'font-weight': 400 },
  },
  {
    // Istotne dla zarzutu — większe, z grubszą obwódką, na wierzchu.
    selector: 'node[weight = "high"]',
    style: { width: 44, height: 44, 'border-width': 4, 'font-size': 13, 'font-weight': 800, 'z-index': 12 },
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
    },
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
    },
  },
  {
    selector: 'edge[etype = "contradicts"]',
    style: {
      width: 2.6,
      'line-style': 'dashed',
      'target-arrow-shape': 'triangle',
    },
  },
  {
    selector: 'edge[etype = "supports"]',
    style: {
      width: 2,
      'line-style': 'solid',
    },
  },
  {
    selector: '.faded',
    style: { opacity: 0.15 },
  },
  {
    selector: 'node.highlighted',
    style: {
      'border-color': '#debb81',
      'border-width': 4,
    },
  },
  {
    selector: 'edge.highlighted',
    style: {
      'line-color': '#debb81',
      'target-arrow-color': '#debb81',
      opacity: 1,
      width: 3,
    },
  },
];

export const allScopeStylesheet: StylesheetJson = [...stylesheet, ...ALL_SCOPE_STYLE];

/** Najmniejszy rozmiar podpisu na ekranie w widoku całej sprawy (px): materiał i osoby / ramki. */
export const READABLE_PX = { fact: 12, person: 15 };

/** Poniżej tego powiększenia widok całej sprawy podpisuje tylko osoby i fakty z ustaleniem. */
const QUIET_ZOOM = 0.6;

/** W widoku całej sprawy podpisy rosną odwrotnie do powiększenia, od rozmiaru bazowego do 3×. */
export function keepLabelsReadable(cy: Core, allScope: boolean): void {
  const zoom = Math.max(cy.zoom(), 0.05);
  cy.batch(() => {
    cy.nodes().forEach((n) => {
      if (!allScope) {
        n.removeStyle('font-size text-max-width text-opacity');
        return;
      }
      const role = n.data('role');
      const person = role === 'suspect' || role === 'victim' || role === 'group';
      const base = person ? 28 : 22;
      const size = Math.min(base * 3, Math.max(base, (person ? READABLE_PX.person : READABLE_PX.fact) / zoom));
      // Fakt bez ustalenia odzywa się dopiero po przybliżeniu, żeby podpisy nie nachodziły na siebie.
      const quiet = role === 'parsed' && zoom < QUIET_ZOOM;
      n.style({
        'font-size': size,
        'text-opacity': quiet ? 0 : 1,
        ...(person ? {} : { 'text-max-width': `${Math.round(230 * (size / base))}px` }),
      });
    });
  });
}

export function edgeColor(t: TestimonyLink['type']): string {
  if (t === 'contradicts') return '#d4716b';
  if (t === 'supports') return '#71b262';
  return '#5c5752';
}
