# Skrypt testowy — tryb ręczny (Sprawa Papały)

Gotowe odpowiedzi do wklejania podczas ręcznego testu aplikacji. Odpowiedzi są spójne
z danymi sprawy (`src/cases/papala.ts`) i zawierają godziny, przedziały czasowe oraz
nazwy miejsc — żeby oś czasu, mapa i graf wypełniały się na żywo.

## Przygotowanie

1. Uruchom aplikację (`npm run dev`) i otwórz w przeglądarce.
2. Na ekranie startowym wybierz **Sprawa Papały**.
3. Ustaw tryb **Ręczny**.
4. Kliknij **Rozpocznij Przesłuchanie**.

## Kolejność pytań prokuratora

Maszyna stanów zadaje pytania w tej kolejności:

1. **Pouczenie** — po kolei S1 → S2 → S3 → S4 (informacja o prawach + prośba o swobodną wypowiedź).
2. **Swobodna wypowiedź** — po kolei S1 → S4 (opis wieczoru 25.06.1998).
3. **Pytania szczegółowe** — po jednym na podejrzanego.
4. **Konfrontacje** — dowody wg sekwencji: alibi S2 (Gdynia) → alibi S3 (Belvedere) → alibi S4 (Konstancin) → BMW → monitoring → billing → Marriott → wpłata → broń. Pomiędzy konfrontacjami oskarżonego prokurator wtrąca pytania weryfikacyjne do świadków.
5. **Werdykt** — akt oskarżenia wobec Boguckiego (S1).

Aktywnego świadka pokazuje nagłówek "Odpowiada: …" nad polem tekstowym.

---

## S1 — Ryszard BOGUCKI (sprawca, kłamie)

**Pouczenie (odpowiedź):**
> Rozumiem pouczenie. Nie mam nic wspólnego ze śmiercią generała Papały i nie rozumiem, dlaczego zostałem wezwany. Odpowiem na pytania.

**Swobodna wypowiedź:**
> Cały wieczór 25 czerwca spędziłem w domu w Wilanowie z żoną. Od 20:00 do 23:00 jedliśmy kolację i oglądaliśmy telewizję, a koło 23:00 poszliśmy spać. Nigdzie nie wychodziłem.

**Pytanie szczegółowe (chronologia dnia + świadkowie):**
> Po południu byłem w firmie na Ochocie do około 17:30, potem wróciłem do domu do Wilanowa. Od 20:00 byłem z żoną, ona może to potwierdzić. Nikt inny nas nie odwiedzał.

**Konfrontacja — BMW pod Rzymowskiego (22:20):**
> To niemożliwe. Moje BMW stało w garażu w Wilanowie. W firmie mamy kilka aut i pracownicy czasem biorą je na weekend — może ktoś wziął to auto bez mojej wiedzy.

**Konfrontacja — monitoring bramy (22:57, sylwetka 190 cm):**
> To nie ja. W Warszawie są tysiące mężczyzn o wzroście koło 190 cm. Byłem wtedy w domu z żoną i tego się trzymam.

**Konfrontacja — billing (rozmowy 24-25.06, ostatnia 21:00):**
> Nie pamiętam z kim rozmawiałem, to było dawno. Prowadzę firmę ochroniarską, dzwonią do mnie dziesiątki osób — klienci, pracownicy. Nie prowadzę rejestru rozmów.

**Konfrontacja — spotkanie w Marriotcie (18:45, koperta):**
> Spotykam się z klientami w hotelach, to normalne w mojej branży. Jeśli tam byłem, to była rozmowa o zleceniu ochroniarskim. W kopercie mogły być dokumenty umowy. Nie pamiętam nazwiska tego klienta.

**Konfrontacja — wpłata 100 000 USD z Cypru:**
> To była zapłata za usługi ochronne dla zagranicznego klienta. Duże firmy tak rozliczają kontrakty. Umowa mogła się zagubić przy przeprowadzce biura, to było 25 lat temu.

**Konfrontacja — broń (Glock 17):**
> Nigdy nie posiadałem Glocka. W kolekcji mam CZ-75 i Berettę, wszystko legalnie zarejestrowane. W firmie używaliśmy innych modeli.

**Fallback (pytanie spoza skryptu):**
> Nie pamiętam takich szczegółów, to było bardzo dawno temu. Podtrzymuję, że cały wieczór byłem w domu z żoną.

---

## S2 — Andrzej KOLIKOWSKI (mówi prawdę)

**Pouczenie (odpowiedź):**
> Rozumiem swoje prawa. Chętnie opowiem wszystko co wiem, nie mam nic do ukrycia.

**Swobodna wypowiedź:**
> 25 czerwca od 15:00 do 01:00 w nocy byłem w klubie Sunrise w Gdyni z siostrą i jej dziećmi. Mieliśmy rodzinny wieczór, planowaliśmy rejs promem do Szwecji. W Warszawie w ogóle mnie wtedy nie było.

**Pytanie szczegółowe (cel wizyty w Gdyni):**
> Pojechaliśmy do Gdyni na wakacje rodzinne. W klubie Sunrise byliśmy od 15:00 do 01:00, potem taksówką do hotelu. Na 27 czerwca mieliśmy bilety na prom Świnoujście–Ystad.

**Konfrontacja — alibi Sunrise (nagranie z klubu):**
> Tak, to nagranie potwierdza moją obecność. Byłem tam z siostrą Anną i jej dwójką dzieci. Wyszliśmy z klubu koło 01:00 w nocy i wróciliśmy taksówką do hotelu.

**Pytanie weryfikacyjne (kto mógł mieć motyw):**
> W środowisku mówiło się tydzień wcześniej, że ktoś przyjął zlecenie na generała. To były plotki, ale głośne. Znam Boguckiego z siłowni — mówiło się, że bierze brudne robótki. Dwa tygodnie przed zabójstwem widziałem go w Marriotcie z jakimś mecenasem.

**Fallback:**
> Wszystko co wiem już powiedziałem. Byłem w Gdyni, mam na to świadków i nagranie.

---

## S3 — Wiesław NIKODEM (mówi prawdę)

**Pouczenie (odpowiedź):**
> Przyjmuję pouczenie do wiadomości. Jako były funkcjonariusz rozumiem powagę sytuacji i będę współpracował.

**Swobodna wypowiedź:**
> Tego wieczoru od 20:00 do 23:30 byłem na kolacji w restauracji Belvedere z trzema byłymi kolegami z UOP. Płaciłem kartą Amex, paragon zachowałem. Do domu wróciłem taksówką po 23:30.

**Pytanie szczegółowe (towarzysze kolacji):**
> Przy stole siedzieli ze mną trzej emerytowani oficerowie służb. Rozmawialiśmy o czasach służby i o bieżącej sytuacji. W Belvedere byliśmy od 20:00 do 23:30.

**Konfrontacja — alibi Belvedere (paragon Amex):**
> Zgadza się, paragon potwierdza kolację od 20:00 do 23:30. Byli ze mną koledzy z UOP, kelner też nas zapamiętał.

**Pytanie weryfikacyjne (zagrożenia dla Papały):**
> Generał mówił mi miesiąc wcześniej, że czuje presję ze strony grup przestępczych. Miał listę osób do rozpracowania — ta lista później zniknęła z dokumentów Komendy. 19 czerwca widziałem go na spotkaniu z prokuratorem Kowalikiem, miał przy sobie ważne dokumenty.

**Fallback:**
> Część spraw z okresu służby objęta jest tajemnicą, ale wszystko co mogę powiedzieć, już powiedziałem.

---

## S4 — Krzysztof MARCHLEWSKI (mówi prawdę)

**Pouczenie (odpowiedź):**
> Rozumiem pouczenie. Jestem przedsiębiorcą, mam czyste sumienie i odpowiem na wszystkie pytania.

**Swobodna wypowiedź:**
> 25 czerwca od 17:00 do 23:00 grałem w golfa i jadłem kolację w klubie golfowym w Konstancinie z dwoma partnerami biznesowymi. Do mojej willi w Wilanowie wróciłem o 23:45 — sąsiad widział mnie przy bramie.

**Pytanie szczegółowe (partnerzy golfowi):**
> Grałem ze wspólnikiem z InvestPro i z jednym inwestorem. W klubie w Konstancinie byliśmy od 17:00 do 23:00, rachunek jest w archiwum klubu. Wróciłem do Wilanowa o 23:45.

**Konfrontacja — alibi Konstancin (rachunek klubu):**
> Tak, rachunek i dwaj partnerzy golfowi to potwierdzą. Wyszedłem z klubu o 23:00 i pojechałem prosto do domu, na miejscu byłem o 23:45.

**Pytanie weryfikacyjne (kontakty z półświatkiem):**
> Miałem spór z generałem o kontrakt na kamizelki dla policji — odrzucił moją ofertę i sprawa trafiła do sądu. Ale to był spór prawny, nie porachunki. Boguckiego poznałem na sylwestrze 1997, pracował jako ochroniarz. Chwalił się, że zna ludzi, którzy mogą wszystko załatwić.

**Fallback:**
> Mój spór z generałem rozstrzygał się w sądzie, nie na ulicy. Mam żelazne alibi i świadków.

---

## Czego oczekiwać w aplikacji

| Element | Oczekiwany efekt |
|---|---|
| **Oś czasu** | Pasma przedziałów: 20:00–23:00 (S1, dom), 15:00–01:00 (S2, Sunrise — częściowo poza osią), 20:00–23:30 (S3, Belvedere), 17:00–23:00 (S4, golf). Kropki m.in. 23:45 (powrót S4), 17:30 (firma S1). Etykiety w kolorach świadków. |
| **Mapa** | Od startu: czerwony marker Rzymowskiego 25 (miejsce zbrodni). Po zeznaniach: Klub Sunrise Gdynia, Belvedere, Klub Golfowy Konstancin, Willa Wilanów, Ochota — w kolorach świadków, z cytatami w popupach. |
| **Graf** | Per świadek: ofiara u góry, świadek w centrum, wokół encje z zeznań (kolacja, telewizja, żona, siostra, golf itd.). Po konfrontacjach — czerwone romby sprzeczności przy S1. |
| **Werdykt** | Akt oskarżenia wobec Ryszarda Boguckiego (art. 148 KK) z listą dowodów: BMW, monitoring, billing, Marriott, wpłata z Cypru. |

## Uwagi

- Prokurator generuje pytania przez LLM — dokładne brzmienie może się różnić od przewidzianego, ale sens pozostaje. Dobieraj odpowiedź z bloku właściwego świadka po temacie pytania.
- Jeżeli prokurator dopyta o coś spoza skryptu, użyj odpowiedzi **Fallback** danego świadka.
- Wysyłanie: **Ctrl+Enter** lub przycisk "Wyślij odpowiedź".
