import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import {
  clipSentence,
  detectActAdmission,
  detectAffect,
  detectDeniedByEvidence,
  detectDenialOfEvidence,
  detectDenialThenAdmission,
  detectRetraction,
  findEarlierClaim,
  mentionsActElement,
  mentionsConcealment,
  mentionsViolence,
  relatesToAct,
  sentencesOf,
  stripAffectDenials,
} from './confessionSignals';

const said = (suspectId: string, text: string): Message => ({
  id: `${suspectId}-${text.length}-${Math.random()}`,
  sender: 'suspect',
  text,
  timestamp: new Date(),
  suspectId,
});

describe('sentencesOf', () => {
  it('wielokropek w środku wypowiedzi nie tnie zdania', () => {
    expect(sentencesOf('Chwyciłem tę statuetkę i... to było jedno uderzenie. Potem uciekłem.')).toEqual([
      'Chwyciłem tę statuetkę i... to było jedno uderzenie.',
      'Potem uciekłem.',
    ]);
  });
});

describe('detectActAdmission — przyznanie do samego czynu', () => {
  it('przypadek z testu: chwyt narzędzia i uderzenie w jednym zdaniu', () => {
    const answer = 'Wyśmiał mnie. Chwyciłem tę statuetkę i... to było jedno uderzenie. Nie planowałem tego.';
    expect(detectActAdmission(answer)).toBe('Chwyciłem tę statuetkę i... to było jedno uderzenie.');
  });

  it.each([
    'To ja go zabiłem.',
    'Uderzyłam go w głowę.',
    'Zadałem mu jeden cios nożem.',
    'Pchnąłem ojca, a on upadł na kant biurka.',
  ])('rozpoznaje: %s', (answer) => {
    expect(detectActAdmission(answer)).not.toBeNull();
  });

  it.each([
    'Nie uderzyłem go, nigdy bym tego nie zrobił.',
    'Nigdy go nie uderzyłem.',
    'Uderzyłem pięścią w stół i wyszedłem.',
    'Usłyszałam uderzenie za ścianą.',
    'Gdybym go uderzył, miałbym ślady na rękach.',
    'Czy ja go zabiłem? Oczywiście, że nie.',
    'Zabrałem laptopa i gotówkę z szuflady.',
  ])('nie rozpoznaje: %s', (answer) => {
    expect(detectActAdmission(answer)).toBeNull();
  });

  it('dopełnieniem może być ofiara z imienia lub nazwiska', () => {
    expect(detectActAdmission('Popchnąłem Cezarego i upadł.', 'Cezary Grabowski')).not.toBeNull();
  });
});

describe('detectRetraction — jawne odwołanie wcześniejszej wersji', () => {
  it('rozpoznaje „skłamałam" i „nie mówiłem całej prawdy"', () => {
    expect(detectRetraction('Dobrze, skłamałam. Łączył nas romans.')).toBe('Dobrze, skłamałam.');
    expect(detectRetraction('Wcześniej nie mówiłem całej prawdy o tym e-mailu.')).not.toBeNull();
  });

  it('„przyznaję, że nie pamiętam" nie jest odwołaniem wersji', () => {
    expect(detectRetraction('Przyznaję, że nie pamiętam godziny.')).toBeNull();
  });
});

describe('detectAffect — okoliczności wzburzenia', () => {
  it('wyłapuje „nie planowałem" i „wymknęło się spod kontroli"', () => {
    const found = detectAffect('Nie planowałem tego. To wymknęło się spod kontroli, nie pamiętam dokładnie tego momentu.');
    expect(found.length).toBeGreaterThanOrEqual(2);
  });

  it('spokojna relacja nie zawiera takich okoliczności', () => {
    expect(detectAffect('Byłem w domu i oglądałem telewizję.')).toEqual([]);
  });
});

describe('findEarlierClaim — co osoba wcześniej twierdziła', () => {
  it('znajduje wcześniejsze zaprzeczenie pasujące do okazanego dowodu', () => {
    const messages = [
      said('S2', 'Byłem w Katowicach na kongresie. Z Cezarym Grabowskim nie kontaktowałem się właściwie wcale.'),
      said('S2', 'Tak, wysłałem ten e-mail w sprawie przetargu.'),
    ];
    const claim = findEarlierClaim(messages, 'S2', ['E-mail od Marka Dudy do Cezarego Grabowskiego', 'kontakt z Cezarym Grabowskim']);
    expect(claim).toBe('Z Cezarym Grabowskim nie kontaktowałem się właściwie wcale.');
  });

  it('bez wyraźnego dopasowania — null', () => {
    expect(findEarlierClaim([said('S2', 'Lubię kawę.'), said('S2', 'Tak.')], 'S2', ['E-mail w sprawie przetargu'])).toBeNull();
  });
});

describe('mentionsViolence — zakres „czyn" musi mieć pokrycie w słowach', () => {
  it('zacieranie śladów to NIE opis czynu', () => {
    expect(mentionsViolence('Zrobiłem to, żeby wyglądało to na włamanie.')).toBe(false);
    expect(mentionsViolence('Zabrałem laptopa i gotówkę z szuflady.')).toBe(false);
  });

  it('opis ataku rozpoznaje w dowolnej formie', () => {
    for (const text of ['Uderzyłem go statuetką', 'to było jedno uderzenie', 'zadałem cios', 'udusiłem ją', 'strzeliłem']) {
      expect(mentionsViolence(text)).toBe(true);
    }
  });
});

describe('relatesToAct — przyznanie musi dotyczyć zarzucanego czynu', () => {
  it('romans, kłótnia i zatajony kontakt to NIE są elementy czynu', () => {
    for (const text of [
      'tak, to prawda. Byliśmy razem, w sensie... mieliśmy romans',
      'Pokłóciliśmy się o projekt tydzień wcześniej.',
      'Nie mówiłam o tym wcześniej, bo się bałam.',
    ]) {
      expect(relatesToAct(text)).toBe(false);
    }
  });

  it('zacieranie śladów i zabranie rzeczy to elementy czynu', () => {
    expect(mentionsActElement('Zabrałem laptopa i gotówkę z szuflady.')).toBe(true);
    expect(mentionsActElement('Zrobiłem to, żeby wyglądało to na włamanie.')).toBe(true);
    expect(mentionsActElement('Wytarłem statuetkę i odłożyłem ją na miejsce.')).toBe(true);
  });

  it('powrót liczy się tylko razem z miejscem zdarzenia', () => {
    expect(mentionsActElement('Wróciłem do hotelu koło północy.', ['Biuro pracowni, ul. Mokotowska 12'])).toBe(false);
    expect(mentionsActElement('Wróciłem tego wieczoru do biura.', ['Biuro pracowni, ul. Mokotowska 12'])).toBe(true);
  });

  it('opis ataku zawsze dotyczy czynu', () => {
    expect(relatesToAct('Chwyciłem statuetkę i uderzyłem go.')).toBe(true);
  });
});

describe('detectDeniedByEvidence — twierdzenie obalone dowodem bez przyznania', () => {
  const email = 'E-mail od Marka Dudy ws. przetargu Wiadomość do Cezarego Grabowskiego w sprawie przetargu.';
  const history = [said('S3', 'Z Cezarym Grabowskim nie kontaktowałem się właściwie wcale w sprawie przetargu.')];

  it('dalsze tłumaczenie po okazaniu dowodu to nadal obalone twierdzenie', () => {
    const answer = 'To była standardowa korespondencja w sprawie przetargu, nic więcej.';
    const found = detectDeniedByEvidence({ messages: [...history, said('S3', answer)], suspectId: 'S3', answer, evidenceText: email });
    expect(found?.earlierClaim).toContain('nie kontaktowałem się');
  });

  it('gdy osoba się przyznaje, obsługuje to ścieżka odwołania wersji, nie ta', () => {
    const answer = 'Tak, rzeczywiście wysłałem ten e-mail w sprawie przetargu.';
    expect(
      detectDeniedByEvidence({ messages: [...history, said('S3', answer)], suspectId: 'S3', answer, evidenceText: email })
    ).toBeNull();
  });

  it('bez wcześniejszego zaprzeczenia nie ma czego obalać', () => {
    const answer = 'To była standardowa korespondencja w sprawie przetargu.';
    expect(detectDeniedByEvidence({ messages: [said('S3', answer)], suspectId: 'S3', answer, evidenceText: email })).toBeNull();
  });
});

describe('detectDenialThenAdmission — zaprzeczenie, dowód, przyznanie', () => {
  const email = 'E-mail od Marka Dudy ws. przetargu Wiadomość do Cezarego Grabowskiego w sprawie przetargu.';
  const history = [
    said('S3', 'Byłem w Katowicach na kongresie. Z Cezarym Grabowskim nie kontaktowałem się właściwie wcale w sprawie przetargu.'),
  ];

  it('wykrywa wzorzec bez udziału modelu', () => {
    const answer = 'Tak, rzeczywiście wysłałem ten e-mail w sprawie przetargu.';
    const found = detectDenialThenAdmission({ messages: [...history, said('S3', answer)], suspectId: 'S3', answer, evidenceText: email });
    expect(found?.earlierClaim).toContain('nie kontaktowałem się');
    expect(found?.quote).toContain('wysłałem ten e-mail');
  });

  it('bez wcześniejszego zaprzeczenia samo potwierdzenie nie jest odwołaniem wersji', () => {
    const answer = 'Tak, wysłałem ten e-mail w sprawie przetargu.';
    expect(
      detectDenialThenAdmission({ messages: [said('S3', answer)], suspectId: 'S3', answer, evidenceText: email })
    ).toBeNull();
  });

  it('dalsze zaprzeczanie po okazaniu dowodu to nie przyznanie', () => {
    const answer = 'Nie, nie wysyłałem żadnego e-maila w sprawie przetargu.';
    expect(
      detectDenialThenAdmission({ messages: [...history, said('S3', answer)], suspectId: 'S3', answer, evidenceText: email })
    ).toBeNull();
  });

  it('bez okazanego dowodu reguła nie działa — nie ma czego obalać', () => {
    const answer = 'Tak, rzeczywiście wysłałem ten e-mail w sprawie przetargu.';
    expect(
      detectDenialThenAdmission({ messages: [...history, said('S3', answer)], suspectId: 'S3', answer, evidenceText: '' })
    ).toBeNull();
  });
});

describe('detectDenialOfEvidence — zaprzeczenie samemu okazanemu dowodowi', () => {
  const email = 'E-mail od Marka Dudy ws. przetargu Wiadomość do Cezarego Grabowskiego w sprawie przetargu.';

  it('świeże zaprzeczenie po okazaniu dowodu jest sprzecznością, choć wcześniej nic nie padło', () => {
    // Wzorzec, którego obie starsze reguły nie widzą: zaprzeczenie pada DOPIERO w reakcji na dowód.
    const found = detectDenialOfEvidence({ answer: 'Nie pisałem żadnego e-maila w sprawie przetargu.', evidenceText: email });
    expect(found?.claim).toContain('Nie pisałem');
  });

  it('potwierdzenie nie jest zaprzeczeniem — tym zajmuje się odwołanie wersji', () => {
    expect(detectDenialOfEvidence({ answer: 'Tak, wysłałem ten e-mail w sprawie przetargu.', evidenceText: email })).toBeNull();
  });

  it('zaprzeczenie niezwiązane z przedmiotem dowodu nie liczy się', () => {
    expect(detectDenialOfEvidence({ answer: 'Nie znam tej kobiety.', evidenceText: email })).toBeNull();
  });

  it('bez okazanego dowodu nie ma czego obalać', () => {
    expect(detectDenialOfEvidence({ answer: 'Nie pisałem żadnego e-maila w sprawie przetargu.', evidenceText: '' })).toBeNull();
  });
});

describe('zaprzeczenie ZGODNE z dowodem nie jest sprzecznością', () => {
  // Dowód alibi opisuje brak oddalenia się, świadek mówi to samo czasownikiem z „nie".
  const alibi =
    'Zeznanie pracownicy kawiarni Ziarno Pracownica potwierdza wspólne zamykanie lokalu do 22:05, bez oddalania się Marka.';
  const denial = 'Nie, nie oddalałem się z lokalu, zamykałem kawiarnię razem z pracownicą.';

  it('„nie oddalałem się" wobec „bez oddalania się" nie jest zaprzeczeniem dowodu', () => {
    expect(detectDenialOfEvidence({ answer: denial, evidenceText: alibi })).toBeNull();
  });

  it('ta sama reguła obowiązuje, gdy zaprzeczenie padło WCZEŚNIEJ — wszystkie detektory mają jedną bramkę', () => {
    const answer = 'Byłem cały czas w kawiarni.';
    const messages = [said('S3', denial), said('S3', answer)];
    expect(detectDeniedByEvidence({ messages, suspectId: 'S3', answer, evidenceText: alibi })).toBeNull();
    // Kontrola: ta sama historia wobec dowodu, który twierdzi coś PRZECIWNEGO, nadal jest sprzecznością.
    const opposite = 'Pracownica widziała, jak Marek oddalał się z lokalu o 21:40.';
    expect(detectDeniedByEvidence({ messages, suspectId: 'S3', answer, evidenceText: opposite })).not.toBeNull();
  });

  it('negacja w dowodzie dotycząca czegoś innego nie tłumi prawdziwego kłamstwa', () => {
    const email =
      'Serwer nie odnotował żadnej próby usunięcia wiadomości z poczty służbowej w ostatnim tygodniu. E-mail od Marka Dudy do Cezarego Grabowskiego w sprawie przetargu.';
    const found = detectDenialOfEvidence({ answer: 'Nie pisałem żadnego e-maila w sprawie przetargu.', evidenceText: email });
    expect(found?.claim).toContain('Nie pisałem');
  });
});

describe('mentionsConcealment — ukrywanie czynu to nie jego powód', () => {
  it('cel „żeby nikt nie pomyślał" i „żeby wyglądało na włamanie" to ukrywanie', () => {
    expect(mentionsConcealment('Żeby nikt nie pomyślał, że to ja.')).toBe(true);
    expect(mentionsConcealment('Zrobiłem to, żeby wyglądało na włamanie.')).toBe(true);
    expect(mentionsConcealment('Bałem się, że mnie o to posądzą.')).toBe(true);
  });

  it('powód konfliktu NIE jest ukrywaniem — inaczej wypadłby prawdziwy motyw', () => {
    for (const text of [
      'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach w firmie.',
      'Chodziło o sukcesję po ojcu.',
      'Chciałem, żeby przestał mnie poniżać.',
    ]) {
      expect(mentionsConcealment(text)).toBe(false);
    }
  });
});

describe('stripAffectDenials — proza nie może przeczyć uwadze silnika', () => {
  it('usuwa człon zaprzeczający wzburzeniu, zostawiając uzasadnienie z tego samego zdania', () => {
    expect(
      stripAffectDenials(
        'Sprawca wrócił do biura po godzinach i zaprzeczał obecności; materiał nie opisuje nagłego wzburzenia, więc przyjęto zamiar.'
      )
    ).toBe('Sprawca wrócił do biura po godzinach i zaprzeczał obecności.');
  });

  it('usuwa też zaprzeczenie łagodniejszego przepisu — „art." nie rozbija zdania', () => {
    expect(stripAffectDenials('Brak podstaw do art. 148 §4 KK.')).toBe('');
  });

  it('POTWIERDZENIE afektu zostaje — negacja musi stać PRZY słowie o wzburzeniu', () => {
    const text = 'Nie ma wątpliwości, że sprawca działał w silnym wzburzeniu.';
    expect(stripAffectDenials(text)).toBe(text);
  });

  it('tekst bez zaprzeczeń wraca nietknięty, co do znaku', () => {
    const text = 'Zamiar wynika z przygotowania narzędzia przed zdarzeniem.';
    expect(stripAffectDenials(text)).toBe(text);
  });
});

describe('clipSentence', () => {
  it('tnie na granicy słowa i oznacza cięcie wielokropkiem', () => {
    const clipped = clipSentence('a '.repeat(10) + 'bardzo długie zdanie z kluczowym fragmentem na końcu wypowiedzi', 30, 40);
    expect(clipped.length).toBeLessThanOrEqual(42);
    expect(clipped).toMatch(/…$/);
  });
});
