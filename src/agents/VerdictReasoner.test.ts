/** Katalog dowodów podawany werdyktowi decyduje, czy materiał w ogóle dociera do wyrokowania.
 *  Te testy blokują dwa sposoby, w jakie dowód potrafił „zniknąć" po drodze do werdyktu:
 *  brak informacji, kogo dotyczy, i brak dowodów nieprzedstawionych w przesłuchaniu. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../types';
import { buildEvidenceCatalog, normalizeVerdictReasoning } from './VerdictReasoner';

function caseData(): CaseData {
  return {
    id: 'c1',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime: '21:00' },
    suspects: [
      { id: 'S1', fullName: 'Kamil Grabowski', role: 'syn', color: 'rose', gender: 'M', publicProfile: '' },
      { id: 'S2', fullName: 'Ewa Nowicka', role: 'asystentka', color: 'cyan', gender: 'F', publicProfile: '' },
    ],
    keyEvidence: [
      { id: 'ev-odcisk', label: 'Odcisk na statuetce', type: 'evidence', description: 'Odcisk palca.', suspectIds: ['S1'] },
      { id: 'ev-laptop', label: 'Laptop ofiary w bagażniku', type: 'evidence', description: 'Laptop.', suspectIds: ['S1'] },
      { id: 'ev-portier', label: 'Zapis portiera', type: 'evidence', description: 'Wejście 20:40.', suspectIds: ['S2'] },
      { id: 'ev-miejsce', label: 'Biuro', kind: 'scene', type: 'location', description: 'Miejsce.', suspectIds: [] },
    ],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 24, displayDate: '01.01.2026' },
  };
}

const cited = (evidenceId: string): Message => ({
  id: `m-${evidenceId}`,
  sender: 'prosecutor',
  text: 'pytanie',
  timestamp: new Date(),
  suspectId: 'S1',
  citedEvidenceId: evidenceId,
});

describe('buildEvidenceCatalog', () => {
  it('zawiera KAŻDY dowód z akt — także nieprzedstawiony i taki z „ofiary" w nazwie', () => {
    const catalog = buildEvidenceCatalog(caseData(), [cited('ev-odcisk')]);
    for (const id of ['ev-odcisk', 'ev-laptop', 'ev-portier', 'ev-miejsce']) {
      expect(catalog).toContain(id);
    }
  });

  it('mówi, kogo dowód dotyczy — z nazwiska, nie tylko po id', () => {
    const catalog = buildEvidenceCatalog(caseData());
    const laptopLine = catalog.split('\n').find((l) => l.includes('ev-laptop'));
    expect(laptopLine).toContain('Kamil Grabowski');
  });

  it('odróżnia dowód przedstawiony od nieprzedstawionego, ale nie odrzuca żadnego', () => {
    const lines = buildEvidenceCatalog(caseData(), [cited('ev-odcisk')]).split('\n');
    expect(lines.find((l) => l.includes('ev-odcisk'))).toContain('przedstawiony w przesłuchaniu');
    expect(lines.find((l) => l.includes('ev-laptop'))).toContain('NIE przedstawiony');
  });

  it('oznacza miejsce ujawnienia ofiary jako kontekst, nie jako materiał przeciwko komuś', () => {
    const line = buildEvidenceCatalog(caseData()).split('\n').find((l) => l.includes('ev-miejsce'));
    expect(line).toContain('miejsce ujawnienia ofiary');
    expect(line).toContain('nie przypisano do konkretnej osoby');
  });
});

describe('normalizeVerdictReasoning', () => {
  const said = (suspectId: 'S1' | 'S2', text: string): Message => ({
    id: `a-${suspectId}-${text.length}`,
    sender: 'suspect',
    text,
    timestamp: new Date(),
    suspectId,
  });
  const messages = [said('S1', 'Nie planowałem tego. Uderzyłem go statuetką, to wymknęło się spod kontroli.')];

  it('w uzasadnieniu, łańcuchu i faktach nie zostaje żaden identyfikator — w polach technicznych zostaje', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        justification: 'Odcisk na statuetce (ev-odcisk) i laptop ev-laptop obciążają S1.',
        logicalChain: ['Laptop (ev-laptop) był w jego samochodzie.'],
        establishedFacts: [{ fact: 'Odcisk na statuetce (ev-odcisk) należy do niego.', sourceEvidenceIds: ['ev-odcisk'] }],
      },
      caseData(),
      { messages }
    );
    for (const text of [v.justification, ...v.logicalChain, v.establishedFacts[0].fact]) {
      expect(text).not.toMatch(/ev-[a-z]/);
      expect(text).not.toMatch(/(?<![\w])S1(?![\w])/);
    }
    expect(v.justification).toContain('Kamil Grabowski');
    expect(v.establishedFacts[0].sourceEvidenceIds).toEqual(['ev-odcisk']);
  });

  it('kłamstwo osoby oczyszczonej zostaje — z istotnością i bez dowodu obalającego', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          { suspectId: 'S2', statement: 'Nie łączył mnie z nim romans.', evidenceContradicting: 'Sama to odwołała.', evidenceId: '', relevance: 'side' },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.detectedLies).toEqual([
      { suspectId: 'S2', statement: 'Nie łączył mnie z nim romans.', evidenceContradicting: 'Sama to odwołała.', evidenceId: '', relevance: 'side' },
    ]);
  });

  it('przyznanie zgłoszone przez model przechodzi tylko wtedy, gdy padło w transkrypcie tej osoby', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 's1',
        admissions: [
          { suspectId: 'S1', statement: 'Uderzyłem go statuetką' },
          { suspectId: 'S2', statement: 'To ja go zabiłam' },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.admissions).toEqual([{ suspectId: 'S1', statement: 'Uderzyłem go statuetką' }]);
  });

  it('przyznania potwierdzone przez Parser trafiają do wyniku, nawet gdy model je pominął', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(v.admissions).toHaveLength(1);
  });

  it('uzasadnienie kwalifikacji trafia do wyniku tylko przy wskazanym sprawcy', () => {
    const accused = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §4 KK — zabójstwo pod wpływem silnego wzburzenia', chargeRationale: 'Sprawca opisał nagłą utratę kontroli.' },
      caseData()
    );
    expect(accused.chargeRationale).toBe('Sprawca opisał nagłą utratę kontroli.');
    const none = normalizeVerdictReasoning({ accusedId: null, chargeRationale: 'coś' }, caseData());
    expect(none.chargeRationale).toBe('');
  });
});
