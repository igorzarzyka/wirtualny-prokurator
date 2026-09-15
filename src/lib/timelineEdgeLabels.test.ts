/** Godziny krańców podświetlonych przedziałów na osi czasu nie mogą się zlewać — przy dowolnej liczbie
 *  przedziałów w dowolnie gęstym oknie. Wcześniej trzy przedziały jednej osoby w 15 minutach dawały
 *  nieczytelne „21:50 1:[?]22:05". */

import { describe, expect, it } from 'vitest';
import { edgeLabelWidthPx, placeRangeEdgeLabels, type RangeEdgeInput } from './timelineLanes';

const bar = (id: string, startPx: number, endPx: number, startText: string, endText: string): RangeEdgeInput => ({
  id,
  startPx,
  endPx,
  startText,
  endText,
});

describe('placeRangeEdgeLabels', () => {
  it('żadne dwie narysowane etykiety nie nachodzą na siebie w gęstym oknie', () => {
    const ranges = [
      bar('a', 400, 460, '21:50', '22:05'),
      bar('b', 432, 460, '21:58', '22:05'),
      bar('c', 380, 470, '21:45', '22:08'),
      bar('d', 300, 520, '21:30', '22:20'),
    ];
    const placed = placeRangeEdgeLabels(ranges);
    const boxes: Array<[number, number]> = [];
    const box = (center: number, text: string) => {
      const w = edgeLabelWidthPx(text);
      boxes.push([center - w / 2, center + w / 2]);
    };
    for (const r of ranges) {
      const p = placed.get(r.id)!;
      if (p.combined) box((r.startPx + r.endPx) / 2, `${r.startText}–${r.endText}`);
      if (p.start) box(r.startPx, r.startText);
      if (p.end) box(r.endPx, r.endText);
    }
    expect(boxes.length).toBeGreaterThan(0);
    boxes.sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1]);
  });

  it('pasek za krótki na dwie godziny dostaje jedną etykietę zakresu', () => {
    expect(placeRangeEdgeLabels([bar('a', 100, 130, '21:50', '22:05')]).get('a')).toEqual({
      start: false,
      end: false,
      combined: true,
    });
  });

  it('długi pasek bez sąsiadów pokazuje obie godziny', () => {
    expect(placeRangeEdgeLabels([bar('a', 100, 400, '20:00', '23:00')]).get('a')).toEqual({
      start: true,
      end: true,
      combined: false,
    });
  });

  it('jest deterministyczny — kolejność wejścia nie zmienia wyniku', () => {
    const ranges = [bar('a', 400, 460, '21:50', '22:05'), bar('b', 432, 460, '21:58', '22:05'), bar('c', 100, 400, '20:00', '21:50')];
    expect([...placeRangeEdgeLabels(ranges)]).toEqual([...placeRangeEdgeLabels([...ranges].reverse())]);
  });
});
