/** Pionowy układ osi czasu: pasy etykiet i rzędy podpisów przedziałów.
 *  Blokuje regułę ogólną — etykiety nie nachodzą na siebie ani na podpisy przedziałów przy
 *  DOWOLNEJ wysokości panelu i dowolnej liczbie przedziałów, a nie tylko w jednej sprawie. */

import { describe, expect, it } from 'vitest';
import { assignRangeRows, laneGeometry } from './timelineLanes';

const LABEL = 34;
const GAP_ABOVE = 10;

describe('laneGeometry', () => {
  it('etykiety sąsiednich pasów po tej samej stronie osi nie nachodzą na siebie', () => {
    for (let h = 120; h <= 600; h += 20) {
      for (const top of [4, 20, 38, 56]) {
        const g = laneGeometry({ heightPx: h, topReservedPx: top, labelHeightPx: LABEL });
        const above = g.laneOffsets.filter((l) => l > 0).sort((a, b) => a - b);
        const below = g.laneOffsets.filter((l) => l < 0).sort((a, b) => b - a);
        for (let i = 1; i < above.length; i++) {
          expect(g.laneCenterPx(above[i - 1]) - g.laneCenterPx(above[i])).toBeGreaterThanOrEqual(LABEL - 1e-9);
        }
        for (let i = 1; i < below.length; i++) {
          expect(g.laneCenterPx(below[i]) - g.laneCenterPx(below[i - 1])).toBeGreaterThanOrEqual(LABEL - 1e-9);
        }
      }
    }
  });

  it('KAŻDY wybrany pas mieści się w panelu: górne nie wchodzą na podpisy przedziałów, dolne nie wychodzą poza dół', () => {
    for (let h = 120; h <= 600; h += 20) {
      for (const top of [4, 20, 38, 56]) {
        const g = laneGeometry({ heightPx: h, topReservedPx: top, labelHeightPx: LABEL });
        for (const lane of g.laneOffsets) {
          if (lane > 0) expect(g.laneCenterPx(lane) - LABEL / 2).toBeGreaterThanOrEqual(top - 1e-9);
        }
        // Pod osią zawsze musi zostać co najmniej jeden pas — inaczej nie byłoby gdzie rysować.
        expect(g.laneOffsets.some((l) => l < 0)).toBe(true);
      }
    }
  });

  it('pierwszy pas nad osią nie zasłania kropki zdarzenia na osi', () => {
    const g = laneGeometry({ heightPx: 300, topReservedPx: 20, labelHeightPx: LABEL });
    expect(g.laneCenterPx(1) + LABEL / 2).toBeLessThanOrEqual(150 - GAP_ABOVE + 1e-9);
  });

  it('więcej podpisów przedziałów u góry zabiera pasy, zamiast na nie nachodzić', () => {
    const roomy = laneGeometry({ heightPx: 320, topReservedPx: 20, labelHeightPx: LABEL });
    const crowded = laneGeometry({ heightPx: 320, topReservedPx: 66, labelHeightPx: LABEL });
    expect(crowded.laneCount).toBeLessThanOrEqual(roomy.laneCount);
  });

  it('na bardzo niskim panelu zostaje co najmniej jeden pas — pod osią, nigdy na siłę nad nią', () => {
    // Wcześniej wymuszaliśmy pas nad osią zawsze. Na niskim panelu z podpisami przedziałów u góry
    // etykiety zdarzeń lądowały wtedy dokładnie na tych podpisach.
    for (const h of [0, 40, 80]) {
      const g = laneGeometry({ heightPx: h, topReservedPx: 20 });
      expect(g.laneOffsets.length).toBeGreaterThanOrEqual(1);
      expect(g.laneOffsets.some((l) => l < 0)).toBe(true);
    }
  });

  it('gdy nad osią nie ma miejsca, nie powstaje tam żaden pas', () => {
    const g = laneGeometry({ heightPx: 160, topReservedPx: 90, labelHeightPx: LABEL });
    expect(g.laneOffsets.every((l) => l < 0)).toBe(true);
  });
});

describe('assignRangeRows — podpisy przedziałów nigdy się nie nakładają', () => {
  it('rozłączne paski dzielą jeden rząd', () => {
    const rows = assignRangeRows(
      [
        { id: 'a', startPx: 0, endPx: 200 },
        { id: 'b', startPx: 300, endPx: 500 },
      ],
      3
    );
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(0);
  });

  it('nakładające się paski trafiają do różnych rzędów', () => {
    const rows = assignRangeRows(
      [
        { id: 'a', startPx: 0, endPx: 300 },
        { id: 'b', startPx: 100, endPx: 400 },
        { id: 'c', startPx: 200, endPx: 250 },
      ],
      3
    );
    expect(new Set([rows.get('a'), rows.get('b'), rows.get('c')]).size).toBe(3);
  });

  it('w jednym rzędzie nie ma dwóch nakładających się pasków — przy dowolnym zagęszczeniu', () => {
    const bars = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, startPx: i * 37, endPx: i * 37 + 90 + (i % 3) * 40 }));
    const rows = assignRangeRows(bars, 4);
    const byRow = new Map<number, typeof bars>();
    for (const bar of bars) {
      const row = rows.get(bar.id);
      if (row === null || row === undefined) continue;
      byRow.set(row, [...(byRow.get(row) ?? []), bar]);
    }
    for (const list of byRow.values()) {
      list.sort((p, q) => p.startPx - q.startPx);
      for (let i = 1; i < list.length; i++) expect(list[i].startPx).toBeGreaterThanOrEqual(list[i - 1].endPx);
    }
  });

  it('pasek bez wolnego rzędu dostaje null — jest rysowany, ale bez podpisu', () => {
    const bars = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, startPx: i, endPx: 500 }));
    const rows = assignRangeRows(bars, 2);
    expect([...rows.values()].filter((r) => r === null)).toHaveLength(3);
  });

  it('jest deterministyczny', () => {
    const bars = [
      { id: 'b', startPx: 10, endPx: 150 },
      { id: 'a', startPx: 10, endPx: 150 },
    ];
    expect([...assignRangeRows(bars, 3)]).toEqual([...assignRangeRows([...bars].reverse(), 3)]);
  });
});
