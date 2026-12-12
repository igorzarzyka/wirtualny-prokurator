import { describe, expect, it } from 'vitest';
import type { CaseData } from '../../../src/types';
import { evidenceLabel, humanizeRefs } from '../../../src/lib/evidenceRefs';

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
    const text =
      'Na statuetce ujawniono odcisk palca na statuetce (ev-odcisk-palca-na-statuetc-3), co przeczy wyjaśnieniom.';
    expect(humanizeRefs(text, caseData)).toBe(
      'Na statuetce ujawniono odcisk palca na statuetce, co przeczy wyjaśnieniom.'
    );
  });

  it('zamienia nawias na nazwę, gdy nazwy przed nim nie było', () => {
    const text = 'Laptop znaleziono w jego samochodzie (ev-skradziony-laptop-ofiary-4).';
    expect(humanizeRefs(text, caseData)).toBe('Laptop znaleziono w jego samochodzie („Skradziony laptop ofiary”).');
  });

  it('zamienia goły identyfikator i listę identyfikatorów', () => {
    expect(humanizeRefs('Wskazuje na to ev-1.', caseData)).toBe('Wskazuje na to „Log kart dostępu”.');
    expect(humanizeRefs('Dwa dowody [ev-1, ev-skradziony-laptop-ofiary-4] go obciążają.', caseData)).toBe(
      'Dwa dowody („Log kart dostępu”, „Skradziony laptop ofiary”) go obciążają.'
    );
  });

  it('usuwa identyfikator spoza katalogu zamiast go pokazywać', () => {
    expect(humanizeRefs('Potwierdza to nagranie (ev-zmyslony-99).', caseData)).toBe('Potwierdza to nagranie.');
  });

  it('zamienia identyfikator osoby na imię i nazwisko — w przypadku, którego wymaga zdanie', () => {
    expect(humanizeRefs('Zarzut wobec S2 opiera się na dwóch dowodach.', caseData)).toBe(
      'Zarzut wobec Kamila Grabowskiego opiera się na dwóch dowodach.'
    );
    expect(humanizeRefs('Kamil Grabowski [S2] skłamał.', caseData)).toBe('Kamil Grabowski skłamał.');
  });

  it('dopełniacz po rzeczowniku, biernik po czasowniku', () => {
    expect(humanizeRefs('Alibi S2 nie jest potwierdzone.', caseData)).toBe(
      'Alibi Kamila Grabowskiego nie jest potwierdzone.'
    );
    expect(humanizeRefs('Odcisk palca S2 znajduje się na statuetce.', caseData)).toBe(
      'Odcisk palca Kamila Grabowskiego znajduje się na statuetce.'
    );
    expect(humanizeRefs('S1 widziała S2, gdy wychodził.', caseData)).toBe(
      'Alicja Sońska widziała Kamila Grabowskiego, gdy wychodził.'
    );
  });

  it('wyliczenie dziedziczy przypadek, a podmiot zostaje w mianowniku', () => {
    expect(humanizeRefs('Zeznania S1 i S2 są sprzeczne.', caseData)).toBe(
      'Zeznania Alicji Sońskiej i Kamila Grabowskiego są sprzeczne.'
    );
    expect(humanizeRefs('Wieczorem S2 wrócił do biura.', caseData)).toBe('Wieczorem Kamil Grabowski wrócił do biura.');
    expect(humanizeRefs('Jak twierdzi S1, nic nie widziała.', caseData)).toBe(
      'Jak twierdzi Alicja Sońska, nic nie widziała.'
    );
  });

  it('nazwisko wpisane przez model w mianowniku zostaje odmienione po jednoznacznym wyzwalaczu', () => {
    expect(humanizeRefs('Ewa Nowicka widziała Kamil Grabowski, a alibi Kamil Grabowski upadło.', caseData)).toBe(
      'Ewa Nowicka widziała Kamila Grabowskiego, a alibi Kamila Grabowskiego upadło.'
    );
    expect(humanizeRefs('Kamil Grabowski skłamał wobec Alicja Sońska.', caseData)).toBe(
      'Kamil Grabowski skłamał wobec Alicji Sońskiej.'
    );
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
