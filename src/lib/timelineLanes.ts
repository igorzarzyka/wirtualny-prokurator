/** Rozkład etykiet osi czasu na pasy (lanes) — czysta logika, bez Reacta/DOM, żeby dało się
 *  ją testować jednostkowo i żeby komponent nie duplikował u siebie wrap-świadomych helperów
 *  czasu. Ogólne wady, które ten moduł zamyka:
 *
 *  1. Etykiety są WYŚRODKOWANE na kropce, więc dwie sąsiednie etykiety na jednym pasie nie
 *     nachodzą na siebie dopiero wtedy, gdy ich środki dzieli połowa szerokości pierwszej plus
 *     połowa drugiej. Wcześniejszy próg „0,55 szerokości" gwarantował nakładanie się sąsiadów
 *     o blisko połowę — dokładnie tak powstawał „bełkot liter" w oknie zbrodni. Szerokość jest
 *     teraz liczona dla KAŻDEJ etykiety osobno, więc krótkie etykiety nie marnują miejsca.
 *  2. Sztywne 5 pasów i pętla BEZ `break` po wyczerpaniu listy — kolejne zdarzenia cicho
 *     lądowały na pasie 1. Tutaj wyczerpanie pasów jest jawnym stanem: zdarzenie trafia do
 *     klastra przy najbliższym sąsiedzie, a gdy i klastry są pełne — na pas o NAJWIĘKSZYM zapasie.
 *  3. Kolizje w PIKSELACH, nie w procentach okna — identyczna geometria renderu daje identyczne
 *     decyzje niezależnie od szerokości okna czasowego. `laneCount` jest PARAMETREM: ile pasów
 *     mieści się w zmierzonej wysokości, liczy `laneGeometry`.
 */

/** Czy godzina jest w widocznym oknie osi (obsługuje wrapping np. 18:00→05:00). */
export function isInRange(time: string, startHour: number, endHour: number): boolean {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return false;
  const wrapping = endHour <= startHour;
  if (wrapping) return h > startHour || (h === startHour && m >= 0) || h < endHour;
  return h >= startHour && (h < endHour || (h === endHour && m === 0));
}

/** Klampuje godzinę do widocznego okna. Dla wrapping: godziny w "luce dziennej"
 *  [endHour..startHour) traktujemy jako WCZEŚNIEJSZE niż start (clamp do startHour). */
function clampToRange(time: string, startHour: number, endHour: number): string {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return time;
  if (isInRange(time, startHour, endHour)) return time;
  const wrapping = endHour <= startHour;
  if (wrapping) {
    if (h >= endHour && h < startHour) return `${String(startHour).padStart(2, '0')}:00`;
    return `${String(endHour).padStart(2, '0')}:00`;
  }
  if (h < startHour) return `${String(startHour).padStart(2, '0')}:00`;
  return `${String(endHour).padStart(2, '0')}:00`;
}

/** Skala liniowa dla dowolnego zakresu. Godziny poza oknem → 0 lub 100. */
export function timeToPercent(time: string, startHour: number, endHour: number): number {
  const clamped = clampToRange(time, startHour, endHour);
  const [h, m] = clamped.split(':').map(Number);
  const wrapping = endHour <= startHour;
  const totalH = wrapping && h < startHour ? h + 24 : h;
  const totalMinutes = (totalH - startHour) * 60 + m;
  const totalRange = (wrapping ? endHour + 24 - startHour : endHour - startHour) * 60;
  return Math.max(0, Math.min(100, (totalMinutes / totalRange) * 100));
}

export interface LaneInput {
  id: string;
  time: string;
  label: string;
  /** Szerokość etykiety tego zdarzenia w pikselach; brak → `LaneOptions.labelWidthPx`. */
  widthPx?: number;
}

export interface LaneAssignment {
  id: string;
  xPercent: number;
  lane: number;
  /** Ustawione, gdy zdarzenie zostało złożone do klastra INNEGO zdarzenia (nie ma własnej etykiety). */
  clusterAnchorId?: string;
  /** Ustawione na KOTWICY: ile zdarzeń (z nią samą) reprezentuje. 1 = sama sobie. */
  clusterSize?: number;
}

export interface LaneOptions {
  startHour: number;
  endHour: number;
  /** Zmierzona szerokość obszaru rysowania w pikselach. */
  widthPx: number;
  /** Domyślna szerokość etykiety, gdy zdarzenie nie podaje własnej; 200 px. */
  labelWidthPx?: number;
  /** Ile pasów mieści się w zmierzonej wysokości — twardy budżet, nigdy nieprzekraczany. */
  laneCount: number;
  /** Maksymalna liczba zdarzeń reprezentowanych przez jedną kotwicę; domyślnie 4. */
  maxPerCluster?: number;
}

/** Minimalny odstęp między krawędziami sąsiednich etykiet na jednym pasie. */
export const LABEL_MARGIN_PX = 8;

/** Kolejność pasów: 1, -1, 2, -2, 3, -3… — najpierw najbliżej osi, naprzemiennie nad i pod nią. */
function buildLaneOrder(laneCount: number): number[] {
  const lanes: number[] = [];
  for (let i = 1; lanes.length < laneCount; i++) {
    lanes.push(i);
    if (lanes.length < laneCount) lanes.push(-i);
  }
  return lanes;
}

/** Rozmieszcza zdarzenia na pasach tak, żeby prostokąty etykiet się nie nakładały, a nic nie ginęło.
 *
 *  Wynik jest posortowany rosnąco po `xPercent` i ma DOKŁADNIE tyle pozycji, co wejście: każde
 *  zdarzenie jest albo rozmieszczone (własny pas), albo złożone do klastra sąsiada. Funkcja jest
 *  deterministyczna — remisy rozstrzyga kolejność wejściowa. */
export function assignLanes(events: LaneInput[], opts: LaneOptions): LaneAssignment[] {
  const { startHour, endHour, laneCount } = opts;
  const defaultWidth = opts.labelWidthPx ?? 200;
  const maxPerCluster = Math.max(1, Math.floor(opts.maxPerCluster ?? 4));
  const laneOrder = buildLaneOrder(Math.max(1, Math.floor(laneCount)));
  const plotWidth = Number.isFinite(opts.widthPx) ? Math.max(0, opts.widthPx) : 0;
  const halfOf = (ev: LaneInput): number => {
    const w = ev.widthPx;
    return (typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : defaultWidth) / 2;
  };

  // Zły format godziny dałby NaN, a każde porównanie z NaN jest fałszywe — sanityzujemy do 0.
  const sorted = events
    .map((ev, index) => {
      const pct = timeToPercent(ev.time, startHour, endHour);
      return { ev, index, xPercent: Number.isFinite(pct) ? pct : 0 };
    })
    .sort((a, b) => a.xPercent - b.xPercent || a.index - b.index);

  /** Ostatnia (najbardziej na prawo) etykieta na pasie: środek i połowa szerokości. */
  const laneLast = new Map<number, { x: number; half: number }>();
  const anchors: Array<{ id: string; xPx: number; half: number; assignment: LaneAssignment }> = [];
  const out: LaneAssignment[] = [];

  const place = (id: string, xPercent: number, xPx: number, half: number, lane: number): void => {
    const assignment: LaneAssignment = { id, xPercent, lane, clusterSize: 1 };
    laneLast.set(lane, { x: xPx, half });
    anchors.push({ id, xPx, half, assignment });
    out.push(assignment);
  };

  for (const { ev, xPercent } of sorted) {
    const xPx = (xPercent / 100) * plotWidth;
    const half = halfOf(ev);

    // 1. Pierwszy pas, na którym prostokąt etykiety nie zachodzi na ostatni prostokąt pasa.
    let free: number | null = null;
    for (const lane of laneOrder) {
      const last = laneLast.get(lane);
      if (last === undefined || xPx - last.x >= last.half + half + LABEL_MARGIN_PX) {
        free = lane;
        break;
      }
    }
    if (free !== null) {
      place(ev.id, xPercent, xPx, half, free);
      continue;
    }

    // 2. Wszystkie pasy zajęte → składamy do najbliższej kotwicy, z którą etykieta by się nałożyła
    //    i która ma jeszcze miejsce. Remis odległości wygrywa kotwica wcześniejsza.
    let best: (typeof anchors)[number] | null = null;
    let bestDistance = Infinity;
    for (const anchor of anchors) {
      if ((anchor.assignment.clusterSize ?? 1) >= maxPerCluster) continue;
      const distance = Math.abs(xPx - anchor.xPx);
      if (distance < anchor.half + half + LABEL_MARGIN_PX && distance < bestDistance) {
        best = anchor;
        bestDistance = distance;
      }
    }
    if (best) {
      best.assignment.clusterSize = (best.assignment.clusterSize ?? 1) + 1;
      out.push({ id: ev.id, xPercent, lane: best.assignment.lane, clusterAnchorId: best.id });
      continue;
    }

    // 3. Nawet klastry pełne → NOWA kotwica na pasie o największym zapasie (gwarancja postępu).
    let fallbackLane = laneOrder[0];
    let bestSlack = -Infinity;
    for (const lane of laneOrder) {
      const last = laneLast.get(lane);
      const slack = last === undefined ? Infinity : xPx - last.x - last.half - half;
      if (slack > bestSlack) {
        bestSlack = slack;
        fallbackLane = lane;
      }
    }
    place(ev.id, xPercent, xPx, half, fallbackLane);
  }

  return out;
}

export interface LaneGeometryOptions {
  /** Zmierzona wysokość obszaru rysowania. */
  heightPx: number;
  /** Pas u góry zajęty przez etykiety przedziałów czasowych i napis okna zbrodni. */
  topReservedPx: number;
  /** Wysokość etykiety zdarzenia (godzina + jedna linia opisu); domyślnie 34 px. */
  labelHeightPx?: number;
  /** Odstęp etykiety nad osią od samej osi (kropka zdarzenia); domyślnie 10 px. */
  gapAboveAxisPx?: number;
  /** Odstęp pod osią — tam stoją podpisy pełnych godzin; domyślnie 22 px. */
  gapBelowAxisPx?: number;
}

export interface LaneGeometry {
  /** Ile pasów mieści się w wysokości — zawsze parzyste, co najmniej 2 (jeden nad, jeden pod osią). */
  laneCount: number;
  /** Środek etykiety danego pasa, w pikselach od górnej krawędzi obszaru. */
  laneCenterPx: (lane: number) => number;
}

/** Pionowe rozmieszczenie pasów w PIKSELACH: pod zarezerwowanym pasem u góry, z odstępem co
 *  najmniej wysokości etykiety, w liczbie, która naprawdę się mieści. */
export function laneGeometry(opts: LaneGeometryOptions): LaneGeometry {
  const height = Number.isFinite(opts.heightPx) ? Math.max(0, opts.heightPx) : 0;
  const label = opts.labelHeightPx ?? 34;
  const axis = height / 2;
  const aboveNear = axis - (opts.gapAboveAxisPx ?? 10) - label / 2;
  const aboveFar = Math.max(0, opts.topReservedPx) + label / 2;
  const belowNear = axis + (opts.gapBelowAxisPx ?? 22) + label / 2;
  const belowFar = height - 4 - label / 2;
  const capacity = (span: number) => (span >= 0 ? Math.floor(span / label) + 1 : 0);
  // Co najmniej jeden pas z każdej strony — na bardzo niskim panelu lepiej ciasno niż wcale.
  const perSide = Math.max(1, Math.min(capacity(aboveNear - aboveFar), capacity(belowFar - belowNear)));
  return {
    laneCount: perSide * 2,
    laneCenterPx: (lane: number) => {
      const depth = Math.max(1, Math.abs(Math.trunc(lane)));
      return lane > 0 ? aboveNear - (depth - 1) * label : belowNear + (depth - 1) * label;
    },
  };
}

/** Rzędy podpisów przedziałów czasowych, przydzielane po nakładaniu się SAMYCH PASKÓW.
 *
 *  Podpis jest przycinany do szerokości własnego paska, więc dwa paski w jednym rzędzie, które
 *  się nie nakładają, nigdy nie mają nakładających się napisów. Wcześniej podpis wychodził poza
 *  pasek, a po wyczerpaniu trzech rzędów kolejne dzieliły rząd — stąd zlepki typu
 *  „Nieobecność w budynkuecność w restauracji". Pasek, dla którego zabrakło rzędu, dostaje
 *  `null`: rysujemy go, ale bez podpisu (pełna treść w dymku). */
export function assignRangeRows(
  bars: Array<{ id: string; startPx: number; endPx: number }>,
  maxRows: number,
  gapPx = 4
): Map<string, number | null> {
  const limit = Math.max(0, Math.floor(maxRows));
  const sorted = [...bars].sort((a, b) => a.startPx - b.startPx || a.id.localeCompare(b.id));
  const rowEnd: number[] = [];
  const out = new Map<string, number | null>();
  for (const bar of sorted) {
    let row = rowEnd.findIndex((end) => bar.startPx >= end + gapPx);
    if (row === -1 && rowEnd.length < limit) row = rowEnd.length;
    if (row === -1) {
      out.set(bar.id, null);
      continue;
    }
    rowEnd[row] = Math.max(bar.startPx, bar.endPx);
    out.set(bar.id, row);
  }
  return out;
}
