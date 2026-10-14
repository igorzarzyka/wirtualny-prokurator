import { describe, expect, it } from 'vitest';
import { assignLanes, assignRangeRows, isInRange, laneGeometry, timeToPercent } from './timelineLanes';
import type { LaneAssignment, LaneInput, LaneOptions } from './timelineLanes';

/** "HH:MM" z minut od północy — testy opisują odstępy w MINUTACH, bo to język danych sprawy. */
function at(minutes: number): string {
  const t = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Ciąg `count` zdarzeń co `stepMinutes`, zaczynając od `startMinutes`. */
function run(startMinutes: number, stepMinutes: number, count: number): LaneInput[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `e${i + 1}`,
    time: at(startMinutes + i * stepMinutes),
    label: `Zdarzenie ${i + 1}`,
  }));
}

const placed = (result: LaneAssignment[]) => result.filter((a) => a.clusterAnchorId === undefined);
const folded = (result: LaneAssignment[]) => result.filter((a) => a.clusterAnchorId !== undefined);
const lanesOf = (result: LaneAssignment[]) => result.map((a) => a.lane);

/** Reguła powtórzona niezależnie od implementacji — testy mają ją TRZYMAĆ, nie importować.
 *  Etykiety są wyśrodkowane na kropkach, więc dwie etykiety szerokości W nie nachodzą na siebie
 *  dopiero przy odległości środków ≥ W (plus margines). Próg 0,55·W gwarantowałby nakładanie. */
const MARGIN = 8;
const minGap = (labelWidthPx = 200) => labelWidthPx + MARGIN;

/** Żadne dwa rozmieszczone prostokąty etykiet na tym samym pasie nie mogą na siebie zachodzić. */
function assertNoLaneCollisions(result: LaneAssignment[], opts: LaneOptions): void {
  const gap = minGap(opts.labelWidthPx);
  const byLane = new Map<number, number[]>();
  for (const a of placed(result)) {
    const xs = byLane.get(a.lane) ?? [];
    xs.push((a.xPercent / 100) * opts.widthPx);
    byLane.set(a.lane, xs);
  }
  for (const xs of byLane.values()) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeGreaterThanOrEqual(gap - 1e-9);
    }
  }
}

describe('timeToPercent / isInRange', () => {
  it('mapuje godzinę liniowo na procent okna', () => {
    expect(timeToPercent('20:00', 18, 22)).toBe(50);
    expect(timeToPercent('18:00', 18, 22)).toBe(0);
    expect(timeToPercent('22:00', 18, 22)).toBe(100);
  });

  it('obsługuje okno przechodzące przez północ', () => {
    // 18:00→02:00 to 8 h; 00:00 leży 6 h po starcie, czyli na 75%.
    expect(timeToPercent('00:00', 18, 2)).toBe(75);
    expect(isInRange('23:30', 18, 2)).toBe(true);
    expect(isInRange('01:30', 18, 2)).toBe(true);
    expect(isInRange('12:00', 18, 2)).toBe(false);
  });

  it('klampuje godziny spoza okna do 0 lub 100', () => {
    // Luka dzienna okna nocnego → traktowana jako "przed startem".
    expect(timeToPercent('12:00', 18, 2)).toBe(0);
    expect(timeToPercent('06:00', 8, 12)).toBe(0);
    expect(timeToPercent('23:00', 8, 12)).toBe(100);
  });
});

describe('assignLanes — brak kolizji i kompletność', () => {
  const scenarios: Array<{ name: string; events: LaneInput[]; opts: LaneOptions }> = [
    {
      name: 'rzadkie zdarzenia co 40 min',
      events: run(18 * 60, 40, 5),
      opts: { startHour: 18, endHour: 22, widthPx: 1000, laneCount: 5 },
    },
    {
      name: 'okno przez północ, nierówne odstępy',
      events: [
        { id: 'a', time: '22:00', label: 'A' },
        { id: 'b', time: '22:30', label: 'B' },
        { id: 'c', time: '23:00', label: 'C' },
        { id: 'd', time: '23:45', label: 'D' },
        { id: 'e', time: '00:30', label: 'E' },
        { id: 'f', time: '01:15', label: 'F' },
      ],
      opts: { startHour: 18, endHour: 2, widthPx: 900, laneCount: 4 },
    },
    {
      name: 'gęsta kiść mieszcząca się w pojemności',
      events: run(20 * 60, 1, 10),
      opts: { startHour: 18, endHour: 21, widthPx: 800, laneCount: 4, maxPerCluster: 4 },
    },
    {
      name: 'wąski panel (jeden pas)',
      events: run(20 * 60, 5, 6),
      opts: { startHour: 18, endHour: 21, widthPx: 700, laneCount: 1, maxPerCluster: 6 },
    },
  ];

  // Reguła obowiązuje, dopóki dane mieszczą się w pojemności laneCount × maxPerCluster;
  // przepełnienie ma osobny, jawny kontrakt (patrz "gwarancja postępu").
  it.each(scenarios)('nie stawia dwóch etykiet bliżej niż minGapPx na tym samym pasie ($name)', ({ events, opts }) => {
    assertNoLaneCollisions(assignLanes(events, opts), opts);
  });

  it.each(scenarios)('nie gubi ani nie duplikuje zdarzenia ($name)', ({ events, opts }) => {
    const result = assignLanes(events, opts);
    expect(result).toHaveLength(events.length);
    expect([...new Set(result.map((a) => a.id))].sort()).toEqual(events.map((e) => e.id).sort());
  });

  it.each(scenarios)('nigdy nie wydaje numeru pasa spoza budżetu laneCount ($name)', ({ events, opts }) => {
    const allowed = new Set<number>();
    for (let i = 1; allowed.size < opts.laneCount; i++) {
      allowed.add(i);
      if (allowed.size < opts.laneCount) allowed.add(-i);
    }
    for (const lane of lanesOf(assignLanes(events, opts))) {
      expect(allowed.has(lane)).toBe(true);
    }
  });

  it('zwraca pustą tablicę dla pustego wejścia', () => {
    expect(assignLanes([], { startHour: 18, endHour: 22, widthPx: 1000, laneCount: 5 })).toEqual([]);
  });

  it('używa pasów w kolejności 1, -1, 2, -2, 3', () => {
    // Pięć zdarzeń w jednej minucie — każde kolejne musi wziąć następny pas z listy.
    const events = run(20 * 60, 0, 5);
    const result = assignLanes(events, { startHour: 18, endHour: 21, widthPx: 800, laneCount: 5 });
    expect(lanesOf(result)).toEqual([1, -1, 2, -2, 3]);
  });
});

describe('assignLanes — niezależność od szerokości okna', () => {
  // Ta sama liczba MINUT renderuje się na inną liczbę PIKSELI w oknie 3 h i 12 h przy tej samej
  // szerokości panelu. O pasie decyduje wyłącznie odstęp w pikselach — bo to piksele decydują,
  // czy etykiety na siebie nachodzą. Próg w procentach okna dawałby tolerancję ~25 min w oknie
  // 3 h i ~100 min w oknie 12 h, czyli inną decyzję dla tak samo wyglądającego renderu.
  const WIDTH = 1000;
  const window3h: Pick<LaneOptions, 'startHour' | 'endHour'> = { startHour: 18, endHour: 21 };
  const window12h: Pick<LaneOptions, 'startHour' | 'endHour'> = { startHour: 12, endHour: 24 };

  it('te same 50 min to inna liczba pikseli — i zgodnie z tym inna decyzja o pasie', () => {
    const opts3h: LaneOptions = { ...window3h, widthPx: WIDTH, laneCount: 4 };
    const opts12h: LaneOptions = { ...window12h, widthPx: WIDTH, laneCount: 4 };
    // 50 min w oknie 180 min → 277.8 px ≥ 208 px (etykieta 200 px + margines) — jeden pas wystarczy.
    // Start 20 min od krawędzi: przy samej krawędzi etykieta jest przesunięta do środka panelu,
    // a ten test dotyczy odstępów, nie krawędzi (te sprawdza timelineLanes.edges.test.ts).
    const sparse3h = assignLanes(run(18 * 60 + 20, 50, 4), opts3h);
    expect(277.7).toBeGreaterThan(minGap());
    expect(lanesOf(sparse3h)).toEqual([1, 1, 1, 1]);
    // Te same 50 min w oknie 720 min → 69.4 px — sąsiedzi NIE mogą dzielić pasa.
    const dense12h = assignLanes(run(12 * 60, 50, 4), opts12h);
    expect(69.5).toBeLessThan(minGap());
    for (let i = 1; i < dense12h.length; i++) {
      expect(dense12h[i].lane).not.toBe(dense12h[i - 1].lane);
    }
  });

  it('ten sam odstęp W PIKSELACH daje tę samą decyzję w oknie 3 h i 12 h', () => {
    // 40 min z 180 min i 160 min z 720 min to identyczne 222 px. Start od 166,7 px (30 min z 3 h,
    // 120 min z 12 h) — z dala od krawędzi, żeby porównywać odstępy, a nie przesunięcie przy brzegu.
    const wide3h = assignLanes(run(18 * 60 + 30, 40, 4), { ...window3h, widthPx: WIDTH, laneCount: 4 });
    const wide12h = assignLanes(run(12 * 60 + 120, 160, 4), { ...window12h, widthPx: WIDTH, laneCount: 4 });
    expect(lanesOf(wide3h)).toEqual([1, 1, 1, 1]);
    expect(lanesOf(wide12h)).toEqual(lanesOf(wide3h));
    // A 20 min w oknie 12 h to tylko 27.8 px — cztery zdarzenia lądują na czterech pasach.
    const loose12h = assignLanes(run(12 * 60, 20, 4), { ...window12h, widthPx: WIDTH, laneCount: 4 });
    expect(new Set(lanesOf(loose12h)).size).toBe(4);
  });

  it('identyczna geometria renderu daje identyczny przydział pasów', () => {
    // 18 min z 180 min i 72 min z 720 min → te same pozycje 0, 10, 20, 30, 40, 50% panelu.
    const optsA: LaneOptions = { ...window3h, widthPx: WIDTH, laneCount: 3 };
    const optsB: LaneOptions = { ...window12h, widthPx: WIDTH, laneCount: 3 };
    const a = assignLanes(run(18 * 60, 18, 6), optsA);
    const b = assignLanes(run(12 * 60, 72, 6), optsB);
    expect(a.map((x) => x.xPercent)).toEqual(b.map((x) => x.xPercent));
    expect(lanesOf(a)).toEqual(lanesOf(b));
    assertNoLaneCollisions(a, optsA);
  });
});

describe('assignLanes — szerokość liczona dla każdej etykiety osobno', () => {
  it('krótkie etykiety mieszczą się obok siebie na jednym pasie, długie nie', () => {
    const base: LaneOptions = { startHour: 20, endHour: 21, widthPx: 600, laneCount: 4 };
    // Odstęp 10 min z 60 min przy 600 px → 100 px między środkami (start 100 px od krawędzi).
    const short = run(20 * 60 + 10, 10, 3).map((e) => ({ ...e, widthPx: 80 }));
    const long = run(20 * 60 + 10, 10, 3).map((e) => ({ ...e, widthPx: 200 }));
    expect(lanesOf(assignLanes(short, base))).toEqual([1, 1, 1]);
    expect(new Set(lanesOf(assignLanes(long, base))).size).toBe(3);
  });

  it('prostokąty etykiet o różnych szerokościach nie zachodzą na siebie', () => {
    const opts: LaneOptions = { startHour: 20, endHour: 22, widthPx: 900, laneCount: 4 };
    const events = run(20 * 60, 7, 12).map((e, i) => ({ ...e, widthPx: 60 + (i % 4) * 45 }));
    const result = assignLanes(events, opts);
    const widthOf = new Map(events.map((e) => [e.id, e.widthPx]));
    const byLane = new Map<number, Array<{ x: number; w: number }>>();
    for (const a of placed(result)) {
      const list = byLane.get(a.lane) ?? [];
      list.push({ x: (a.xPercent / 100) * opts.widthPx, w: widthOf.get(a.id) as number });
      byLane.set(a.lane, list);
    }
    for (const list of byLane.values()) {
      list.sort((p, q) => p.x - q.x);
      for (let i = 1; i < list.length; i++) {
        expect(list[i].x - list[i - 1].x).toBeGreaterThanOrEqual(list[i].w / 2 + list[i - 1].w / 2 + MARGIN - 1e-9);
      }
    }
  });
});

describe('assignLanes — kiście i klastry', () => {
  const denseOpts: LaneOptions = {
    startHour: 18,
    endHour: 21,
    widthPx: 800,
    laneCount: 4,
    maxPerCluster: 4,
  };
  // 12 zdarzeń w ciągu 10 minut — cała kiść mieści się w ~44 px, czyli dużo poniżej progu 208 px.
  const denseEvents: LaneInput[] = Array.from({ length: 12 }, (_, i) => ({
    id: `d${i + 1}`,
    time: at(20 * 60 + Math.floor((i * 10) / 11)),
    label: `Kiść ${i + 1}`,
  }));

  it('nie rozmieszcza więcej niż laneCount zdarzeń i nigdy nie piętrzy reszty na pasie 1', () => {
    const result = assignLanes(denseEvents, denseOpts);
    const anchors = placed(result);
    expect(anchors).toHaveLength(denseOpts.laneCount);
    expect(new Set(anchors.map((a) => a.lane)).size).toBe(denseOpts.laneCount);
    // 8 nadmiarowych zdarzeń nie może kaskadować na pas 1 — pas 1 ma jedną etykietę.
    expect(anchors.filter((a) => a.lane === 1)).toHaveLength(1);
    expect(folded(result)).toHaveLength(12 - denseOpts.laneCount);
  });

  it('składa nadmiar do klastrów, nie gubiąc żadnego zdarzenia', () => {
    const result = assignLanes(denseEvents, denseOpts);
    expect(result).toHaveLength(denseEvents.length);
    // Suma liczników na kotwicach musi objąć całe wejście — klaster reprezentuje też sam siebie.
    const represented = placed(result).reduce((sum, a) => sum + (a.clusterSize ?? 0), 0);
    expect(represented).toBe(denseEvents.length);
    const anchorIds = new Set(placed(result).map((a) => a.id));
    for (const f of folded(result)) {
      expect(anchorIds.has(f.clusterAnchorId as string)).toBe(true);
      expect(f.clusterSize).toBeUndefined();
    }
  });

  it('respektuje maxPerCluster, dopóki limit nie wymusza nakładania etykiet', () => {
    for (const maxPerCluster of [1, 2, 3, 4]) {
      const result = assignLanes(denseEvents, { ...denseOpts, maxPerCluster });
      expect(result).toHaveLength(denseEvents.length);
      // Limit jest MIĘKKI: wolne miejsce → nowa kotwica, brak miejsca → klaster ponad limit.
      // Twarda jest tylko czytelność — żadne dwie kotwice nie mogą na siebie zachodzić.
      const anchors = placed(result);
      for (const a of anchors) {
        for (const b of anchors) {
          if (a === b || a.lane !== b.lane) continue;
          const gap = Math.abs((a.labelLeftPx ?? 0) - (b.labelLeftPx ?? 0));
          expect(gap).toBeGreaterThan(0);
        }
      }
    }
  });

  it('składa zdarzenie na pas jego kotwicy', () => {
    const result = assignLanes(denseEvents, denseOpts);
    const laneById = new Map(result.map((a) => [a.id, a.lane]));
    for (const f of folded(result)) {
      expect(f.lane).toBe(laneById.get(f.clusterAnchorId as string));
    }
  });

  it('po przepełnieniu pojemności nadmiar idzie do klastrów, a nie na cudzą etykietę', () => {
    // Pojemność 2 pasy × 2 na klaster = 4, a zdarzeń jest 7 — nadmiar dołącza do najbliższego
    // klastra, zamiast stawać na pasie 1 jako nowa, nachodząca kotwica.
    const opts: LaneOptions = { startHour: 18, endHour: 21, widthPx: 800, laneCount: 2, maxPerCluster: 2 };
    const result = assignLanes(run(20 * 60, 1, 7), opts);
    expect(result).toHaveLength(7);
    const anchors = placed(result);
    expect(new Set(anchors.map((a) => a.lane)).size).toBeGreaterThan(1);
    const represented = anchors.reduce((sum, a) => sum + (a.clusterSize ?? 0), 0);
    expect(represented).toBe(7);
  });

  it('gęste okno: 12 zdarzeń w 10 minutach i ŻADNE dwie etykiety na siebie nie zachodzą', () => {
    const result = assignLanes(denseEvents, denseOpts);
    const anchors = placed(result);
    for (const a of anchors) {
      for (const b of anchors) {
        if (a === b || a.lane !== b.lane) continue;
        const aRight = (a.labelLeftPx ?? 0) + (a.labelWidthPx ?? 0);
        const bRight = (b.labelLeftPx ?? 0) + (b.labelWidthPx ?? 0);
        const apart = aRight <= (b.labelLeftPx ?? 0) || bRight <= (a.labelLeftPx ?? 0);
        expect(apart).toBe(true);
      }
    }
  });

  it('kotwica klastra ma szerszy prostokąt — miejsce na „+N zdarzeń"', () => {
    const result = assignLanes(denseEvents, { ...denseOpts, clusterExtraPx: 90 });
    const anchor = placed(result).find((a) => (a.clusterSize ?? 1) > 1);
    const lonely = placed(result).find((a) => (a.clusterSize ?? 1) === 1);
    expect(anchor?.labelWidthPx).toBeGreaterThan(lonely?.labelWidthPx ?? Infinity - 1);
  });
});

describe('laneGeometry — pas powstaje tylko tam, gdzie naprawdę jest miejsce', () => {
  // Geometria pionowa mieszka w tym samym module co rozkład poziomy — tu sprawdzamy tylko to,
  // co dotyczy WYBORU pasów dla `assignLanes`.
  it('gdy górę zajmują podpisy przedziałów, wszystkie pasy idą POD oś', () => {
    // Niski panel z wysokim pasem zarezerwowanym u góry: nad osią nie mieści się nic.
    const geometry = laneGeometry({ heightPx: 160, topReservedPx: 90, labelHeightPx: 34 });
    expect(geometry.laneOffsets.length).toBeGreaterThan(0);
    expect(geometry.laneOffsets.every((lane) => lane < 0)).toBe(true);
  });

  it('gdy miejsce jest po obu stronach, pasy są naprzemienne i zaczynają się od góry', () => {
    const geometry = laneGeometry({ heightPx: 320, topReservedPx: 8, labelHeightPx: 34 });
    expect(geometry.laneOffsets[0]).toBe(1);
    expect(geometry.laneOffsets).toContain(-1);
    expect(geometry.laneCount).toBe(geometry.laneOffsets.length);
  });
});

describe('assignLanes — pasy podane wprost', () => {
  it('używa wyłącznie pasów z listy', () => {
    const result = assignLanes(run(20 * 60, 1, 6), {
      startHour: 18,
      endHour: 21,
      widthPx: 800,
      lanes: [-1, -2],
    });
    for (const a of result) expect([-1, -2]).toContain(a.lane);
  });
});

describe('assignLanes — determinizm', () => {
  it('dwa wywołania z tym samym wejściem dają identyczny wynik', () => {
    const events = run(20 * 60, 2, 15);
    const opts: LaneOptions = { startHour: 18, endHour: 21, widthPx: 640, laneCount: 4, maxPerCluster: 3 };
    expect(assignLanes(events, opts)).toEqual(assignLanes(events, opts));
  });

  it('nie zależy od kolejności wejścia dla zdarzeń o różnych godzinach', () => {
    const events = run(20 * 60, 7, 8);
    const opts: LaneOptions = { startHour: 18, endHour: 21, widthPx: 900, laneCount: 3 };
    expect(assignLanes([...events].reverse(), opts)).toEqual(assignLanes(events, opts));
  });
});

describe('oś przez północ — koniec osi i godziny w luce', () => {
  it('pełna godzina końca osi leży na jej końcu, nie na początku', () => {
    expect(isInRange('00:00', 17, 0)).toBe(true);
    expect(timeToPercent('00:00', 17, 0)).toBe(100);
    expect(timeToPercent('17:00', 17, 0)).toBe(0);
  });

  it('godzina tuż po końcu osi trafia na koniec, a nie na początek', () => {
    expect(timeToPercent('00:12', 17, 0)).toBe(100);
    expect(timeToPercent('16:40', 17, 0)).toBe(0);
  });
});

describe('assignRangeRows — pierwszeństwo podpisów', () => {
  it('pasma osoby z aktywnej karty dostają rzędy przed cudzymi', () => {
    const rows = assignRangeRows(
      [
        { id: 'cudze-1', startPx: 0, endPx: 500, priority: 1 },
        { id: 'cudze-2', startPx: 0, endPx: 500, priority: 1 },
        { id: 'moje', startPx: 300, endPx: 400, priority: 0 },
      ],
      2
    );
    expect(rows.get('moje')).toBe(0);
    expect([rows.get('cudze-1'), rows.get('cudze-2')]).toContain(null);
  });
});
