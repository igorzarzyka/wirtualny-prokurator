/** Rozkład etykiet osi czasu na pasy (lanes) — czysta logika, bez Reacta/DOM, żeby dało się
 *  ją testować jednostkowo i żeby komponent nie duplikował u siebie wrap-świadomych helperów
 *  czasu. Zasady:
 *
 *  1. Etykiety są WYŚRODKOWANE na kropce, więc dwie sąsiednie etykiety na jednym pasie nie nachodzą
 *     na siebie dopiero wtedy, gdy ich środki dzieli połowa szerokości pierwszej plus połowa drugiej.
 *     Szerokość jest liczona dla KAŻDEJ etykiety osobno, więc krótkie etykiety nie marnują miejsca.
 *  2. Wyczerpanie pasów jest jawnym stanem: zdarzenie trafia do klastra przy najbliższym sąsiedzie,
 *     a gdy i klastry są pełne — na pas o NAJWIĘKSZYM zapasie. Nic nie ląduje cicho na pasie 1.
 *  3. Kolizje w PIKSELACH, nie w procentach okna — identyczna geometria renderu daje identyczne
 *     decyzje niezależnie od szerokości okna czasowego. `laneCount` jest PARAMETREM: ile pasów
 *     mieści się w zmierzonej wysokości, liczy `laneGeometry`.
 */

/** Czy godzina jest w widocznym oknie osi (obsługuje wrapping np. 18:00→05:00). */
export function isInRange(time: string, startHour: number, endHour: number): boolean {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return false;
  const wrapping = endHour <= startHour;
  // Koniec osi (pełna godzina) należy do osi także przy osi przez północ — inaczej znacznik „00:00"
  // osi 17:00–00:00 był „poza zakresem", dosuwany do początku i zasłaniał „17:00".
  if (wrapping) return h > startHour || (h === startHour && m >= 0) || h < endHour || (h === endHour && m === 0);
  return h >= startHour && (h < endHour || (h === endHour && m === 0));
}

/** Klampuje godzinę do widocznego okna. Dla wrapping: godziny w "luce dziennej"
 *  [endHour..startHour) traktujemy jako WCZEŚNIEJSZE niż start (clamp do startHour). */
export function clampToRange(time: string, startHour: number, endHour: number): string {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return time;
  if (isInRange(time, startHour, endHour)) return time;
  const wrapping = endHour <= startHour;
  if (wrapping) {
    // Godzina w „luce dziennej" trafia do BLIŻSZEJ krawędzi osi: 00:20 przy osi kończącej się o 00:00
    // to tuż po końcu, a nie przed początkiem o 17:00.
    const minutes = h * 60 + m;
    const afterEnd = minutes - endHour * 60;
    const beforeStart = startHour * 60 - minutes;
    if (afterEnd >= 0 && beforeStart > 0) {
      return afterEnd <= beforeStart ? `${String(endHour).padStart(2, '0')}:00` : `${String(startHour).padStart(2, '0')}:00`;
    }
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
  /** Lewa krawędź etykiety w pikselach — DOKŁADNIE ten prostokąt, dla którego sprawdzono kolizje.
   *  Etykieta przy krawędzi panelu jest przesunięta do środka, więc nie wolno jej rysować
   *  wyśrodkowanej na kropce. */
  labelLeftPx?: number;
  /** Szerokość tego prostokąta — u kotwicy klastra powiększona o miejsce na „+N zdarzeń". */
  labelWidthPx?: number;
}

export interface LaneOptions {
  startHour: number;
  endHour: number;
  /** Zmierzona szerokość obszaru rysowania w pikselach. */
  widthPx: number;
  /** Domyślna szerokość etykiety, gdy zdarzenie nie podaje własnej; 200 px. */
  labelWidthPx?: number;
  /** Ile pasów mieści się w zmierzonej wysokości — twardy budżet, nigdy nieprzekraczany.
   *  Używane, gdy wołający nie poda `lanes`. */
  laneCount?: number;
  /** Konkretne pasy do użycia (z `laneGeometry().laneOffsets`). Gdy nad osią nie ma miejsca,
   *  lista zawiera wyłącznie pasy ujemne — etykiety nie wejdą na podpisy przedziałów. */
  lanes?: number[];
  /** Maksymalna liczba zdarzeń reprezentowanych przez jedną kotwicę; domyślnie 4. Limit MIĘKKI:
   *  ustępuje, gdy jego przestrzeganie wymusiłoby narysowanie dwóch etykiet jedna na drugiej. */
  maxPerCluster?: number;
  /** O ile poszerza się etykieta kotwicy po dopisaniu „+N zdarzeń"; domyślnie 86 px. */
  clusterExtraPx?: number;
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
  const { startHour, endHour } = opts;
  const laneCount = opts.laneCount ?? opts.lanes?.length ?? 2;
  const defaultWidth = opts.labelWidthPx ?? 200;
  const maxPerCluster = Math.max(1, Math.floor(opts.maxPerCluster ?? 4));
  const clusterExtra = Math.max(0, opts.clusterExtraPx ?? 86);
  const laneOrder =
    opts.lanes && opts.lanes.length > 0 ? opts.lanes.slice() : buildLaneOrder(Math.max(1, Math.floor(laneCount)));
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

  /** Prostokąt etykiety, który NAPRAWDĘ zostanie narysowany: wyśrodkowany na kropce, a przy krawędzi panelu
   *  przesunięty do środka. */
  const rectOf = (xPx: number, half: number): { left: number; right: number } => {
    const width = half * 2;
    const left = plotWidth > 0 ? Math.min(Math.max(xPx - half, 0), Math.max(0, plotWidth - width)) : xPx - half;
    return { left, right: left + width };
  };

  /** Prawa krawędź ostatniej (najbardziej na prawo) etykiety na pasie. */
  const laneLast = new Map<number, number>();
  const anchors: Array<{ id: string; xPx: number; left: number; right: number; assignment: LaneAssignment }> = [];
  const out: LaneAssignment[] = [];

  const place = (id: string, xPercent: number, xPx: number, rect: { left: number; right: number }, lane: number): void => {
    const assignment: LaneAssignment = {
      id,
      xPercent,
      lane,
      clusterSize: 1,
      labelLeftPx: rect.left,
      labelWidthPx: rect.right - rect.left,
    };
    laneLast.set(lane, Math.max(laneLast.get(lane) ?? -Infinity, rect.right));
    anchors.push({ id, xPx, left: rect.left, right: rect.right, assignment });
    out.push(assignment);
  };

  /** Dopisanie „+N zdarzeń" poszerza etykietę kotwicy — prostokąt musi urosnąć RAZEM z nią,
   *  inaczej kolejne zdarzenie liczy kolizję ze starą, węższą etykietą i ląduje na niej. */
  const fold = (anchor: (typeof anchors)[number], id: string, xPercent: number): void => {
    const size = (anchor.assignment.clusterSize ?? 1) + 1;
    anchor.assignment.clusterSize = size;
    if (size === 2 && clusterExtra > 0) {
      // Poszerzenie musi zmieścić się w panelu: `rectOf` klamruje prostokąt PRZED zwinięciem, więc
      // bez tego kotwica przy prawej krawędzi wystawałaby poza obszar rysowania. Najpierw próbujemy
      // odsunąć ją w lewo, a dopiero gdy i tam nie ma miejsca — przycinamy.
      let right = anchor.right + clusterExtra;
      if (plotWidth > 0 && right > plotWidth) {
        const shift = Math.min(right - plotWidth, anchor.left);
        anchor.left -= shift;
        right -= shift;
        anchor.assignment.labelLeftPx = anchor.left;
      }
      anchor.right = plotWidth > 0 ? Math.min(right, plotWidth) : right;
      anchor.assignment.labelWidthPx = anchor.right - anchor.left;
      laneLast.set(anchor.assignment.lane, Math.max(laneLast.get(anchor.assignment.lane) ?? -Infinity, anchor.right));
    }
    out.push({ id, xPercent, lane: anchor.assignment.lane, clusterAnchorId: anchor.id });
  };

  for (const { ev, xPercent } of sorted) {
    const xPx = (xPercent / 100) * plotWidth;
    const rect = rectOf(xPx, halfOf(ev));

    // 1. Pierwszy pas, na którym prostokąt etykiety nie zachodzi na ostatni prostokąt pasa.
    let free: number | null = null;
    for (const lane of laneOrder) {
      const lastRight = laneLast.get(lane);
      if (lastRight === undefined || rect.left >= lastRight + LABEL_MARGIN_PX) {
        free = lane;
        break;
      }
    }
    if (free !== null) {
      place(ev.id, xPercent, xPx, rect, free);
      continue;
    }

    // 2. Wszystkie pasy zajęte → składamy do najbliższej kotwicy, z którą etykieta by się nałożyła
    //    i która ma jeszcze miejsce. Remis odległości wygrywa kotwica wcześniejsza.
    const overlapping = anchors.filter(
      (anchor) => rect.left < anchor.right + LABEL_MARGIN_PX && anchor.left < rect.right + LABEL_MARGIN_PX
    );
    const nearest = (pool: typeof anchors): (typeof anchors)[number] | null => {
      let best: (typeof anchors)[number] | null = null;
      let bestDistance = Infinity;
      for (const anchor of pool) {
        const distance = Math.abs(xPx - anchor.xPx);
        if (distance < bestDistance) {
          best = anchor;
          bestDistance = distance;
        }
      }
      return best;
    };
    const withRoom = nearest(overlapping.filter((a) => (a.assignment.clusterSize ?? 1) < maxPerCluster));
    if (withRoom) {
      fold(withRoom, ev.id, xPercent);
      continue;
    }

    // 3. Klastry pełne, ale miejsca na osobną etykietę NADAL nie ma. Dwie etykiety jedna na drugiej
    //    są gorsze niż klaster ponad limit — limit ustępuje przed czytelnością. Nowa kotwica
    //    powstaje wyłącznie tam, gdzie prostokąt jest naprawdę wolny (krok 1).
    const crowded = nearest(overlapping);
    if (crowded) {
      fold(crowded, ev.id, xPercent);
      continue;
    }
    place(ev.id, xPercent, xPx, rect, laneOrder[0]);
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
  /** Ile pasów mieści się w wysokości. */
  laneCount: number;
  /** Pasy, które NAPRAWDĘ się mieszczą, w kolejności użycia. Gdy górę zajmują podpisy przedziałów,
   *  lista zawiera same pasy pod osią — pas wymuszony nad osią kładłby etykiety zdarzeń na tych
   *  podpisach. */
  laneOffsets: number[];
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
  // Każda strona osi liczona OSOBNO: nad osią mieści się tyle pasów, ile zostało po podpisach
  // przedziałów — czasem zero. Wtedy wszystkie etykiety idą pod oś, zamiast lądować na podpisach.
  const above = capacity(aboveNear - aboveFar);
  const below = Math.max(1, capacity(belowFar - belowNear));
  const laneOffsets: number[] = [];
  for (let depth = 1; laneOffsets.length < above + below; depth++) {
    if (depth <= above) laneOffsets.push(depth);
    if (depth <= below) laneOffsets.push(-depth);
  }
  return {
    laneCount: laneOffsets.length,
    laneOffsets,
    laneCenterPx: (lane: number) => {
      const depth = Math.max(1, Math.abs(Math.trunc(lane)));
      return lane > 0 ? aboveNear - (depth - 1) * label : belowNear + (depth - 1) * label;
    },
  };
}

/** Rzędy podpisów przedziałów czasowych, przydzielane po nakładaniu się SAMYCH PASKÓW.
 *
 *  Podpis jest przycinany do szerokości własnego paska, więc dwa paski w jednym rzędzie, które się nie nakładają,
 *  nigdy nie mają nakładających się napisów. Pasek, dla którego zabrakło rzędu, dostaje `null`: rysujemy go, ale bez
 *  podpisu (pełna treść w dymku). */
export function assignRangeRows(
  bars: Array<{ id: string; startPx: number; endPx: number; priority?: number }>,
  maxRows: number,
  gapPx = 4
): Map<string, number | null> {
  const limit = Math.max(0, Math.floor(maxRows));
  // Najpierw pasma o wyższym pierwszeństwie (np. osoby z aktywnej karty) — cudze pasma nie mogą zająć
  // wszystkich rzędów podpisów i zostawić pasm przesłuchiwanej osoby bez opisu.
  const sorted = [...bars].sort(
    (a, b) => (a.priority ?? 0) - (b.priority ?? 0) || a.startPx - b.startPx || a.id.localeCompare(b.id)
  );
  const rows: Array<Array<[number, number]>> = [];
  const out = new Map<string, number | null>();
  for (const bar of sorted) {
    const lo = bar.startPx;
    const hi = Math.max(bar.startPx, bar.endPx);
    const fits = (row: Array<[number, number]>) => row.every(([a, b]) => lo >= b + gapPx || hi + gapPx <= a);
    let row = rows.findIndex(fits);
    if (row === -1 && rows.length < limit) {
      rows.push([]);
      row = rows.length - 1;
    }
    if (row === -1) {
      out.set(bar.id, null);
      continue;
    }
    rows[row].push([lo, hi]);
    out.set(bar.id, row);
  }
  return out;
}

/** Przedział, którego godziny krańców mają zostać pokazane (w pikselach obszaru rysowania). */
export interface RangeEdgeInput {
  id: string;
  startPx: number;
  endPx: number;
  startText: string;
  endText: string;
}

/** Które etykiety krańców narysować: początek, koniec albo jedna wspólna „HH:MM–HH:MM". */
export interface RangeEdgePlacement {
  start: boolean;
  end: boolean;
  combined: boolean;
}

/** Szacunek szerokości etykiety godziny: 9 px JetBrains Mono ≈ 5,4 px/znak, plus padding i ramka. */
const EDGE_CHAR_PX = 5.4;
const EDGE_CHROME_PX = 10;
const EDGE_GAP_PX = 3;

export function edgeLabelWidthPx(text: string): number {
  return (text ?? '').length * EDGE_CHAR_PX + EDGE_CHROME_PX;
}

/** Godziny krańców podświetlonych przedziałów bez nachodzenia na siebie.
 *
 *  Najechanie na osobę podświetla naraz WSZYSTKIE jej przedziały, więc godziny rysowane w każdym pasku
 *  osobno, bez wiedzy o sąsiadach, zlewałyby się w gęstym oknie w nieczytelny ciąg. Dlatego:
 *  - pasek zbyt krótki na dwie godziny dostaje jedną etykietę zakresu, wyśrodkowaną;
 *  - etykiety idą od lewej, a każda zostaje tylko wtedy, gdy nie wchodzi na poprzednią.
 *  Pozycje liczone dokładnie tak, jak są rysowane (wyśrodkowane na krańcu), bez klamrowania. */
export function placeRangeEdgeLabels(ranges: RangeEdgeInput[]): Map<string, RangeEdgePlacement> {
  type Candidate = { id: string; part: keyof RangeEdgePlacement; left: number; width: number; order: number };
  const candidates: Candidate[] = [];
  const out = new Map<string, RangeEdgePlacement>();
  const sorted = [...(ranges ?? [])].sort((a, b) => a.startPx - b.startPx || a.id.localeCompare(b.id));
  for (const r of sorted) {
    out.set(r.id, { start: false, end: false, combined: false });
    const startWidth = edgeLabelWidthPx(r.startText);
    const endWidth = edgeLabelWidthPx(r.endText);
    // Pusta etykieta (krawędź na krańcu osi albo koniec, który nie padł) nie jest rysowana.
    if (!r.startText && !r.endText) continue;
    if (r.startText && r.endText && r.endPx - r.startPx < startWidth / 2 + endWidth / 2 + EDGE_GAP_PX) {
      const width = edgeLabelWidthPx(`${r.startText}–${r.endText}`);
      candidates.push({ id: r.id, part: 'combined', left: (r.startPx + r.endPx) / 2 - width / 2, width, order: 0 });
    } else {
      if (r.startText) candidates.push({ id: r.id, part: 'start', left: r.startPx - startWidth / 2, width: startWidth, order: 0 });
      if (r.endText) candidates.push({ id: r.id, part: 'end', left: r.endPx - endWidth / 2, width: endWidth, order: 1 });
    }
  }
  candidates.sort((a, b) => a.left - b.left || a.id.localeCompare(b.id) || a.order - b.order);
  let lastRight = -Infinity;
  for (const c of candidates) {
    if (c.left < lastRight + EDGE_GAP_PX) continue;
    lastRight = c.left + c.width;
    const placement = out.get(c.id);
    if (placement) placement[c.part] = true;
  }
  return out;
}
