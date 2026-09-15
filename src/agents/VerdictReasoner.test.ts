/** Katalog dowodów podawany werdyktowi decyduje, czy materiał w ogóle dociera do wyrokowania.
 *  Te testy blokują dwa sposoby, w jakie dowód potrafił „zniknąć" po drodze do werdyktu:
 *  brak informacji, kogo dotyczy, i brak dowodów nieprzedstawionych w przesłuchaniu. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../types';
import { EXAMPLE_PEOPLE, WORKED_EXAMPLE, buildEvidenceCatalog, normalizeVerdictReasoning } from './VerdictReasoner';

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

describe('przykład w promptcie werdyktu', () => {
  it('poza chronionymi postaciami przykład nie zawiera żadnego innego „Imię Nazwisko"', () => {
    // Zmiana przykładu bez dopisania nowej postaci do EXAMPLE_PEOPLE zapali ten test — inaczej nowe
    // nazwisko mogłoby przeciekać do raportów prawdziwych spraw bez żadnej ochrony.
    expect(EXAMPLE_PEOPLE.every((p) => p.pattern.test(WORKED_EXAMPLE))).toBe(true);
    const stripped = EXAMPLE_PEOPLE.reduce((text, p) => text.replace(new RegExp(p.pattern.source, 'g'), ' '), WORKED_EXAMPLE);
    expect(stripped).not.toMatch(/[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+ [A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+/);
  });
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

  it('oznacza miejsce znalezienia ciała jako kontekst, nie jako materiał przeciwko komuś', () => {
    const line = buildEvidenceCatalog(caseData()).split('\n').find((l) => l.includes('ev-miejsce'));
    expect(line).toContain('miejsce znalezienia ciała');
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
    // „obciążają S1" → biernik, nie mianownik po czasowniku.
    expect(v.justification).toContain('obciążają Kamila Grabowskiego');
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
    expect(v.admissions).toEqual([{ suspectId: 'S1', statement: 'Uderzyłem go statuetką', scope: 'act' }]);
  });

  it('ta sama wypowiedź w wersji uciętej i pełnej to JEDNO przyznanie — pełniejsze', () => {
    const talk = [said('S1', 'Zabrałem laptopa. I gotówkę z szuflady też, żeby wyglądało na włamanie.')];
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', admissions: [{ suspectId: 'S1', statement: 'Zabrałem laptopa. I gotówkę z szuflady też, żeby wyglądało na włamanie' }] },
      caseData(),
      { messages: talk, admissions: [{ suspectId: 'S1', quote: 'Zabrałem laptopa. I gotówkę z szuflady też' }] }
    );
    expect(v.admissions).toHaveLength(1);
    expect(v.admissions?.[0].statement).toContain('żeby wyglądało na włamanie');
  });

  it('przyznanie do czynu stoi przed przyznaniem do elementu, choć padło później', () => {
    const talk = [
      said('S1', 'Zabrałem laptopa i gotówkę z szuflady.'),
      said('S1', 'Chwyciłem tę statuetkę i... to było jedno uderzenie.'),
    ];
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: talk,
      admissions: [
        { suspectId: 'S1', quote: 'Zabrałem laptopa i gotówkę z szuflady', scope: 'element' },
        { suspectId: 'S1', quote: 'Chwyciłem tę statuetkę i... to było jedno uderzenie', scope: 'act' },
      ],
    });
    expect(v.admissions?.[0].scope).toBe('act');
    expect(v.admissions?.[0].statement).toContain('statuetkę');
  });

  it('przyznanie tylko do elementu (zacieranie śladów) NIE uruchamia reguły wskazania', () => {
    const v = normalizeVerdictReasoning({ accusedId: null }, caseData(), {
      messages: [said('S1', 'Zabrałem laptopa i gotówkę z szuflady.')],
      admissions: [{ suspectId: 'S1', quote: 'Zabrałem laptopa i gotówkę z szuflady', scope: 'element' }],
    });
    expect(v.accusedId).toBeNull();
  });

  it('motyw zapisany jako domysł zastępują słowa samego podejrzanego', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', motive: 'Motyw nie został wprost ustalony, ale można przypuszczać konflikt z pracodawcą.' },
      caseData(),
      { messages, motives: [{ suspectId: 'S1', quote: 'wyśmiał mnie, kiedy mówiłem o udziałach w firmie' }] }
    );
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „wyśmiał mnie, kiedy mówiłem o udziałach w firmie".');
  });

  it('odwołana wersja staje się kłamstwem tej osoby (sprawa uboczna), bez dublowania wpisu modelu', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [
        { suspectId: 'S2', quote: 'Dobrze, łączył nas romans', earlierClaim: 'Relacja była czysto zawodowa', evidenceId: 'ev-portier' },
      ],
    });
    expect(v.detectedLies).toEqual([
      expect.objectContaining({ suspectId: 'S2', statement: 'Relacja była czysto zawodowa', evidenceId: 'ev-portier', relevance: 'side' }),
    ]);
    const withModel = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [{ suspectId: 'S2', statement: 'Relacja była czysto zawodowa.', evidenceContradicting: 'SMS-y', evidenceId: 'ev-portier', relevance: 'side' }],
      },
      caseData(),
      { messages, retractions: [{ suspectId: 'S2', quote: 'Dobrze, łączył nas romans', earlierClaim: 'Relacja była czysto zawodowa', evidenceId: 'ev-portier' }] }
    );
    expect(withModel.detectedLies).toHaveLength(1);
  });

  it('istotność kłamstwa bierze się z obalonego dowodu, a nie ze stałej', () => {
    const charge = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [
        { suspectId: 'S2', quote: '', earlierClaim: 'Nie było mnie wtedy w biurze', evidenceId: 'ev-portier', relevance: 'charge' },
      ],
    });
    expect(charge.detectedLies[0].relevance).toBe('charge');
    const side = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [{ suspectId: 'S2', quote: '', earlierClaim: 'Nie było mnie wtedy w biurze', evidenceId: 'ev-portier' }],
    });
    expect(side.detectedLies[0].relevance).toBe('side');
  });

  it('opis nagłego wzburzenia przy kwalifikacji z §1 dostaje uwagę o art. 148 §4', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' }, caseData(), { messages });
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
    const quiet = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §4 KK — zabójstwo w afekcie', chargeRationale: 'Nagłe wzburzenie.' },
      caseData(),
      { messages }
    );
    expect(quiet.chargeRationale).toBe('Nagłe wzburzenie.');
  });

  it('proza nie przeczy uwadze silnika w tym samym akapicie', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        chargeRationale: 'Sprawca wrócił do biura po godzinach; materiał nie opisuje nagłego wzburzenia, więc przyjęto zamiar.',
      },
      caseData(),
      { messages }
    );
    expect(v.chargeRationale).toContain('Sprawca wrócił do biura po godzinach');
    expect(v.chargeRationale).not.toContain('nie opisuje nagłego wzburzenia');
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
  });

  it('zaprzeczenie łagodniejszego przepisu NIE wycisza uwagi o nim', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Brak podstaw do art. 148 §4 KK.' },
      caseData(),
      { messages }
    );
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
    expect(v.chargeRationale).not.toContain('Brak podstaw');
  });

  it('cytat motywu, który nie nazywa powodu, nie wchodzi do raportu', () => {
    const talk = [said('S1', 'Zrobiłem to, żeby nikt nie pomyślał, że to ja.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: talk,
      motives: [{ suspectId: 'S1', quote: 'żeby nikt nie pomyślał, że to ja' }],
    });
    expect(v.motive).toBeNull();
  });

  it('nazwisko postaci z przykładu w promptcie nie trafia do raportu — zdanie z nim wypada', () => {
    // Raport pisał „Anna Zając i Marek Duda mają potwierdzone alibi" — Anna Zając to postać z przykładu.
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        justification: 'Odcisk na statuetce należy do Kamila Grabowskiego. Anna Zając i Ewa Nowicka mają potwierdzone alibi.',
        logicalChain: ['Piotr Mróz nie ma alibi.', 'Odcisk na statuetce należy do sprawcy.'],
      },
      caseData(),
      { messages }
    );
    expect(v.justification).toContain('Odcisk na statuetce');
    expect(v.justification).not.toContain('Anna Zając');
    expect(v.logicalChain).toEqual(['Odcisk na statuetce należy do sprawcy.']);
  });

  it('prawdziwa osoba sprawy o nazwisku z przykładu zostaje w raporcie', () => {
    const data = caseData();
    data.suspects[1] = { ...data.suspects[1], fullName: 'Anna Zając' };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', justification: 'Anna Zając ma potwierdzone alibi.' }, data, { messages });
    expect(v.justification).toContain('Anna Zając');
  });

  it('fakt powtarzający wykryte kłamstwo nie jest ustalonym faktem — ani krokiem łańcucha', () => {
    // „Wiktor Sowa był w galerii o 20:00 (źródło: nagranie z kamery)", choć nagranie ma 21:35 i obala tę wersję.
    const data = caseData();
    data.keyEvidence.push({
      id: 'ev-kamera',
      label: 'Nagranie z kamery przy wejściu',
      type: 'evidence',
      description: 'Wejście o 21:35.',
      time: '21:35',
      suspectIds: ['S1'],
    });
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        establishedFacts: [
          { fact: 'Kamil Grabowski był w galerii o 20:00.', sourceEvidenceIds: ['ev-kamera'] },
          { fact: 'Kamil Grabowski wszedł do galerii o 21:35.', sourceEvidenceIds: ['ev-kamera'] },
        ],
        logicalChain: ['Kamil Grabowski był w galerii o 20:00 i miał motyw.', 'Kamera zarejestrowała wejście o 21:35.'],
        detectedLies: [
          {
            suspectId: 'S1',
            statement: 'Byłem w galerii tylko o 20:00.',
            evidenceContradicting: 'Nagranie z kamery: 21:35.',
            evidenceId: 'ev-kamera',
            relevance: 'charge',
          },
        ],
      },
      data,
      { messages }
    );
    expect(v.establishedFacts.map((f) => f.fact)).toEqual(['Kamil Grabowski wszedł do galerii o 21:35.']);
    expect(v.logicalChain).toEqual(['Kamera zarejestrowała wejście o 21:35.']);
  });

  it('fakt z godziną, której przeczy każde podane źródło, wypada', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', establishedFacts: [{ fact: 'Ewa Nowicka weszła do budynku o 18:00.', sourceEvidenceIds: ['ev-portier'] }] },
      caseData(),
      { messages }
    );
    expect(v.establishedFacts).toEqual([]);
  });

  it('fakt prostujący kłamstwo przeczące zostaje — to nie powtórzenie, tylko prawda', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        establishedFacts: [{ fact: 'Ewa Nowicka kontaktowała się z ofiarą w sprawie projektu.', sourceEvidenceIds: [] }],
        detectedLies: [
          {
            suspectId: 'S2',
            statement: 'Nie kontaktowałam się z ofiarą w sprawie projektu.',
            evidenceContradicting: 'SMS-y.',
            evidenceId: '',
            relevance: 'side',
          },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.establishedFacts).toHaveLength(1);
  });

  it('osoba nie może potwierdzać faktu o samej sobie', () => {
    // „Agnieszka Rams była w galerii o 19:45 (potwierdza: Agnieszka Rams)".
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        crossWitnessSupport: [
          { fact: 'Ewa Nowicka była w budynku o 20:40.', confirmedBy: ['S2'] },
          { fact: 'Kamil Grabowski wrócił do biura po 21:00.', confirmedBy: ['S2'] },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.crossWitnessSupport).toEqual([{ fact: 'Kamil Grabowski wrócił do biura po 21:00.', confirmedBy: ['S2'] }]);
  });

  it('motyw bez cytatu wskazanej osoby jest wnioskiem, a z cytatem — ustaleniem jej słowami', () => {
    const inferred = normalizeVerdictReasoning(
      { accusedId: 'S1', motive: 'Trudności finansowe firmy i narastające napięcie.' },
      caseData(),
      { messages }
    );
    expect(inferred.motiveSource).toBe('inferred');
    const own = normalizeVerdictReasoning({ accusedId: 'S1', motive: 'Spór o udziały w firmie.' }, caseData(), {
      messages,
      motives: [{ suspectId: 'S1', quote: 'wyśmiał mnie, kiedy mówiłem o udziałach w firmie' }],
    });
    expect(own.motiveSource).toBe('own_words');
  });

  it('przyznania potwierdzone przez Parser trafiają do wyniku, nawet gdy model je pominął', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(v.admissions).toHaveLength(1);
  });

  it('model nikogo nie wskazał, a przyznała się jedna osoba → wskazanie z reguły przyznania', () => {
    const v = normalizeVerdictReasoning({ accusedId: null, justification: 'Materiał niejednoznaczny.' }, caseData(), {
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(v.accusedId).toBe('S1');
    expect(v.accusedName).toBe('Kamil Grabowski');
    expect(v.decisionSource).toBe('admission_rule');
    expect(v.justification).toContain('Kamil Grabowski przyznał się do czynu: „Uderzyłem go statuetką"');
    expect(v.charge).toContain('do ustalenia');
    expect(v.chargeRationale).not.toBe('');
  });

  it('reguła przyznania działa także po awarii modelu (pusty werdykt techniczny)', () => {
    const v = normalizeVerdictReasoning({ accusedId: null, charge: 'Brak rozstrzygnięcia' }, caseData(), {
      parseFailed: true,
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(v.accusedId).toBe('S1');
    expect(v.justification).toContain('Pełna analiza modelu była niedostępna');
  });

  it('przepis podany przez model zostaje przy wskazaniu z reguły', () => {
    const v = normalizeVerdictReasoning({ accusedId: null, charge: 'Art. 148 §4 KK — zabójstwo w afekcie' }, caseData(), {
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(v.charge).toBe('Art. 148 §4 KK — zabójstwo w afekcie');
  });

  it('wskazania modelu reguła nie nadpisuje, a przyznania kilku osób niczego nie rozstrzygają', () => {
    const both = [said('S1', 'Uderzyłem go statuetką.'), said('S2', 'To ja go zabiłam.')];
    const byModel = normalizeVerdictReasoning({ accusedId: 'S2' }, caseData(), {
      messages: both,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką' }],
    });
    expect(byModel.accusedId).toBe('S2');
    expect(byModel.decisionSource).toBe('model');

    const conflicting = normalizeVerdictReasoning({ accusedId: null, justification: 'Brak podstaw.' }, caseData(), {
      messages: both,
      admissions: [
        { suspectId: 'S1', quote: 'Uderzyłem go statuetką' },
        { suspectId: 'S2', quote: 'To ja go zabiłam' },
      ],
    });
    expect(conflicting.accusedId).toBeNull();
    expect(conflicting.justification).toContain('wzajemnie się wykluczają');
  });

  it('osoby pominiętej przez model NIE dopisujemy jako „unresolved"', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', perSuspect: [{ suspectId: 'S1', standing: 'accused', summary: 'Sprawca.' }] },
      caseData()
    );
    expect(v.perSuspect.map((p) => p.suspectId)).toEqual(['S1']);
  });

  it('nieznane stanowisko od modelu to brak wpisu, nie „unresolved"', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', perSuspect: [{ suspectId: 'S2', standing: 'accused albo cleared albo unresolved', summary: 'x' }] },
      caseData()
    );
    expect(v.perSuspect).toEqual([]);
  });

  it('źródło faktu rozpoznane po NAZWIE dowodu, a wymyślone id znika', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        establishedFacts: [
          { fact: 'Odcisk palca na statuetce.', sourceEvidenceIds: ['Odcisk na statuetce'] },
          { fact: 'Wrócił do biura o 21:14.', sourceEvidenceIds: ['ev-zmyslone-99'] },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.establishedFacts[0].sourceEvidenceIds).toEqual(['ev-odcisk']);
    expect(v.establishedFacts[1].sourceEvidenceIds).toEqual([]);
  });

  it('krok łańcucha powołujący się na zeznania bez pokrycia wypada, duplikat znika', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        crossWitnessSupport: [],
        logicalChain: [
          'Ofiara zginęła w biurze między 21:00 a 22:00.',
          'Zeznania innych osób wskazują na jego obecność w biurze w czasie zbrodni.',
          'Ofiara zginęła w biurze między 21:00 a 22:00.',
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.logicalChain).toEqual(['Ofiara zginęła w biurze między 21:00 a 22:00.']);
  });

  it('ten sam krok zostaje, gdy potwierdzenie świadka naprawdę jest w werdykcie', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        crossWitnessSupport: [{ fact: 'Widziała go pod biurem o 21:00.', confirmedBy: ['S2'] }],
        logicalChain: ['Zeznania innych osób wskazują na jego obecność w biurze w czasie zbrodni.'],
      },
      caseData(),
      { messages }
    );
    expect(v.logicalChain).toHaveLength(1);
  });

  it('„przyznanie" bez związku z czynem (romans) nie trafia do werdyktu', () => {
    const talk = [said('S2', 'Tak, to prawda. Byliśmy razem, w sensie... mieliśmy romans.')];
    const v = normalizeVerdictReasoning({ accusedId: null }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S2', quote: 'Byliśmy razem, w sensie... mieliśmy romans', scope: 'element' }],
    });
    expect(v.admissions).toEqual([]);
    expect(v.accusedId).toBeNull();
  });

  it('przy uwadze o nagłym wzburzeniu podstawa prawna nie twierdzi winy umyślnej', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        chargeRationale: 'Zamiar.',
        legalBasis: ['Art. 148 §1 KK — Zabójstwo', 'Art. 9 §1 KK — Wina umyślna'],
      },
      caseData(),
      { messages }
    );
    expect(v.legalBasis.some((b) => /art\.?\s*9\s*§\s*1/i.test(b))).toBe(false);
    expect(v.legalBasis.some((b) => /148\s*§\s*4/.test(b))).toBe(true);
  });

  it('cytat motywu wybierany po sile, nie po kolejności', () => {
    const talk = [said('S1', 'Chciałem dokończyć rozmowę o firmie. Przekazał większość udziałów Alicji, nie mnie.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: talk,
      motives: [
        { suspectId: 'S1', quote: 'dokończyć rozmowę o firmie' },
        { suspectId: 'S1', quote: 'Przekazał większość udziałów Alicji, nie mnie' },
      ],
    });
    expect(v.motive).toContain('większość udziałów');
  });

  it('twierdzenie obalone dowodem bez przyznania trafia do kłamstw z opisem dowodu', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [{ suspectId: 'S2', quote: '', earlierClaim: 'Nie kontaktowałam się z nim wcale', evidenceId: 'ev-portier' }],
    });
    expect(v.detectedLies[0].evidenceContradicting).toContain('przeczy temu twierdzeniu');
    expect(v.detectedLies[0].relevance).toBe('side');
  });

  it('przyznanie oznaczone przez model jako „czyn" bez opisu przemocy zostaje elementem', () => {
    const talk = [said('S1', 'Zrobiłem to, żeby wyglądało to na włamanie.')];
    const v = normalizeVerdictReasoning({ accusedId: null }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S1', quote: 'Zrobiłem to, żeby wyglądało to na włamanie', scope: 'act' }],
    });
    expect(v.admissions?.[0].scope).toBe('element');
    // …a skoro to nie jest przyznanie do czynu, reguła wskazania się nie uruchamia.
    expect(v.accusedId).toBeNull();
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
