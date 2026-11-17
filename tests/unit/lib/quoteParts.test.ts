import { describe, expect, it } from 'vitest';
import type { Message } from '../../../src/types';
import { inQuotes, quoteSpeaker, quoteSpeakers, splitQuotes } from '../../../src/lib/quoteParts';

describe('splitQuotes — cytaty parami znaków, otwarcie wyznacza zamknięcie', () => {
  it('dwa polskie cytaty z prostym zamknięciem to dwa cytaty — bez „oraz" w środku i bez osieroconej kropki', () => {
    const parts = splitQuotes('Pani Rams, powiedziała Pani: „Wyszłam koło 20:10" oraz „Wyszłam o 20:10".');
    expect(parts.filter((p) => p.quoted).map((p) => p.text)).toEqual(['Wyszłam koło 20:10', 'Wyszłam o 20:10']);
    expect(parts[parts.length - 1]).toEqual({ text: '.', quoted: false });
    expect(parts.find((p) => p.quoted && p.text.includes('oraz'))).toBeUndefined();
  });

  it('obsługuje „…”, «…» i "…"; niezamknięty cudzysłów zostaje zwykłym tekstem', () => {
    expect(
      splitQuotes('a „b” c «d» e "f"')
        .filter((p) => p.quoted)
        .map((p) => p.text)
    ).toEqual(['b', 'd', 'f']);
    expect(splitQuotes('bez zamknięcia „tutaj')).toEqual([{ text: 'bez zamknięcia „tutaj', quoted: false }]);
  });
});

describe('inQuotes i zagnieżdżone cudzysłowy', () => {
  it('nazwa z cudzysłowem w środku dostaje «…» wewnątrz, bez podwójnego zamknięcia', () => {
    expect(inQuotes('Wydruk z kasy kawiarni „Ziarno"')).toBe('„Wydruk z kasy kawiarni «Ziarno»"');
    expect(inQuotes('Nagranie z kamery')).toBe('„Nagranie z kamery"');
  });

  it('zagnieżdżony polski cytat jest jednym cytatem', () => {
    const parts = splitQuotes('Okazuję dowód „Wydruk z kasy kawiarni „Ziarno"". Proszę się odnieść.');
    expect(parts.filter((p) => p.quoted).map((p) => p.text)).toEqual(['Wydruk z kasy kawiarni „Ziarno"']);
  });
});

const said = (id: string, suspectId: string, text: string): Message => ({
  id,
  sender: 'suspect',
  text,
  timestamp: new Date(0),
  suspectId,
});

describe('quoteSpeaker — czyje słowa przytacza pytanie', () => {
  const earlier = [
    said('a1', 'S1', 'Siedziałam wtedy sama w biurze, w biurze siedziałam do końca.'),
    said('a2', 'S2', 'W biurze siedziałam wtedy sama. Od ósmej byłam w kinie.'),
  ];

  it('dosłowny cytat przesłuchiwanego wygrywa z podobnym zdaniem innej osoby', () => {
    expect(quoteSpeaker('W biurze siedziałam wtedy sama', earlier, 'S2')).toBe('S2');
    expect(quoteSpeakers('W biurze siedziałam wtedy sama', earlier)).toEqual(['S2']);
  });

  it('liczą się tylko wypowiedzi sprzed pytania', () => {
    expect(quoteSpeaker('Od ósmej byłam w kinie', earlier.slice(0, 1), 'S1')).toBeNull();
  });

  it('podobieństwo słów u dwóch innych osób nie daje podpisu', () => {
    const two = [said('b1', 'S1', 'Wieczorem byłem sam w domu.'), said('b2', 'S3', 'Byłem wieczorem w domu, sam.')];
    expect(quoteSpeaker('byłem sam wieczorem w domu', two, 'S2')).toBeNull();
  });

  it('dosłowny cytat u kilku osób bez przesłuchiwanego — ostatnia z nich', () => {
    const two = [said('c1', 'S1', 'Nic nie słyszałem.'), said('c2', 'S3', 'Nic nie słyszałem.')];
    expect(quoteSpeaker('Nic nie słyszałem', two, 'S2')).toBe('S3');
  });
});
