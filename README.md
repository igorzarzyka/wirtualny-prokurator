# Wirtualny Prokurator

Aplikację zrobiłem w ramach pracy inżynierskiej „Narzędzie do wspierania pracy śledczych z wykorzystaniem AI”.
Prowadzi symulowane przesłuchanie świadków w sprawie o zabójstwo, porównuje ich zeznania z dowodami i ze sobą
nawzajem, a na końcu przygotowuje projekt aktu oskarżenia z uzasadnieniem.

## Co potrafi

- prowadzi przesłuchanie w fazach: pouczenie, swobodna wypowiedź, pytania szczegółowe, konfrontacja z dowodami
  i werdykt, w kolejności takiej jak w KPK,
- odpowiedzi świadków można wpisywać samemu albo puścić tryb automatyczny, w którym odgrywa ich model na podstawie
  scenariusza sprawy,
- z każdej odpowiedzi wyciąga fakty z dosłownymi cytatami i na bieżąco pokazuje kłamstwa obalone dowodem, zmiany
  wersji, rozbieżności między świadkami, potwierdzone alibi i przyznania się,
- pokazuje sprawę na grafie zeznań, osi czasu i mapie,
- na koniec daje raport ze stanowiskiem wobec każdej osoby i protokół do druku,
- ma edytor spraw (formularz albo JSON), więc można dodać własną sprawę.

## Jak to działa

Główna zasada to „model czyta, kod rozumuje”. Model językowy (Llama 3.3 70B) zamienia zeznania i opisy dowodów na
krótkie fakty z cytatem, a kod sprawdza każde pole faktu z tekstem, z którego pochodzi. Sprzeczności wyznacza już
zwykły kod (silnik ustaleń w `src/lib/findings.ts`), więc te same fakty zawsze dają ten sam wynik. Mniejszy model
(Llama 3.1 8B) robi tylko proste klasyfikacje, np. czy odpowiedź jest na temat.

Klucz API jest tylko na serwerze Flask. Przeglądarka wysyła zapytania do serwera, a ten przekazuje je dalej do
OpenRouter (albo Groq).

## Wymagania

- Node.js 20 lub nowszy
- Python 3.11 lub nowszy
- klucz API do OpenRouter albo Groq

## Uruchomienie

Najpierw skopiuj plik `.env.example` jako `.env` i wpisz w nim swój klucz:

```
OPENROUTER_API_KEY=twój-klucz
```

Potem w jednym terminalu uruchom frontend:

```
npm install
npm run dev
```

a w drugim serwer:

```
cd server
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Na Linuxie i macOS środowisko włącza się przez `source venv/bin/activate`.

Aplikacja działa pod adresem http://localhost:3000. Vite przekazuje zapytania `/api` do Flaska na porcie 5000.

Wersję produkcyjną buduje się przez `npm run build`. Wtedy wystarczy samo `python server/app.py`, bo Flask
serwuje zbudowany frontend z folderu `dist/` i API na jednym porcie (5000).

Po dopisaniu `?debug=1` do adresu aplikacja pokazuje zużycie tokenów i przycisk „Eksport faktów”, który zapisuje
fakty, ustalenia i protokół sesji do pliku JSON.

## Testy i sprawdzanie kodu

Frontend:

```
npm test
npm run lint
npm run format:check
```

`npm run lint` sprawdza typy (TypeScript w trybie strict), ESLint, Stylelint i HTMLHint.

Serwer (z folderu `server`):

```
pip install -r requirements-dev.txt
pytest
black --check . && isort --check-only . && flake8 && mypy .
```

Testy nie łączą się z prawdziwym modelem ani z innymi usługami. Odpowiedzi modelu, geokodera i pamięci przeglądarki
są w nich podstawione, więc wszystko działa bez klucza i nic nie kosztuje.

## Struktura

```
src/
  agents/       to, co rozmawia z modelem: prokurator, odczyt faktów, werdykt i maszyna stanów (pipeline.ts)
  lib/          silnik ustaleń i reszta logiki bez modelu: fakty, relacje, oś czasu, raport, język polski
  components/   interfejs: wybór sprawy, rozmowa, graf, mapa, oś czasu, raport i edytor spraw
  cases/        sprawy wbudowane
  hooks/        biblioteka spraw zapisana w przeglądarce
tests/          testy jednostkowe i integracyjne frontendu
server/         serwer Flask, który pośredniczy w zapytaniach do modelu, i jego testy
```

## Sprawy wbudowane

W aplikacji są trzy sprawy: „Sprawa Olimpia”, „Dom, który pamiętał” i „Sprawa Rybały”. Wszystkie osoby i dowody
są w nich zmyślone. Dwie ostatnie luźno nawiązują do zdarzeń opisywanych w mediach, ale wziąłem z nich tylko ogólny
przebieg.

## Ograniczenia

To prototyp do pracy dyplomowej, a nie narzędzie dla prawdziwych śledczych.

- Sesja się nie zapisuje, odświeżenie strony ją kończy.
- W jednej sprawie mogą być najwyżej cztery przesłuchiwane osoby.
- Treść zeznań trafia do zewnętrznego dostawcy modelu.
- Ustalenia aplikacji to wskazówki do sprawdzenia, a nie ocena prawna. Każde ma cytat, żeby dało się je
  zweryfikować w źródle.
- Aplikacja działa tylko po polsku i odwzorowuje polską procedurę karną.
