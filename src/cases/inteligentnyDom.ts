import { CaseData } from '../types';

/** Sprawa fikcyjna, zainspirowana prawdziwą sprawą z USA (2015): dane z opaski fitness ofiary
 *  i z systemu alarmowego domu obaliły wersję męża o napadzie zamaskowanego intruza.
 *  Sprawa jest wyłącznie DANYMI — bez skryptu przesłuchania (prokurator wyprowadza pytania
 *  i werdykt z materiału). Notatki scenariusza czyta tylko symulacja w trybie automatycznym. */
export const CASE_DATA_INTELIGENTNY_DOM: CaseData = {
  id: 'builtin-inteligentny-dom',
  caseTitle: 'Dom, który pamiętał',
  caseCode: 'PO/2025/1121/DOM',
  synopsis: `Piątek 21 listopada 2025 r., godz. 20:02. Michał Rudnicki (38 l.) dzwoni na numer 112: do jego domu przy ul. Strzeszyńskiej 112 w Poznaniu wtargnął zamaskowany mężczyzna, obezwładnił go i związał, a jego żonę, architektkę Ewelinę Rudnicką (35 l.), udusił. Policja weszła do domu o 20:15. Przyczyna zgonu: uduszenie cienkim przewodem. Okno zgonu według sekcji: 19:00–20:00. Dom jest „inteligentny”: system sam zapisuje otwarcia drzwi i bramy garażowej, a ofiara nosiła opaskę sportową z pomiarem tętna. Sprawa fikcyjna, zainspirowana prawdziwą sprawą z USA (2015), w której dane z opaski fitness ofiary i z alarmu domu obaliły wersję męża o napadzie zamaskowanego intruza.`,
  crimeDate: '2025-11-21',
  victim: {
    fullName: 'Ewelina Rudnicka',
    role: 'architektka, współwłaścicielka pracowni „Rudnicka & Sikora”',
    deathTime: '19:00–20:00',
  },

  timelineConfig: {
    startHour: 17,
    endHour: 22,
    displayDate: '21.11.2025',
    crimeWindow: { start: '19:00', end: '20:00' },
  },

  mapConfig: {
    center: { lat: 52.425, lng: 16.93 },
    zoom: 12,
  },

  knownLocations: {},

  suspects: [
    {
      id: 'S1',
      fullName: 'Michał Rudnicki',
      role: 'mąż ofiary, programista',
      color: 'amber',
      gender: 'M',
      genderConfirmed: true,
      publicProfile:
        '38 lat, programista w firmie software’owej, mąż ofiary od 9 lat. Sam zaprojektował i skonfigurował system inteligentnego domu przy ul. Strzeszyńskiej 112 (ma konto administratora). Zgłosił napad na numer 112 o 20:02; twierdzi, że zamaskowany napastnik związał go opaskami zaciskowymi.',
      scenarioTruthful: false,
      scenarioNotes: `Michał KŁAMIE — to on zabił żonę i upozorował napad.
PRAWDA (tylko dla Ciebie):
- Od pół roku jesteś w związku z Karoliną Majewską. Ewelina się o tym dowiedziała i zażądała rozwodu oraz połowy domu. 18.11 kupiłeś kartą w sklepie budowlanym przy Głogowskiej przewód zasilający, opaski zaciskowe i rękawiczki — planowałeś to od tygodnia.
- 21.11 wróciłeś do domu pięć po szóstej (pilot bramy garażowej 18:04). Od 18:31 do 18:52 Ewelina kłóciła się w salonie ze wspólnikiem, Pawłem Sikorą — słyszałeś to z gabinetu na piętrze. Od 18:55 do 19:10 miałeś wideorozmowę z Karoliną.
- Około kwadrans po siódmej zszedłeś do salonu i udusiłeś Ewelinę przewodem.
- 19:23 wyłączyłeś z telefonu czujnik drzwi tarasowych, wybiłeś szybę od środka, zabrałeś z sypialni jej pierścionek i kolczyki.
- 19:31 wyjechałeś Volvo z garażu; 19:44–19:49 nad Jeziorem Strzeszyńskim wrzuciłeś do wody worek (przewód, rękawiczki, kominiarka, biżuteria). O 19:46 napisałeś do Karoliny „Zrobione. Nie dzwoń dziś”.
- 19:57 wróciłeś, 19:59 skasowałeś z konta administratora historię zdarzeń, założyłeś sobie opaski na nadgarstki, przeciąłeś je i o 20:02 zadzwoniłeś na 112.
TWOJA WERSJA (trzymasz się jej):
- Wróciłeś pięć po szóstej i do przyjazdu policji nigdzie nie wychodziłeś; samochód cały czas stał w garażu.
- Dziesięć po siódmej, po wideorozmowie, zszedłeś na dół. W salonie był mężczyzna w kominiarce, trzymał Ewelinę. Uderzył Cię i przypiął Ci ręce opaskami do kaloryfera. Słyszałeś szamotaninę, potem uciekł przez drzwi tarasowe, wybijając szybę. Byłeś związany do około 19:55, przetarłeś opaski o kaloryfer i od razu zadzwoniłeś na 112.
- Twierdzisz, że to był Paweł Sikora: „poznałem go po głosie i po kurtce, w której był u nas wcześniej”.
- Z Karoliną łączy Cię tylko praca; po wideorozmowie o 19:10 już się z nią tego wieczoru nie kontaktowałeś. Systemu domu tego wieczoru nie dotykałeś.
- Pytany o małżeństwo — ogólniki („jak w każdym małżeństwie”).
KIEDY PĘKASZ:
- Po okazaniu zeznania sąsiadki albo GPS samochodu przyznajesz, że wyjechałeś, ale mówisz, że w szoku jeździłeś po okolicy, szukając napastnika.
- Po okazaniu worka z jeziora z Twoim odciskiem palca albo wiadomości „Zrobione” przyznajesz się wprost: planowałeś to od tygodnia, kupiłeś przewód i opaski, około kwadransa po siódmej udusiłeś Ewelinę przewodem, a potem upozorowałeś napad — szybę wybiłeś od środka, biżuterię i worek wyrzuciłeś do jeziora, skasowałeś historię w systemie, opaski założyłeś sobie sam. Powód podajesz własnymi słowami, nie przytaczając cudzych: Ewelina zażądała rozwodu i połowy domu, a Ty chciałeś być z Karoliną.
- Nigdy nie mówisz, że nie chciałeś jej zabić.`,
    },
    {
      id: 'S2',
      fullName: 'Paweł Sikora',
      role: 'wspólnik ofiary w pracowni architektonicznej',
      color: 'cyan',
      gender: 'M',
      genderConfirmed: true,
      publicProfile:
        '36 lat, architekt, wspólnik Eweliny Rudnickiej w pracowni „Rudnicka & Sikora”. Z korespondencji firmowej wynika, że od kilku tygodni wspólnicy spierali się o przyszłość pracowni. Michał Rudnicki wskazuje go jako napastnika.',
      scenarioTruthful: false,
      scenarioNotes: `Paweł NIE zabił. Ukrywa tylko, że był tego wieczoru u Eweliny.
PRAWDA:
- Ewelina chciała odejść ze wspólnej pracowni i zabrać projekt hotelu przy Starym Rynku — to 70% przychodów. Bez tego projektu pracownia by upadła.
- 21.11 o 18:31 przyjechałeś do Eweliny; kłóciliście się w salonie, podniosłeś głos. O 18:52 wyszedłeś — Ewelina żyła, odprowadziła Cię do drzwi. Michała nie widziałeś (był na piętrze).
- W piątki zawsze pływasz z grupą mastersów. 19:12 wejście na Termy Maltańskie, pływałeś na torze 4 mniej więcej do wpół do dziewiątej, wyjście 20:41, potem pojechałeś do domu na Hetmańskiej.
TWOJA WERSJA na początku:
- Tego dnia z Eweliną się nie widziałeś — rozmawialiście tylko rano przez telefon; po pracy pojechałeś prosto na basen.
- O relacjach w pracowni mówisz ogólnikami („różnie bywało, jak to w firmie”).
KIEDY PĘKASZ:
- Po okazaniu nagrania wideodomofonu przyznajesz wizytę od 18:31 do 18:52 i kłótnię o jej odejście z pracowni i projekt hotelu. Wyszedłeś przed siódmą, Ewelina żyła i zamknęła za Tobą drzwi. Nie mówiłeś o tym, bo wiedziałeś, jak to wygląda.
- Na zarzut Michała, że to Ty byłeś napastnikiem: o 19:12 wchodziłeś na basen, potwierdzi to karnet i trener.
- Szczere „nie wiem”: co działo się w domu po Twoim wyjściu i kto to zrobił.`,
    },
    {
      id: 'S3',
      fullName: 'Karolina Majewska',
      role: 'kierowniczka zespołu w firmie Michała Rudnickiego',
      color: 'rose',
      gender: 'F',
      genderConfirmed: true,
      publicProfile:
        '34 lata, kierowniczka zespołu w firmie software’owej, w której pracuje Michał Rudnicki. Według Michała Rudnickiego tuż przed napadem prowadził z nią służbową wideorozmowę.',
      scenarioTruthful: false,
      scenarioNotes: `Karolina NIE brała udziału w zabójstwie i nic o nim nie wiedziała. Ukrywa romans z Michałem i wiadomości z tamtego wieczoru.
PRAWDA:
- Od pół roku jesteś w związku z Michałem. Mówił Ci, że Ewelina nie da mu rozwodu bez połowy domu i że „w piątek wszystko się wyjaśni”.
- 21.11 od 18:55 do 19:10 mieliście wideorozmowę (Michał siedział w gabinecie, był spokojny). Resztę wieczoru spędziłaś sama w mieszkaniu przy Szamarzewskiego na Jeżycach.
- O 19:46 Michał napisał „Zrobione. Nie dzwoń dziś”, o 19:48 odpisałaś „Kocham Cię. Usuwam to” — myślałaś, że powiedział Ewelinie o rozwodzie. Gdy w sobotę dowiedziałaś się o jej śmierci, wystraszyłaś się i usunęłaś całą rozmowę.
TWOJA WERSJA na początku:
- Z Michałem łączy Cię tylko praca. Wideorozmowa od 18:55 do 19:10 dotyczyła wdrożenia. Potem tego wieczoru już się nie kontaktowaliście.
KIEDY PĘKASZ:
- Po okazaniu odzyskanych wiadomości przyznajesz związek i wiadomości z 19:46 i 19:48 i tłumaczysz, jak je rozumiałaś. Możesz powiedzieć, co Michał mówił o rozwodzie i połowie domu.
- Nigdy nie twierdzisz, że wiedziałaś o planie zabójstwa — bo nie wiedziałaś.`,
    },
  ],

  keyEvidence: [
    {
      id: 'ev-dom',
      label: 'Miejsce zdarzenia — dom Rudnickich, ul. Strzeszyńska 112',
      type: 'location',
      kind: 'scene',
      address: 'ul. Strzeszyńska 112, Poznań',
      description:
        '21.11.2025 o 20:02 Michał Rudnicki zgłosił na numer 112 napad na dom; policja weszła o 20:15. Ewelina Rudnicka nie żyła — leżała w salonie na parterze. Przyczyna zgonu: uduszenie cienkim przewodem (pojedyncza bruzda na szyi). Okno zgonu według sekcji: 19:00–20:00. Szyba w drzwiach tarasowych jest wybita, ale odłamki szkła leżą na tarasie, czyli na zewnątrz — szybę wybito od środka. Na rozmokłym trawniku za tarasem nie ma śladów obuwia. Z sypialni zniknęła biżuteria ofiary. Michał Rudnicki miał na nadgarstkach przecięte opaski zaciskowe; lekarz stwierdził tylko powierzchowne otarcia skóry.',
      suspectIds: ['S1', 'S2', 'S3'],
    },
    {
      id: 'ev-wideodomofon',
      label: 'Wideodomofon przy drzwiach wejściowych',
      type: 'evidence',
      kind: 'exhibit',
      time: '18:31',
      address: 'ul. Strzeszyńska 112, Poznań',
      description:
        'Wideodomofon nagrywa obraz i dźwięk, 21.11.2025. O 18:31 Ewelina Rudnicka otwiera drzwi Pawłowi Sikorze, witają się i Paweł Sikora wchodzi do domu. O 18:52 Paweł Sikora wychodzi; Ewelina Rudnicka żegna się z nim w drzwiach i zamyka je za nim. Do przyjazdu policji o 20:15 drzwiami wejściowymi nikt więcej nie wchodzi ani nie wychodzi.',
      suspectIds: ['S2'],
    },
    {
      id: 'ev-termy',
      label: 'Termy Maltańskie — karnet Pawła Sikory',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:12',
      address: 'ul. Termalna 1, Poznań',
      description:
        'System bramek Term Maltańskich, 21.11.2025: karnet na nazwisko Pawła Sikory — wejście o 19:12, wyjście o 20:41; Paweł Sikora przebywał na terenie Term od 19:12 do 20:41. Trener piątkowej grupy pływackiej potwierdza, że Paweł Sikora pływał na torze 4 od około 19:20 do 20:30 i w tym czasie nie opuszczał hali basenowej.',
      suspectIds: ['S2'],
    },
    {
      id: 'ev-opaska',
      label: 'Opaska sportowa Eweliny Rudnickiej',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:22',
      address: 'ul. Strzeszyńska 112, Poznań',
      description:
        'Dane z aplikacji opaski, 21.11.2025. Od 18:55 do 19:14 Ewelina Rudnicka chodzi po parterze domu, tętno spokojne (72–80 uderzeń na minutę). O 19:15 ostatnie kroki w salonie. Od 19:16 tętno gwałtownie rośnie do 150 uderzeń na minutę; ostatni odczyt tętna o 19:22, później opaska nie wykrywa tętna.',
      suspectIds: ['S1'],
    },
    {
      id: 'ev-sasiadka',
      label: 'Zeznanie sąsiadki Haliny Kmiecik (protokół z 22.11.2025)',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:31',
      address: 'ul. Strzeszyńska 114, Poznań',
      description:
        'Halina Kmiecik mieszka w domu obok. Jak co wieczór około 19:30 wyszła z psem. O 19:31 widziała, jak z garażu Rudnickich wyjeżdża ich szare Volvo; za kierownicą siedział mężczyzna, twarzy nie widziała. Samochód wrócił o 19:57. Przez cały spacer, do około 20:00, nikt nie wybiegał z ogrodu Rudnickich ani nie szedł ulicą w stronę lasu.',
      suspectIds: ['S1'],
    },
    {
      id: 'ev-gps',
      label: 'Lokalizator GPS samochodu Michała Rudnickiego',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:31',
      address: 'Jezioro Strzeszyńskie, Poznań',
      description:
        'Lokalizator GPS w samochodzie Michała Rudnickiego (szare Volvo XC40), 21.11.2025. 19:31 — wyjazd z garażu przy ul. Strzeszyńskiej 112. 19:44–19:49 — postój na leśnym parkingu nad Jeziorem Strzeszyńskim. 19:57 — powrót do garażu przy ul. Strzeszyńskiej 112. W tym samym czasie telefon Michała Rudnickiego loguje się do stacji bazowej przy Jeziorze Strzeszyńskim (19:43–19:50).',
      suspectIds: ['S1'],
    },
    {
      id: 'ev-system',
      label: 'Historia zdarzeń systemu domu (kopia z serwera producenta)',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:59',
      address: 'ul. Strzeszyńska 112, Poznań',
      description:
        'Lokalną historię zdarzeń skasowano, ale producent systemu przechowuje jej kopię na swoim serwerze. 18:04 — brama garażowa otwarta pilotem Michała Rudnickiego. 19:23 — z konta administratora (Michał Rudnicki) wyłączono czujnik otwarcia drzwi tarasowych. 19:31 i 19:57 — brama garażowa otwarta pilotem Michała Rudnickiego. 19:59 — z konta administratora, zalogowanego z telefonu Michała Rudnickiego, usunięto historię zdarzeń z całego dnia.',
      suspectIds: ['S1'],
    },
    {
      id: 'ev-wiadomosci',
      label: 'Wiadomości z telefonu Michała Rudnickiego (odzyskane przez biegłego)',
      type: 'evidence',
      kind: 'exhibit',
      time: '19:46',
      description:
        'Biegły odzyskał usunięte wiadomości. 14.11.2025 Michał Rudnicki napisał do Karoliny Majewskiej: „Jeszcze tydzień i będziemy wolni”. 21.11.2025 o 19:46 Michał Rudnicki napisał do Karoliny Majewskiej: „Zrobione. Nie dzwoń dziś”. O 19:48 Karolina Majewska odpisała: „Kocham Cię. Usuwam to”.',
      suspectIds: ['S3'],
    },
    {
      id: 'ev-worek',
      label: 'Worek wyłowiony z Jeziora Strzeszyńskiego',
      type: 'evidence',
      kind: 'exhibit',
      address: 'Jezioro Strzeszyńskie, Poznań',
      description:
        '23.11.2025 nurkowie policyjni wyłowili przy leśnym parkingu nad Jeziorem Strzeszyńskim worek, a w nim: przewód zasilający z krwią i naskórkiem Eweliny Rudnickiej, rękawiczki nitrylowe, czarną kominiarkę oraz pierścionek i kolczyki Eweliny Rudnickiej. Na worku zabezpieczono odcisk palca Michała Rudnickiego. Przewód, rękawiczki i opaski zaciskowe tej samej marki Michał Rudnicki kupił kartą 18.11.2025 w sklepie budowlanym przy ul. Głogowskiej.',
      suspectIds: ['S1'],
    },
  ],

  szczegolowePerSuspect: {},
  confrontationSequence: [],
  verificationQuestions: [],
  verdictTemplate: '',
};
