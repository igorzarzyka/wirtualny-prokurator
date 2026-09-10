import { describe, expect, it } from 'vitest';
import type { CaseData, TestimonyNode } from '../types';
import { nodeRole } from './nodeRole';

const caseData = {
  suspects: [
    { id: 'S1', fullName: 'Anna Kowalska' },
    { id: 'S2', fullName: 'Piotr Nowak' },
  ],
} as unknown as CaseData;

function node(overrides: Partial<TestimonyNode>): TestimonyNode {
  return { id: 'n1', label: 'fakt', type: 'evidence', suspects: [], status: 'unverified', ...overrides };
}

describe('nodeRole', () => {
  it('rozpoznaje ofiarę po zarezerwowanym id', () => {
    expect(nodeRole(node({ id: 'victim' }), caseData)).toBe('victim');
  });

  it('rozpoznaje przesłuchiwanego po id ze sprawy', () => {
    expect(nodeRole(node({ id: 'S2' }), caseData)).toBe('suspect');
  });

  it('fakt sporny bez polaryzacji jest sprzecznością', () => {
    expect(nodeRole(node({ status: 'contradiction' }), caseData)).toBe('contradiction');
  });

  it('POTWIERDZONE ALIBI nie jest sprzecznością, choć ma status contradiction', () => {
    // To jest sedno poprawki: `status` i `polarity` to dwie różne osie. Alibi potwierdzone
    // przez innego świadka przeczy cudzej wersji (status), ale działa NA KORZYŚĆ tej osoby
    // (polarity). Malowanie go na czerwono obciążało człowieka dowodem, który go oczyszcza.
    expect(nodeRole(node({ status: 'contradiction', polarity: 'exculpatory' }), caseData)).toBe('supporting');
  });

  it('fakt oczyszczający o statusie confirmed też jest oznaczony jako wspierający', () => {
    expect(nodeRole(node({ status: 'confirmed', polarity: 'exculpatory' }), caseData)).toBe('supporting');
  });

  it('polaryzacja obciążająca NIE zmienia roli sama z siebie — o spornosci decyduje status', () => {
    expect(nodeRole(node({ status: 'unverified', polarity: 'incriminating' }), caseData)).toBe('parsed');
  });

  it('domyślną rolą jest zwykła encja z zeznania', () => {
    expect(nodeRole(node({}), caseData)).toBe('parsed');
  });

  it('PRZYZNANIE SIĘ ma własną rolę — nie ginie jako zwykła encja ani jako sprzeczność', () => {
    expect(nodeRole(node({ admission: true }), caseData)).toBe('admission');
    expect(nodeRole(node({ admission: true, status: 'contradiction', polarity: 'incriminating' }), caseData)).toBe('admission');
  });

  it('nie wywraca się na sprawie bez listy podejrzanych', () => {
    expect(nodeRole(node({}), {} as CaseData)).toBe('parsed');
  });
});
