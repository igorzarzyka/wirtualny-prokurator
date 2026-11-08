import { CaseData } from '../types';

export const CASE_DATA_OLIMPIA: CaseData = {
  id: 'builtin-olimpia',
  caseTitle: 'Sprawa Olimpia',
  caseCode: 'KR/2025/0315/HOMO',
  synopsis: `Noc z soboty na niedzielę, 15/16 marca 2025, godz. 23:47. Wiktor Nowak (42 l.), właściciel restauracji "La Bella" przy ul. Różanej 11 w Krakowie, znaleziony martwy przez sprzątaczkę o godz. 1:00. Przyczyna zgonu: tępe uderzenie w tył głowy szklaną popielniczką marki Murano. Okno zgonu wyznaczone przez sekcję zwłok: 22:30–00:30. Brak śladów włamania — sprawca miał klucze lub wszedł przez otwarte wejście boczne.`,
  crimeDate: '2025-03-15',
  victim: {
    fullName: 'Wiktor Nowak',
    role: 'właściciel restauracji La Bella przy ul. Różanej 11 w Krakowie',
    deathTime: '22:30–00:30',
  },

  timelineConfig: {
    startHour: 19,
    endHour: 1,
    displayDate: '15.03.2025',
    crimeWindow: { start: '22:30', end: '00:30' },
  },

  mapConfig: {
    center: { lat: 50.0565, lng: 19.938 },
    zoom: 13,
  },

  knownLocations: {
    'Restauracja La Bella': { lat: 50.0552, lng: 19.9385, address: 'ul. Różana 11, Kraków' },
    'Żabka ul. Różana': { lat: 50.0554, lng: 19.9389, address: 'ul. Różana 11b, Kraków' },
    'Bar Neon': { lat: 50.0613, lng: 19.9375, address: 'ul. Szewska, Kraków' },
    'Podchorążych (Tomasz)': { lat: 50.0577, lng: 19.925, address: 'ul. Podchorążych, Kraków' },
    'Mieszkanie Artura': { lat: 50.048, lng: 19.94, address: 'ul. Krakowska 17, Kraków-Kazimierz' },
  },

  suspects: [
    {
      id: 'S1',
      fullName: 'Joanna Nowak',
      role: 'Żona ofiary',
      color: 'amber',
      gender: 'F',
      scenarioTruthful: true,
      publicProfile:
        'Była nauczycielka, 38 lat. Mężatka z Wiktorem od 15 lat. Wiedziała o romansie z Marią (kelnerką) — wybaczyła mu dwa tygodnie przed zbrodnią. Twierdziła że tego wieczoru była na wieczorze panieńskim.',
      scenarioNotes: `Joanna mówi prawdę w 100%. Alibi żelazne: bar "Neon" ul. Szewska 19:30-23:30 (monitoring + 11 świadków), taksówka Bolt do domu paragon 23:41, policja zadzwoniła o 01:15.
Ważne informacje, które ujawni gdy zostanie o to zapytana:
- W piątek słyszała kłótnię Wiktora z Arturem przez telefon: "Nie obchodzi mnie co mówi inwestor, to moja firma!"
- Wiktor był tego wieczoru spokojny, mówił że "to się w końcu rozwiąże"
- Wie że Artur kupił bilety do Meksyku na poniedziałek (Wiktor jej wspominał)
- Artur raz przy niej rzucił kieliszkiem podczas kłótni z Wiktorem — uważa go za "niestabilnego"
Można ją naciskać o romans (reaguje emocjonalnie ale utrzyma alibi).`,
    },
    {
      id: 'S2',
      fullName: 'Tomasz Bryk',
      role: 'Szef kuchni restauracji',
      color: 'cyan',
      gender: 'M',
      scenarioTruthful: true,
      publicProfile:
        'Szef kuchni, 45 lat, 8 lat w "La Bella". Miał napięte relacje z Wiktorem przez ostatni rok (obcięta premia). Dwa tygodnie temu Wiktor umorzył mu pożyczkę 15 000 PLN. Twierdzi że wyszedł z restauracji ok. 22:45.',
      scenarioNotes: `Tomasz mówi prawdę. Alibi mocne: paragon Żabka ul. Różana 11b godz. 23:02 (piwo i papierosy), sąsiad widział go wchodzącego do mieszkania na ul. Podchorążych ~23:20.
Kluczowe zeznania które ujawni:
- O ~22:40 słyszał jak Wiktor mówił do telefonu: "OK, przyjedź. Mam tu dokumenty, które musisz zobaczyć."
- Przez okno kuchenne widział o ok. 22:50 na parkingu tylnym czerwone Audi A4, numer rejestracyjny KR 7744U — to auto Artura, widział je wielokrotnie
- Artur dwa razy w tym miesiącu przychodził po zamknięciu i kłócił się z Wiktorem
- Raz Tomasz widział jak Artur uderzył pięścią w stół tak mocno że popękał
Można go naciskać o motyw (umorzenie długu), ale powie że właśnie Wiktor był dla niego dobry.`,
    },
    {
      id: 'S3',
      fullName: 'Artur Lis',
      role: 'Wspólnik restauracji (40% udziałów)',
      color: 'rose',
      gender: 'M',
      scenarioTruthful: false,
      publicProfile:
        'Wspólnik "La Bella" od 5 lat, 40 lat. Wcześniej prowadził upadłą firmę cateringową. Historia hazardu (dług 80k PLN spłacony rok temu). Twierdzi że od 21:00 był w domu. Temperamentny, w przeszłości kłótnie z Wiktorem.',
      scenarioNotes: `Artur KŁAMIE. Jego prawdziwa historia:
CHRONOLOGIA ZBRODNI:
- 19:32 — telefonował do Wiktora przez 4 min (twierdzi że "nie pamięta tej rozmowy")
- 22:15 — odebrał SMS od Wiktora: "Przyjedź do restauracji. Mam dokumenty od inwestora. Musimy porozmawiać."
- 22:18 — odpisał SMS: "OK za chwilę" (twierdzi że "nie miał telefonu przy sobie")
- 22:55 — dotarł w okolice restauracji (BTS ul. Różana/Józefińska do 00:10)
- 23:04 — wejście boczne: kamera uchwyciła sylwetkę w ciemnej kurtce i kapturze, wzrost ok. 185cm (Artur: 183cm)
- 23:47 — ostatni ping BTS przy restauracji, potem sygnał przenosi się na Podgórze
- Jego odcisk palca na butelce wina otwartej tego wieczoru (butelka była zapieczętowana przed sobotą)
- Ma bilet do Cancún na poniedziałek 17.03 (kupiony tydzień wcześniej)
ALIBI: Twierdzi że od 21:00 był w domu, żona Marta "może to potwierdzić" — ALE żona jest u matki w Gdańsku od piątku, lot KRK-GDN 14.03 godz. 16:45 (prokurator to wie).
MOTYW: Wiktor podpisał wstępną umowę z zewnętrznym inwestorem 14.03. Inwestor chciał przejąć 35% udziałów od Artura — przymusowy wykup. Artur straciłby kontrolę i miliony. Podczas kłótni stracił panowanie.
SŁABE PUNKTY DO EKSPLOATOWANIA: żona w Gdańsku (nie może potwierdzić), SMS 22:15/22:18 (o którym "nie pamięta"), BTS przy restauracji, odcisk palca na butelce otwartej w sobotę, bilet do Meksyku, auto widoczne z kuchni.`,
    },
  ],

  keyEvidence: [
    {
      id: 'ev-ofiara',
      label: 'Wiktor Nowak — ofiara',
      // Kontekst sprawy, nie materiał do konfrontacji.
      kind: 'scene',
      type: 'event',
      description: 'Właściciel restauracji La Bella. Okno zgonu 22:30–00:30. Rana od szklanej popielniczki.',
      time: '22:30',
      suspectIds: ['S1', 'S2', 'S3'],
    },
    {
      id: 'ev-popielniczka',
      label: 'Popielniczka Murano',
      type: 'evidence',
      description: 'Narzędzie zbrodni. Szkło murano. Brak odcisków palców — wytarto lub rękawiczki.',
      suspectIds: ['S1', 'S2', 'S3'],
    },
    {
      id: 'ev-kamera',
      label: 'Kamera: sylwetka 23:04',
      type: 'evidence',
      description: 'Kamera bocznego wejścia uchwyciła sylwetkę: ciemna kurtka, kaptur, wzrost ~185cm. Godzina 23:04.',
      time: '23:04',
      suspectIds: ['S3'],
      confrontation: {
        targetSuspectId: 'S3',
        text: 'kamera bocznego wejścia restauracji o godz. 23:04 uchwyciła sylwetkę w ciemnej kurtce z kapturem, wzrost około 185 cm. Pana wzrost wynosi 183 cm. Czy to Pan wszedł wtedy do restauracji?',
        expectedFacts: [
          {
            key: 'kto_na_kamerze',
            label: 'tożsamość osoby na nagraniu o 23:04',
            keywords: ['to nie ja', 'nie wiem kto', 'nie byłem', 'być może', 'ktoś inny', 'nie poznaję'],
            questionFragment: 'kto Pana zdaniem mógł być tą osobą w kapturze na nagraniu o godz. 23:04',
          },
          {
            key: 'argument_wzrostu',
            label: 'wyjaśnienie różnicy wzrostu 185 vs 183 cm',
            keywords: ['183', '185', 'wzrost', 'centymetr', 'wysok', 'niższy', 'wyższy'],
            questionFragment: 'jak wyjaśnia Pan różnicę 2 cm w wzroście między nagraniem a Pana wzrostem',
          },
          {
            key: 'kurtka_kaptur',
            label: 'czy Pan posiada ciemną kurtkę z kapturem',
            keywords: ['kurtka', 'kaptur', 'taka kurtka', 'nie noszę', 'nigdy', 'nie posiadam'],
            questionFragment: 'czy posiada Pan ciemną kurtkę z kapturem podobną do tej z nagrania',
          },
        ],
        deepeningTemplates: [
          'czy Pan posiada konkretne alibi z osobą trzecią o godz. 23:04, która mogłaby Pana zobaczyć fizycznie poza restauracją',
          'czy w nagraniu jest widoczny jakikolwiek przedmiot, gest lub cechy które wykluczałyby Pana jednoznacznie',
          'czy zna Pan kogoś z personelu lub bliskich Wiktora, kto mógłby mieć motyw i wzrost około 185 cm',
        ],
        availableTopics: [
          'jednoznaczne alibi z osobą trzecią dokładnie o godz. 23:04',
          'cechy fizyczne lub przedmioty na nagraniu wykluczające Pana',
          'inne osoby z otoczenia Wiktora pasujące do sylwetki 185 cm',
          'okoliczności posiadania ciemnej kurtki z kapturem',
          'stosunek do nagrania jako materiału dowodowego',
        ],
      },
    },
    {
      id: 'ev-bts',
      label: 'BTS S3: ul. Różana',
      type: 'evidence',
      description: 'Telefon Artura Lisa logował się do stacji BTS ul. Różana/Józefińska od 22:55 do 00:10.',
      time: '22:55',
      suspectIds: ['S3'],
      confrontation: {
        targetSuspectId: 'S3',
        text: 'dane operatora wskazują, że Pana telefon logował się do stacji BTS przy ul. Różanej między 22:55 a 00:10 — czyli dokładnie w oknie zbrodni. Jak Pan to wyjaśni, skoro twierdzi Pan że był w domu?',
        expectedFacts: [
          {
            key: 'wyjaśnienie_bts',
            label: 'wyjaśnienie obecności telefonu przy ul. Różanej',
            keywords: [
              'pomyłka',
              'pomylił',
              'błąd',
              'zostawiłem telefon',
              'nie wiem skąd',
              'manipul',
              'ktoś inny miał',
              'samochód',
              'auto',
            ],
            questionFragment:
              'jak wyjaśnia Pan, że Pana telefon logował się do BTS przy ul. Różanej między 22:55 a 00:10',
          },
          {
            key: 'gdzie_był_telefon',
            label: 'lokalizacja telefonu w godz. 22:55-00:10',
            keywords: ['w domu', 'na komodzie', 'leżał', 'zostawiłem', 'w samochodzie', 'w aucie'],
            questionFragment: 'gdzie Pana zdaniem znajdował się telefon w trakcie godzin wskazanych przez BTS',
          },
          {
            key: 'kto_miał_dostęp',
            label: 'kto miał dostęp do telefonu',
            keywords: ['żona', 'Marta', 'nikt nie miał', 'sam miałem', 'mam ja', 'tylko ja'],
            questionFragment: 'czy ktoś inny mógł mieć fizyczny dostęp do Pana telefonu w tym czasie',
          },
        ],
        deepeningTemplates: [
          'czy potrafi Pan przedstawić billing rozmów z tego wieczoru pokazujący lokalizację innego BTS niż Różana',
          'czy między 22:55 a 00:10 wykonywał Pan jakieś rozmowy lub wysyłał SMS — z których inna stacja BTS Pana zlokalizuje',
          'czy może Pan wyjaśnić dlaczego nikt z domowników nie potwierdza, że telefon leżał na komodzie cały wieczór',
        ],
        availableTopics: [
          'billing operatora z innego BTS w godz. 22:55-00:10',
          'aktywność telefonu (połączenia, SMS, dane) w oknie zbrodni',
          'sparowane urządzenia mogące potwierdzić lokalizację telefonu',
          'osoba która widziała telefon na komodzie cały wieczór',
          'inne wyjaśnienie logowania BTS Różana niż pomyłka',
        ],
      },
    },
    {
      id: 'ev-sms',
      label: 'SMS Wiktora do S3',
      type: 'evidence',
      description:
        'SMS z telefonu ofiary do Artura Lisa 22:15: "Przyjedź do restauracji. Mam dokumenty od inwestora. Musimy porozmawiać." Odpowiedź S3 22:18: "OK za chwilę".',
      time: '22:15',
      suspectIds: ['S3'],
      confrontation: {
        targetSuspectId: 'S3',
        text: 'o godz. 22:15 otrzymał Pan SMS od ofiary o treści: «Przyjedź do restauracji. Mam dokumenty od inwestora. Musimy porozmawiać». O 22:18 odpisał Pan: «OK za chwilę». Czy stawił się Pan w restauracji?',
        expectedFacts: [
          {
            key: 'pamiętanie_sms',
            label: 'pamiętanie otrzymania SMS od ofiary',
            keywords: ['nie pamiętam', 'nie czytałem', 'nie widziałem', 'pamiętam', 'tak pamiętam', 'czytałem'],
            questionFragment: 'czy Pan pamięta otrzymanie SMS od Wiktora o godz. 22:15 i napisanie odpowiedzi o 22:18',
          },
          {
            key: 'kto_odpisał',
            label: 'autor odpowiedzi z 22:18',
            keywords: ['ja odpisałem', 'odpisałem', 'żona', 'machnęła', 'nie ja', 'ktoś inny', 'może żona'],
            questionFragment:
              'kto napisał odpowiedź "OK za chwilę" z Pana telefonu o 22:18, skoro twierdzi Pan że telefon leżał na komodzie',
          },
          {
            key: 'stawienie_w_restauracji',
            label: 'czy stawił się w restauracji po SMS',
            keywords: ['nie pojechałem', 'nie stawiłem', 'nie byłem', 'byłem w domu', 'nie pojechałem do restauracji'],
            questionFragment: 'czy stawił się Pan w restauracji La Bella zgodnie z prośbą zawartą w SMS od ofiary',
          },
        ],
        deepeningTemplates: [
          'jakie dokumenty od inwestora miał Wiktor na myśli pisząc do Pana o godz. 22:15 — czy zna Pan ich treść',
          'czy w sobotę po godz. 22:15 wymieniał Pan jeszcze jakiekolwiek wiadomości z Wiktorem lub innymi osobami',
          'czy Pana telefon był sparowany z innym urządzeniem (smartwatch, samochód, komputer) które mogłoby potwierdzić jego lokalizację',
        ],
        availableTopics: [
          'treść dokumentów inwestorskich które miał Wiktor o 22:15',
          'inne wiadomości / kontakty z Wiktorem w sobotę wieczorem',
          'autor odpowiedzi "OK za chwilę" o 22:18',
          'rola żony lub innych domowników w obsłudze telefonu',
          'osobiste relacje z Wiktorem w tygodniu przed śmiercią',
        ],
      },
    },
    {
      id: 'ev-paragon',
      label: 'Paragon Tomasz: Żabka 23:02',
      type: 'evidence',
      description: 'Paragon z Żabki ul. Różana 11b, godz. 23:02. Alibi szefa kuchni Tomasza Bryka.',
      time: '23:02',
      suspectIds: ['S2'],
      confrontation: {
        targetSuspectId: 'S2',
        text: 'paragon ze sklepu Żabka przy ul. Różanej 11b o godz. 23:02 potwierdza Pana obecność tam. Czy może Pan opisać dokładną trasę z restauracji do tego sklepu i co Pan kupił?',
        expectedFacts: [
          {
            key: 'trasa_do_żabki',
            label: 'trasa pieszo restauracja → Żabka',
            keywords: ['pieszo', 'piechotą', 'Różaną', 'tylnymi drzwiami', 'tylnym wejściem', 'minut'],
            questionFragment:
              'jaką dokładnie trasą szedł Pan z restauracji La Bella do sklepu Żabka i jak długo to trwało',
          },
          {
            key: 'zakupy_w_żabce',
            label: 'co Pan kupił w Żabce',
            keywords: ['piwo', 'Tyskie', 'papieros', 'Marlboro', 'tytoń', 'piwa'],
            questionFragment: 'co konkretnie Pan kupił w sklepie Żabka i czy posiada Pan ten paragon przy sobie',
          },
          {
            key: 'godz_wyjścia_restauracji',
            label: 'godzina opuszczenia restauracji',
            keywords: ['22:45', '22:50', '22:40', 'koło 23', 'przed 23', 'po 22:30'],
            questionFragment: 'o której godzinie konkretnie opuścił Pan restaurację La Bella przed pójściem do Żabki',
          },
        ],
        deepeningTemplates: [
          'czy w drodze do Żabki spotkał Pan jakichkolwiek znajomych lub osoby z personelu restauracji',
          'czy zauważył Pan kogoś jeszcze wchodzącego lub wychodzącego z La Bella w trakcie Pana zmiany',
          'czy podczas zamykania kuchni miał Pan kontakt z Wiktorem — w jakim był nastroju i o czym rozmawialiście',
        ],
        availableTopics: [
          'osoby spotkane w drodze restauracja → Żabka',
          'klienci lub goście obecni w La Bella po godz. 22:00',
          'ostatnia rozmowa z Wiktorem przed wyjściem (nastrój, treść)',
          'osoby pozostające w restauracji po wyjściu szefa kuchni',
          'kamery monitoringu w okolicy trasy Żabka → Podchorążych',
        ],
      },
    },
    {
      id: 'ev-neon',
      label: 'Bar Neon: Joanna 19:30–23:30',
      type: 'evidence',
      description: 'Monitoring baru Neon ul. Szewska + 11 świadków potwierdzają obecność Joanny Nowak 19:30–23:30.',
      time: '19:30',
      suspectIds: ['S1'],
      confrontation: {
        targetSuspectId: 'S1',
        text: 'monitoring baru Neon przy ul. Szewskiej oraz 11 świadków potwierdza Pani obecność tam od godz. 19:30 do 23:30. O której konkretnie wyszła Pani z baru i w jaki sposób wróciła do domu?',
        expectedFacts: [
          {
            key: 'godz_wyjścia_baru',
            label: 'godzina wyjścia z baru Neon',
            keywords: ['23:30', '23:25', '23:35', 'tuż przed 23', 'pół do', 'wpół'],
            questionFragment: 'o której konkretnie godzinie wyszła Pani z baru Neon',
          },
          {
            key: 'środek_powrotu',
            label: 'sposób powrotu do domu',
            keywords: ['Bolt', 'Boltem', 'taksówk', 'uber', 'taxi'],
            questionFragment: 'w jaki sposób wracała Pani z baru do domu',
          },
          {
            key: 'godz_powrotu_dom',
            label: 'godzina dotarcia do domu',
            keywords: ['23:41', '23:40', '23:45', '00:00', 'północy'],
            questionFragment: 'o której godzinie konkretnie dotarła Pani do swojego mieszkania',
          },
          {
            key: 'paragon_taksówki',
            label: 'paragon lub potwierdzenie taksówki',
            keywords: ['paragon mam', 'mam paragon', 'rachunek', 'potwierdzenie', 'mam to', 'mogę pokazać'],
            questionFragment: 'czy zachowała Pani paragon lub potwierdzenie z taksówki',
          },
        ],
        deepeningTemplates: [
          'jaki konkretnie był nastrój męża podczas Państwa ostatniej rozmowy przed wyjściem na wieczór panieński',
          'czy między 23:30 a 01:15 dzwonił do Pani Wiktor lub Pani próbowała się z nim skontaktować — i o której',
          'czy mąż wspominał kiedykolwiek że spodziewa się gości w sobotę wieczorem w restauracji',
          'czy gdy wróciła Pani do mieszkania, zauważyła Pani coś nietypowego — światła, otwarte drzwi, kogoś nieznajomego',
        ],
        availableTopics: [
          'kontakt telefoniczny z mężem przed/po wieczorze panieńskim',
          'stan mieszkania po powrocie (światła, drzwi, ślady)',
          'spotkania męża planowane na sobotę wieczór',
          'koleżanki z baru opuszczające bar po Pani',
          'czas spędzony w mieszkaniu między powrotem a telefonem policji',
        ],
      },
    },
    {
      id: 'ev-odcisk',
      label: 'Odcisk S3 na butelce wina',
      type: 'evidence',
      description:
        'Odcisk palca Artura Lisa na butelce wina otwartej tego wieczoru. Sommelier potwierdza: butelka była zapieczętowana i nie otwierana przed sobotą.',
      suspectIds: ['S3'],
      confrontation: {
        targetSuspectId: 'S3',
        text: 'na butelce wina otwartej w noc zbrodni znaleziono Pana odcisk palca. Sommelier zeznał, że butelka była zapieczętowana i nie otwierana przed sobotą wieczorem. Jak Pana odcisk znalazł się na tej butelce?',
        expectedFacts: [
          {
            key: 'wyjaśnienie_odcisku',
            label: 'wyjaśnienie obecności odcisku',
            keywords: [
              'piątek',
              'wcześniej',
              'omawialiśmy',
              'omawiałem',
              'dotykałem',
              'może wtedy',
              'nie pamiętam',
              'pomylił',
            ],
            questionFragment:
              'jak wyjaśnia Pan obecność własnego odcisku palca na butelce wina otwartej dopiero w sobotę',
          },
          {
            key: 'wizyta_w_piątek',
            label: 'obecność w restauracji w piątek',
            keywords: ['w piątek', 'piątek po południu', 'piątek wieczór', 'omawialiśmy zamówienia'],
            questionFragment:
              'kiedy ostatni raz przed sobotą był Pan w restauracji La Bella i czego dotyczyła ta wizyta',
          },
          {
            key: 'kontestacja_sommeliera',
            label: 'kontestacja zeznań sommeliera',
            keywords: [
              'mógł się pomylić',
              'pomyłka sommeliera',
              'sommelier się myli',
              'może się mylić',
              'data otwarcia',
            ],
            questionFragment:
              'czy sugeruje Pan, że sommelier mylił się co do daty otwarcia butelki, i na jakiej podstawie',
          },
        ],
        deepeningTemplates: [
          'kto poza Panem miał swobodny dostęp do piwniczki i regałów z winem w sobotę po południu',
          'czy w piątek wieczorem podpisywaliście Państwo z Wiktorem jakieś dokumenty — gdzie i kto był obecny',
          'czy zna Pan ekspertyzę daktyloskopijną — wiek odcisku można datować, na jak dawno Pan twierdzi że został zostawiony',
        ],
        availableTopics: [
          'osoby z dostępem do piwniczki / regałów wina w sobotę',
          'obecność w restauracji w piątek przed sobotą',
          'kontestacja zeznań sommeliera lub ekspertyzy daktyloskopijnej',
          'zwyczaje degustacji wina i kontaktu z butelkami',
          'cel ostatniej wizyty w piątek (umowy, dokumenty, dyskusja)',
        ],
      },
    },
    {
      id: 'ev-meksyk',
      label: 'Bilet S3: Kraków→Cancún',
      type: 'evidence',
      description: 'Artur Lis miał lot do Cancún w Meksyku w poniedziałek 17.03. Bilety kupione tydzień wcześniej.',
      suspectIds: ['S3'],
      confrontation: {
        targetSuspectId: 'S3',
        text: 'tydzień przed zbrodnią kupił Pan bilet lotniczy Kraków → Cancún z datą wylotu na poniedziałek 17 marca — dwa dni po śmierci wspólnika. Dlaczego dokładnie wtedy zaplanował Pan wyjazd?',
        expectedFacts: [
          {
            key: 'cel_wyjazdu_meksyk',
            label: 'cel wyjazdu do Cancún',
            keywords: ['wakacje', 'urlop', 'odpoczynek', 'wypoczynek', 'turystyka', 'plaża'],
            questionFragment: 'jaki był cel Pana wyjazdu do Cancún i z kim Pan planował tam być',
          },
          {
            key: 'kiedy_kupiono_bilet',
            label: 'okoliczności zakupu biletu',
            keywords: ['tydzień wcześniej', 'na tydzień przed', 'promocja', 'okazja', 'sprzedaż'],
            questionFragment: 'czy może Pan podać dokładną datę zakupu biletu i czy ten zakup był wcześniej planowany',
          },
          {
            key: 'kto_wiedział_o_locie',
            label: 'kto wiedział o planowanym wyjeździe',
            keywords: [
              'żona wiedziała',
              'Marta wiedziała',
              'Wiktor wiedział',
              'wspomniałem komuś',
              'nikt nie wiedział',
            ],
            questionFragment: 'czy Wiktor Nowak lub ktoś z bliskich wiedział o planowanym wyjeździe do Meksyku',
          },
        ],
        deepeningTemplates: [
          'czy w okresie zakupu biletu (tydzień przed śmiercią Wiktora) miał Pan jakieś rozmowy z bankiem na temat przelewów zagranicznych',
          'czy bilet był na nazwisko Pana i żony, czy tylko Pana — a w drugim wypadku jak Pan to wyjaśnia',
          'gdzie konkretnie zamierzał Pan zatrzymać się w Cancún i czy hotel jest opłacony z góry — bezzwrotny czy zwrotny',
        ],
        availableTopics: [
          'historia rozmów z bankiem o przelewach zagranicznych przed lotem',
          'pasażerowie biletu (tylko Pan, czy z rodziną)',
          'plan pobytu w Cancún (hotel, długość, ubezpieczenie)',
          'finansowanie wyjazdu (gotówka, karta, kredyt)',
          'wiedza Wiktora lub bliskich o planowanym wyjeździe',
        ],
      },
    },
  ],

  // Pytania szczegółowe dla każdego podejrzanego.
  szczegolowePerSuspect: {
    S1: {
      text: 'proszę podać konkretne nazwiska 3-4 osób z baru Neon które mogłyby potwierdzić Pani obecność tam, oraz numer telefonu kierowcy taksówki Bolt, którym Pani wracała.',
      expectedFacts: [
        {
          key: 'nazwiska_z_baru',
          label: 'konkretne nazwiska 3-4 osób z baru Neon',
          keywords: ['Wiśniewsk', 'Kowalsk', 'Dąbrowsk', 'Anna', 'Magda', 'Karolin', 'Ola'],
          questionFragment:
            'proszę podać nazwiska 3-4 koleżanek obecnych z Panią w barze Neon, które mogą potwierdzić obecność',
        },
        {
          key: 'tel_kierowcy_bolt',
          label: 'numer telefonu lub identyfikator kierowcy Bolt',
          keywords: [
            'numer kierowcy',
            'tel kierowcy',
            'telefon kierowcy',
            'nazwisko kierowcy',
            'na paragonie',
            'jest na paragonie',
          ],
          questionFragment: 'czy zna Pani numer telefonu, nazwisko lub identyfikator kierowcy taksówki Bolt',
        },
        {
          key: 'identyfikator_taksówki',
          label: 'numer rejestracyjny lub identyfikator pojazdu Bolt',
          keywords: ['numer rejestrac', 'rej. taksówki', 'tablice', 'identyfikator'],
          questionFragment: 'czy zna Pani numer rejestracyjny taksówki Bolt którą wracała Pani do domu',
        },
      ],
      deepeningTemplates: [
        'czy któraś z koleżanek z baru może mieć w telefonie zdjęcie ze wspólnego wieczoru z timestamp',
        'czy w trakcie wieczoru panieńskiego dzwoniła Pani do męża, lub on do Pani — i o których godzinach',
        'czy z baru Neon wyszłyście razem wszystkie, czy każda osobno — i kto najpóźniej wyszedł po Pani',
      ],
      availableTopics: [
        'kontakt z mężem podczas wieczoru panieńskiego',
        'sposób kolejności wyjścia z baru (razem czy osobno)',
        'media z wieczoru (zdjęcia, video) możliwe do okazania',
        'inne miejsca odwiedzane przez grupę poza barem Neon',
        'koszt wieczoru i sposób płatności (paragony do okazania)',
      ],
    },
    S2: {
      text: 'proszę podać dokładny numer rejestracyjny czerwonego Audi, które Pan widział na parkingu o godz. 22:50, oraz nazwisko sąsiada który widział Pana wracającego do mieszkania na Podchorążych.',
      expectedFacts: [
        {
          key: 'numer_audi',
          label: 'numer rejestracyjny czerwonego Audi',
          keywords: ['KR 7744', 'KR7744', '7744U', 'rejestracj'],
          questionFragment: 'proszę podać dokładny numer rejestracyjny czerwonego Audi widzianego na parkingu',
        },
        {
          key: 'nazwisko_sąsiada',
          label: 'nazwisko sąsiada potwierdzającego powrót do mieszkania',
          keywords: ['Kowalsk', 'sąsiad', 'pan Kowalski', 'mieszkanie 14', 'pan z mieszkania'],
          questionFragment:
            'proszę podać nazwisko sąsiada który widział Pana wracającego do mieszkania na Podchorążych',
        },
        {
          key: 'godz_powrotu_dom_tomasz',
          label: 'godzina wejścia do mieszkania na Podchorążych',
          keywords: ['23:20', '23:15', '23:25', 'około 23:20', 'przed 23:30'],
          questionFragment: 'o której godzinie konkretnie dotarł Pan do mieszkania na Podchorążych',
        },
      ],
      deepeningTemplates: [
        'czy poza panem Kowalskim widziało Pana na klatce schodowej ktokolwiek inny — może kamery monitoringu',
        'czy w drodze powrotnej z Żabki spotkał Pan kogoś znajomego lub mijał miejsce gdzie kamera mogłaby Pana zarejestrować',
        'czy w tym samym tygodniu widywał Pan to czerwone Audi na parkingu restauracji jeszcze w innych dniach',
      ],
      availableTopics: [
        'monitoring na trasie restauracja → Żabka → Podchorążych',
        'historia widywania czerwonego Audi pod restauracją (inne dni)',
        'inne osoby z personelu kuchni potwierdzające obecność Audi',
        'zwyczaje Wiktora dotyczące zamykania restauracji',
        'kontakt zawodowy lub osobisty z Arturem Lisem w ostatnim tygodniu',
      ],
    },
    S3: {
      text: 'proszę podać dokładny adres Pana miejsca zamieszkania oraz numer telefonu osoby, z którą można skontaktować się celem potwierdzenia Pana obecności w domu między 21:00 a 00:30.',
      expectedFacts: [
        {
          key: 'adres_zamieszkania',
          label: 'dokładny adres zamieszkania Artura',
          keywords: ['Krakowsk', 'Krakowska 17', 'mieszkanie 4', 'adres'],
          questionFragment: 'proszę podać dokładny adres Pana miejsca zamieszkania',
        },
        {
          key: 'tel_potwierdzenia',
          label: 'numer telefonu osoby która potwierdzi obecność w domu',
          keywords: ['numer żony', 'tel żony', 'numer Marty', 'tel Marty', 'mam w kontaktach', 'numer telefonu żony'],
          questionFragment:
            'proszę podać numer telefonu osoby, która może potwierdzić Pana obecność w domu między 21:00 a 00:30',
        },
        {
          key: 'inni_świadkowie_domu',
          label: 'inni świadkowie potwierdzający obecność w domu',
          keywords: ['sąsiad', 'kurier', 'listonosz', 'ktoś widział', 'ktoś dzwonił do drzwi'],
          questionFragment:
            'czy ktokolwiek inny poza żoną mógł zauważyć Pana obecność w domu (sąsiad, kurier, telefon)',
        },
      ],
      deepeningTemplates: [
        'co konkretnie Pan oglądał w telewizji w godzinach 21:00 do 00:30 — programy, stacje, najważniejsze momenty',
        'czy w tym czasie korzystał Pan z internetu, bankowości, komunikatorów — z których można odtworzyć timestampy',
        'czy zamawiał Pan tego wieczoru jedzenie z dostawą, lub odbierał paczki — kurier mógłby Pana zobaczyć',
      ],
      availableTopics: [
        'konkretne treści oglądane w telewizji (programy, kanały)',
        'aktywność cyfrowa pozostawiająca timestampy (banki, komunikatory)',
        'dostawy lub paczki z kurierem w godz. 21:00-00:30',
        'kontakt telefoniczny z żoną Martą w Gdańsku',
        'jakikolwiek wyjazd z domu w tym oknie (zakupy, śmieci, papierosy)',
      ],
    },
  },

  // Kolejność dowodów w konfrontacji.
  confrontationSequence: ['ev-neon', 'ev-paragon', 'ev-bts', 'ev-sms', 'ev-kamera', 'ev-odcisk', 'ev-meksyk'],

  // Pytania weryfikacyjne do świadków między konfrontacjami.
  verificationQuestions: [
    {
      targetSuspectId: 'S2',
      text: 'czy podczas Pana zmiany w kuchni lub w drodze do Żabki zauważył Pan jakieś nietypowe lub znane Panu pojazdy zaparkowane w okolicy restauracji, oraz osoby przy nich?',
      expectedFacts: [
        {
          key: 'pojazdy_w_okolicy',
          label: 'pojazdy widziane przy restauracji',
          keywords: ['Audi', 'czerwon', 'samochód', 'auto', 'pojazd', 'nie widziałem żadn', 'nie zauważyłem'],
          questionFragment: 'czy widział Pan jakieś pojazdy zaparkowane w okolicy restauracji lub w drodze do Żabki',
        },
        {
          key: 'identyfikacja_pojazdu',
          label: 'identyfikacja widzianego pojazdu (marka/numer)',
          keywords: ['KR 7744', '7744U', 'numer rejestracyjny', 'marka', 'Audi A4'],
          questionFragment: 'jeśli widział Pan jakiś pojazd, czy zna Pan jego markę lub numer rejestracyjny',
        },
        {
          key: 'osoby_przy_pojeździe',
          label: 'osoby widziane przy pojazdach',
          keywords: ['nie widziałem nikogo', 'nikogo', 'kierowca', 'osoba', 'sylwetka'],
          questionFragment: 'czy zauważył Pan kogoś wchodzącego, wychodzącego lub stojącego przy widzianym pojeździe',
        },
      ],
      deepeningTemplates: [
        'czy poza Audi widział Pan inne pojazdy na parkingu tylnym tego wieczoru',
        'czy auto Artura Lisa miało jakieś charakterystyczne cechy zewnętrzne — naklejki, uszkodzenia, antena',
        'czy ekipa kuchenna obok Pana również widziała to auto i mogłaby je potwierdzić',
      ],
      availableTopics: [
        'inne pojazdy na parkingu tylnym restauracji o 22:50',
        'charakterystyczne cechy zewnętrzne Audi (naklejki, uszkodzenia)',
        'członkowie ekipy kuchni mogący potwierdzić obecność auta',
        'częstotliwość widywania tego Audi pod restauracją w przeszłości',
        'osoba wsiadająca / wysiadająca z Audi w tym dniu',
      ],
    },
    {
      targetSuspectId: 'S1',
      text: 'czy w tygodniu przed śmiercią męża słyszała Pani lub była Pani świadkiem jakiejkolwiek rozmowy telefonicznej lub osobistej między mężem a Panem Lisem, oraz czy mąż wspominał o planach lub spotkaniach na sobotę?',
      expectedFacts: [
        {
          key: 'rozmowy_mąż_lis',
          label: 'rozmowy telefoniczne lub osobiste męża z Panem Lisem',
          keywords: [
            'kłótnia',
            'kłócili',
            'rozmawiali',
            'krzyczał',
            'inwestor',
            'firma',
            'nie pamiętam takich rozmów',
            'nie słyszałam',
          ],
          questionFragment:
            'czy słyszała Pani jakąkolwiek rozmowę telefoniczną lub osobistą między mężem a Panem Lisem w tygodniu przed śmiercią',
        },
        {
          key: 'plany_meza_sobota',
          label: 'plany męża na sobotni wieczór',
          keywords: ['spotkanie', 'sobota', 'planował', 'umawiał', 'inwestor', 'restauracj', 'nic nie mówił'],
          questionFragment: 'czy mąż wspominał o planowanym spotkaniu lub innych planach na sobotni wieczór',
        },
        {
          key: 'nastrój_meza_tygodnia',
          label: 'nastrój męża w tygodniu przed śmiercią',
          keywords: ['zaniepokojony', 'zdenerwowany', 'spokojny', 'rozwiąże', 'normalny', 'jak zawsze'],
          questionFragment: 'jak Pani opisuje stan emocjonalny męża w tygodniu przed śmiercią',
        },
      ],
      deepeningTemplates: [
        'czy mąż wspominał Pani że kupował coś nietypowego (dokumenty, sejf, zabezpieczenia) w tygodniu przed śmiercią',
        'czy w piątek lub sobotę widziała Pani u męża jakieś dokumenty inwestorskie lub umowy',
        'jak Pani małżonek zwykł reagować na konflikty z Panem Lisem — czy zdarzało się że bał się o swoje bezpieczeństwo',
      ],
      availableTopics: [
        'nietypowe zakupy / przygotowania męża w tygodniu przed śmiercią',
        'dokumenty inwestorskie widziane u męża w domu',
        'obawy męża o swoje bezpieczeństwo w kontekście Pana Lisa',
        'inne osoby których mąż mówił że spotka w sobotę',
        'plan męża na poniedziałek 17.03 (rozmowy, spotkania, dokumenty)',
      ],
    },
    {
      targetSuspectId: 'S2',
      text: 'tuż przed wyjściem z restauracji o 22:45, czy słyszał Pan rozmowę telefoniczną ofiary lub widział Pan kogoś jeszcze w lokalu poza personelem?',
      expectedFacts: [
        {
          key: 'rozmowa_ofiary_telefon',
          label: 'rozmowa telefoniczna Wiktora przed 22:45',
          keywords: ['słyszałem', 'rozmawiał', 'dokumenty', 'przyjedź', 'pisał'],
          questionFragment: 'co konkretnie usłyszał Pan z rozmowy telefonicznej Wiktora tuż przed wyjściem',
        },
        {
          key: 'osoby_w_lokalu',
          label: 'osoby w restauracji poza personelem',
          keywords: ['nikogo nie widziałem', 'tylko personel', 'tylko kucharze', 'kelner', 'klientów już nie było'],
          questionFragment: 'czy w restauracji o godz. 22:45 byli jakiś klienci lub osoby spoza personelu',
        },
        {
          key: 'stan_wiktora',
          label: 'stan emocjonalny ofiary przed wyjściem',
          keywords: ['był spokojny', 'spokojny', 'zdenerwowany', 'zaniepokojony', 'zwyczajny', 'normalny'],
          questionFragment: 'jak Pan ocenia stan emocjonalny Wiktora w chwili Pana wyjścia z restauracji',
        },
      ],
      deepeningTemplates: [
        'czy Wiktor mówił komuś z personelu o spodziewanym spotkaniu lub o powodzie tego późnego pobytu w restauracji',
        'czy po Pana wyjściu Wiktor zamykał kuchnię sam, czy ktoś z personelu został z nim po godz. 22:45',
        'czy zauważył Pan w restauracji jakieś dokumenty, dyski, dokumentację finansową, którymi Wiktor się zajmował',
      ],
      availableTopics: [
        'rozmowy Wiktora z personelu o spodziewanym spotkaniu',
        'inni członkowie personelu pozostający z Wiktorem po 22:45',
        'dokumenty finansowe lub dyski widziane u Wiktora w restauracji',
        'zwyczaje zamykania restauracji w sobotę wieczorem',
        'zmiana zachowania Wiktora w ostatnich dniach przed śmiercią',
      ],
    },
    {
      targetSuspectId: 'S1',
      text: 'czy mąż wspominał Pani kiedykolwiek o napięciach z Panem Lisem na tle finansowym, w szczególności o długach hazardowych lub planach zmiany właścicielskiej?',
      expectedFacts: [
        {
          key: 'długi_hazardowe',
          label: 'wiedza o długach hazardowych Artura',
          keywords: ['hazard', 'długi', 'hazardow', 'problemy finansowe', 'zadłużenie'],
          questionFragment: 'czy mąż wspominał Pani o długach hazardowych Pana Lisa lub innych problemach finansowych',
        },
        {
          key: 'zmiana_właścicielska',
          label: 'plany zmiany właścicielskiej w restauracji',
          keywords: ['inwestor', 'przejęcie', 'udziały', '35%', '40%', 'wykup'],
          questionFragment:
            'czy mąż mówił o planach zmiany struktury właścicielskiej restauracji lub przejęciu udziałów',
        },
        {
          key: 'napięcia_finansowe_szczegóły',
          label: 'konkretne napięcia z Lisem na tle pieniędzy',
          keywords: ['kłótnie o pieniądze', 'pieniądze', 'finanse', 'spory finansowe', 'PLN'],
          questionFragment: 'jakie konkretne napięcia finansowe między mężem a Panem Lisem zna Pani z relacji męża',
        },
      ],
      deepeningTemplates: [
        'czy mąż wspominał kiedyś czy myślał o wykupieniu udziałów Pana Lisa lub odwrotnie',
        'czy widziała Pani w domu jakieś dokumenty bankowe, umowy lub korespondencję z prawnikiem dotyczącą restauracji',
        'czy Wiktor zostawił Pani jakieś instrukcje na wypadek nagłej sytuacji — testament, dokumenty, hasła',
      ],
      availableTopics: [
        'plany wykupu udziałów (mąż przejmuje vs Lis przejmuje)',
        'dokumenty bankowe lub prawne dotyczące restauracji w domu',
        'instrukcje awaryjne męża (testament, hasła, dokumenty)',
        'rola żony Marty Lisa w obecnym sporze',
        'kontakt z prawnikiem rodziny w ostatnim miesiącu',
      ],
    },
  ],

  verdictTemplate:
    'Po zgromadzeniu i przedstawieniu materiału dowodowego stwierdzam, że na podstawie art. 148 §1 Kodeksu karnego wnoszę o postawienie zarzutu zabójstwa Wiktora Nowaka — wobec Artura Lisa. Uzasadnienie: lokalizacja telefonu podejrzanego w stacji BTS przy ul. Różanej między 22:55 a 00:10 — w oknie zbrodni; nagranie kamery o godz. 23:04 ukazujące sylwetkę zgodną z parametrami fizycznymi podejrzanego; odcisk palca Artura Lisa na butelce wina otwartej dopiero w noc zbrodni; SMS od ofiary o 22:15 i potwierdzenie stawienia się; bilet do Cancún z datą wylotu na 17 marca, kupiony tydzień przed zbrodnią — wskazujący na premedytację i plan ucieczki. Sprzeczność tych dowodów z deklaracją obecności w domu — wraz z faktem, że żona podejrzanego od 14 marca przebywa u rodziny w Gdańsku — uniemożliwia potwierdzenie alibi przez kogokolwiek.',
};
