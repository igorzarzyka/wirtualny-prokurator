/** „Tylko najważniejsze" — jedna reguła dla grafu i osi czasu. */

import { describe, expect, it } from 'vitest';
import type { TestimonyNode, TimelineRange } from '../../../src/types';
import type { TimelineEvent } from '../../../src/components/timeline/CaseTimeline';
import { testCase } from '../../fixtures/factFixtures';
import { EMPTY_FINDINGS, type Findings } from '../../../src/lib/findings';
import { evidenceForPerson, inDeathWindow, isKeyNode, keyTimeline } from '../../../src/lib/keyInfo';

const caseData = testCase('21:10–22:10');

const range = (id: string, startTime: string, endTime: string, factIds: string[] = []): TimelineRange =>
  ({ id, startTime, endTime, label: id, color: 'slate', factIds }) as TimelineRange;
const event = (id: string, time: string, extra: Partial<TimelineEvent> = {}): TimelineEvent =>
  ({ id, time, label: id, color: 'slate', ...extra }) as TimelineEvent;

describe('inDeathWindow', () => {
  it('chwila albo odcinek, który zahacza o okno zgonu — także przez północ', () => {
    expect(inDeathWindow(caseData, '21:50')).toBe(true);
    expect(inDeathWindow(caseData, '18:10', '19:05')).toBe(false);
    expect(inDeathWindow(caseData, '21:00', '21:40')).toBe(true);
    expect(inDeathWindow(caseData, '00:12')).toBe(false);
  });
});

describe('keyTimeline', () => {
  it('zostają wpisy z ustaleniem, z okna zgonu i z akt; zebranie i autobus bez ustaleń — schowane', () => {
    const findings: Findings = {
      ...EMPTY_FINDINGS,
      lies: [
        {
          suspectId: 'S1',
          claimId: 'call',
          messageId: 'm',
          statement: 'nie rozmawiałem z nim',
          evidenceId: 'ev',
          basis: 'połączenie 18:25',
          basisFactId: 'e',
          relevance: 'side',
          kind: 'evidence',
        },
      ],
    };
    const view = keyTimeline(
      [range('zebranie', '18:10', '19:05', ['z']), range('kawiarnia', '21:00', '21:40', ['p'])],
      [
        event('autobus', '19:40', { factIds: ['t'] }),
        event('telefon', '18:25', { factIds: ['call'] }),
        event('kamera', '19:52', { source: 'evidence' }),
        event('krzyk', '21:50', { factIds: ['g'] }),
      ],
      findings,
      caseData
    );
    expect(view.ranges.map((r) => r.id)).toEqual(['kawiarnia']);
    expect(view.events.map((e) => e.id)).toEqual(['telefon', 'kamera', 'krzyk']);
  });
});

describe('isKeyNode', () => {
  const node = (n: Partial<TestimonyNode>): TestimonyNode =>
    ({ id: 'n', label: 'n', type: 'event', suspects: [], status: 'unverified', ...n }) as TestimonyNode;

  it('osoba i węzeł z ustaleniem zawsze; fakt z okna zgonu — tylko na karcie osoby; dowód bez ustalenia — tło', () => {
    expect(isKeyNode(node({ type: 'person' }), caseData, false)).toBe(true);
    expect(isKeyNode(node({ weight: 'normal' }), caseData, false)).toBe(true);
    expect(isKeyNode(node({ weight: 'low', time: '22:00' }), caseData, true)).toBe(true);
    expect(isKeyNode(node({ weight: 'low', time: '22:00' }), caseData, false)).toBe(false);
    expect(isKeyNode(node({ weight: 'low', time: '19:00' }), caseData, true)).toBe(false);
    expect(isKeyNode(node({ type: 'evidence', weight: 'low', time: '22:00' }), caseData, true)).toBe(false);
  });
});

describe('evidenceForPerson — kolor dowodu na karcie osoby', () => {
  const ev = {
    id: 'ev-1',
    label: 'Billing',
    type: 'evidence',
    suspects: ['S1', 'S2'],
    status: 'contradiction',
    polarity: 'incriminating',
    refutesClaimOf: ['S1'],
    outcomeBy: ['S1'],
  } as unknown as TestimonyNode;

  it('dowód obalający kłamstwo innej osoby jest na tej karcie neutralny; na karcie osoby, której dotyczy — bez zmian', () => {
    expect(evidenceForPerson(ev, 'S2')).toMatchObject({ status: 'unverified', polarity: 'neutral' });
    expect(evidenceForPerson(ev, 'S1')).toBe(ev);
  });
});
