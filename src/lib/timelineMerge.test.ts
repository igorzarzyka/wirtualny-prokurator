import { describe, expect, it } from 'vitest';
import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { TimelineRange } from '../types';
import { mergeTimelineEvent, mergeTimelineRange, minutesToTime, timeToMinutes } from './timelineMerge';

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

  it('NIE scala zdarzeń różnych świadków (różny kolor) o różnych godzinach', () => {
    const prev = [ev({ id: 'a', time: '20:00', label: 'Kolacja', color: 'cyan' })];
    const candidate = ev({ id: 'b', time: '20:05', label: 'Kolacja', color: 'amber' });
    const result = mergeTimelineEvent(prev, candidate);
    expect(result).toHaveLength(2);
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

  it('NIE scala pasm różnych świadków, nawet identycznych czasowo', () => {
    const prev = [range({ id: 'a', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'cyan', suspectId: 'S1' })];
    const candidate = range({ id: 'b', startTime: '18:00', endTime: '20:00', label: 'Praca', color: 'amber', suspectId: 'S2' });
    const result = mergeTimelineRange(prev, candidate);
    expect(result).toHaveLength(2);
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
