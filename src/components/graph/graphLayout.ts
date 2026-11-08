import cytoscape from 'cytoscape';
import fcose from 'cytoscape-fcose';
import type { BaseLayoutOptions, PresetLayoutOptions } from 'cytoscape';
import type { CaseData, TestimonyNode } from '../../types';
import { nodeRole } from '../../lib/nodeRole';

// Układ fcose dla trybu „Wszyscy” — ręczne pozycje zakładają jedną osobę w centrum. Rejestracja raz na moduł.
let fcoseRegistered = false;
export function ensureFcose() {
  if (fcoseRegistered) return;
  try {
    cytoscape.use(fcose);
    fcoseRegistered = true;
  } catch {
    // Ponowna rejestracja rzuca wyjątek — układ już działa.
    fcoseRegistered = true;
  }
}

/** Opcje układu fcose (rozszerzenie spoza typów cytoscape). */
export interface FcoseLayoutOptions extends BaseLayoutOptions {
  quality: 'draft' | 'default' | 'proof';
  randomize: boolean;
  animate: boolean;
  animationDuration: number;
  fit: boolean;
  padding: number;
  nodeDimensionsIncludeLabels: boolean;
  nodeSeparation: number;
  idealEdgeLength: number;
  nodeRepulsion: number;
  gravity: number;
  gravityRange: number;
  numIter: number;
  packComponents: boolean;
  tile: boolean;
}

/** Od tylu węzłów karta osoby używa siatki zamiast łuku. */
export const DENSE_CARD_NODES = 14;

/** Ramka osoby w widoku całej sprawy: sama osoba albo węzeł dotyczący tylko jej. */
export function groupOf(node: TestimonyNode, caseData: CaseData): string | null {
  if (node.id === 'victim') return null;
  if (caseData.suspects.some((s) => s.id === node.id)) return `group:${node.id}`;
  const own = (node.suspects ?? []).filter((id) => caseData.suspects.some((s) => s.id === id));
  return own.length === 1 ? `group:${own[0]}` : null;
}

/** Siatka karty osoby: osoba po lewej, dowody po prawej, fakty pośrodku według czasu. */
export function computeGridPositions(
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

/** Układ preset — pozycje z `computePresetPositions`. */
export const presetLayout: PresetLayoutOptions = { name: 'preset', fit: true, padding: 40, animate: false };

/** Pozycje węzłów według roli: ofiara u góry, podejrzany w centrum, sprzeczności z boku, encje wokół podejrzanego. */
export function computePresetPositions(
  nodes: TestimonyNode[],
  caseData: CaseData,
  width: number,
  height: number
): Record<string, { x: number; y: number }> {
  const cx = width / 2;
  const cy = height / 2;
  // Elipsa z osobnymi promieniami, żeby graf zajął cały panel.
  const Rx = width * 0.4;
  const Ry = height * 0.4;

  const positions: Record<string, { x: number; y: number }> = {};
  const isSuspect = (id: string) => caseData.suspects.some((s) => s.id === id);

  const victim = nodes.find((n) => n.id === 'victim');
  const suspect = nodes.find((n) => isSuspect(n.id));
  // Pozycja według tej samej roli co kolor.
  const contradictions = nodes.filter((n) => nodeRole(n, caseData) === 'contradiction');
  const parsed = nodes.filter((n) => {
    const role = nodeRole(n, caseData);
    return role === 'parsed' || role === 'supporting' || role === 'evidence';
  });

  // Ofiara u góry na środku.
  if (victim) positions[victim.id] = { x: cx, y: cy - Ry * 0.9 };
  // Podejrzany w centrum, niżej.
  if (suspect) positions[suspect.id] = { x: cx, y: cy + Ry * 0.1 };

  // Sprzeczności łukiem po lewej; przy >4 druga warstwa dalej.
  const cCount = contradictions.length;
  contradictions.forEach((n, i) => {
    const layer = Math.floor(i / 4);
    const idxInLayer = i % 4;
    const perLayer = Math.min(cCount - layer * 4, 4);
    const t = perLayer > 1 ? idxInLayer / (perLayer - 1) : 0.5;
    // Łuk 1.2 rad po lewej.
    const angle = Math.PI * 0.75 + t * 1.2;
    const scale = 0.85 + layer * 0.3;
    positions[n.id] = {
      x: cx + Math.cos(angle) * Rx * scale,
      // Mniej spłaszczony klaster, żeby etykiety się nie nakładały.
      y: cy + Math.sin(angle) * Ry * 0.75 * scale,
    };
  });

  // Encje z zeznań wachlarzem wokół podejrzanego.
  const pCount = parsed.length;
  parsed.forEach((n, i) => {
    if (pCount === 1) {
      // Pojedyncza encja po prawej.
      positions[n.id] = { x: cx + Rx * 0.9, y: cy + Ry * 0.1 };
      return;
    }
    // Łuk od lewego dołu przez dół do prawego dołu (góra jest dla ofiary).
    const startAngle = Math.PI * 0.6; // ~108° (lewy dół)
    const totalAngle = Math.PI * 1.55; // ~279°
    const t = i / (pCount - 1);
    const angle = startAngle + t * totalAngle;
    positions[n.id] = {
      x: cx + Math.cos(angle) * Rx,
      y: cy + Ry * 0.1 + Math.sin(angle) * Ry * 0.8,
    };
  });

  // Reszta — po prawej od ofiary.
  nodes.forEach((n) => {
    if (positions[n.id]) return;
    positions[n.id] = { x: cx + Rx * 0.5, y: cy };
  });

  resolveCollisions(positions, nodes, caseData);
  return positions;
}

/** Rozpychanie kolizji; półosie elipsy (150/84 px) mieszczą etykietę pod węzłem. */
export function resolveCollisions(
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
        // Węzły w tym samym punkcie — małe przesunięcie, żeby dało się je rozepchnąć.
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
