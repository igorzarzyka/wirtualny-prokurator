# Skrypt testowy — tryb ręczny (Zabójstwo w Wieży Kompas)

Gotowe odpowiedzi do wklejania podczas ręcznego testu aplikacji. Odpowiedzi są spójne
z danymi sprawy i zawierają godziny, przedziały czasowe oraz nazwy miejsc — żeby oś czasu,
mapa i graf wypełniały się na żywo.

**Ważna różnica względem Sprawy Papały:** ta sprawa nie ma zaszytego skryptu konfrontacji
(`confrontationSequence`, `szczegolowePerSuspect`, `verificationQuestions` są puste — sprawa
została zbudowana wyłącznie przez formularz UI, o co wprost chodziło w tym teście). Fazy 3 i 4
są więc w pełni żywe: dokładne brzmienie pytań generuje LLM na bieżąco z analizy zeznań i
dowodów, a nie z gotowego tekstu. Kolejność faz 1-2 (pouczenie, swobodna wypowiedź) jest za to
w pełni deterministyczna — te odpowiedzi możesz wkleić bez obaw o rozbieżność.

## Przygotowanie

1. Uruchom aplikację (`npm run dev`) i otwórz w przeglądarce.
2. Na ekranie startowym wybierz **Zabójstwo w Wieży Kompas** (jeśli jej nie ma na liście, wklej
   JSON sprawy przez „Dodaj własną sprawę" → tryb JSON).
3. Ustaw tryb **Ręczny**.
4. Kliknij **Rozpocznij Przesłuchanie**.

## Kolejność pytań prokuratora

1. **Pouczenie** — po kolei S1 → S2 → S3 → S4 (informacja o prawach; oczekiwana odpowiedź to
   krótkie potwierdzenie zrozumienia, nie pełna wypowiedź).
2. **Swobodna wypowiedź** — po kolei S1 → S4 (opis wieczoru 07.11.2023, od 19:00 do północy).
3. **Pytania szczegółowe** — po jednym na podejrzanego, LLM dopytuje o to, co w swobodnej
   wypowiedzi zabrzmiało ogólnikowo.
4. **Konfrontacje** — dowody w kolejności: S1 (log dostępu klatki technicznej → brak wdrożenia
   CI/CD → spinka → statuetka/luminol → notatka zarządu) → S2 (kalendarz, spotkanie 17:00) →
   S3 (zamówienie przejazdu 22:50 → mail rezygnacyjny 22:22) → S4 (log korytarza 21:40 →
   dokument dostawy 22:00). Ponieważ S1 ma pięć dowodów pod rząd, między kolejnymi
   konfrontacjami z nim prokurator co jakiś czas wstawia pytanie weryfikacyjne do innego
   świadka („czy może się Pan/Pani odnieść do wersji pozostałych przesłuchiwanych…") —
   użyj wtedy odpowiedzi „Pytanie weryfikacyjne" danego świadka.
5. **Werdykt** — prokurator sam wyprowadza wniosek z zebranego materiału (nie jest mu
   podpowiedziany) — powinien wskazać Michała Orła.

Aktywnego świadka pokazuje nagłówek „PYTANY: …" nad oknem czatu.

---

## S1 — Michał ORZEŁ (sprawca, kłamie)

**Pouczenie (odpowiedź):**
> Tak, rozumiem swoje prawa. Jestem gotów odpowiadać na pytania.

**Swobodna wypowiedź:**
> Byłem na gali w Sali Kryształowej od 19:30, ale czułem się spięty całą sytuacją w firmie. Około 20:30 wyszedłem z gali, bo miałem do dokończenia krytyczne wdrożenie, i poszedłem do sali serwerowej na 12 piętrze. Przez całą noc pracowałem tam sam, nie opuszczając sali ani na chwilę, i nie miałem kontaktu z nikim, kto mógłby to potwierdzić.

**Pytanie szczegółowe (prawdopodobnie: co to było za wdrożenie / kto może to potwierdzić):**
> To było wdrożenie nowej wersji silnika rekomendacji dla naszej platformy — planowaliśmy to od tygodni. Niestety pracowałem sam, nikt z zespołu tam nie zaglądał, więc nie mam świadka.

**Konfrontacja — Log dostępu — klatka techniczna 12/13p. (22:07):**
> Nie rozumiem, skąd ten zapis. Jestem pewien, że cały czas pracowałem w sali serwerowej. Może ktoś użył mojej karty albo system się pomylił — sam tego nie potrafię wytłumaczyć.

**Konfrontacja — Brak wdrożenia w rejestrze CI/CD:**
> To dziwne, bo na pewno pracowałem nad tym całą noc. Może zapis się nie zsynchronizował, albo ktoś inny miał dostęp i to usunął. Nie potrafię tego inaczej wyjaśnić.

**Konfrontacja — Spinka do mankietu z inicjałami M.O.:**
> Nie pamiętam dokładnie, czy miałem obie spinki tego wieczoru. To mogła być pomyłka albo ktoś inny mógł ją tam zostawić. Nie mam pojęcia, jak mogła się znaleźć przy ciele Dariusza.

**Konfrontacja — Nagroda 'Innowator Roku' — ślady luminolu:**
> Nie mam pojęcia, skąd te ślady. Nie miałem żadnego powodu, żeby być w biurze Dariusza tamtej nocy — byłem cały czas w sali serwerowej. Ktoś inny musiał tam wchodzić.

**Konfrontacja — Notatka zarządu ws. zmiany na stanowisku CTO:**
> Ta notatka była dla mnie zaskoczeniem, ale nie miała wpływu na moje relacje z Dariuszem. Uważałem go za wizjonera i nie czułem się nią zagrożony. Nasza relacja była czysto zawodowa, bez konfliktów.

**Pytanie weryfikacyjne (gdy prokurator zapyta o wersję innego świadka):**
> Nie wiem, na jakiej podstawie ktoś twierdzi, że mogłem być gdzie indziej — chyba się pomylili. Podtrzymuję, że całą noc byłem sam w sali serwerowej.

**Fallback (pytanie spoza skryptu):**
> Nie potrafię tego inaczej wytłumaczyć. Podtrzymuję, że od 20:30 do rana byłem sam w sali serwerowej i nie opuszczałem jej.

---

## S2 — Agnieszka LIS (mówi prawdę)

**Pouczenie (odpowiedź):**
> Tak, rozumiem swoje prawa i jestem gotowa do współpracy.

**Swobodna wypowiedź:**
> Cały wieczór od 20:00 spędziłam w Sali Kryształowej wśród inwestorów — mam na to mnóstwo świadków, byłam też na kilku zdjęciach robionych na potrzeby mediów społecznościowych firmy, między innymi około 22:10 i 22:40. Nie opuszczałam gali i nie miałam tego wieczoru żadnych prywatnych spotkań poza tym wydarzeniem.

**Pytanie szczegółowe (prawdopodobnie: z kim rozmawiała / o czym):**
> Rozmawiałam głównie z inwestorami z nowej rundy finansowania oraz z częścią zarządu — to była typowa gala inwestorska, dużo swobodnych rozmów o wynikach spółki.

**Konfrontacja — Wpis w kalendarzu ofiary — spotkanie 17:00:**
> Tak, przyznaję — miałam spotkanie z Dariuszem o 17:00, oznaczone jako pilne i poufne. Wcześniej wolałam o tym nie mówić, bo dotyczyło wrażliwych spraw finansowych spółki.

**Jeśli prokurator dopyta o temat tego spotkania:**
> Rozmawialiśmy o żądaniu audytu finansowego przez nowych inwestorów. To mnie zestresowało, bo przez ostatnie miesiące przesuwałam środki między kontami spółek zależnych, żeby pokryć osobistą stratę inwestycyjną — planowałam to po cichu oddać. To nie ma jednak nic wspólnego ze śmiercią Dariusza.

**Pytanie weryfikacyjne (o wersję Michała):**
> Nie mam podstaw, żeby podważać czy potwierdzać, co robił Michał tego wieczoru — nie widziałam go poza salą serwerową, bo cały czas byłam na gali. Mogę tylko potwierdzić, że sama nie opuszczałam Sali Kryształowej.

**Fallback:**
> Powiedziałam już wszystko, co wiem. Byłam na gali cały wieczór, mam na to świadków i zdjęcia.

---

## S3 — Karolina WOLSKA (mówi prawdę, ale kłamie co do godzin)

**Pouczenie (odpowiedź):**
> Rozumiem pouczenie i przysługujące mi prawa. Odpowiem na pytania.

**Swobodna wypowiedź:**
> Byłam na gali od 19:00, gdzie spotkałam wiele osób, w tym Dariusza Kowalika. Około 21:30 opuściłam galę i wróciłam do domu taksówką. Nie spotkałam się z nikim po wyjściu z gali i nie miałam żadnych istotnych rozmów ani zdarzeń, które mogłyby być istotne dla sprawy.

**Pytanie szczegółowe (dokładny adres domu — celowo zostawiony ogólnikowo w swobodnej
wypowiedzi, żeby sprawdzić, czy prokurator faktycznie dopyta):**
> Mieszkam przy ulicy Puławskiej, na Mokotowie w Warszawie. Wróciłam tam taksówką około 21:30, zaraz po opuszczeniu gali w Wieży Kompas.

**Konfrontacja — Zamówienie przejazdu — aplikacja przewozowa (22:50):**
> Muszę to sprostować — nie wróciłam do domu od razu o 21:30. Zostałam jeszcze w budynku, na klatce schodowej, żeby się uspokoić. Zamówiłam przejazd dopiero o 22:50, kiedy faktycznie wyjeżdżałam.

**Konfrontacja — Wersja robocza maila rezygnacyjnego (22:22):**
> To prawda, napisałam wtedy wersję roboczą rezygnacji, ale jej nie wysłałam. Czułam się poniżona planami redukcji mojego działu i rozstaniem z Dariuszem sprzed paru miesięcy, więc zeszłam na klatkę schodową, żeby ochłonąć i to napisać.

**Jeśli prokurator zapyta wprost, czy coś słyszała (odgłosy, głosy):**
> Będąc piętro niżej, około 22:10-22:15 słyszałam podniesione głosy dobiegające z góry, z biura Dariusza. Nie widziałam, kto to był, ale męski głos brzmiał jak Michał. Wtedy nie przywiązałam do tego wagi.

**Fallback:**
> Powiedziałam już wszystko, co pamiętam z tamtego wieczoru.

---

## S4 — Tomasz GRABIEC (mówi prawdę)

**Pouczenie (odpowiedź):**
> Tak, rozumiem swoje prawa. Odpowiem na wszystkie pytania.

**Swobodna wypowiedź:**
> Tego wieczoru robiłem standardowe obchody, doglądałem dostaw dla cateringu i sprawdzałem listę gości wchodzących na galę. Nie zbliżałem się tego wieczoru do biura na 13 piętrze ani do samego Dariusza Kowalika. Większość czasu spędziłem na dole, przy wejściu i w garażu.

**Pytanie szczegółowe (prawdopodobnie: dokładne godziny dostaw):**
> Dostawy cateringowe odbierałem w garażu podziemnym mniej więcej między 22:00 a 22:20 — mam na to dokument dostawy z podpisem i godziną.

**Konfrontacja — Log dostępu — korytarz 13p. (21:40):**
> Rzeczywiście, byłem tam o 21:40 — to był rutynowy obchód, o którym zapomniałem wspomnieć, bo wydawał mi się nieistotny. Nic wtedy nie zauważyłem niepokojącego.

**Konfrontacja — Dokument dostawy — garaż podziemny (22:00):**
> Tak, to się zgadza — byłem w garażu podziemnym między 22:00 a 22:20, odbierając dostawę dla cateringu. Mam podpisany dokument z dokładną godziną.

**Jeśli prokurator zapyta o komentarz o Kowaliku sprzed kilku miesięcy:**
> Tak, powiedziałem coś takiego kilka miesięcy temu, po alkoholu na firmowej imprezie. Byłem sfrustrowany, bo pominięto mnie przy awansie na Head of Operations — dostał go zewnętrzny kandydat. Żałuję tych słów, nie miały nic wspólnego z realnymi zamiarami.

**Jeśli prokurator zapyta wprost, co widział wracając z garażu:**
> Wracając z garażu, około 22:15, zauważyłem, że drzwi klatki technicznej na 13 piętrze były uchylone — normalnie zawsze są zamknięte. Wtedy nie skojarzyłem tego z niczym szczególnym.

**Fallback:**
> Powiedziałem już wszystko, co pamiętam i zauważyłem tamtego wieczoru.

---

## Czego oczekiwać w aplikacji

| Element | Oczekiwany efekt |
|---|---|
| **Oś czasu** | Pasma: 19:30–20:30 (S1, gala), 20:30–rano (S1, sala serwerowa — kłamstwo), 20:00–22:40 (S2, gala), 19:00–21:30 (S3, gala — wersja skrócona), 22:00–22:20 (S4, garaż). Kropki: 22:07/22:24 (log klatki technicznej), 21:40 (log korytarza S4), 22:22 (mail S3), 22:50 (przejazd S3), okno zbrodni 22:00–23:00 wyraźnie wyróżnione. |
| **Mapa** | Od startu: czerwony pin „Miejsce odnalezienia ciała" (Wieża Kompas). Po konfrontacjach z S1 — ten sam pin zbiera kolejne dowody (log dostępu, spinka, statuetka) w jednym, scalonym miejscu (to jedna wieża). Po podaniu adresu przez Karolinę — osobny pin na Mokotowie (geokodowany na żywo). |
| **Graf** | Per świadek: ofiara u góry, świadek w centrum, wokół encje z zeznań. Po konfrontacjach z S1 — węzły dowodów zmieniają się w czerwone romby sprzeczności, połączone krawędzią z Michałem. |
| **Werdykt** | Akt oskarżenia wobec Michała Orła (art. 148 §1 KK), wyprowadzony samodzielnie przez LLM z zebranych zeznań i dowodów — nie podpowiedziany z góry. |

## Uwagi

- Prokurator generuje pytania przez LLM na podstawie żywej analizy zeznań — dokładne brzmienie
  będzie się różnić od przewidzianego w tym skrypcie, ale temat pozostanie ten sam. Dobieraj
  odpowiedź z bloku właściwego świadka po **temacie** pytania, nie po dosłownym brzmieniu.
- Kolejność konfrontacji też może się nieznacznie różnić (LLM/logika sekwencjonowania mogą
  ułożyć dowody w innej kolejności niż tu przewidziana) — szukaj po nazwie dowodu, którą
  prokurator zacytuje w pytaniu.
- Jeżeli prokurator dopyta o coś spoza skryptu, użyj odpowiedzi **Fallback** danego świadka.
- Wysyłanie: **Ctrl+Enter** lub przycisk „Wyślij odpowiedź".
