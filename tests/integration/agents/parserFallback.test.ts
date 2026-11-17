/** Długa odpowiedź bez poprawnego JSON-a: tryb skrócony, potem odczyt częściami. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseData } from '../../../src/types';
import type { CaseRegistry } from '../../../src/lib/facts';

const callLLMJson = vi.fn();
vi.mock('../../../src/agents/llmClient', () => ({
  MODEL_REASONING: 'test-70b',
  MODEL_FAST: 'test-8b',
  callLLMJson: (...args: unknown[]) => callLLMJson(...args),
}));

import { runParser } from '../../../src/agents/Parser';

const caseData = {
  id: 'c',
  suspects: [{ id: 'S1', fullName: 'Adam Pierwszy', gender: 'M' }],
  victim: { fullName: 'Jan Ofiara', deathTime: '21:00–23:00' },
  keyEvidence: [],
  timelineConfig: { startHour: 18, endHour: 2, displayDate: '' },
} as unknown as CaseData;
const registry: CaseRegistry = { places: [{ key: 'galeria', name: 'galeria' }], objects: [], scenePlaces: ['galeria'] };
const facts = { registry, messageId: 'm9', seq: 9 };
const neverVeto = async () => ({ admits: true });

const answer = [
  'Przyszedłem do galerii około 21:00.',
  'Rozmawialiśmy przy oknie.',
  'Kłóciliśmy się coraz głośniej.',
  'Nagle straciłem panowanie.',
  'Uderzyłem go pięścią w twarz.',
  'Upadł i się nie ruszał.',
  'Wyszedłem z galerii około 21:40.',
].join(' ');

describe('runParser — odczyt odporny na urwaną odpowiedź modelu', () => {
  beforeEach(() => callLLMJson.mockReset());

  it('gdy pełny i skrócony odczyt zawiodą, odpowiedź jest czytana częściami — przyznanie się nie gubi', async () => {
    callLLMJson.mockImplementation(
      async (_sys: string, user: string, _t: number, _max: number, _model: string, fallback: unknown) => {
        if (!String(user).includes('FAKTY WYPISZ WYŁĄCZNIE Z TEGO FRAGMENTU')) return fallback; // urwany JSON
        if ((String(user).split('FRAGMENTU:')[1] ?? '').includes('Uderzyłem go pięścią')) {
          return {
            claims: [
              {
                subject: 'self',
                predicate: 'violence',
                object: 'victim',
                polarity: 'affirmed',
                quote: 'Uderzyłem go pięścią w twarz',
              },
            ],
            answerSpecifics: 'some',
          };
        }
        return {
          claims: [
            {
              subject: 'self',
              predicate: 'arrival',
              place: 'galeria',
              at: '21:00',
              polarity: 'affirmed',
              quote: 'Przyszedłem do galerii około 21:00',
            },
          ],
          answerSpecifics: 'some',
        };
      }
    );
    const r = await runParser(answer, 'S1', caseData, 'Co się stało?', facts, neverVeto);
    expect(r.admissions?.map((a) => a.scope)).toEqual(['act']);
    expect(r.claims?.some((c) => c.predicate === 'arrival')).toBe(true);
    // Id faktów z różnych części się nie powtarzają.
    const ids = (r.claims ?? []).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(r.factsMissing).toBeUndefined();
  });

  it('gdy nic się nie udało, odpowiedź jest oznaczona — nie znika po cichu', async () => {
    callLLMJson.mockImplementation(async (...args: unknown[]) => args[5]);
    const r = await runParser(answer, 'S1', caseData, 'Co się stało?', facts, neverVeto);
    expect(r.claims ?? []).toEqual([]);
    expect(r.factsMissing).toBe(true);
  });

  it('krótka odpowiedź bez treści („rozumiem") nie dostaje znacznika', async () => {
    callLLMJson.mockImplementation(async (...args: unknown[]) => args[5]);
    const r = await runParser('Rozumiem.', 'S1', caseData, 'Czy rozumie Pan pouczenie?', facts, neverVeto);
    expect(r.factsMissing).toBeUndefined();
  });
});

describe('runParser — limit faktów osiągnięty: pominięte zdania czytane jeszcze raz', () => {
  beforeEach(() => callLLMJson.mockReset());

  it('zdania bez faktów po pełnym limicie są doczytywane — element na końcu odpowiedzi nie ginie', async () => {
    const long = [
      'Przyszedłem do galerii około 21:00.',
      'Rozmawialiśmy przy oknie o pieniądzach.',
      'Kłóciliśmy się coraz głośniej przy biurku.',
      'Potem przeniosłem go do piwnicy.',
    ].join(' ');
    const many = Array.from({ length: 14 }, (_, i) => ({
      subject: 'self',
      predicate: 'presence',
      place: 'galeria',
      polarity: 'affirmed',
      quote: [
        'Przyszedłem do galerii około 21:00',
        'Rozmawialiśmy przy oknie o pieniądzach',
        'Kłóciliśmy się coraz głośniej przy biurku',
      ][i % 3],
      label: `pobyt ${i}`,
    }));
    const fragments: string[] = [];
    callLLMJson.mockImplementation(async (_sys: string, user: string) => {
      const fragment = String(user).split('FRAGMENTU:')[1];
      if (fragment === undefined) return { claims: many, answerSpecifics: 'some' };
      fragments.push(fragment.trim());
      return {
        claims: [
          {
            subject: 'self',
            predicate: 'action',
            actionType: 'conceal',
            object: 'victim',
            crimeLink: 'element',
            polarity: 'affirmed',
            quote: 'przeniosłem go do piwnicy',
          },
        ],
        answerSpecifics: 'some',
      };
    });
    const r = await runParser(long, 'S1', caseData, 'Co się stało?', facts, neverVeto);
    expect(fragments).toEqual(['Potem przeniosłem go do piwnicy.']);
    expect(r.claims).toHaveLength(15);
    expect(r.admissions?.map((a) => a.scope)).toEqual(['element']);
    const ids = (r.claims ?? []).map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('poniżej limitu nie ma dodatkowego wywołania', async () => {
    callLLMJson.mockImplementation(async () => ({
      claims: [
        {
          subject: 'self',
          predicate: 'arrival',
          place: 'galeria',
          at: '21:00',
          polarity: 'affirmed',
          quote: 'Przyszedłem do galerii około 21:00',
        },
      ],
      answerSpecifics: 'some',
    }));
    await runParser(answer, 'S1', caseData, 'Co się stało?', facts, neverVeto);
    expect(callLLMJson).toHaveBeenCalledTimes(1);
  });
});

describe('runParser — pominięte zaprzeczenie mówiącego o sobie jest czytane jeszcze raz', () => {
  beforeEach(() => callLLMJson.mockReset());

  it('zdanie „nigdzie nie wyjeżdżałem", z którego nie powstał fakt, trafia do ponownego odczytu', async () => {
    const text = 'Wróciłem do mieszkania o 22:00. Do rana nigdzie nie wyjeżdżałem z mieszkania.';
    callLLMJson.mockImplementation(async (_sys: string, user: string) => {
      if (String(user).includes('FAKTY WYPISZ WYŁĄCZNIE Z TEGO FRAGMENTU')) {
        return {
          claims: [
            {
              subject: 'self',
              predicate: 'departure',
              place: 'dom:self',
              polarity: 'denied',
              quote: 'Do rana nigdzie nie wyjeżdżałem z mieszkania',
            },
          ],
          answerSpecifics: 'some',
        };
      }
      return {
        claims: [
          {
            subject: 'self',
            predicate: 'arrival',
            place: 'dom:self',
            at: '22:00',
            polarity: 'affirmed',
            quote: 'Wróciłem do mieszkania o 22:00',
          },
        ],
        answerSpecifics: 'some',
      };
    });
    const r = await runParser(text, 'S1', caseData, 'Co Pan robił?', facts, neverVeto);
    expect(r.claims?.some((c) => c.predicate === 'departure' && c.polarity === 'denied')).toBe(true);
  });
});
