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
        const perSide = g.laneCount / 2;
        for (let d = 1; d < perSide; d++) {
          expect(g.laneCenterPx(d) - g.laneCenterPx(d + 1)).toBeGreaterThanOrEqual(LABEL - 1e-9);
          expect(g.laneCenterPx(-(d + 1)) - g.laneCenterPx(-d)).toBeGreaterThanOrEqual(LABEL - 1e-9);
        }
      }
    }
  });

  it('górne pasy nie wchodzą na podpisy przedziałów, dolne nie wychodzą poza panel', () => {
    for (let h = 120; h <= 600; h += 20) {
      for (const top of [4, 20, 38, 56]) {
        if (h < 2 * (top + LABEL + GAP_ABOVE)) continue; // niżej układ jest z konieczności ciasny
        const g = laneGeometry({ heightPx: h, topReservedPx: top, labelHeightPx: LABEL });
        const perSide = g.laneCount / 2;
        expect(g.laneCenterPx(perSide) - LABEL / 2).toBeGreaterThanOrEqual(top - 1e-9);
        expect(g.laneCenterPx(-perSide) + LABEL / 2).toBeLessThanOrEqual(h);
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

  it('zawsze co najmniej jeden pas nad i pod osią — także na bardzo niskim panelu', () => {
    for (const h of [0, 40, 80]) {
      expect(laneGeometry({ heightPx: h, topReservedPx: 20 }).laneCount).toBeGreaterThanOrEqual(2);
    }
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
