import { describe, expect, it } from 'vitest';
import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { TimelineRange } from '../types';
import {
  eventTimesDiffer,
  isCoveredByRange,
  mergeTimelineEvent,
  mergeTimelineRange,
  minutesToTime,
  rangeTimesDiffer,
  timeToMinutes,
} from './timelineMerge';

function ev(partial: Partial<TimelineEvent> & Pick<TimelineEvent, 'id' | 'time' | 'label' | 'color'>): TimelineEvent {
  return { description: '', ...partial };
}

function range(partial: Partial<TimelineRange> & Pick<TimelineRange, 'id' | 'startTime' | 'endTime' | 'label' | 'color'>): TimelineRange {
  return { suspectId: 'S1', ...partial };
}

describe('timeToMinutes / minutesToTime', () => {
  it('konwertuje poprawnie w obie strony', () => {
    expect(timeToMinutes('00:00')).toBe(0);
    expect(timeToMinutes('23:59')).toBe(1439);
    expect(minutesToTime(0)).toBe('00:00');
    expect(minutesToTime(1439)).toBe('23:59');
  });

  it('zwraca null dla złego formatu', () => {
    expect(timeToMinutes('nie-czas')).toBeNull();
  });

  it('minutesToTime zawija się modulo doba', () => {
    expect(minutesToTime(1440)).toBe('00:00');
    expect(minutesToTime(-30)).toBe('23:30');
  });
});

describe('mergeTimelineRange — ta sama osoba nie jest w dwóch miejscach naraz', () => {
  it('dwa opisy tego samego czasu przez jedną osobę dają JEDEN pasek z drugą etykietą w aliasach', () => {
    const a = range({ id: 'a', startTime: '19:00', endTime: '21:00', label: 'Kolacja w restauracji', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '19:30', endTime: '21:30', label: 'Pobyt w Trattoria Nova', color: 'rose', suspectId: 'S1' });
    const out = mergeTimelineRange([a], b);
    expect(out).toHaveLength(1);
    expect(out[0].startTime).toBe('19:00');
    expect(out[0].endTime).toBe('21:30');
    const labels = [out[0].label, ...(out[0].aliases ?? [])];
    expect(labels.some((l) => l.startsWith('Kolacja w restauracji'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Pobyt w Trattoria Nova'))).toBe(true);
  });

  it('przypadek z testu: Trattoria 21:05–22:30 i kolacja 22:00–23:00 tej samej osoby → jeden wpis z ⚠', () => {
    const a = range({ id: 'a', startTime: '21:05', endTime: '22:30', label: 'Pobyt w Trattoria Nova', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '22:00', endTime: '23:00', label: 'Kolacja w restauracji', color: 'rose', suspectId: 'S1' });
    const out = mergeTimelineRange([a], b);
    expect(out).toHaveLength(1);
    expect(out[0].startTime).toBe('21:05');
    expect(out[0].endTime).toBe('23:00');
    expect(out[0].selfTimesDiffer).toBe(true);
    expect(out[0].aliases?.[0]).toMatch(/\(\d{2}:\d{2}–\d{2}:\d{2}\)$/);
  });

  it('krótka czynność W TRAKCIE dłuższej zostaje osobnym wpisem', () => {
    const a = range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca w biurze', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '19:00', endTime: '19:30', label: 'Rozmowa z siostrą', color: 'rose', suspectId: 'S1' });
    expect(mergeTimelineRange([a], b)).toHaveLength(2);
  });

  it('kolejne zajęcia stykające się na krawędzi zostają osobno', () => {
    const a = range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca w biurze', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '19:45', endTime: '22:00', label: 'Kolacja w restauracji', color: 'rose', suspectId: 'S1' });
    expect(mergeTimelineRange([a], b)).toHaveLength(2);
  });

  it('różne osoby z różną treścią w tym samym czasie zostają osobno', () => {
    const a = range({ id: 'a', startTime: '19:00', endTime: '21:00', label: 'Kolacja w restauracji', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '19:00', endTime: '21:00', label: 'Trening na siłowni', color: 'cyan', suspectId: 'S2' });
    expect(mergeTimelineRange([a], b)).toHaveLength(2);
  });

  it('te same godziny, inna treść — jeden pasek, druga etykieta w aliasach', () => {
    const a = range({ id: 'a', startTime: '19:00', endTime: '21:00', label: 'Kolacja w restauracji', color: 'rose', suspectId: 'S1' });
    const b = range({ id: 'b', startTime: '19:00', endTime: '21:00', label: 'Trattoria Nova', color: 'rose', suspectId: 'S1' });
    const out = mergeTimelineRange([a], b);
    expect(out).toHaveLength(1);
    expect([out[0].label, ...(out[0].aliases ?? [])]).toEqual(expect.arrayContaining(['Kolacja w restauracji', 'Trattoria Nova']));
    expect(out[0].selfTimesDiffer).toBeUndefined();
  });
});

describe('isCoveredByRange — punkt nazwany jak miejsce w paśmie tej samej osoby', () => {
  it('„Trattoria Nova" o 20:00 w paśmie „Kolacja w restauracji" tej samej osoby jest pokryte', () => {
    const r = range({ id: 'r', startTime: '19:00', endTime: '21:00', label: 'Kolacja w restauracji', color: 'rose', witnesses: ['S1'] });
    const point = ev({ id: 'p', time: '20:00', label: 'Trattoria Nova', color: 'rose', witnesses: ['S1'] });
    expect(isCoveredByRange(point, [r])).toBe(false);
    expect(isCoveredByRange(point, [r], ['Trattoria Nova'])).toBe(true);
  });

  it('godzina z akt nigdy nie znika pod pasmem świadka', () => {
    const r = range({ id: 'r', startTime: '19:00', endTime: '21:00', label: 'Kolacja', color: 'rose', witnesses: ['S1'] });
    const point = ev({ id: 'ev-rachunek', time: '20:00', label: 'Kolacja — rachunek', color: 'rose', source: 'evidence' });
    expect(isCoveredByRange(point, [r])).toBe(false);
  });
});

describe('mergeTimelineEvent', () => {
  it('nie duplikuje zdarzenia o tym samym id', () => {
    const e = ev({ id: 'a', time: '20:00', label: 'Kolacja', color: 'cyan' });
    const result = mergeTimelineEvent([e], e);
    expect(result).toHaveLength(1);
  });

  it('scala podobne zdarzenia tego samego świadka w oknie 90 minut', () => {
    const prev = [ev({ id: 'a', time: '20:00', label: 'Kolacja w restauracji', color: 'cyan' })];
    const candidate = ev({ id: 'b', time: '21:00', label: 'Kolacja w restauracji Belvedere', color: 'cyan' });
    const result = mergeTimelineEvent(prev, candidate);
    expect(result).toHaveLength(1);
    // Lepsza (dłuższa, nie-zdaniowa) etykieta wygrywa.
    expect(result[0].label).toBe('Kolacja w restauracji Belvedere');
  });

  it('NIE scala podobnych zdarzeń tego samego koloru odległych o więcej niż 90 minut', () => {
    const prev = [ev({ id: 'a', time: '10:00', label: 'Rozmowa telefoniczna', color: 'cyan' })];
    const candidate = ev({ id: 'b', time: '20:00', label: 'Rozmowa telefoniczna', color: 'cyan' });
    const result = mergeTimelineEvent(prev, candidate);
    expect(result).toHaveLength(2);
  });

  it('ten sam fakt od dwóch świadków w odstępie ≤30 min to JEDNA kropka z godzinami obu', () => {
    const prev = [ev({ id: 'a', time: '20:00', label: 'Kolacja', color: 'cyan', witnesses: ['S1'] })];
    const candidate = ev({ id: 'b', time: '20:25', label: 'Kolacja', color: 'amber', witnesses: ['S2'] });
    const result = mergeTimelineEvent(prev, candidate);
    expect(result).toHaveLength(1);
    expect(result[0].witnesses).toEqual(['S1', 'S2']);
    expect(result[0].variants?.map((v) => v.time)).toEqual(['20:00', '20:25']);
    expect(eventTimesDiffer(result[0])).toBe(true);
  });

  it('NIE scala zdarzeń różnych świadków odległych o ponad 30 min', () => {
    const prev = [ev({ id: 'a', time: '20:00', label: 'Kolacja', color: 'cyan', witnesses: ['S1'] })];
    const candidate = ev({ id: 'b', time: '21:00', label: 'Kolacja', color: 'amber', witnesses: ['S2'] });
    expect(mergeTimelineEvent(prev, candidate)).toHaveLength(2);
  });

  it('scala zdarzenia różnych świadków o TEJ SAMEJ godzinie i podobnej treści (potwierdzenie krzyżowe)', () => {
    const prev = [ev({ id: 'a', time: '20:00', label: 'Kolacja w restauracji', color: 'cyan' })];
    const candidate = ev({ id: 'b', time: '20:00', label: 'Kolacja w restauracji', color: 'amber' });
    const result = mergeTimelineEvent(prev, candidate);
    expect(result).toHaveLength(1);
  });
});

describe('mergeTimelineRange', () => {
  it('scala nakładające się pasma tego samego świadka o tej samej etykiecie', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '20:00', endTime: '23:00', label: 'Praca', color: 'cyan', suspectId: 'S1' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(1);
    expect(result[0].startTime).toBe('18:00');
    expect(result[0].endTime).toBe('23:00');
  });

  it('scala pasma stykające się z odstępem ≤30 min', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '20:25', endTime: '21:00', label: 'Praca', color: 'cyan', suspectId: 'S1' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(1);
    expect(result[0].startTime).toBe('18:00');
    expect(result[0].endTime).toBe('21:00');
  });

  it('ten sam fakt od dwóch świadków to JEDEN pasek z wersją godzin każdego', () => {
    // Przypadek z raportu: „Przyjęcie w biurze" 19:00–20:00 i 19:00–21:00 jako dwie nakładające się belki.
    const prev = [range({ id: 'a', startTime: '19:00', endTime: '20:00', label: 'Przyjęcie w biurze', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '19:00', endTime: '21:00', label: 'Przyjęcie w biurze', color: 'amber', suspectId: 'S2' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(1);
    expect(result[0].startTime).toBe('19:00');
    expect(result[0].endTime).toBe('21:00');
    expect(result[0].witnesses).toEqual(['S1', 'S2']);
    expect(result[0].variants).toEqual([
      { suspectId: 'S1', startTime: '19:00', endTime: '20:00' },
      { suspectId: 'S2', startTime: '19:00', endTime: '21:00' },
    ]);
    // Rozbieżność godzin nie znika — jest oznaczona.
    expect(rangeTimesDiffer(result[0])).toBe(true);
  });

  it('trzeci świadek dołącza do istniejącego wspólnego paska', () => {
    let ranges = [range({ id: 'a', startTime: '19:00', endTime: '20:00', label: 'Przyjęcie w biurze', color: 'cyan', suspectId: 'S1' })];
    ranges = mergeTimelineRange(ranges, range({ id: 'b', startTime: '19:00', endTime: '20:00', label: 'Przyjęcie w biurze', color: 'amber', suspectId: 'S2' }));
    ranges = mergeTimelineRange(ranges, range({ id: 'c', startTime: '19:10', endTime: '20:00', label: 'Przyjęcie w biurze', color: 'rose', suspectId: 'S3' }));
    expect(ranges).toHaveLength(1);
    expect(ranges[0].witnesses).toEqual(['S1', 'S2', 'S3']);
    expect(rangeTimesDiffer(ranges[0])).toBe(false);
  });

  it('pasm różnych świadków NIE scala, gdy tylko się stykają', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '20:00', endTime: '22:00', label: 'Praca', color: 'amber', suspectId: 'S2' });
    expect(mergeTimelineRange(prev, candidate)).toHaveLength(2);
  });

  it('pasm różnych świadków o niepowiązanej treści NIE scala', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '18:00', endTime: '20:00', label: 'Rozmowa telefoniczna z siostrą', color: 'amber', suspectId: 'S2' });
    expect(mergeTimelineRange(prev, candidate)).toHaveLength(2);
  });

  it('obsługuje pasmo przechodzące przez północ', () => {
    const prev = [range({ id: 'a', startTime: '23:00', endTime: '01:00', label: 'Sen', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '01:00', endTime: '02:00', label: 'Sen', color: 'cyan', suspectId: 'S1' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(1);
  });

  it('nie scala niepowiązanych treściowo pasm nawet w tym samym oknie czasowym', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '19:00', endTime: '19:30', label: 'Rozmowa telefoniczna z siostrą', color: 'cyan', suspectId: 'S1' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(2);
  });
});

describe('isCoveredByRange', () => {
  it('punkt świadka pod WSPÓLNYM paskiem z jego udziałem jest tłumiony, choć kolory się różnią', () => {
    const shared = range({
      id: 'r',
      startTime: '19:00',
      endTime: '21:00',
      label: 'Przyjęcie w biurze',
      color: 'slate',
      suspectId: 'S1',
      witnesses: ['S1', 'S2'],
    });
    const point = ev({ id: 'p', time: '20:00', label: 'Przyjęcie', color: 'amber', witnesses: ['S2'] });
    expect(isCoveredByRange(point, [shared])).toBe(true);
  });

  it('punkt osoby spoza paska nie jest tłumiony', () => {
    const own = range({ id: 'r', startTime: '19:00', endTime: '21:00', label: 'Przyjęcie w biurze', color: 'cyan', suspectId: 'S1' });
    const point = ev({ id: 'p', time: '20:00', label: 'Przyjęcie', color: 'amber', witnesses: ['S3'] });
    expect(isCoveredByRange(point, [own])).toBe(false);
  });
});
