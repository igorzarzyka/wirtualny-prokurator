import { describe, expect, it } from 'vitest';
import { minutesToTime, timeToMinutes } from '../../../src/lib/timelineMerge';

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
