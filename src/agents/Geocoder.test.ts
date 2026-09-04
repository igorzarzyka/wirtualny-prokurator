import { describe, expect, it } from 'vitest';
import { distanceKm, simplifyAddress } from './Geocoder';

describe('distanceKm', () => {
  it('zwraca 0 dla identycznych punktów', () => {
    expect(distanceKm({ lat: 52.2297, lng: 21.0122 }, { lat: 52.2297, lng: 21.0122 })).toBeCloseTo(0, 5);
  });

  it('poprawnie liczy odległość Warszawa–Kraków (ok. 250-260 km w linii prostej)', () => {
    const warszawa = { lat: 52.2297, lng: 21.0122 };
    const krakow = { lat: 50.0647, lng: 19.945 };
    const d = distanceKm(warszawa, krakow);
    expect(d).toBeGreaterThan(240);
    expect(d).toBeLessThan(270);
  });
});

describe('simplifyAddress', () => {
  it('usuwa numer lokalu/mieszkania', () => {
    expect(simplifyAddress('ul. Testowa 5 lok. 27')).not.toMatch(/lok\.?\s*27/i);
    expect(simplifyAddress('ul. Testowa 5 m. 12')).not.toMatch(/m\.?\s*12/i);
  });

  it('usuwa kod pocztowy', () => {
    expect(simplifyAddress('ul. Testowa 5, 00-001 Warszawa')).not.toMatch(/00-001/);
  });

  it('sprząta podwójne przecinki i końcowy przecinek po usunięciach', () => {
    const result = simplifyAddress('ul. Testowa 5, lok. 27, 00-001 Warszawa');
    expect(result).not.toMatch(/,\s*,/);
    expect(result.endsWith(',')).toBe(false);
  });

  it('nie rusza adresu bez precyzji do usunięcia', () => {
    expect(simplifyAddress('ul. Testowa 5, Warszawa')).toBe('ul. Testowa 5, Warszawa');
  });
});
