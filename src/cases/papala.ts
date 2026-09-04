import { CaseData } from '../types';

export const CASE_DATA_PAPALA: CaseData = {
  caseTitle: 'Sprawa Papały',
  caseCode: 'WA/1998/0625/HOMO',
  synopsis: `Nocą z 25 na 26 czerwca 1998 roku, o godzinie 23:03, przed blokiem przy ul. Rzymowskiego 25 w Warszawie zastrzelony został gen. Marek Papała (44 l.), były Komendant Główny Policji. Sprawca strzelił dwukrotnie z bliska w tył głowy, gdy ofiara wysiadała z samochodu. Zabójca uciekł pieszo w stronę pobliskich zabudowań. Sprawa pozostawała nierozwiązana przez 24 lata. Uwaga: postacie i szczegóły zeznań mają charakter fikcyjny — sprawa jest zainspirowana prawdziwym wydarzeniem.`,
  crimeDate: '1998-06-25',
  victim: {
    fullName: 'gen. Marek Papała',
    role: 'były Komendant Główny Policji',
    deathTime: '22:30–23:30',
  },

  timelineConfig: {
    startHour: 18,
    endHour: 5,
    displayDate: '25.06.1998',
    crimeWindow: { start: '22:30', end: '23:30' },
  },

  mapConfig: {
    center: { lat: 52.185, lng: 21.007 },
    zoom: 12,
  },

  knownLocations: {
    'Rzymowskiego 25': { lat: 52.1857, lng: 21.0071, address: 'ul. Rzymowskiego 25, Warszawa' },
    'Komenda Główna Policji': { lat: 52.2296, lng: 21.0122, address: 'ul. Puławska 148/150, Warszawa' },
    'Restauracja Belvedere': { lat: 52.2149, lng: 21.0294, address: 'Belvedere, ul. Agrykola 1, Warszawa' },
    'Klub Sunrise Gdynia': { lat: 54.5189, lng: 18.5305, address: 'Klub Sunrise, ul. Świętojańska 68, Gdynia' },
    'Willa Wilanów': { lat: 52.1655, lng: 21.0900, address: 'ul. Klimczaka, Warszawa-Wilanów' },
    'Ochota BMW': { lat: 52.2115, lng: 20.9814, address: 'ul. Grójecka 76, Warszawa-Ochota' },
    'Praga Południe': { lat: 52.2401, lng: 21.0781, address: 'Rondo Wiatraczna, Warszawa-Praga' },
    'Hotel Marriott': { lat: 52.2299, lng: 21.0053, address: 'Al. Jerozolimskie 65, Warszawa' },
    'Bank PKO': { lat: 52.2306, lng: 21.0114, address: 'ul. Puławska 15, Warszawa' },
    'Klub Golfowy Konstancin': { lat: 52.0836, lng: 21.1201, address: 'Konstancin-Jeziorna' },
  },

  historicalTimeline: [
    { date: '25.06.1998', event: 'Zabójstwo gen. Papały przed blokiem na Rzymowskiego 25.' },
    { date: '27.06.1998', event: 'Powołanie specjalnej grupy śledczej "Papała".' },
    { date: '2001', event: 'Pierwsze zatrzymania osób z półświatka warszawskiego.' },
    { date: '2005', event: 'Umorzenie postępowania z powodu braku dowodów.' },
    { date: '2013', event: 'Wznowienie śledztwa przez Prokuraturę Krajową.' },
    { date: '2016', event: 'Zatrzymanie głównego podejrzanego — Ryszarda B.' },
    { date: '2022', event: 'Prawomocny wyrok skazujący sprawcy.' },
  ],

  suspects: [
    {
      id: 'S1',
      fullName: 'Ryszard Bogucki',
      role: 'osoba z półświatka warszawskiego',
      color: 'rose',
      gender: 'M',
      scenarioTruthful: false,
      publicProfile: 'Były bokser, 38 lat. Prowadził firmę ochroniarską "Ryszard-Sec" w Warszawie. Miał kontakty z półświatkiem i osobami z policji. Twierdzi, że tego wieczoru był w domu.',
      scenarioNotes: `Ryszard Bogucki JEST SPRAWCĄ. Prawdziwa historia:
- Przyjął zlecenie na Papałę od pośrednika z półświatka za 100 000 USD.
- Motyw zlecającego: reformy Papały jako komendanta zagrażały interesom kilku grup.
- Chronologia 25.06.1998:
  - 18:30 — spotkanie z pośrednikiem w Hotelu Marriott (odbiera zaliczkę)
  - 20:00 — kolacja z żoną (ustanawia fałszywe alibi)
  - 21:15 — wychodzi z domu (Wilanów) w kierunku Mokotowa
  - 22:20 — parkuje BMW E34 w okolicy ul. Rzymowskiego
  - 22:50 — czeka w bramie sąsiedniej klatki, obserwuje wjazd Papały
  - 23:03 — strzela dwa razy z bliska w tył głowy, ucieka pieszo
  - 23:20 — porzuca broń w kanale (nigdy nie znaleziona)
  - 00:15 — wraca do BMW, jedzie na Ochotę
  - 01:30 — jest w mieszkaniu na Ochocie u znajomej "Ewy"
Twierdzi że był u żony całą noc — żona to potwierdza (kobieta boi się).
SŁABE PUNKTY DO EKSPLOATOWANIA:
- BMW E34 czarne, rej. WWY 8823 — widziane w okolicy Rzymowskiego (świadek "M.K.")
- Wpłata 100 000 USD na konto firmy 3 tygodnie później (bank PKO)
- Kontakty telefoniczne z pośrednikiem 24 i 25.06 (billing)
- Świadek widział mężczyznę z kapturem wysokiego wzrostu przy klatce - Bogucki ma 189 cm
Ma broń palną w kolekcji (posiadanie legalne — inna niż użyta).`,
    },
    {
      id: 'S2',
      fullName: 'Andrzej Kolikowski',
      role: 'członek grupy warszawskiej',
      color: 'cyan',
      gender: 'M',
      scenarioTruthful: true,
      publicProfile: 'Znany w kręgach policyjnych jako "Pershing", 42 lata. Nieformalny lider jednej z grup warszawskich. Twierdzi, że tego wieczoru był w Gdyni z rodziną.',
      scenarioNotes: `Andrzej Kolikowski mówi prawdę. Jego alibi jest solidne:
- 25.06.1998 od 15:00 do 01:00 był w Gdyni w klubie "Sunrise" ze swoją siostrą i dziećmi.
- Ma bilety na prom Świnoujście→Ystad zarezerwowane na 27.06.
- Nagranie z kamery klubu Sunrise (przekazane sprawie) potwierdza jego obecność.
Kluczowe informacje które może ujawnić:
- Słyszał w środowisku o "zleceniu" na Papałę tydzień wcześniej — plotka mafijna. Nie wie kto zlecił.
- Zna Ryszarda Boguckiego z siłowni i wie że ma "brudne robótki" na koncie.
- Widział Boguckiego 2 tygodnie wcześniej w Marriotcie ze "znanym mecenasem".
- Nie miał żadnych sporów z Papałą — Papała pełnił funkcję po zabójstwie kolegi mafijnego, ale to inni ludzie mieli motyw.
Można go naciskać o powiązania z półświatkiem — powie prawdę o Boguckim.`,
    },
    {
      id: 'S3',
      fullName: 'Wiesław Nikodem',
      role: 'były wysoki funkcjonariusz UOP',
      color: 'amber',
      gender: 'M',
      scenarioTruthful: true,
      publicProfile: 'Emerytowany oficer Urzędu Ochrony Państwa, 51 lat. Odszedł na emeryturę w 1996 roku. Twierdzi, że tego wieczoru był na kolacji w restauracji Belvedere.',
      scenarioNotes: `Wiesław Nikodem mówi prawdę. Alibi:
- 25.06.1998 od 20:00 do 23:30 był w restauracji Belvedere na kolacji z byłymi kolegami z UOP.
- Płaci kartą Amex — paragon zachowany.
- 3 świadków (byli oficerowie służb) potwierdzają jego obecność.
Kluczowe informacje:
- Wiedział o presji na Papałę ze strony grup przestępczych — Papała rozmawiał z nim o tym miesiąc wcześniej.
- Papała miał listę osób "do rozpracowania" — ta lista później zniknęła z dokumentów Komendy.
- Zna Bogata w kręgach służb — słyszał że Bogucki wykonywał "prace na zlecenie" dla grup przestępczych.
- W piątek 19.06 widział Papałę spotykającego się z prokuratorem Kowalikiem — Papała miał ważne dokumenty.
Można go pytać o kulisy służb — powie tyle ile może, resztę zbywa "objętym tajemnicą".`,
    },
    {
      id: 'S4',
      fullName: 'Krzysztof Marchlewski',
      role: 'biznesmen powiązany z KLD',
      color: 'violet',
      gender: 'M',
      scenarioTruthful: true,
      publicProfile: 'Właściciel spółki "InvestPro" i doradca kilku polityków z Kongresu Liberalno-Demokratycznego, 47 lat. Twierdzi, że tego wieczoru był w klubie golfowym w Konstancinie.',
      scenarioNotes: `Krzysztof Marchlewski mówi prawdę. Alibi:
- 25.06.1998 od 17:00 do 23:00 grał w golfa i jadł kolację w klubie golfowym w Konstancinie.
- Rachunek klubu w archiwum + 2 świadków (partnerów golfowych).
- Wrócił do willi w Wilanowie o 23:45 — sąsiad go widział przy bramie.
Kluczowe informacje:
- Miał spór biznesowy z Papałą o kontrakt na dostawy dla policji (spory finansowe rozstrzygały się w sądzie).
- Papała odrzucił jego ofertę dostaw kamizelek ochronnych — bo Marchlewski współpracował z osobami z półświatka.
- Marchlewski NIE zlecił zabójstwa — spór był na drodze prawnej. Ale wie że po śmierci Papały jego oferta przeszła.
- Zna Ryszarda Boguckiego z sylwestra 1997 — Bogucki pracował jako ochroniarz na przyjęciu.
- Wie że Bogucki chwalił się w kręgach "znajomościami z ludźmi którzy mogą wszystko załatwić".
Można go naciskać o motyw biznesowy — przyznaje że skorzystał, ale ma alibi kamienne.`,
    },
  ],

  keyEvidence: [
    {
      id: 'ev-ofiara',
      label: 'gen. Marek Papała — ofiara',
      type: 'event',
      description: 'Były Komendant Główny Policji, 44 lata. Zastrzelony 25.06.1998 o godz. 23:03 przed blokiem na ul. Rzymowskiego 25. Dwa strzały w tył głowy z bliska.',
      time: '23:03',
      suspectIds: ['S1', 'S2', 'S3', 'S4'],
      location: { lat: 52.1857, lng: 21.0071, address: 'ul. Rzymowskiego 25, Warszawa' },
    },
    {
      id: 'ev-bmw',
      label: 'Czarne BMW E34 pod Rzymowskiego',
      type: 'evidence',
      description: 'Świadek M.K. (mieszkanka bloku obok) widziała czarne BMW E34, rejestracja WWY 8823, zaparkowane w okolicy Rzymowskiego około 22:20. Auto zarejestrowane na firmę "Ryszard-Sec" należącą do S1.',
      time: '22:20',
      suspectIds: ['S1'],
      location: { lat: 52.1857, lng: 21.0071, address: 'ul. Rzymowskiego 25, Warszawa' },
      confrontation: {
        targetSuspectId: 'S1',
        text: 'świadek M.K. z sąsiedniego bloku widziała czarne BMW E34 o rejestracji WWY 8823 zaparkowane w okolicy miejsca zbrodni o godz. 22:20. Auto jest zarejestrowane na Pana firmę "Ryszard-Sec". Jak Pan to wyjaśni?',
        expectedFacts: [
          {
            key: 'gdzie_bylo_bmw',
            label: 'gdzie tego wieczoru znajdowało się BMW podejrzanego',
            keywords: ['garaż', 'w domu', 'wypożyczyłem', 'nie moje', 'firma używa', 'pracownik'],
            questionFragment: 'gdzie tego wieczoru znajdowało się Pana BMW E34',
          },
        ],
        deepeningTemplates: [
          'kto poza Panem miał dostęp do kluczyków od tego BMW w tym okresie',
          'czy w firmie "Ryszard-Sec" pracownik mógł pożyczyć auto na weekend',
        ],
        availableTopics: [
          'osoby z dostępem do samochodu firmowego',
          'lokalizacja BMW o godz. 22:20',
          'wypożyczenia auta pracownikom',
        ],
      },
    },
    {
      id: 'ev-monitoring',
      label: 'Monitoring bramy 22:57',
      type: 'evidence',
      description: 'Kamera bramy sąsiedniego bloku zarejestrowała mężczyznę z kapturem, wysokiego wzrostu (około 190 cm), o godz. 22:57. Rys twarzy nieostry, ale sylwetka pasuje do S1 (189 cm).',
      time: '22:57',
      suspectIds: ['S1'],
      location: { lat: 52.1858, lng: 21.0074, address: 'ul. Rzymowskiego 23, Warszawa' },
      confrontation: {
        targetSuspectId: 'S1',
        text: 'kamera bramy sąsiedniego bloku o godz. 22:57 uchwyciła sylwetkę mężczyzny z kapturem, wzrost około 190 cm. Pana wzrost wynosi 189 cm. Jak Pan wyjaśni, że sylwetka pasuje do Pana wzrostu, skoro twierdzi Pan, że był w domu?',
        expectedFacts: [
          {
            key: 'sylwetka',
            label: 'czy to Pan na nagraniu',
            keywords: ['to nie ja', 'nie byłem', 'ktoś inny', 'przypadkowe podobieństwo'],
            questionFragment: 'czy Pan potwierdza, że nie było Pana w okolicy Rzymowskiego o 22:57',
          },
        ],
        deepeningTemplates: [
          'czy zna Pan kogoś innego o wzroście 190 cm w Pana otoczeniu który mógłby być na nagraniu',
        ],
        availableTopics: [
          'obecność podejrzanego w okolicy Rzymowskiego wieczorem 25.06',
          'inne osoby o zbliżonym wzroście z otoczenia podejrzanego',
        ],
      },
    },
    {
      id: 'ev-billing',
      label: 'Billing S1 z 24-25.06',
      type: 'evidence',
      description: 'Wykaz połączeń z telefonu S1 z 24 i 25.06.1998. Wykazuje kilkanaście rozmów z numerem nieznanym (późniejszy pośrednik zlecenia). Ostatnia rozmowa 25.06 o godz. 21:00 tuż przed wyjściem z domu.',
      time: '21:00',
      suspectIds: ['S1'],
      confrontation: {
        targetSuspectId: 'S1',
        text: 'billing Pana telefonu z 24 i 25.06 pokazuje intensywne kontakty z nieznanym numerem, ostatnia rozmowa 25.06 o godz. 21:00. Z kim Pan rozmawiał tego wieczoru?',
        expectedFacts: [
          {
            key: 'kto_dzwonil',
            label: 'kim była osoba z nieznanego numeru',
            keywords: ['nie pamiętam', 'znajomy', 'kolega', 'pracownik', 'nie mój numer'],
            questionFragment: 'z kim Pan tak intensywnie rozmawiał 24 i 25 czerwca',
          },
        ],
        deepeningTemplates: [
          'czy ten numer to był numer stały u kogoś z Pana znajomych, czy raczej "burner"',
        ],
        availableTopics: [
          'tożsamość osoby z drugiej strony rozmów',
          'temat rozmów w dniach 24-25.06',
        ],
      },
    },
    {
      id: 'ev-marriott',
      label: 'Spotkanie w Marriotcie 25.06',
      type: 'evidence',
      description: 'Kelner Hotelu Marriott zeznał, że 25.06 około godz. 18:45 obsługiwał stolik przy którym siedział Ryszard Bogucki z mężczyzną w garniturze. Bogucki otrzymał od tego mężczyzny kopertę.',
      time: '18:45',
      suspectIds: ['S1'],
      location: { lat: 52.2299, lng: 21.0053, address: 'Al. Jerozolimskie 65, Warszawa' },
      confrontation: {
        targetSuspectId: 'S1',
        text: 'kelner Hotelu Marriott zeznał, że o godz. 18:45 obsługiwał stolik, przy którym Pan siedział z mężczyzną w garniturze. Otrzymał Pan od niego kopertę. Kim był ten człowiek i co było w kopercie?',
        expectedFacts: [
          {
            key: 'spotkanie_marriott',
            label: 'z kim Pan spotkał się w Marriotcie',
            keywords: ['klient firmy', 'zlecenie ochroniarskie', 'kolega', 'znajomy'],
            questionFragment: 'kim był mężczyzna z którym Pan się spotkał w Marriotcie o 18:45',
          },
        ],
        deepeningTemplates: [
          'co było w kopercie którą Pan otrzymał',
          'dlaczego spotkanie odbyło się właśnie w Marriotcie a nie w Pana firmie',
        ],
        availableTopics: [
          'tożsamość osoby z Marriottu',
          'zawartość koperty',
          'cel spotkania',
        ],
      },
    },
    {
      id: 'ev-wplata',
      label: 'Wpłata 100 000 USD',
      type: 'evidence',
      description: '17.07.1998 (3 tygodnie po zabójstwie) na konto firmy "Ryszard-Sec" wpłynęło 100 000 USD z konta na Cyprze. Tytuł: "usługi ochronne dla klienta zagranicznego". Brak umowy w archiwum firmy.',
      suspectIds: ['S1'],
      location: { lat: 52.2306, lng: 21.0114, address: 'ul. Puławska 15, Warszawa (bank)' },
      confrontation: {
        targetSuspectId: 'S1',
        text: '17 lipca 1998 na konto Pana firmy wpłynęło 100 000 USD z rachunku na Cyprze. Tytuł: "usługi ochronne dla klienta zagranicznego", ale brak umowy w archiwum. Kim był ten klient i jakie były te usługi?',
        expectedFacts: [
          {
            key: 'klient_zagraniczny',
            label: 'tożsamość klienta zagranicznego',
            keywords: ['firma inwestycyjna', 'zagraniczna firma', 'nie pamiętam', 'zlecenie doraźne'],
            questionFragment: 'kim był klient zagraniczny który przelał 100 000 USD',
          },
        ],
        deepeningTemplates: [
          'dlaczego brak umowy w archiwum przy tak dużej kwocie',
          'jakie konkretnie usługi ochronne były wykonywane za te 100 000 USD',
        ],
        availableTopics: [
          'brak dokumentacji zlecenia',
          'usługi wykonane za 100 000 USD',
          'okoliczności przelewu z Cypru',
        ],
      },
    },
    {
      id: 'ev-porzucona-bron',
      label: 'Broń palna w kanale (nigdy nie znaleziona)',
      type: 'evidence',
      description: 'Sprawca zabójstwa użył broni krótkiej kalibru 9mm. Wyliczono balistycznie że była to broń automatyczna typu Glock 17 lub podobna. Broń nigdy nie została znaleziona. S1 ma pozwolenie na broń palną (inne modele).',
      suspectIds: ['S1'],
      confrontation: {
        targetSuspectId: 'S1',
        text: 'z ekspertyzy balistycznej wynika że zabójca użył broni typu Glock 17 lub podobnej. Ma Pan pozwolenie na broń palną — czy posiadał Pan tego typu pistolet w 1998 roku?',
        expectedFacts: [
          {
            key: 'posiadanie_glocka',
            label: 'czy podejrzany posiadał broń typu Glock',
            keywords: ['nie miałem', 'nie posiadam', 'kolekcja', 'inne modele', 'CZ', 'Beretta'],
            questionFragment: 'czy w 1998 roku posiadał Pan broń typu Glock 17',
          },
        ],
        deepeningTemplates: [
          'czy w Pana firmie ochroniarskiej używano tego typu pistoletów',
        ],
        availableTopics: [
          'lista posiadanej broni w 1998',
          'broń używana w firmie ochroniarskiej',
        ],
      },
    },
    {
      id: 'ev-gdynia',
      label: 'Alibi S2 — klub Sunrise Gdynia',
      type: 'evidence',
      description: 'Andrzej Kolikowski przedstawił nagranie z kamer klubu Sunrise w Gdyni z 25.06.1998, godz. 19:00-01:00. Widoczny z siostrą i dziećmi. Alibi potwierdzone przez 4 świadków.',
      time: '20:00',
      suspectIds: ['S2'],
      location: { lat: 54.5189, lng: 18.5305, address: 'Klub Sunrise, Gdynia' },
      confrontation: {
        targetSuspectId: 'S2',
        text: 'nagranie z kamer klubu Sunrise w Gdyni z 25.06 od godz. 19:00 potwierdza Pana obecność. Świadkowie z klubu również. Proszę potwierdzić kto był z Panem tego wieczoru i o której godzinie Pan wyszedł.',
        expectedFacts: [
          {
            key: 'towarzystwo_gdynia',
            label: 'osoby towarzyszące w Gdyni',
            keywords: ['siostra', 'dzieci', 'rodzina', 'Anna', 'kuzyn'],
            questionFragment: 'z kim był Pan w klubie Sunrise 25.06',
          },
        ],
        availableTopics: [
          'towarzystwo w klubie Sunrise',
          'godzina wyjścia z klubu',
          'sposób powrotu do domu',
        ],
      },
    },
    {
      id: 'ev-belvedere',
      label: 'Alibi S3 — restauracja Belvedere',
      type: 'evidence',
      description: 'Paragon płatności kartą Amex ze restauracji Belvedere w Warszawie, 25.06.1998, godz. 20:00-23:30. Wiesław Nikodem z 3 towarzyszami. Potwierdzone przez kelnera.',
      time: '20:00',
      suspectIds: ['S3'],
      location: { lat: 52.2149, lng: 21.0294, address: 'Belvedere, Warszawa' },
      confrontation: {
        targetSuspectId: 'S3',
        text: 'paragon z restauracji Belvedere potwierdza Pana obecność od 20:00 do 23:30 wieczorem 25.06. Kim byli Pana towarzysze i o czym Państwo rozmawiali?',
        expectedFacts: [
          {
            key: 'towarzysze_belvedere',
            label: 'osoby na kolacji w Belvedere',
            keywords: ['koledzy z UOP', 'byli oficerowie', 'znajomi z pracy', 'emerytowani'],
            questionFragment: 'kim byli Pana towarzysze na kolacji w Belvedere',
          },
        ],
        availableTopics: [
          'towarzystwo na kolacji',
          'temat rozmów przy kolacji',
          'sposób powrotu do domu',
        ],
      },
    },
    {
      id: 'ev-konstancin',
      label: 'Alibi S4 — klub golfowy Konstancin',
      type: 'evidence',
      description: 'Rachunek klubu golfowego w Konstancinie z 25.06.1998, godz. 17:00-23:00. Krzysztof Marchlewski z 2 partnerami golfowymi. Potwierdzone przez pracowników klubu.',
      time: '17:00',
      suspectIds: ['S4'],
      location: { lat: 52.0836, lng: 21.1201, address: 'Konstancin-Jeziorna' },
      confrontation: {
        targetSuspectId: 'S4',
        text: 'rachunek klubu golfowego w Konstancinie potwierdza Pana obecność od 17:00 do 23:00 wieczorem 25.06. Z kim Pan grał w golfa i kiedy Pan wrócił do Wilanowa?',
        expectedFacts: [
          {
            key: 'partnerzy_golf',
            label: 'partnerzy golfowi',
            keywords: ['wspólnik', 'partner biznesowy', 'znajomy', 'kolega'],
            questionFragment: 'kim byli Pana partnerzy golfowi tego dnia',
          },
        ],
        availableTopics: [
          'towarzystwo golfowe',
          'temat rozmów w klubie',
          'godzina powrotu do Wilanowa',
        ],
      },
    },
  ],

  initialLinks: [
    { source: 'ev-ofiara', target: 'ev-bmw', type: 'relates' },
    { source: 'ev-ofiara', target: 'ev-monitoring', type: 'relates' },
    { source: 'ev-bmw', target: 'ev-monitoring', type: 'supports' },
    { source: 'ev-billing', target: 'ev-marriott', type: 'supports' },
    { source: 'ev-marriott', target: 'ev-wplata', type: 'supports' },
    { source: 'ev-billing', target: 'ev-porzucona-bron', type: 'relates' },
  ],

  szczegolowePerSuspect: {
    S1: {
      text: 'proszę opisać dokładnie gdzie Pan przebywał 25 czerwca 1998 od godziny 17:00 do 01:00 następnego dnia, oraz kto może to potwierdzić.',
      expectedFacts: [
        {
          key: 'alibi_s1',
          label: 'gdzie był Ryszard Bogucki wieczorem 25.06',
          keywords: ['w domu', 'z żoną', 'Wilanów', 'oglądałem'],
          questionFragment: 'proszę opisać dokładnie gdzie Pan przebywał 25.06 od 17:00 do 01:00',
        },
        {
          key: 'swiadkowie_alibi',
          label: 'osoby potwierdzające alibi',
          keywords: ['żona', 'sąsiad', 'znajomy'],
          questionFragment: 'kto może potwierdzić Pana obecność tego wieczoru',
        },
      ],
      availableTopics: [
        'chronologia dnia 25.06.1998',
        'osoby towarzyszące podejrzanemu',
        'miejsce pobytu wieczorem',
      ],
    },
    S2: {
      text: 'proszę opisać cel wizyty w Gdyni oraz godziny obecności w klubie Sunrise, a także kim były osoby Panu towarzyszące.',
      expectedFacts: [
        {
          key: 'cel_gdynia',
          label: 'cel wizyty w Gdyni',
          keywords: ['wakacje', 'rodzina', 'siostra', 'urodziny'],
          questionFragment: 'jaki był cel Pana wizyty w Gdyni 25.06',
        },
      ],
      availableTopics: [
        'cel podróży do Gdyni',
        'osoby towarzyszące',
        'sposób podróży (auto, pociąg)',
      ],
    },
    S3: {
      text: 'proszę podać osoby z którymi jadł Pan kolację w restauracji Belvedere oraz konkretne godziny wejścia i wyjścia.',
      expectedFacts: [
        {
          key: 'towarzysze_belvedere_szcz',
          label: 'osoby na kolacji',
          keywords: ['koledzy z UOP', 'byli oficerowie', 'emerytowani'],
          questionFragment: 'proszę wymienić osoby z którymi jadł Pan kolację',
        },
      ],
      availableTopics: [
        'nazwiska towarzyszy z kolacji',
        'temat rozmów przy stole',
      ],
    },
    S4: {
      text: 'proszę podać partnerów golfowych 25.06 oraz opisać przebieg dnia od godziny 17:00 do momentu powrotu do domu.',
      expectedFacts: [
        {
          key: 'partnerzy_golf_szcz',
          label: 'partnerzy golfowi',
          keywords: ['wspólnik', 'znajomy z branży', 'inwestor'],
          questionFragment: 'kim byli Pana partnerzy golfowi 25.06',
        },
      ],
      availableTopics: [
        'nazwiska partnerów golfowych',
        'godzina powrotu do Wilanowa',
        'temat rozmów przy grze',
      ],
    },
  },

  confrontationSequence: [
    'ev-gdynia',
    'ev-belvedere',
    'ev-konstancin',
    'ev-bmw',
    'ev-monitoring',
    'ev-billing',
    'ev-marriott',
    'ev-wplata',
    'ev-porzucona-bron',
  ],

  verificationQuestions: [
    {
      targetSuspectId: 'S2',
      text: 'czy w kręgach warszawskich słyszał Pan o jakichkolwiek osobach które mogły mieć motyw do zaszkodzenia Papale?',
      expectedFacts: [
        {
          key: 'plotki_zlecenie',
          label: 'wiedza o zleceniu na Papałę',
          keywords: ['plotki', 'słyszałem', 'nie wiem', 'zlecenie', 'Bogucki'],
          questionFragment: 'czy słyszał Pan w kręgach o osobach mających motyw zaszkodzenia Papale',
        },
      ],
      availableTopics: [
        'plotki krążące w półświatku',
        'osoby wskazywane jako potencjalni zleceniodawcy',
      ],
    },
    {
      targetSuspectId: 'S3',
      text: 'czy w Pana rozmowach z Papałą pojawiały się informacje o zagrożeniach ze strony konkretnych grup przestępczych?',
      expectedFacts: [
        {
          key: 'zagrozenia_papala',
          label: 'informacje o zagrożeniach dla Papały',
          keywords: ['presja', 'grupy', 'zagrożenia', 'dokumenty', 'lista'],
          questionFragment: 'czy Papała mówił Panu o zagrożeniach ze strony konkretnych grup',
        },
      ],
      availableTopics: [
        'lista osób do rozpracowania',
        'presja na Papałę',
        'dokumenty Papały które zniknęły',
      ],
    },
    {
      targetSuspectId: 'S4',
      text: 'czy w Pana kontaktach biznesowych pojawiały się osoby powiązane z półświatkiem które mogły mieć powody obawiać się reform Papały?',
      expectedFacts: [
        {
          key: 'kontakty_polswiat',
          label: 'kontakty z półświatkiem',
          keywords: ['ochroniarze', 'Bogucki', 'firma ochroniarska', 'wykonawcy'],
          questionFragment: 'czy zna Pan osoby z półświatka które obawiały się reform Papały',
        },
      ],
      availableTopics: [
        'osoby powiązane z firmą Ryszard-Sec',
        'sylwester 1997 i osoby obecne',
        'nieformalne kontakty biznesowe',
      ],
    },
  ],

  verdictTemplate:
    'Po zgromadzeniu i przedstawieniu materiału dowodowego stwierdzam, że na podstawie art. 148 §2 pkt 3 Kodeksu karnego wnoszę o postawienie zarzutu zabójstwa z motywu zasługującego na szczególne potępienie — wobec Ryszarda Boguckiego. Uzasadnienie: rejestracja czarnego BMW E34 należącego do firmy podejrzanego w miejscu zbrodni; sylwetka na monitoringu bramy sąsiedniego bloku o godz. 22:57 zgodna z wzrostem oskarżonego; billing rozmów telefonicznych 24-25.06 z osobą trzecią, której tożsamość podejrzany odmawia ujawnienia; spotkanie w Hotelu Marriott o godz. 18:45 z odbiorem koperty; wpłata 100 000 USD z konta zagranicznego 3 tygodnie po zabójstwie, bez dokumentacji zlecenia; brak weryfikowalnego alibi (żona podejrzanego zeznaje wbrew pozostałym dowodom). Alibi pozostałych trzech podejrzanych (obecność w klubie Sunrise w Gdyni, kolacja w Belvedere, gra w golfa w Konstancinie) zostało potwierdzone niezależnymi dowodami.',
};
