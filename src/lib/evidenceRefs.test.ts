import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { evidenceLabel, humanizeRefs } from './evidenceRefs';

const caseData = {
  suspects: [
    { id: 'S1', fullName: 'Alicja Sońska' },
    { id: 'S2', fullName: 'Kamil Grabowski' },
  ],
  keyEvidence: [
    { id: 'ev-odcisk-palca-na-statuetc-3', label: 'Odcisk palca na statuetce' },
    { id: 'ev-skradziony-laptop-ofiary-4', label: 'Skradziony laptop ofiary' },
    { id: 'ev-1', label: 'Log kart dostępu' },
  ],
} as unknown as CaseData;

describe('humanizeRefs — w prozie nie zostaje żaden identyfikator', () => {
  it('usuwa nawias z identyfikatorem, gdy nazwa dowodu padła tuż przed nim', () => {
    const text = 'Na statuetce ujawniono odcisk palca na statuetce (ev-odcisk-palca-na-statuetc-3), co przeczy wyjaśnieniom.';
    expect(humanizeRefs(text, caseData)).toBe('Na statuetce ujawniono odcisk palca na statuetce, co przeczy wyjaśnieniom.');
  });

  it('zamienia nawias na nazwę, gdy nazwy przed nim nie było', () => {
    const text = 'Laptop znaleziono w jego samochodzie (ev-skradziony-laptop-ofiary-4).';
    expect(humanizeRefs(text, caseData)).toBe('Laptop znaleziono w jego samochodzie („Skradziony laptop ofiary").');
  });

  it('zamienia goły identyfikator i listę identyfikatorów', () => {
    expect(humanizeRefs('Wskazuje na to ev-1.', caseData)).toBe('Wskazuje na to „Log kart dostępu".');
    expect(humanizeRefs('Dwa dowody [ev-1, ev-skradziony-laptop-ofiary-4] go obciążają.', caseData)).toBe(
      'Dwa dowody („Log kart dostępu", „Skradziony laptop ofiary") go obciążają.'
    );
  });

  it('usuwa identyfikator spoza katalogu zamiast go pokazywać', () => {
    expect(humanizeRefs('Potwierdza to nagranie (ev-zmyslony-99).', caseData)).toBe('Potwierdza to nagranie.');
  });

  it('zamienia identyfikator osoby na imię i nazwisko', () => {
    expect(humanizeRefs('Zarzut wobec S2 opiera się na dwóch dowodach.', caseData)).toBe(
      'Zarzut wobec Kamil Grabowski opiera się na dwóch dowodach.'
    );
    expect(humanizeRefs('Kamil Grabowski [S2] skłamał.', caseData)).toBe('Kamil Grabowski skłamał.');
  });

  it('nie rusza tekstu bez identyfikatorów', () => {
    const text = 'Motyw: spór o udziały w spółce.';
    expect(humanizeRefs(text, caseData)).toBe(text);
  });
});

describe('evidenceLabel', () => {
  it('zwraca nazwę dowodu albo neutralny opis dla nieznanego id', () => {
    expect(evidenceLabel(caseData, 'ev-1')).toBe('Log kart dostępu');
    expect(evidenceLabel(caseData, 'ev-nie-ma')).toBe('dowód spoza katalogu');
  });
});
