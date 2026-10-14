import { describe, expect, it } from 'vitest';
import { assignLanes, LABEL_MARGIN_PX } from './timelineLanes';

/** Prostokąty etykiet przy krawędzi panelu — liczone i rysowane tak samo. */
describe('assignLanes — etykiety przy krawędziach panelu', () => {
  const opts = { startHour: 18, endHour: 24, widthPx: 600, laneCount: 4 };

  it('etykieta przy lewej krawędzi zaczyna się na 0 px, a nie wystaje poza panel', () => {
    const [a] = assignLanes([{ id: 'a', time: '18:10', label: 'Materiały z Kongresu Architektów', widthPx: 200 }], opts);
    expect(a.labelLeftPx).toBe(0);
  });

  it('przy krawędzi sąsiad nie ląduje na tym samym pasie, jeśli przesunięte prostokąty się nakładają', () => {
    // 18:10 → ~17 px (przesunięta: 0–200), 19:10 → ~117 px (wyśrodkowana: 17–217) — nakładają się.
    const out = assignLanes(
      [
        { id: 'a', time: '18:10', label: 'Materiały z Kongresu', widthPx: 200 },
        { id: 'b', time: '19:10', label: 'Kolacja', widthPx: 200 },
      ],
      opts
    );
    const a = out.find((x) => x.id === 'a')!;
    const b = out.find((x) => x.id === 'b')!;
    expect(b.clusterAnchorId === undefined && a.lane === b.lane).toBe(false);
  });

  it('żadne dwie kotwice na jednym pasie nie mają nakładających się prostokątów — także przy prawej krawędzi', () => {
    const times = ['18:05', '18:20', '19:00', '20:30', '20:40', '23:30', '23:50', '23:55'];
    const out = assignLanes(
      times.map((t, i) => ({ id: `e${i}`, time: t, label: 'Etykieta zdarzenia', widthPx: 150 })),
      opts
    );
    const anchors = out.filter((a) => !a.clusterAnchorId);
    for (const a of anchors) {
      expect(a.labelLeftPx!).toBeGreaterThanOrEqual(0);
      expect(a.labelLeftPx! + a.labelWidthPx!).toBeLessThanOrEqual(600);
      for (const b of anchors) {
        if (a === b || a.lane !== b.lane) continue;
        // Porównujemy RZECZYWISTE prostokąty, nie zaszytą stałą — inaczej poszerzenie kotwicy
        // klastra jest dla tego testu niewidzialne i nakładanie przechodzi na zielono.
        const apart =
          a.labelLeftPx! + a.labelWidthPx! + LABEL_MARGIN_PX <= b.labelLeftPx! ||
          b.labelLeftPx! + b.labelWidthPx! + LABEL_MARGIN_PX <= a.labelLeftPx!;
        expect(apart).toBe(true);
      }
    }
  });

  it('kotwica poszerzona o „+N zdarzeń" nie wychodzi poza panel', () => {
    // Przy prawej krawędzi `rectOf` klamruje prostokąt PRZED zwinięciem, a `fold` dokłada do niego
    // szerokość licznika — etykieta klastra nie może przez to wystawać poza obszar rysowania.
    const out = assignLanes(
      ['23:40', '23:45', '23:50'].map((t, i) => ({ id: `e${i}`, time: t, label: 'Etykieta zdarzenia', widthPx: 200 })),
      { startHour: 18, endHour: 24, widthPx: 600, laneCount: 1, clusterExtraPx: 86 }
    );
    for (const a of out.filter((x) => !x.clusterAnchorId)) {
      expect(a.labelLeftPx!).toBeGreaterThanOrEqual(0);
      expect(a.labelLeftPx! + a.labelWidthPx!).toBeLessThanOrEqual(600);
    }
  });
});
