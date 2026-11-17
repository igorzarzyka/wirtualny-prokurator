/** Katalog dowodów dla werdyktu obejmuje też dowody nieprzedstawione. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../../../src/types';
import {
  EXAMPLE_PEOPLE,
  WORKED_EXAMPLE,
  buildEvidenceCatalog,
  normalizeVerdictReasoning,
  withIntentCheck,
} from '../../../src/agents/VerdictReasoner';
import {
  EMPTY_FINDINGS,
  type Confirmation,
  type EngineLie,
  type Findings,
  type WitnessSupport,
} from '../../../src/lib/findings';
import type { Fact } from '../../../src/lib/facts';

/** Nagłe emocje przy ataku — kwalifikacja dostaje uwagę (148 §4 / 156 §3). */
const suddenEmotion = [{ suspectId: 'S1', quote: 'Nie planowałem tego', kind: 'sudden_emotion' as const }];
/** Brak zamiaru — art. 148 wykluczony. */
const noIntent = [{ suspectId: 'S1', quote: 'Nie chciałem go zabić', kind: 'no_intent' as const }];

/** Fakt z akt w postaci z ekstrakcji. */
function evidenceFact(id: string, evidenceId: string, quote: string, subject = 'S1'): Fact {
  return { id, origin: { kind: 'evidence', evidenceId }, subject, predicate: 'presence', polarity: 'affirmed', quote };
}

/** Ustalenie silnika: twierdzenie obalone dowodem albo późniejszą wersją. */
function engineLie(overrides: Partial<EngineLie>): EngineLie {
  return {
    suspectId: 'S1',
    claimId: 't:m1#0',
    messageId: 'm1',
    statement: 'Wszedłem do biura o 20:00',
    evidenceId: 'ev-portier',
    basis: 'Wejście 20:40.',
    basisFactId: 'ev:ev-portier#0',
    relevance: 'side',
    kind: 'evidence',
    ...overrides,
  };
}

function findings(parts: {
  lies?: EngineLie[];
  witnessSupport?: WitnessSupport[];
  confirmations?: Confirmation[];
}): Findings {
  return {
    ...EMPTY_FINDINGS,
    lies: parts.lies ?? [],
    witnessSupport: parts.witnessSupport ?? [],
    confirmations: parts.confirmations ?? [],
  };
}

function caseData(): CaseData {
  return {
    id: 'c1',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    // Okno zgonu jako zakres, tak jak w edytorze.
    victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime: '21:00–22:00' },
    suspects: [
      { id: 'S1', fullName: 'Kamil Grabowski', role: 'syn', color: 'rose', gender: 'M', publicProfile: '' },
      { id: 'S2', fullName: 'Ewa Nowicka', role: 'asystentka', color: 'cyan', gender: 'F', publicProfile: '' },
    ],
    keyEvidence: [
      {
        id: 'ev-odcisk',
        label: 'Odcisk na statuetce',
        type: 'evidence',
        description: 'Odcisk palca.',
        suspectIds: ['S1'],
      },
      {
        id: 'ev-laptop',
        label: 'Laptop ofiary w bagażniku',
        type: 'evidence',
        description: 'Laptop.',
        suspectIds: ['S1'],
      },
      {
        id: 'ev-portier',
        label: 'Zapis portiera',
        type: 'evidence',
        description: 'Wejście 20:40.',
        suspectIds: ['S2'],
      },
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
    // Nowa postać w przykładzie musi trafić do EXAMPLE_PEOPLE.
    expect(EXAMPLE_PEOPLE.every((p) => p.pattern.test(WORKED_EXAMPLE))).toBe(true);
    const stripped = EXAMPLE_PEOPLE.reduce(
      (text, p) => text.replace(new RegExp(p.pattern.source, 'g'), ' '),
      WORKED_EXAMPLE
    );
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
    const line = buildEvidenceCatalog(caseData())
      .split('\n')
      .find((l) => l.includes('ev-miejsce'));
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

  it('w uzasadnieniu nie zostaje żaden identyfikator — ustalone fakty niosą id dowodu tylko jako źródło', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', justification: 'Odcisk na statuetce (ev-odcisk) i laptop ev-laptop obciążają S1.' },
      caseData(),
      { messages, evidenceFacts: [evidenceFact('ev:ev-odcisk#0', 'ev-odcisk', 'odcisk palca')] }
    );
    expect(v.justification).not.toMatch(/ev-[a-z]/);
    expect(v.justification).not.toMatch(/(?<![\w])S1(?![\w])/);
    // „obciążają S1” → biernik.
    expect(v.justification).toContain('obciążają Kamila Grabowskiego');
    // Cytat z akt bez nazwiska dostaje osobę, której dotyczy.
    expect(v.establishedFacts).toEqual([{ fact: 'Kamil Grabowski — odcisk palca.', sourceEvidenceIds: ['ev-odcisk'] }]);
  });

  it('kłamstwa pochodzą WYŁĄCZNIE z ustaleń silnika — lista modelu nie jest źródłem', () => {
    // Kłamstwo wymaga sprzeczności ustalonej przez silnik.
    const own = [
      said('S2', 'Nie łączył mnie z nim romans.'),
      said('S2', 'Łączył nas romans, ale to nie miało znaczenia.'),
    ];
    const modelOnly = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          {
            suspectId: 'S2',
            statement: 'Nie łączył mnie z nim romans.',
            evidenceContradicting: 'Sama to odwołała.',
            evidenceId: '',
          },
        ],
      },
      caseData(),
      { messages: own }
    );
    expect(modelOnly.detectedLies).toEqual([]);

    const internal = engineLie({
      suspectId: 'S2',
      statement: 'Nie łączył mnie z nim romans.',
      evidenceId: '',
      basis: 'Łączył nas romans',
      kind: 'internal',
    });
    const fromEngine = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages: own,
      findings: findings({ lies: [internal] }),
    });
    expect(fromEngine.detectedLies).toEqual([
      {
        suspectId: 'S2',
        statement: 'Nie łączył mnie z nim romans.',
        evidenceContradicting: 'W dalszej części przesłuchania: „Łączył nas romans”',
        evidenceId: '',
        relevance: 'side',
        source: 'engine',
      },
    ]);
  });

  it('przyznanie wypisane przez model poza faktami przesłuchania nie trafia do werdyktu', () => {
    // Przyznanie pochodzi tylko z faktu odpowiedzi.
    const v = normalizeVerdictReasoning(
      { accusedId: 's1', admissions: [{ suspectId: 'S1', statement: 'Uderzyłem go statuetką' }] },
      caseData(),
      { messages }
    );
    expect(v.admissions).toEqual([]);
    const fromFacts = normalizeVerdictReasoning({ accusedId: 's1' }, caseData(), {
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
    });
    expect(fromFacts.admissions).toEqual([{ suspectId: 'S1', statement: 'Uderzyłem go statuetką', scope: 'act' }]);
  });

  it('ta sama wypowiedź w wersji uciętej i pełnej to JEDNO przyznanie — pełniejsze', () => {
    const talk = [said('S1', 'Zabrałem laptopa. I gotówkę z szuflady też, żeby wyglądało na włamanie.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: talk,
      admissions: [
        { suspectId: 'S1', quote: 'Zabrałem laptopa. I gotówkę z szuflady też', scope: 'element' },
        {
          suspectId: 'S1',
          quote: 'Zabrałem laptopa. I gotówkę z szuflady też, żeby wyglądało na włamanie',
          scope: 'element',
        },
      ],
    });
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

  it('jawne „skłamałam" bez ustalenia treści NIE jest kłamstwem z zaślepką — trafia do podstawy wskazania; z ustaleniem — nie dubluje go', () => {
    // Odwołana wersja musi mówić, co było nieprawdą.
    const bare = normalizeVerdictReasoning({ accusedId: 'S2', detectedLies: [] }, caseData(), {
      messages,
      retractions: [{ suspectId: 'S2', quote: 'Dobrze, skłamałam' }],
    });
    expect(bare.detectedLies).toEqual([]);
    expect(bare.justification).toContain(
      'Ewa Nowicka sama przyznała, że wcześniej nie mówiła prawdy: „Dobrze, skłamałam"'
    );
    const covered = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [{ suspectId: 'S2', quote: 'Dobrze, skłamałam' }],
      findings: findings({
        lies: [
          engineLie({ suspectId: 'S2', evidenceId: '', kind: 'internal', statement: 'Relacja była czysto zawodowa' }),
        ],
      }),
    });
    expect(covered.detectedLies).toHaveLength(1);
    expect(covered.detectedLies[0].statement).toBe('Relacja była czysto zawodowa');
  });

  it('istotność kłamstwa niesie ustalenie silnika (ze slotów faktu), a nie opis modelu', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          {
            suspectId: 'S2',
            statement: 'Wszedłem do biura o 20:00',
            evidenceContradicting: 'x',
            evidenceId: 'ev-portier',
            relevance: 'side',
          },
        ],
      },
      caseData(),
      { messages, findings: findings({ lies: [engineLie({ suspectId: 'S2', relevance: 'charge' })] }) }
    );
    expect(v.detectedLies).toEqual([
      expect.objectContaining({ relevance: 'charge', evidenceContradicting: 'Dowód „Zapis portiera": Wejście 20:40.' }),
    ]);
  });

  it('okoliczność „nagłe emocje" (kategoria z Parsera) przy kwalifikacji z §1 daje uwagę o art. 148 §4', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' },
      caseData(),
      {
        messages,
        circumstances: suddenEmotion,
      }
    );
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
    expect(v.chargeRationale).toContain('Nie planowałem tego');
    const quiet = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §4 KK — zabójstwo w afekcie', chargeRationale: 'Nagłe wzburzenie.' },
      caseData(),
      { messages, circumstances: suddenEmotion }
    );
    expect(quiet.chargeRationale).toBe('Nagłe wzburzenie.');
  });

  it('gdy silnik zgłasza uwagę, zastępuje ona uzasadnienie kwalifikacji — proza nie może jej przeczyć', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        chargeRationale:
          'Sprawca wrócił do biura po godzinach; materiał nie opisuje nagłego wzburzenia, więc przyjęto zamiar.',
      },
      caseData(),
      { messages, circumstances: suddenEmotion }
    );
    expect(v.chargeRationale).not.toContain('nie opisuje nagłego wzburzenia');
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
    expect(v.chargeReview).toBe(v.chargeRationale);
  });

  it('uwagę dają tylko okoliczności nagłych emocji albo braku zamiaru — nie plan', () => {
    const planned = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' },
      caseData(),
      {
        messages,
        circumstances: [{ suspectId: 'S1', quote: 'Przygotowałem się wcześniej', kind: 'planned' }],
      }
    );
    expect(planned.chargeReview).toBeUndefined();
    const sudden = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' },
      caseData(),
      {
        messages,
        circumstances: [
          { suspectId: 'S1', quote: 'puściły mi nerwy', kind: 'sudden_emotion' },
          { suspectId: 'S2', quote: 'nie chciałam tego', kind: 'no_intent' },
        ],
      }
    );
    expect(sudden.chargeReview).toContain('puściły mi nerwy');
    // Okoliczność innej osoby nie dotyczy tej kwalifikacji.
    expect(sudden.chargeReview).not.toContain('nie chciałam tego');
  });

  it('powód podany przez wskazaną osobę (kategoria z Parsera) to motyw jej słowami — jakimikolwiek słowami', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: 'Napięcie w rodzinie.' }, caseData(), {
      messages,
      motives: [{ suspectId: 'S1', quote: 'przekazał je komu innemu, a mnie pominął', kind: 'conflict' }],
    });
    expect(v.motiveSource).toBe('own_words');
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „przekazał je komu innemu, a mnie pominął".');
  });

  it('wzmianka o łagodniejszym przepisie w prozie NIE wycisza uwagi — wycisza ją tylko przyjęta kwalifikacja', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Brak podstaw do art. 148 §4 KK.' },
      caseData(),
      { messages, circumstances: suddenEmotion }
    );
    expect(v.chargeRationale).toContain('art. 148 §4 KK');
    expect(v.chargeRationale).not.toContain('Brak podstaw');
  });

  it('powód SAMEGO czynu (z odpowiedzi o czynie) ma pierwszeństwo przed powodem konfliktu', () => {
    const act = said('S1', 'Uderzyłem go, zrobiłem to, bo mnie upokorzył.');
    const blow: Fact = {
      id: 't:act#0',
      origin: { kind: 'testimony', messageId: act.id, speakerId: 'S1', seq: 3 },
      subject: 'S1',
      predicate: 'violence',
      object: 'victim',
      polarity: 'affirmed',
      quote: 'Uderzyłem go',
    };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [...messages, act],
      claims: [blow],
      motives: [
        { suspectId: 'S1', quote: 'kłóciliśmy się o firmę od lat', kind: 'conflict' },
        { suspectId: 'S1', quote: 'zrobiłem to, bo mnie upokorzył', kind: 'reason' },
      ],
    });
    expect(v.motive).toBe(
      'Kamil Grabowski sam wskazał powód: „zrobiłem to, bo mnie upokorzył"; „kłóciliśmy się o firmę od lat".'
    );
  });

  it('powód KŁAMSTWA („ze strachu") nie jest motywem czynu — tylko konflikt z ofiarą zostaje', () => {
    const lie = said('S1', 'Podałem złą godzinę ze strachu.');
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [...messages, lie],
      motives: [
        { suspectId: 'S1', quote: 'Podałem złą godzinę ze strachu', kind: 'reason' },
        { suspectId: 'S1', quote: 'kłóciliśmy się o firmę od lat', kind: 'conflict' },
      ],
    });
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „kłóciliśmy się o firmę od lat".');
  });

  it('powód z odpowiedzi o SPORZE z ofiarą (co osoba w nim traciła) jest motywem — także bez opisu czynu w tej odpowiedzi', () => {
    const dispute = said('S1', 'Najważniejszy spór był o udziały. Bez nich tracę firmę i dom.');
    const conflict: Fact = {
      id: 't:dispute#0',
      origin: { kind: 'testimony', messageId: dispute.id, speakerId: 'S1', seq: 4 },
      subject: 'S1',
      predicate: 'relation',
      relationKind: 'conflict',
      object: 'victim',
      polarity: 'affirmed',
      quote: 'Najważniejszy spór był o udziały',
    };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [...messages, dispute],
      claims: [conflict],
      motives: [
        { suspectId: 'S1', quote: 'kłóciliśmy się o firmę od lat', kind: 'conflict' },
        { suspectId: 'S1', quote: 'Bez nich tracę firmę i dom', kind: 'reason' },
      ],
    });
    expect(v.motive).toBe(
      'Kamil Grabowski sam wskazał powód: „Bez nich tracę firmę i dom"; „kłóciliśmy się o firmę od lat".'
    );
  });

  it('bez własnych słów wskazanej osoby i bez prozy modelu motywu nie ma', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages,
      motives: [{ suspectId: 'S2', quote: 'nie znosiłam go', kind: 'conflict' }],
    });
    expect(v.motive).toBeNull();
  });

  it('nazwisko postaci z przykładu w promptcie nie trafia do raportu — proza z nim wypada w całości', () => {
    // Postać z przykładu nie może trafić do raportu.
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        justification:
          'Odcisk na statuetce należy do Kamila Grabowskiego. Anna Zając i Ewa Nowicka mają potwierdzone alibi.',
      },
      caseData(),
      { messages }
    );
    expect(v.justification).not.toContain('Anna Zając');
    expect(v.justification).not.toContain('Ocena prokuratora');
  });

  it('prawdziwa osoba sprawy o nazwisku z przykładu zostaje w raporcie', () => {
    const data = caseData();
    data.suspects[1] = { ...data.suspects[1], fullName: 'Anna Zając' };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', justification: 'Anna Zając ma potwierdzone alibi.' }, data, {
      messages,
    });
    expect(v.justification).toContain('Anna Zając');
  });

  it('ustalone fakty to cytaty z akt — najpierw te, które obaliły wersję w sprawie czynu; model ich nie pisze', () => {
    const facts = [
      evidenceFact('ev:ev-laptop#0', 'ev-laptop', 'laptop ofiary w bagażniku'),
      evidenceFact('ev:ev-portier#0', 'ev-portier', 'wejście 20:40', 'S2'),
      evidenceFact('ev:ev-odcisk#0', 'ev-odcisk', 'odcisk palca'),
    ];
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        establishedFacts: [{ fact: 'Kamil Grabowski wszedł do biura o 20:00.', sourceEvidenceIds: ['ev-odcisk'] }],
      },
      caseData(),
      {
        messages,
        evidenceFacts: facts,
        findings: findings({
          lies: [engineLie({ evidenceId: 'ev-odcisk', basisFactId: 'ev:ev-odcisk#0', relevance: 'charge' })],
          confirmations: [
            {
              suspectId: 'S2',
              evidenceId: 'ev-portier',
              claimId: 't:x#0',
              evidenceFactId: 'ev:ev-portier#0',
              alibi: true,
            },
          ],
        }),
      }
    );
    expect(v.establishedFacts).toEqual([
      { fact: 'Kamil Grabowski — odcisk palca.', sourceEvidenceIds: ['ev-odcisk'] },
      { fact: 'Ewa Nowicka — wejście 20:40.', sourceEvidenceIds: ['ev-portier'] },
      { fact: 'Kamil Grabowski — laptop ofiary w bagażniku.', sourceEvidenceIds: ['ev-laptop'] },
    ]);
  });

  it('tok rozumowania składa silnik z ustaleń — przyznanie, kłamstwo, potwierdzenie, wniosek', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', logicalChain: ['Piotr Mróz nie ma alibi.'] }, caseData(), {
      messages,
      // Miejsce zdarzenia z rejestru, a nie etykieta dowodu oględzin.
      registry: { places: [{ key: 'biuro', name: 'biuro prezesa' }], objects: [], scenePlaces: ['biuro'] },
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
      findings: findings({
        lies: [engineLie({ statement: 'Nie dotykałem statuetki', evidenceId: 'ev-odcisk', relevance: 'charge' })],
        confirmations: [
          {
            suspectId: 'S2',
            evidenceId: 'ev-portier',
            claimId: 't:x#0',
            evidenceFactId: 'ev:ev-portier#0',
            alibi: true,
          },
        ],
      }),
    });
    expect(v.logicalChain).toEqual([
      'Zgon: Jan Ofiara, okno czasowe 21:00–22:00, miejsce: biuro prezesa.',
      'Kamil Grabowski przyznał się do czynu: „Uderzyłem go statuetką".',
      'Kamil Grabowski: „Nie dotykałem statuetki” — wbrew dowodowi „Odcisk na statuetce".',
      'Wniosek: ustalenia powyżej wskazują osobę — Kamil Grabowski.',
    ]);
  });

  it('łańcuch przy wskazaniu zawiera wyłącznie kroki o wskazanej osobie, a wskazanie bez ustaleń nazywa wprost', () => {
    // Łańcuch dotyczy tylko wskazanej osoby.
    const both = [...messages, said('S2', 'Byłam wtedy w biurze.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: both,
      findings: findings({
        lies: [engineLie({ suspectId: 'S2', kind: 'internal', evidenceId: '', statement: 'Nie znałam go' })],
      }),
    });
    expect(v.logicalChain.some((step) => step.includes('Ewa Nowicka'))).toBe(false);
    expect(v.logicalChain).toContain(
      'Kamil Grabowski: w protokole brak przyznania, twierdzeń obalonych dowodem i sprzeczności.'
    );
    expect(v.logicalChain[v.logicalChain.length - 1]).toBe(
      'Wniosek: wskazano osobę — Kamil Grabowski — bez ustalenia w protokole, które by to wskazanie uzasadniało.'
    );
  });

  it('bez wskazania łańcuch obejmuje każdą przesłuchaną osobę', () => {
    const both = [...messages, said('S2', 'Byłam wtedy w biurze.')];
    const v = normalizeVerdictReasoning({ accusedId: null }, caseData(), { messages: both });
    expect(v.logicalChain).toContain('Ewa Nowicka: w protokole brak ustaleń obciążających i potwierdzających.');
    expect(v.logicalChain).toContain('Kamil Grabowski: w protokole brak ustaleń obciążających i potwierdzających.');
  });

  it('potwierdzenia między świadkami pochodzą z ustaleń silnika — z osobą, której wersję potwierdzono', () => {
    // Potwierdzenia nie bierzemy z listy modelu.
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', crossWitnessSupport: [{ fact: 'Ewa Nowicka była w budynku o 20:40.', confirmedBy: ['S2'] }] },
      caseData(),
      {
        messages,
        findings: findings({
          witnessSupport: [
            { suspectId: 'S1', confirmedBy: 'S2', claimId: 't:m1#0', supportingId: 't:m2#0', label: 'pobyt w biurze' },
          ],
        }),
      }
    );
    expect(v.crossWitnessSupport).toEqual([
      { fact: 'Kamil Grabowski — pobyt w biurze', confirmedBy: ['S2'], about: 'S1' },
    ]);
  });

  it('kłamstwo „obalone" dowodem, który go nie dotyczy, nie trafia do raportu', () => {
    // Relacje dowodów zgłoszone przez model nie są źródłem kłamstw.
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          {
            suspectId: 'S2',
            statement: 'Nasze okna wychodzą w tę samą stronę.',
            evidenceContradicting: 'Zapis portiera.',
            evidenceId: 'ev-portier',
            relevance: 'charge',
          },
        ],
      },
      caseData(),
      { messages }
    );
    expect(v.detectedLies).toEqual([]);
  });

  it('kłamstwo przypisane osobie, która tego nie powiedziała, wypada', () => {
    const talk = [said('S1', 'Byłem w domu przez cały wieczór.')];
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          {
            suspectId: 'S1',
            statement: 'Nigdy nie dotykałem tej statuetki.',
            evidenceContradicting: 'Odcisk na statuetce.',
            evidenceId: 'ev-odcisk',
            relevance: 'charge',
          },
        ],
      },
      caseData(),
      { messages: talk }
    );
    expect(v.detectedLies).toEqual([]);
  });

  it('kłamstwo silnika zostaje z cytatem faktu, choć model go nie wypisał', () => {
    const talk = [said('S1', 'Nigdy nie dotykałem tej statuetki.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages: talk,
      findings: findings({
        lies: [
          engineLie({
            statement: 'Nigdy nie dotykałem tej statuetki',
            evidenceId: 'ev-odcisk',
            basis: 'Odcisk palca.',
            relevance: 'charge',
          }),
        ],
      }),
    });
    expect(v.detectedLies).toEqual([
      expect.objectContaining({
        statement: 'Nigdy nie dotykałem tej statuetki',
        evidenceId: 'ev-odcisk',
        source: 'engine',
      }),
    ]);
  });

  it('przy własnych słowach motyw jest zdaniem silnika — proza modelu nie miesza się z cytatem', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: 'Spór o przyszłość budynku' }, caseData(), {
      messages,
      motives: [{ suspectId: 'S1', quote: 'chodziło o udziały w firmie', kind: 'conflict' }],
    });
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „chodziło o udziały w firmie".');
  });

  it('kłamstwo wyprowadzone przez silnik jest oznaczone jako ustalenie, a nie ocena analizy', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [{ suspectId: 'S2', quote: '', earlierClaim: 'Nie było mnie w biurze', evidenceId: 'ev-portier' }],
    });
    expect(v.detectedLies[0].source).toBe('engine');
  });

  it('motyw bez źródła w protokole nie wchodzi do raportu; wniosek — tylko przy ustalonym konflikcie z ofiarą; cytat osoby — jej słowami', () => {
    const invented = normalizeVerdictReasoning(
      { accusedId: 'S1', motive: 'Trudności finansowe firmy i narastające napięcie.' },
      caseData(),
      { messages }
    );
    expect(invented.motive).toBeNull();
    const conflict: Fact = {
      id: 't:m9#0',
      origin: { kind: 'testimony', messageId: 'm9', speakerId: 'S2', seq: 9 },
      subject: 'S1',
      predicate: 'relation',
      object: 'victim',
      relationKind: 'conflict',
      polarity: 'affirmed',
      quote: 'kłócili się o pieniądze od miesięcy',
    };
    const inferred = normalizeVerdictReasoning(
      { accusedId: 'S1', motive: 'Konflikt finansowy z ofiarą.' },
      caseData(),
      { messages, claims: [conflict] }
    );
    expect(inferred.motiveSource).toBe('inferred');
    expect(inferred.motive).toContain('Podstawa w protokole (Ewa Nowicka): „kłócili się o pieniądze od miesięcy"');
    const own = normalizeVerdictReasoning({ accusedId: 'S1', motive: 'Spór o udziały w firmie.' }, caseData(), {
      messages,
      motives: [{ suspectId: 'S1', quote: 'wyśmiał mnie, kiedy mówiłem o udziałach w firmie' }],
    });
    expect(own.motiveSource).toBe('own_words');
  });

  it('uzasadnienie nie opisze dowodu, którego w sprawie nie ma — proza ze zdaniem bez pokrycia wypada w całości', () => {
    // Proza z wymyślonym dowodem odpada w całości; podstawa z ustaleń zostaje.
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        justification:
          'Odcisk palca na statuetce obciąża podejrzanego. Rejestr logowań serwera pokazuje zdalne skasowanie kopii nagrań.',
      },
      caseData(),
      { messages }
    );
    expect(v.justification).not.toContain('Rejestr logowań');
    expect(v.justification).not.toContain('Ocena prokuratora');
    expect(v.justification.startsWith('Podstawa wskazania')).toBe(true);
  });

  it('proza bez zdań spoza materiału wchodzi w całości — nie zaczyna się od urwanego „Ponadto"', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        justification: 'Odcisk palca na statuetce obciąża podejrzanego. Ponadto odcisk palca był na statuetce.',
      },
      caseData(),
      {
        messages,
        findings: findings({
          lies: [engineLie({ statement: 'Nie dotykałem statuetki', evidenceId: 'ev-odcisk', relevance: 'charge' })],
        }),
      }
    );
    expect(v.justification).toContain('Ocena prokuratora: Odcisk palca na statuetce obciąża podejrzanego. Ponadto');
  });

  it('kwalifikacja bez opisu od modelu dostaje opis z ustaleń, a nie pustkę pod etykietą przepisu', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo' }, caseData(), {
      messages,
      findings: findings({
        lies: [engineLie({ statement: 'Nie dotykałem statuetki', evidenceId: 'ev-odcisk', relevance: 'charge' })],
      }),
    });
    expect(v.chargeRationale).toContain('Model nie opisał, dlaczego przyjęto tę kwalifikację');
    expect(v.chargeRationale).toContain('Nie dotykałem statuetki');
  });

  it('uzasadnienie nie poda godziny, której w sprawie nikt nie wymienił', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', justification: 'Podejrzany uderzył ofiarę statuetką o 23:47.' },
      caseData(),
      { messages }
    );
    expect(v.justification).not.toContain('23:47');
  });

  it('język oceny prawnej zostaje — bramka dotyczy faktów, nie prozy prawniczej', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §4 KK',
        chargeRationale: 'Kwalifikacja uwzględnia nagłe wzburzenie usprawiedliwione okolicznościami.',
      },
      caseData(),
      { messages }
    );
    expect(v.chargeRationale).toContain('nagłe wzburzenie');
  });

  it('opis osoby składa silnik z jej materiału — liczby z tej samej listy co liczniki', () => {
    // Proza z inną liczbą kłamstw niż licznik.
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        perSuspect: [
          { suspectId: 'S1', standing: 'accused', summary: 'Wykazano trzy kłamstwa.' },
          { suspectId: 'S2', standing: 'cleared', summary: 'Alibi potwierdzone.' },
        ],
      },
      caseData(),
      {
        messages,
        findings: findings({
          lies: [engineLie({ relevance: 'charge' })],
          confirmations: [
            {
              suspectId: 'S2',
              evidenceId: 'ev-portier',
              claimId: 't:x#0',
              evidenceFactId: 'ev:ev-portier#0',
              alibi: true,
            },
          ],
        }),
      }
    );
    expect(v.perSuspect).toEqual([
      { suspectId: 'S1', standing: 'accused', summary: 'Wskazanie — kłamstwa dotyczące czynu: 1.' },
      { suspectId: 'S2', standing: 'cleared', summary: 'Wersję potwierdza alibi — dowód „Zapis portiera".' },
    ]);
  });

  it('własne słowa nie są niezależnym potwierdzeniem własnego alibi', () => {
    const own = [said('S2', 'Byłam w biurze do 20:40, nie wychodziłam nigdzie.')];
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', crossWitnessSupport: [{ fact: 'Pobyt w biurze do 20:40.', confirmedBy: ['S2'] }] },
      caseData(),
      { messages: own }
    );
    expect(v.crossWitnessSupport).toHaveLength(0);
  });

  it('wykryta wątpliwość co do kwalifikacji oznacza werdykt jako wymagający przeglądu', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' },
      caseData(),
      {
        messages,
        circumstances: suddenEmotion,
      }
    );
    expect(v.chargeReview).toContain('148 §4');
    const quiet = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §4 KK — zabójstwo w afekcie', chargeRationale: 'Nagłe wzburzenie.' },
      caseData(),
      { messages, circumstances: suddenEmotion }
    );
    expect(quiet.chargeReview).toBeUndefined();
  });

  it('cytat przyznania trafia do raportu bez didaskaliów z transkryptu', () => {
    const talk = [said('S1', 'Uderzyłem go statuetką (głos się łamie), nie chciałem tego.')];
    const v = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką (głos się łamie)' }],
    });
    expect(v.admissions?.[0].statement).toBe('Uderzyłem go statuetką');
  });

  it('cytat przyznania NIE jest zlepkiem zdań — cytat bez dosłownego pokrycia w protokole odpada', () => {
    // Cytat sklejony z kilku momentów nie przechodzi.
    const talk = [said('S1', 'Wszedłem do biura po 21:00. Potem uderzyłem go statuetką.')];
    const spliced = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S1', quote: 'Wszedłem do biura uderzyłem go statuetką', scope: 'act' }],
    });
    expect(spliced.admissions).toEqual([]);
    const exact = normalizeVerdictReasoning({ accusedId: 'S1' }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S1', quote: 'uderzyłem go statuetką', scope: 'act' }],
    });
    expect(exact.admissions?.[0].statement).toBe('uderzyłem go statuetką');
  });

  it('twierdzenie kłamstwa wraca w brzmieniu protokołu, nie w parafrazie modelu', () => {
    // Waga wpisu stała między przebiegami.
    const talk = [said('S2', 'Nie było mnie wtedy w biurze, portier mnie nie widział przy wejściu.')];
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        detectedLies: [
          {
            suspectId: 'S2',
            statement: 'nie było jej w biurze przy wejściu tamtego wieczoru',
            evidenceContradicting: 'Zapis portiera',
            evidenceId: 'ev-portier',
          },
        ],
      },
      caseData(),
      { messages: talk }
    );
    // Treść wpisu z protokołu, zawężona do członu, którego dotyczy dowód.
    const statement = v.detectedLies[0]?.statement ?? '';
    expect(statement).not.toContain('twierdzi');
    expect(talk[0].text).toContain(statement.replace(/\.$/, ''));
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
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
    });
    expect(v.accusedId).toBe('S1');
    expect(v.accusedName).toBe('Kamil Grabowski');
    expect(v.decisionSource).toBe('admission_rule');
    expect(v.analysisFailed).toBeUndefined();
    expect(v.justification).toContain('Kamil Grabowski przyznał się do czynu: „Uderzyłem go statuetką"');
    expect(v.charge).toContain('do ustalenia');
    expect(v.chargeRationale).not.toBe('');
  });

  it('reguła przyznania działa także po awarii modelu (pusty werdykt techniczny)', () => {
    const v = normalizeVerdictReasoning({ accusedId: null, charge: 'Brak rozstrzygnięcia' }, caseData(), {
      parseFailed: true,
      messages,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
    });
    expect(v.accusedId).toBe('S1');
    expect(v.justification).toContain('Pełna analiza modelu była niedostępna');
    // Wskazanie z reguły po awarii nadal oznacza awarię analizy.
    expect(v.decisionSource).toBe('admission_rule');
    expect(v.analysisFailed).toBe(true);
  });

  it('przepis podany przez model zostaje przy wskazaniu z reguły', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: null, charge: 'Art. 148 §4 KK — zabójstwo w afekcie' },
      caseData(),
      {
        messages,
        admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
      }
    );
    expect(v.charge).toBe('Art. 148 §4 KK — zabójstwo w afekcie');
  });

  it('wskazania modelu reguła nie nadpisuje, a przyznania kilku osób niczego nie rozstrzygają', () => {
    const both = [said('S1', 'Uderzyłem go statuetką.'), said('S2', 'To ja go zabiłam.')];
    const byModel = normalizeVerdictReasoning({ accusedId: 'S2' }, caseData(), {
      messages: both,
      admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }],
    });
    expect(byModel.accusedId).toBe('S2');
    expect(byModel.decisionSource).toBe('model');
    expect(byModel.analysisFailed).toBeUndefined();

    const conflicting = normalizeVerdictReasoning({ accusedId: null, justification: 'Brak podstaw.' }, caseData(), {
      messages: both,
      admissions: [
        { suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' },
        { suspectId: 'S2', quote: 'To ja go zabiłam', scope: 'act' },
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
      {
        accusedId: 'S1',
        perSuspect: [{ suspectId: 'S2', standing: 'accused albo cleared albo unresolved', summary: 'x' }],
      },
      caseData()
    );
    expect(v.perSuspect).toEqual([]);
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
      { messages, circumstances: suddenEmotion }
    );
    expect(v.legalBasis.some((b) => /art\.?\s*9\s*§\s*1/i.test(b))).toBe(false);
    expect(v.legalBasis.some((b) => /148\s*§\s*4/.test(b))).toBe(true);
  });

  it('twierdzenie obalone dowodem bez przyznania trafia do kłamstw z opisem dowodu', () => {
    const v = normalizeVerdictReasoning({ accusedId: 'S1', detectedLies: [] }, caseData(), {
      messages,
      retractions: [
        { suspectId: 'S2', quote: '', earlierClaim: 'Nie kontaktowałam się z nim wcale', evidenceId: 'ev-portier' },
      ],
    });
    expect(v.detectedLies[0].evidenceContradicting).toContain('przeczy temu twierdzeniu');
    expect(v.detectedLies[0].relevance).toBe('side');
  });

  it('zakres przyznania niesie fakt odpowiedzi — przyznanie elementu nie uruchamia reguły wskazania', () => {
    const talk = [said('S1', 'Zrobiłem to, żeby wyglądało to na włamanie.')];
    const v = normalizeVerdictReasoning({ accusedId: null }, caseData(), {
      messages: talk,
      admissions: [{ suspectId: 'S1', quote: 'Zrobiłem to, żeby wyglądało to na włamanie', scope: 'element' }],
    });
    expect(v.admissions?.[0].scope).toBe('element');
    expect(v.accusedId).toBeNull();
  });

  it('uzasadnienie kwalifikacji trafia do wyniku tylko przy wskazanym sprawcy', () => {
    const accused = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §4 KK — zabójstwo pod wpływem silnego wzburzenia',
        chargeRationale: 'Sprawca opisał nagłą utratę kontroli.',
      },
      caseData()
    );
    expect(accused.chargeRationale).toBe('Sprawca opisał nagłą utratę kontroli.');
    const none = normalizeVerdictReasoning({ accusedId: null, chargeRationale: 'coś' }, caseData());
    expect(none.chargeRationale).toBe('');
  });
});

describe('podstawa wskazania — z ustaleń silnika, nie z prozy modelu', () => {
  const messages: Message[] = [
    {
      id: 'a1',
      sender: 'suspect',
      text: 'Odcisk palca na statuetce? Nie dotykałem statuetki.',
      timestamp: new Date(0),
      suspectId: 'S1',
    },
  ];
  it('uzasadnienie zaczyna się od materiału obciążającego wskazaną osobę, z cytatami', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', justification: 'Odcisk palca na statuetce obciąża podejrzanego.' },
      caseData(),
      {
        messages,
        findings: findings({
          lies: [engineLie({ statement: 'Nie dotykałem statuetki', evidenceId: 'ev-odcisk', relevance: 'charge' })],
        }),
      }
    );
    expect(v.justification.startsWith('Podstawa wskazania (ustalenia z protokołu):')).toBe(true);
    expect(v.justification).toContain(
      'Twierdzeniu „Nie dotykałem statuetki” przeczy dowód „Odcisk na statuetce" (dotyczy czynu).'
    );
    expect(v.justification).toContain('Ocena prokuratora: Odcisk palca na statuetce obciąża podejrzanego.');
  });

  it('wskazanie bez materiału obciążającego mówi to wprost', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S2', justification: 'Całokształt materiału wskazuje na tę osobę.' },
      caseData(),
      { messages }
    );
    expect(v.justification).toContain('nie ustalono materiału obciążającego tę osobę');
    expect(v.justificationBasis).toEqual([expect.stringContaining('nie ustalono materiału obciążającego tę osobę')]);
    expect(v.justificationAssessment).toBe('Całokształt materiału wskazuje na tę osobę.');
    const s2 = v.perSuspect.find((p) => p.suspectId === 'S2');
    if (s2) expect(s2.summary).toContain('bez ustalonego materiału obciążającego');
  });
});

describe('podstawa wskazania, łańcuch i opis osoby mówią to samo', () => {
  const messages: Message[] = [
    { id: 'a1', sender: 'suspect', text: 'Nie będę zaprzeczał.', timestamp: new Date(0), suspectId: 'S1' },
  ];

  it('jawne „wcześniej nie mówiłem prawdy" jest w podstawie, w łańcuchu i w opisie — nie „brak ustaleń"', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', perSuspect: [{ suspectId: 'S1', standing: 'accused', summary: 'x' }] },
      caseData(),
      { messages, retractions: [{ suspectId: 'S1', quote: 'Nie będę zaprzeczał' }] }
    );
    expect(v.justification).toContain(
      'Kamil Grabowski sam przyznał, że wcześniej nie mówił prawdy: „Nie będę zaprzeczał"'
    );
    expect(v.logicalChain).toContain(
      'Kamil Grabowski sam przyznał, że wcześniej nie mówił prawdy: „Nie będę zaprzeczał".'
    );
    expect(v.logicalChain[v.logicalChain.length - 1]).toBe(
      'Wniosek: ustalenia powyżej wskazują osobę — Kamil Grabowski.'
    );
    expect(v.perSuspect[0].summary).not.toContain('bez ustalonego materiału');
  });
});

describe('okoliczności czynu od modelu werdyktu — tylko cytat przy przyznaniu do ataku', () => {
  const text =
    'Podniosłem głos, on też. Chwyciłem klucz francuski i uderzyłem go. Potem w panice napisałem do lombardu.';
  const messages: Message[] = [{ id: 'a1', sender: 'suspect', text, timestamp: new Date(0), suspectId: 'S1' }];
  const admissions = [{ suspectId: 'S1', quote: 'Chwyciłem klucz francuski i uderzyłem go', scope: 'act' as const }];

  it('opis stanu przy samym ataku daje uwagę o łagodniejszej kwalifikacji — z tym cytatem', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        actCircumstance: { kind: 'sudden_emotion', quote: 'Podniosłem głos, on też' },
      },
      caseData(),
      { messages, admissions }
    );
    expect(v.chargeReview).toContain('Podniosłem głos, on też');
  });

  it('cytat o czynności PO zdarzeniu (daleko od przyznania) nie przechodzi', () => {
    const longer = [
      {
        ...messages[0],
        text: `${text} Wybiłem szybę. Zabrałem sejf. Wyszedłem tylnym wyjściem. W tamtym momencie, w panice, napisałem do niego.`,
      },
    ];
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        actCircumstance: { kind: 'sudden_emotion', quote: 'w panice, napisałem do niego' },
      },
      caseData(),
      { messages: longer, admissions }
    );
    expect(v.chargeReview).toBeUndefined();
  });
});

describe('kwalifikacja bez zamiaru', () => {
  it('opis braku zamiaru bez śladu planowania wyklucza art. 148 — przyjęty art. 155 z cytatem i do przeglądu', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        chargeRationale: 'Zamiar.',
        legalBasis: ['Art. 148 §1 KK — Zabójstwo', 'Art. 9 §1 KK — Wina umyślna'],
      },
      caseData(),
      { messages: [], circumstances: noIntent }
    );
    expect(v.charge).toBe('Art. 155 KK — Nieumyślne spowodowanie śmierci');
    expect(v.chargeRationale).toContain('Nie chciałem go zabić');
    expect(v.chargeRationale).toContain('156 §3');
    expect(v.chargeReview).toContain('148 §1');
    expect(v.legalBasis.some((b) => /148\s*§/.test(b))).toBe(false);
    expect(v.legalBasis.some((b) => /art\.?\s*9\s*§\s*1/i.test(b))).toBe(false);
  });

  it('gdy materiał zawiera plan albo model przyjął już łagodniejszy przepis — kwalifikacja zostaje', () => {
    const planned = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Zamiar.' },
      caseData(),
      {
        messages: [],
        circumstances: [
          ...noIntent,
          { suspectId: 'S1', quote: 'Przygotowałem się wcześniej', kind: 'planned' as const },
        ],
      }
    );
    expect(planned.charge).toBe('Art. 148 §1 KK — Zabójstwo');
    const lenient = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 156 §3 KK — Ciężki uszczerbek ze skutkiem śmiertelnym',
        chargeRationale: 'Bez zamiaru zabicia.',
      },
      caseData(),
      {
        messages: [],
        circumstances: noIntent,
      }
    );
    expect(lenient.charge).toBe('Art. 156 §3 KK — Ciężki uszczerbek ze skutkiem śmiertelnym');
  });
});

describe('stanowiska po przyznaniu do czynu', () => {
  it('gdy wskazana osoba przyznała się do czynu, pozostali bez materiału o czyn mają „brak podstaw", nie „niejednoznaczny"', () => {
    const msgs = [
      { id: 'a1', sender: 'suspect', text: 'Uderzyłem go statuetką.', timestamp: new Date(0), suspectId: 'S1' },
    ] as unknown as Message[];
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        perSuspect: [
          { suspectId: 'S1', standing: 'accused', summary: '' },
          { suspectId: 'S2', standing: 'unresolved', summary: '' },
        ],
      },
      caseData(),
      { messages: msgs, admissions: [{ suspectId: 'S1', quote: 'Uderzyłem go statuetką', scope: 'act' }] }
    );
    expect(v.perSuspect.find((p) => p.suspectId === 'S2')?.standing).toBe('cleared');
  });
});

describe('kwalifikacja — brak zamiaru obok nagłych emocji', () => {
  it('gdy osoba opisała i emocje, i brak zamiaru (bez planu), przyjęty jest art. 155 KK, nie uwaga do 148 §1', () => {
    const msgs = [
      {
        id: 'a1',
        sender: 'suspect',
        text: 'Pchnąłem go. Nie chciałem go zabić, byłem wściekły.',
        timestamp: new Date(0),
        suspectId: 'S1',
      },
    ] as unknown as Message[];
    const v = normalizeVerdictReasoning({ accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo' }, caseData(), {
      messages: msgs,
      admissions: [{ suspectId: 'S1', quote: 'Pchnąłem go', scope: 'act' }],
      circumstances: [
        { suspectId: 'S1', quote: 'byłem wściekły', kind: 'sudden_emotion' },
        { suspectId: 'S1', quote: 'Nie chciałem go zabić', kind: 'no_intent' },
      ],
    });
    expect(v.charge).toMatch(/155/);
    expect(v.chargeRationale).toContain('Nie chciałem go zabić');
  });
});

describe('kontrola zamiaru przy werdykcie — siatka bezpieczeństwa', () => {
  const answer = {
    id: 'a7',
    sender: 'suspect',
    suspectId: 'S1',
    text: 'Pchnąłem go mocno. Chciałem go tylko odsunąć, nie chciałem jego śmierci.',
    timestamp: new Date(0),
  } as unknown as Message;
  const blow: Fact = {
    id: 't:a7#0',
    origin: { kind: 'testimony', messageId: 'a7', speakerId: 'S1', seq: 7 },
    subject: 'S1',
    predicate: 'violence',
    object: 'victim',
    polarity: 'affirmed',
    quote: 'Pchnąłem go mocno',
  };

  it('przyznanie do ataku bez okoliczności „brak zamiaru" — fragment z odpowiedzi z przyznaniem, dosłownie', async () => {
    const scopes: string[] = [];
    const extras = await withIntentCheck([answer], caseData(), {
      admissions: [{ suspectId: 'S1', quote: 'Pchnąłem go mocno', scope: 'act' }],
      claims: [blow],
      intentReader: async (input) => {
        scopes.push(input.scope);
        return { admits: null, noIntent: 'nie chciałem jego śmierci' };
      },
    });
    expect(scopes).toEqual(['intent']);
    expect(extras.circumstances).toEqual([{ suspectId: 'S1', kind: 'no_intent', quote: 'nie chciałem jego śmierci' }]);
  });

  it('bez przyznania do ataku, przy istniejącym braku zamiaru albo fragmencie spoza odpowiedzi — nic się nie zmienia', async () => {
    const reader = async () => ({ admits: null, noIntent: 'tego nie powiedział' });
    const none = await withIntentCheck([answer], caseData(), { admissions: [], claims: [blow], intentReader: reader });
    expect(none.circumstances).toBeUndefined();
    const invented = await withIntentCheck([answer], caseData(), {
      admissions: [{ suspectId: 'S1', quote: 'Pchnąłem go mocno', scope: 'act' }],
      claims: [blow],
      intentReader: reader,
    });
    expect(invented.circumstances).toBeUndefined();
  });

  it('ta sama wypowiedź raz jako emocje, raz jako brak zamiaru — liczy się raz, jako brak zamiaru (art. 155 KK)', () => {
    const v = normalizeVerdictReasoning(
      {
        accusedId: 'S1',
        charge: 'Art. 148 §1 KK — Zabójstwo',
        actCircumstance: { kind: 'sudden_emotion', quote: 'Chciałem go tylko odsunąć' },
      },
      caseData(),
      {
        messages: [answer],
        admissions: [{ suspectId: 'S1', quote: 'Pchnąłem go mocno', scope: 'act' }],
        claims: [blow],
        circumstances: [{ suspectId: 'S1', quote: 'Chciałem go tylko odsunąć', kind: 'no_intent' }],
      }
    );
    expect(v.charge).toMatch(/155/);
  });
});

describe('motyw — spór mówiącego, nie opowieść o cudzym sporze', () => {
  const said = (text: string, id: string): Message =>
    ({ id, sender: 'suspect', text, timestamp: new Date(0), suspectId: 'S1' }) as Message;
  const fact = (messageId: string, f: Partial<Fact>): Fact =>
    ({
      id: `t:${messageId}#0`,
      origin: { kind: 'testimony', messageId, speakerId: 'S1', seq: 2 },
      polarity: 'affirmed',
      quote: 'cytat',
      ...f,
    }) as Fact;

  it('spór ofiary z kimś innym, opowiedziany przez oskarżonego, nie jest jego motywem', () => {
    const story = said(
      'Słyszałem ich przez ścianę. Ojciec chciał sprzedać firmę i zabrać udziały Ewy. Ewa krzyczała, że jej na to nie pozwoli.',
      'm-story'
    );
    const heard = fact('m-story', {
      subject: 'S2',
      predicate: 'contact',
      object: 'victim',
      channel: 'talk',
      quote: 'Ewa krzyczała',
    });
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [story],
      claims: [heard],
      motives: [{ suspectId: 'S1', quote: 'Ojciec chciał sprzedać firmę i zabrać udziały Ewy', kind: 'conflict' }],
    });
    expect(v.motive).toBeNull();
  });

  it('spór opowiedziany w 1. osobie zostaje motywem', () => {
    const own = said('Od miesięcy kłóciliśmy się o udziały w firmie. Ewa o niczym nie wiedziała.', 'm-own');
    const other = fact('m-own', {
      subject: 'S2',
      predicate: 'knowledge',
      object: 'other:udziały',
      quote: 'Ewa o niczym nie wiedziała',
    });
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [own],
      claims: [other],
      motives: [{ suspectId: 'S1', quote: 'Od miesięcy kłóciliśmy się o udziały w firmie', kind: 'conflict' }],
    });
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „Od miesięcy kłóciliśmy się o udziały w firmie".');
  });
});

describe('motyw osoby, która przyznała się do czynu', () => {
  let n = 0;
  const said = (suspectId: 'S1' | 'S2', text: string): Message =>
    ({ id: `mot${++n}`, sender: 'suspect', text, timestamp: new Date(0), suspectId }) as Message;
  it('powód z porzuconej wersji (dlaczego zatarła ślad) nie jest motywem; motywem jest powód z przyznania', () => {
    const base = caseData();
    const early = said('S1', 'Spaliłem list. Obawiałem się, że ktoś go znajdzie.');
    const confession = said('S1', 'To ja go uderzyłem. Zrobiłem to, bo chciał mnie zwolnić.');
    const erased: Fact = {
      id: 't:early#0',
      origin: { kind: 'testimony', messageId: early.id, speakerId: 'S1', seq: 2 },
      subject: 'S1',
      predicate: 'action',
      actionType: 'conceal',
      object: 'other:list',
      crimeLink: 'element',
      polarity: 'affirmed',
      quote: 'Spaliłem list',
    };
    const blow: Fact = {
      id: 't:conf#0',
      origin: { kind: 'testimony', messageId: confession.id, speakerId: 'S1', seq: 3 },
      subject: 'S1',
      predicate: 'violence',
      object: 'victim',
      polarity: 'affirmed',
      quote: 'To ja go uderzyłem',
    };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, base, {
      messages: [early, confession],
      claims: [erased, blow],
      motives: [
        { suspectId: 'S1', quote: 'Obawiałem się, że ktoś go znajdzie', kind: 'reason' },
        { suspectId: 'S1', quote: 'Zrobiłem to, bo chciał mnie zwolnić', kind: 'reason' },
      ],
    });
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „Zrobiłem to, bo chciał mnie zwolnić".');
  });
});

describe('kwalifikacja z zamiarem cytuje przygotowanie czynu', () => {
  it('opis przygotowania od samej wskazanej osoby trafia do uzasadnienia kwalifikacji', () => {
    const v = normalizeVerdictReasoning(
      { accusedId: 'S1', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: 'Przyznał się do zabójstwa.' },
      caseData(),
      {
        messages: [],
        circumstances: [{ suspectId: 'S1', quote: 'Przygotowałem to dzień wcześniej, kupiłem łom', kind: 'planned' }],
      }
    );
    expect(v.chargeRationale).toContain('przygotowanie czynu: „Przygotowałem to dzień wcześniej, kupiłem łom"');
  });
});

describe('motyw z przyznania wypiera powody sprzed niego', () => {
  let n = 100;
  const said = (text: string): Message =>
    ({ id: `mz${++n}`, sender: 'suspect', text, timestamp: new Date(0), suspectId: 'S1' }) as Message;
  it('gdy w przyznaniu osoba podała powód, wcześniejsza wymówka nie stoi obok niego', () => {
    const early = said('Wyszedłem na spacer. Było mi głupio, że go zostawiłem bez pomocy.');
    const confession = said('To ja go uderzyłem. Zrobiłem to, bo chciał mnie zwolnić.');
    const blow: Fact = {
      id: 't:mz#0',
      origin: { kind: 'testimony', messageId: confession.id, speakerId: 'S1', seq: 3 },
      subject: 'S1',
      predicate: 'violence',
      object: 'victim',
      polarity: 'affirmed',
      quote: 'To ja go uderzyłem',
    };
    const v = normalizeVerdictReasoning({ accusedId: 'S1', motive: null }, caseData(), {
      messages: [early, confession],
      claims: [blow],
      motives: [
        { suspectId: 'S1', quote: 'Było mi głupio, że go zostawiłem bez pomocy', kind: 'conflict' },
        { suspectId: 'S1', quote: 'Zrobiłem to, bo chciał mnie zwolnić', kind: 'reason' },
      ],
    });
    expect(v.motive).toBe('Kamil Grabowski sam wskazał powód: „Zrobiłem to, bo chciał mnie zwolnić".');
  });
});
