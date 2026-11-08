import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { answerIntegrityIssue, genderMismatchForms } from './answerIntegrity';
import { sharesVerbatimRun } from './textLabels';

const said = (suspectId: string, text: string): Message => ({
  id: `${suspectId}-${text.length}`,
  sender: 'suspect',
  text,
  timestamp: new Date(),
  suspectId,
});

describe('sharesVerbatimRun', () => {
  it('wykrywa przepisane zdanie, także z inną interpunkcją i wielkością liter', () => {
    expect(
      sharesVerbatimRun(
        'Czy prawdą jest, że: pokłóciłem się z ojcem o pieniądze w gabinecie?',
        'Pokłóciłem się z ojcem o pieniądze w gabinecie.'
      )
    ).toBe(true);
  });

  it('parafraza i krótka zbieżność przechodzą', () => {
    expect(
      sharesVerbatimRun(
        'Pan Grabowski twierdzi, że pokłócił się z ojcem.',
        'Pokłóciłem się z ojcem o pieniądze w gabinecie.'
      )
    ).toBe(false);
    expect(sharesVerbatimRun('byłam w biurze w piątek', 'w piątek byłem w biurze do późna')).toBe(false);
  });
});

describe('answerIntegrityIssue', () => {
  const history = [said('S1', 'Uderzyłem go statuetką, to wymknęło się spod kontroli w gabinecie.')];

  it('odpowiedź Ewy powtarzająca słowa Kamila to cudzy cytat', () => {
    const issue = answerIntegrityIssue(
      'Tak, uderzyłem go statuetką, to wymknęło się spod kontroli.',
      { id: 'S2', gender: 'F' },
      history
    );
    expect(issue).toEqual({ kind: 'foreign_quote', speakerId: 'S1' });
  });

  it('własne słowa świadka nie są cudzym cytatem', () => {
    expect(
      answerIntegrityIssue('Uderzyłem go statuetką, to wymknęło się spod kontroli.', { id: 'S1', gender: 'M' }, history)
    ).toBeNull();
  });

  it('kobieta mówiąca „byłem" — niezgodność płci', () => {
    expect(answerIntegrityIssue('Byłem wtedy w domu i nic nie słyszałem.', { id: 'S2', gender: 'F' }, [])).toEqual({
      kind: 'gender',
      forms: ['Byłem', 'słyszałem'],
    });
  });

  it('cudze słowa w cudzysłowie nie są błędem płci', () => {
    expect(genderMismatchForms('Kamil powiedział mi: „byłem u ojca". Ja byłam w domu.', 'F')).toEqual([]);
  });

  it('mężczyzna mówiący „byłam" — niezgodność płci', () => {
    expect(genderMismatchForms('Byłam w pracy do dziewiątej.', 'M')).toEqual(['Byłam']);
  });
});
