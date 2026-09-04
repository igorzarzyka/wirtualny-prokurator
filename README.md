# Wirtualny Prokurator

Projekt do pracy inżynierskiej. Aplikacja symuluje przesłuchanie trzech podejrzanych w sprawie o zabójstwo. Prokuratora steruje model językowy (Llama 3.3 70B), użytkownik wciela się w podejrzanych i odpowiada na pytania.

W trakcie sesji rośnie graf dowodowy i oś czasu zdarzeń. Po wszystkich konfrontacjach prokurator wydaje akt oskarżenia z uzasadnieniem.

## Stack

- Frontend: React 19 + TypeScript + Vite, Tailwind CSS
- Backend: Flask (Python) — jedyne miejsce, gdzie żyje klucz API (`server/app.py`)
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

Aplikacja będzie pod `http://localhost:3000` (Vite przekazuje żądania `/api/*` do Flaska na
porcie 5000).

## Skrypty

- `npm run dev` — serwer deweloperski frontendu
- `npm run build` — build produkcyjny do `dist/`
- `npm run test` — testy jednostkowe frontendu (Vitest)
- `npm run lint` — sprawdzenie typów (tsc)
- `pytest server/` — testy backendu Flask (wymaga aktywnego `venv`)

W produkcji (po `npm run build`) samo `python server/app.py` obsługuje zarówno statyczny
frontend z `dist/`, jak i API — jeden proces, jeden port.

## Struktura

```
src/
  App.tsx              główny komponent z UI i pętlą sesji
  main.tsx             punkt wejścia React
  types.ts             wspólne typy
  index.css            style (Tailwind)

  agents/              kod LLM
    llmClient.ts            klient HTTP do OpenRouter
    pipeline.ts             maszyna stanów - decyduje co dalej
    Prosecutor.ts           generuje pytania prokuratora
    Parser.ts               wyciąga fakty z odpowiedzi świadka
    FactJudge.ts            sprawdza co świadek już powiedział
    InsultCheck.ts          wykrywa wulgaryzmy / bełkot
    CrossWitnessAnalyzer.ts szuka sprzeczności między świadkami
    VerdictReasoner.ts      buduje uzasadnienie werdyktu

  cases/
    olimpia.ts         dane sprawy (podejrzani, dowody)

  components/
    graph/             siatka kart konfrontacji
    timeline/          oś czasu zdarzeń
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
