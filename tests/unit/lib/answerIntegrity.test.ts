import { describe, expect, it } from 'vitest';
import type { Message } from '../../../src/types';
import { answerIntegrityIssue, genderMismatchForms, informalAddressForms } from '../../../src/lib/answerIntegrity';
import { sharesVerbatimRun } from '../../../src/lib/textLabels';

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

describe('answerIntegrityIssue — pouczenie, forma „Pan” i powtórki', () => {
  const asked = (suspectId: string, text: string): Message => ({
    id: `q-${suspectId}-${text.length}`,
    sender: 'prosecutor',
    text,
    timestamp: new Date(),
    suspectId,
  });
  const caution =
    'jest Pan przesłuchiwany w charakterze świadka. Uprzedzam o odpowiedzialności karnej za składanie fałszywych zeznań. Proszę potwierdzić, że rozumie Pan to pouczenie.';

  it('ta sama formuła w odpowiedzi na ten sam szablon pytania nie jest cudzym cytatem', () => {
    const history = [
      asked('S1', `Panie Pierwszy, ${caution}`),
      said('S1', 'Tak, rozumiem to pouczenie i będę mówić wyłącznie prawdę.'),
    ];
    const question = `Pani Czwarta, ${caution.replace('Pan przesłuchiwany', 'Pani przesłuchiwana').replace('rozumie Pan', 'rozumie Pani')}`;
    expect(
      answerIntegrityIssue(
        'Tak, rozumiem to pouczenie i będę mówić wyłącznie prawdę.',
        { id: 'S4', gender: 'F' },
        history,
        question
      )
    ).toBeNull();
  });

  it('zwrot do prokuratora na „ty” jest błędem, cudzy cytat w cudzysłowie — nie', () => {
    expect(informalAddressForms('Nie wiem, o jakiej kłótni mógłbyś mówić.')).toEqual(['mógłbyś']);
    expect(informalAddressForms('Sąsiad krzyczał: „widziałem cię tam”. Ja nic nie słyszałem.')).toEqual([]);
  });

  it('odpowiedź przepisana słowo w słowo z własnej wcześniejszej to powtórka', () => {
    const before = 'Byłem w domu przez cały wieczór, oglądałem mecz i nigdzie nie wychodziłem aż do rana.';
    expect(answerIntegrityIssue(before, { id: 'S1', gender: 'M' }, [said('S1', before)])).toEqual({ kind: 'repeat' });
    expect(
      answerIntegrityIssue('Byłem w domu, tak jak mówiłem.', { id: 'S1', gender: 'M' }, [said('S1', before)])
    ).toBeNull();
  });
});
