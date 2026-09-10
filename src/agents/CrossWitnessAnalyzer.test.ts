import { describe, expect, it } from 'vitest';
import { Message } from '../types';
import { quoteAppearsInTranscript, subjectMentionedByBoth } from './CrossWitnessAnalyzer';

function answer(suspectId: string, text: string): Message {
  return { id: Math.random().toString(), sender: 'suspect', text, timestamp: new Date(), suspectId };
}

const messages: Message[] = [
  answer('S1', 'Byłem w domu przez cały wieczór, aż do rana. Nigdzie nie wychodziłem.'),
  answer('S2', 'Widziałem samochód Piotra pod biurem koło dwudziestej drugiej czterdzieści.'),
];

describe('quoteAppearsInTranscript', () => {
  it('przyjmuje cytat dosłowny', () => {
    expect(quoteAppearsInTranscript('Byłem w domu przez cały wieczór', messages, 'S1')).toBe(true);
  });

  it('przyjmuje cytat skrócony wielokropkiem — model normalnie tak skraca', () => {
    expect(quoteAppearsInTranscript('Byłem w domu … aż do rana', messages, 'S1')).toBe(true);
  });

  it('ignoruje różnice w interpunkcji i wielkości liter', () => {
    expect(quoteAppearsInTranscript('byłem w domu, przez cały wieczór!', messages, 'S1')).toBe(true);
  });

  it('odrzuca cytat, którego nikt nie wypowiedział', () => {
    expect(quoteAppearsInTranscript('Przyznaję, że tam pojechałem tego wieczoru', messages, 'S1')).toBe(false);
  });

  it('odrzuca cytat przypisany niewłaściwemu świadkowi', () => {
    // To zdanie powiedział S2 — przypisanie go S1 jest zmyśleniem i musi zostać odrzucone.
    expect(quoteAppearsInTranscript('Widziałem samochód Piotra pod biurem', messages, 'S1')).toBe(false);
  });
});

describe('subjectMentionedByBoth', () => {
  it('przyjmuje przedmiot obecny u obu świadków', () => {
    const both: Message[] = [
      answer('S1', 'Samochód zostawiłem pod domem i nigdzie nim nie jechałem.'),
      answer('S2', 'Ten samochód stał pod biurem koło 22:40.'),
    ];
    expect(subjectMentionedByBoth('samochód', both, 'S1', 'S2')).toBe(true);
  });

  it('odrzuca przedmiot obecny tylko u jednego — to zabija fałszywkę "Kraków vs Gdańsk"', () => {
    const apart: Message[] = [
      answer('S1', 'O dwudziestej drugiej byłem w Krakowie na konferencji.'),
      answer('S2', 'O dwudziestej drugiej byłem w Gdańsku u siostry.'),
    ];
    expect(subjectMentionedByBoth('Kraków', apart, 'S1', 'S2')).toBe(false);
  });

  it('odrzuca pusty lub zbyt krótki przedmiot sporu', () => {
    expect(subjectMentionedByBoth('', messages, 'S1', 'S2')).toBe(false);
    expect(subjectMentionedByBoth('a', messages, 'S1', 'S2')).toBe(false);
  });
});
