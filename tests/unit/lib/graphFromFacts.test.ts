/** Graf z faktów i ustaleń: kolory i krawędzie z ustaleń silnika. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message, TestimonyNode } from '../../../src/types';
import { REGISTRY, at, between, claim, evid, testCase } from '../../fixtures/factFixtures';
import { relationContext } from '../../../src/lib/factRelations';
import { deriveFindings, EMPTY_FINDINGS, type Findings } from '../../../src/lib/findings';
import { DENIED_MARK, graphFromFacts, withDistinctLabels } from '../../../src/lib/graphFromFacts';
import { nodeRole } from '../../../src/lib/nodeRole';
import type { Fact } from '../../../src/lib/facts';

function caseWith(evidence: Array<{ id: string; label: string }>): CaseData {
  return {
    ...testCase(),
    keyEvidence: evidence.map((e) => ({ ...e, type: 'evidence', description: '', suspectIds: [] })),
  } as CaseData;
}

const answer = (suspectId: string, id: string): Message => ({
  id,
  sender: 'suspect',
  text: 'x',
  timestamp: new Date(0),
  suspectId,
});
const presented = (suspectId: string, evidenceId: string): Message => ({
  id: `q-${evidenceId}`,
  sender: 'prosecutor',
  text: 'q',
  timestamp: new Date(0),
  suspectId,
  citedEvidenceId: evidenceId,
});

function build(claims: Fact[], evidenceFacts: Fact[], caseData: CaseData, messages: Message[], findings?: Findings) {
  const f = findings ?? deriveFindings({ claims, evidenceFacts, ctx: relationContext(caseData, REGISTRY), caseData });
  return { findings: f, ...graphFromFacts({ caseData, claims, findings: f, registry: REGISTRY, messages }) };
}

describe('graphFromFacts — węzły z faktów', () => {
  it('bez odpowiedzi graf jest pusty', () => {
    expect(
      graphFromFacts({ caseData: testCase(), claims: [], findings: EMPTY_FINDINGS, registry: REGISTRY, messages: [] })
    ).toEqual({
      nodes: [],
      links: [],
    });
  });

  it('ten sam fakt od dwóch osób to JEDEN węzeł z dwoma źródłami; inne miejsce to inny węzeł', () => {
    const caseData = testCase();
    const own = claim(
      'S2',
      { place: 'restauracja', time: between('20:00', '23:00'), label: 'Kolacja w restauracji' },
      1,
      'a1'
    );
    const other = claim('S1', { subject: 'S2', place: 'restauracja', time: at('21:00') }, 2, 'a2');
    const home = claim('S1', { place: 'dom:S1', time: at('22:00') }, 3, 'a3');
    const { nodes } = build([own, other, home], [], caseData, [answer('S2', 'a1'), answer('S1', 'a2')]);
    const facts = nodes.filter((n) => n.id.startsWith('fact:'));
    expect(facts).toHaveLength(2);
    const stay = facts.find((n) => n.factIds?.includes(own.id))!;
    expect(stay.factIds).toEqual([own.id, other.id]);
    expect(stay.saidBy).toEqual(['S2', 'S1']);
    // Położenie: podpis z pól faktu.
    expect(stay.label).toBe('Pobyt — restauracja');
  });

  it('zaprzeczenie ma znacznik i podpis z pól faktu — bez podwójnego przeczenia z podpisu modelu', () => {
    // Zaprzeczenie: przeczenie niesie tylko znacznik ✗.
    const caseData = testCase();
    const denied = claim(
      'S1',
      { predicate: 'contact', object: 'victim', polarity: 'denied', label: 'Brak kontaktu z ofiarą' },
      1,
      'a1'
    );
    const { nodes } = build([denied], [], caseData, [answer('S1', 'a1')]);
    expect(nodes.find((n) => n.id.startsWith('fact:'))!.label).toBe(`${DENIED_MARK}Kontakt — Jan Ofiara`);
  });

  it('podpis przepisany z odpowiedzi (długi dosłowny fragment) zastępuje podpis z pól faktu', () => {
    const caseData = testCase();
    const f = claim(
      'S1',
      {
        place: 'kawiarnia',
        quote: 'siedziałem sobie w tej kawiarni do późna',
        label: 'siedziałem sobie w tej kawiarni',
      },
      1,
      'a1'
    );
    const { nodes } = build([f], [], caseData, [answer('S1', 'a1')]);
    expect(nodes.find((n) => n.id.startsWith('fact:'))!.label).toBe('Pobyt — kawiarnia');
  });
});

describe('graphFromFacts — kolory z ustaleń', () => {
  it('kłamstwo wobec dowodu: fakt i dowód czerwone, krawędź „contradicts"', () => {
    const caseData = caseWith([{ id: 'ev-kamera', label: 'Nagranie z kamery' }]);
    const home = claim('S1', { place: 'dom:S1', time: between('20:30') }, 1, 'a1');
    const cam = evid('ev-kamera', { place: 'galeria', time: at('21:35') });
    const { nodes, links } = build([home], [cam], caseData, [answer('S1', 'a1'), presented('S1', 'ev-kamera')]);
    const factNode = nodes.find((n) => n.factIds?.includes(home.id))!;
    const evNode = nodes.find((n) => n.id === 'ev-kamera')!;
    expect(nodeRole(factNode, caseData)).toBe('contradiction');
    expect(nodeRole(evNode, caseData)).toBe('contradiction');
    expect(evNode.refutesClaimOf).toEqual(['S1']);
    expect(links).toContainEqual({ source: factNode.id, target: 'ev-kamera', type: 'contradicts' });
  });

  it('alibi potwierdzone dowodem: fakt i dowód zielone, nic czerwonego', () => {
    const caseData = caseWith([{ id: 'ev-rachunek', label: 'Rachunek z restauracji' }]);
    const stay = claim('S2', { place: 'restauracja', time: between('20:00', '23:00') }, 1, 'a1');
    const bill = evid('ev-rachunek', { subject: 'S2', place: 'restauracja', time: at('21:40') });
    const { nodes, links } = build([stay], [bill], caseData, [answer('S2', 'a1'), presented('S2', 'ev-rachunek')]);
    const roles = nodes.filter((n) => n.id !== 'victim' && n.id !== 'S2').map((n) => nodeRole(n, caseData));
    expect(roles).toEqual(['supporting', 'supporting']);
    expect(nodes.find((n) => n.id === 'ev-rachunek')!.polarity).toBe('exculpatory');
    expect(links.some((l) => l.type === 'contradicts')).toBe(false);
  });

  it('dowód okazany bez rozstrzygnięcia ma własną rolę — nie jest ani czerwony, ani zielony', () => {
    const caseData = caseWith([{ id: 'ev-list', label: 'List' }]);
    const f = claim('S1', { place: 'kawiarnia', time: at('19:00') }, 1, 'a1');
    const { nodes, links } = build([f], [], caseData, [answer('S1', 'a1'), presented('S1', 'ev-list')]);
    expect(
      nodeRole(
        nodes.find((n) => n.id === 'ev-list')!,
        caseData
      )
    ).toBe('evidence');
    expect(links).toContainEqual({ source: 'S1', target: 'ev-list', type: 'relates' });
  });

  it('zmiana własnej wersji: wcześniejsza wersja czerwona, krawędź sprzeczności do późniejszej', () => {
    const caseData = testCase();
    const denied = claim('S1', { predicate: 'contact', object: 'victim', polarity: 'denied' }, 1, 'a1');
    const admitted = claim('S1', { predicate: 'contact', object: 'victim' }, 5, 'a5');
    const { nodes, links, findings } = build([denied, admitted], [], caseData, [
      answer('S1', 'a1'),
      answer('S1', 'a5'),
    ]);
    expect(findings.lies.map((l) => l.kind)).toEqual(['internal']);
    const deniedNode = nodes.find((n) => n.factIds?.includes(denied.id))!;
    const admittedNode = nodes.find((n) => n.factIds?.includes(admitted.id))!;
    expect(nodeRole(deniedNode, caseData)).toBe('contradiction');
    expect(links).toContainEqual({ source: deniedNode.id, target: admittedNode.id, type: 'contradicts' });
  });

  it('przyznanie (fakt z kategorią związku z przestępstwem) to gwiazda z zakresem i cytatem', () => {
    const caseData = testCase();
    const took = claim(
      'S3',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'laptop',
        crimeLink: 'element',
        quote: 'zabrałem laptopa',
        label: 'Zabranie laptopa',
      },
      1,
      'a1'
    );
    const { nodes } = build([took], [], caseData, [answer('S3', 'a1')]);
    const star = nodes.find((n) => n.admission)!;
    expect(nodeRole(star, caseData)).toBe('admission');
    expect(star).toMatchObject({ admissionScope: 'element', quote: 'zabrałem laptopa', label: 'Zabranie laptopa' });
  });

  it('samo słowo w odpowiedzi nie tworzy alibi — bez ustalenia fakt zostaje szary', () => {
    const caseData = testCase();
    const f = claim('S1', { place: 'dom:S1', time: between('20:00', '23:00'), label: 'Alibi — pobyt w domu' }, 1, 'a1');
    const { nodes } = build([f], [], caseData, [answer('S1', 'a1')]);
    expect(
      nodeRole(
        nodes.find((n) => n.factIds?.includes(f.id))!,
        caseData
      )
    ).toBe('parsed');
  });

  it('ten sam materiał w innej kolejności daje ten sam graf', () => {
    const caseData = caseWith([{ id: 'ev-kamera', label: 'Nagranie z kamery' }]);
    const a = claim('S1', { place: 'dom:S1', time: between('20:30') }, 1, 'a1');
    const b = claim('S2', { place: 'restauracja', time: between('20:00', '23:00') }, 2, 'a2');
    const cam = evid('ev-kamera', { place: 'galeria', time: at('21:35') });
    const msgs = [answer('S1', 'a1'), answer('S2', 'a2')];
    const one = build([a, b], [cam], caseData, msgs);
    const two = build([b, a], [cam], caseData, msgs);
    expect(two.nodes).toEqual(one.nodes);
    expect(two.links).toEqual(one.links);
  });
});

describe('graphFromFacts — waga węzłów z ustaleń', () => {
  it('przyznanie i kłamstwo o czyn — „high"; fakt bez ustalenia — „low"', () => {
    const caseData = caseWith([{ id: 'ev-kamera', label: 'Nagranie z kamery' }]);
    const home = claim('S1', { place: 'dom:S1', time: between('20:30', '02:00') }, 1, 'a1');
    const coffee = claim('S1', { predicate: 'contact', object: 'S3', time: at('19:00') }, 2, 'a2');
    const blow = claim('S1', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go' }, 3, 'a3');
    const cam = evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') });
    const { nodes } = build([home, coffee, blow], [cam], caseData, [answer('S1', 'a1'), presented('S1', 'ev-kamera')]);
    const byFact = (f: Fact) => nodes.find((n) => n.factIds?.includes(f.id))!;
    expect(byFact(home).weight).toBe('high');
    expect(byFact(blow).weight).toBe('high');
    expect(byFact(coffee).weight).toBe('low');
    expect(nodes.find((n) => n.id === 'ev-kamera')!.weight).toBe('high');
  });
});

describe('graphFromFacts — jeden pobyt pod kilkoma nazwami', () => {
  it('ta sama osoba, ten sam czas, miejsce opisane innymi słowami — jeden węzeł', () => {
    const caseData = testCase();
    const named = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 1, 'a1');
    const other = claim('S1', { place: 'other:lokal przy rzece', time: between('21:03', '22:55') }, 2, 'a2');
    const { nodes } = build([named, other], [], caseData, [answer('S1', 'a1'), answer('S1', 'a2')]);
    expect(nodes.filter((n) => n.id.startsWith('fact:'))).toHaveLength(1);
  });
});

describe('graphFromFacts — jeden węzeł na jedną rzecz', () => {
  it('pobyt bez miejsca w czasie znanego pobytu tej osoby dołącza do jego węzła', () => {
    const caseData = testCase();
    const named = claim('S1', { place: 'restauracja', time: between('21:03', '22:55') }, 1, 'a1');
    const unnamed = claim('S1', { time: between('21:00', '23:00') }, 2, 'a2');
    const { nodes } = build([named, unnamed], [], caseData, [answer('S1', 'a1'), answer('S1', 'a2')]);
    const facts = nodes.filter((n) => n.id.startsWith('fact:'));
    expect(facts).toHaveLength(1);
    expect(facts[0].factIds).toEqual([named.id, unnamed.id]);
  });

  it('ta sama czynność opisana dwa razy (ten sam podpis) to jeden węzeł, choćby przedmiot nazwano inaczej', () => {
    const caseData = testCase();
    const first = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:jego telefon',
        label: 'Zabranie telefonu',
        quote: 'zabrałam jego telefon',
      },
      1,
      'j1'
    );
    const second = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:telefon',
        label: 'Zabranie telefonu',
        quote: 'zabrałam z ławki telefon',
      },
      2,
      'j2'
    );
    const { nodes } = build([first, second], [], caseData, [answer('S2', 'j1'), answer('S2', 'j2')]);
    expect(nodes.filter((n) => n.id.startsWith('fact:'))).toHaveLength(1);
  });
});

describe('graphFromFacts — czytelność: jeden pobyt, jedna grupa czynności, bez odwołanej wersji', () => {
  it('przyjście do budynku, pobyt w jego sali i wyjście to jeden węzeł położenia', () => {
    const caseData = testCase();
    const came = claim('S2', { predicate: 'arrival', place: 'galeria', time: at('21:05') }, 1, 'a1');
    const hall = claim('S2', { place: 'sala', time: between('21:15', '22:20') }, 1, 'a1');
    const left = claim('S2', { predicate: 'departure', place: 'galeria', time: at('22:50') }, 2, 'a2');
    const { nodes } = build([came, hall, left], [], caseData, [answer('S2', 'a1'), answer('S2', 'a2')]);
    const places = nodes.filter((n) => n.id.startsWith('fact:'));
    expect(places).toHaveLength(1);
    expect(places[0].label).toBe('Pobyt — sala główna');
  });

  it('czynności jednego rodzaju na rzeczach związanych z czynem to jeden węzeł z listą przedmiotów', () => {
    const caseData = testCase();
    const letters = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:listy', crimeLink: 'element' },
      1,
      'a1'
    );
    const photos = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:zdjęcia', crimeLink: 'element' },
      2,
      'a2'
    );
    const { nodes } = build([letters, photos], [], caseData, [answer('S1', 'a1'), answer('S1', 'a2')]);
    const acts = nodes.filter((n) => n.id.startsWith('fact:'));
    expect(acts).toHaveLength(1);
    expect(acts[0].label).toBe('Zacieranie śladów — listy, zdjęcia');
  });

  it('wersja porzucona po przyznaniu nie ma węzła', () => {
    const caseData = testCase();
    const story = claim('S1', { subject: 'S2', predicate: 'violence', object: 'S1' }, 1, 'a1');
    const { nodes } = build([story], [], caseData, [answer('S1', 'a1')], { ...EMPTY_FINDINGS, withdrawn: [story.id] });
    expect(nodes.filter((n) => n.id.startsWith('fact:'))).toEqual([]);
  });

  it('„nikt do mnie nie przychodził" to zdanie, a nie „✗ Kontakt — nikt"', () => {
    const caseData = testCase();
    const nobody = claim('S4', { predicate: 'sighting', object: '*', place: 'dom:S4', polarity: 'denied' }, 1, 'a1');
    const { nodes } = build(
      [nobody],
      [],
      { ...caseData, suspects: caseData.suspects.map((s) => (s.id === 'S4' ? { ...s, gender: 'F' } : s)) } as CaseData,
      [answer('S4', 'a1')]
    );
    expect(nodes.find((n) => n.id.startsWith('fact:'))?.label).toBe('Nikogo nie widziała — dom (Dorota Czwarta)');
  });
});

describe('withDistinctLabels — dwa węzły nie mają tego samego podpisu', () => {
  const fact = (id: string, label: string, extra: Partial<TestimonyNode> = {}): TestimonyNode => ({
    id: `fact:${id}`,
    label,
    type: 'location',
    suspects: ['S1'],
    status: 'unverified',
    ...extra,
  });

  it('różne godziny rozróżniają podpis', () => {
    const nodes = [
      fact('a', 'Pobyt — pracownia', { time: '18:40' }),
      fact('b', 'Pobyt — pracownia', { time: '21:15' }),
    ];
    withDistinctLabels(nodes);
    expect(nodes.map((n) => n.label)).toEqual(['Pobyt — pracownia (18:40)', 'Pobyt — pracownia (21:15)']);
  });

  it('bez godziny podpis dostaje początek cytatu, a pojedynczy podpis zostaje bez zmian', () => {
    const nodes = [
      fact('a', 'Pobyt — pracownia', { quote: 'siedziałem w pracowni do zamknięcia' }),
      fact('b', 'Pobyt — pracownia', { quote: 'wróciłem jeszcze do pracowni po klucze' }),
      fact('c', 'Wyjście — brama'),
    ];
    withDistinctLabels(nodes);
    expect(nodes[0].label).toBe('Pobyt — pracownia: „siedziałem w pracowni do…”');
    expect(nodes[1].label).toBe('Pobyt — pracownia: „wróciłem jeszcze do…”');
    expect(nodes[2].label).toBe('Wyjście — brama');
  });
});
