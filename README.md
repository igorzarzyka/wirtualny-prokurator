# Wirtualny Prokurator

Projekt do pracy inżynierskiej. Aplikacja symuluje przesłuchanie trzech podejrzanych w sprawie o zabójstwo. Prokuratora steruje model językowy (Llama 3.3 70B), użytkownik wciela się w podejrzanych i odpowiada na pytania.

W trakcie sesji rośnie graf dowodowy i oś czasu zdarzeń. Po wszystkich konfrontacjach prokurator wydaje akt oskarżenia z uzasadnieniem.

## Stack

- Frontend: React 19 + TypeScript + Vite, Tailwind CSS
- Backend: Flask (Python) — jedyne miejsce, gdzie żyje klucz API (`server/`)
- Llama 3.3 70B (pytania prokuratora, parser encji, analiza krzyżowa, werdykt) — przez OpenRouter lub Groq
- Llama 3.1 8B (klasyfikacja odpowiedzi)

## Jak uruchomić

Trzeba mieć Node.js oraz Python 3.11+. Aplikacja to dwa osobne procesy: frontend (Vite) i
backend (Flask) — uruchamiane w dwóch terminalach.

W pliku `.env` (w korzeniu repo) wpisać klucz do OpenRouter lub Groq:

```
OPENROUTER_API_KEY=sk-or-v1-...
```

**Terminal 1 — frontend:**

```
npm install
npm run dev
```

**Terminal 2 — backend:**

```
cd server
python -m venv venv
venv\Scripts\activate       # Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
python app.py
```

Tryb debugowania Flaska (automatyczne przeładowanie, szczegóły błędów) włącza `FLASK_DEBUG=1` w `.env` —
tylko lokalnie, domyślnie jest wyłączony.

Aplikacja będzie pod `http://localhost:3000` (Vite przekazuje żądania `/api/*` do Flaska na
porcie 5000).

## Skrypty

- `npm run dev` — serwer deweloperski frontendu
- `npm run build` — build produkcyjny do `dist/`
- `npm run test` — testy jednostkowe i integracyjne frontendu (Vitest, folder `tests/`)
- `npm run lint` — wszystkie lintery: typy (tsc), ESLint, Stylelint i HTMLHint
- `npm run format` / `npm run format:check` — formatowanie Prettierem
- `pytest server/` — testy backendu Flask (wymaga aktywnego `venv`)

## Standardy kodu

| Część             | Narzędzia                                   | Konfiguracja                       |
| ----------------- | ------------------------------------------- | ---------------------------------- |
| TypeScript, React | ESLint (typescript-eslint, react-hooks)     | `eslint.config.js`                 |
| CSS               | Stylelint (standard, klasy w konwencji BEM) | `.stylelintrc.json`                |
| HTML              | HTMLHint                                    | `.htmlhintrc`                      |
| Formatowanie      | Prettier                                    | `.prettierrc`                      |
| Python            | Black, isort, Flake8, mypy (strict)         | `server/pyproject.toml`, `.flake8` |

Narzędzia Pythona instaluje `pip install -r server/requirements-dev.txt`, a uruchamia się je z katalogu `server/`:
`black . && isort . && flake8 && mypy .`. Polecane rozszerzenia VS Code są w `.vscode/extensions.json`.

W produkcji (po `npm run build`) samo `python server/app.py` obsługuje zarówno statyczny
frontend z `dist/`, jak i API — jeden proces, jeden port.

## Struktura

```
index.html             dokument HTML z metatagami (opis, Open Graph)
public/                pliki statyczne (ikona)

server/                backend Flask
  app.py               fabryka aplikacji i uruchomienie
  config.py            stałe i ustawienia z .env
  llm_service.py       walidacja żądań i wywołanie dostawcy modelu
  routes.py            endpointy /api/llm i serwowanie dist/
  tests/               testy backendu (pytest)
    conftest.py        wspólne fixture: aplikacja testowa i klient
    unit/              testy jednostkowe (bez Flaska i HTTP)
    integration/       testy endpointów przez klienta testowego Flaska

tests/                 testy frontendu (Vitest), osobno od kodu aplikacji
  unit/                testy jednostkowe silnika i agentów
  integration/         testy z atrapą zewnętrznej usługi (model, geokoder, pamięć przeglądarki)
  fixtures/            wspólne dane testowe

src/
  App.tsx              stan sesji i pętla przesłuchania
  main.tsx             punkt wejścia React
  types.ts             wspólne typy
  index.css            paleta, czcionki i style globalne (Tailwind)

  agents/              kod LLM
    llmClient.ts            klient HTTP do serwera
    pipeline.ts             maszyna stanów — decyduje, co dalej
    Prosecutor.ts           pytania prokuratora
    Parser.ts               fakty z odpowiedzi świadka
    FactJudge.ts            co świadek już powiedział
    InsultCheck.ts          wulgaryzmy i bełkot
    VerdictReasoner.ts      uzasadnienie werdyktu

  cases/               sprawy wbudowane
  hooks/               hooki Reacta (biblioteka spraw)
  lib/                 silnik faktów i funkcje pomocnicze

  components/
    splash/            ekran wyboru sprawy
    session/           nagłówek sesji, panel grafu i mapy
    chat/              rozmowa, profil świadka, pole odpowiedzi
    graph/             graf zeznań (style i układ osobno)
    map/               mapa sprawy
    timeline/          oś czasu zdarzeń
    report/            okno werdyktu, raport i protokół do druku
    editor/            edytor spraw
    common/            elementy wspólne
```

## Jak działa przesłuchanie

Sesja przechodzi przez fazy zgodne z KPK:

1. **Pouczenie** - art. 300 KPK dla każdego podejrzanego
2. **Swobodna wypowiedź** - każdy opowiada własnymi słowami
3. **Pytania szczegółowe** - prokurator drąży to co świadek powiedział
4. **Konfrontacja** - prokurator prezentuje dowody i konfrontuje świadków
5. **Werdykt** - akt oskarżenia z uzasadnieniem

W każdej turze użytkownik wpisuje odpowiedź podejrzanego ręcznie. Prokurator analizuje co świadek powiedział i dobiera kolejne pytanie.

## Sprawa demonstracyjna

W aplikacji jest jedna sprawa - "Sprawa Olimpia" w `src/cases/olimpia.ts`. Trzech podejrzanych:

- Joanna Nowak - żona ofiary (mówi prawdę)
- Tomasz Bryk - szef kuchni restauracji (mówi prawdę)
- Artur Lis - wspólnik biznesowy (kłamie)

Zadaniem prokuratora jest wykryć, który podejrzany kłamie i postawić mu zarzut.
