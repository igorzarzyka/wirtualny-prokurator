# Wirtualny Prokurator

Projekt do pracy inżynierskiej. Aplikacja symuluje przesłuchanie trzech podejrzanych w sprawie o zabójstwo. Prokuratora steruje model językowy (Claude Sonnet 4.5), użytkownik wciela się w podejrzanych i odpowiada na pytania.

W trakcie sesji rośnie graf dowodowy i oś czasu zdarzeń. Po wszystkich konfrontacjach prokurator wydaje akt oskarżenia z uzasadnieniem.

## Stack

- React 19 + TypeScript + Vite
- Tailwind CSS
- Claude Sonnet 4.5 (pytania prokuratora, analiza krzyżowa, werdykt) — przez OpenRouter
- Llama 3.1 8B (parser encji, klasyfikacja odpowiedzi)

## Jak uruchomić

Trzeba mieć Node.js. Potem:

```
npm install
```

W pliku `.env` wpisać klucz do OpenRouter:

```
VITE_OPENROUTER_API_KEY=sk-or-v1-...
```

I uruchomić serwer deweloperski:

```
npm run dev
```

Aplikacja będzie pod `http://localhost:3000`.

## Skrypty

- `npm run dev` — serwer deweloperski
- `npm run build` — build produkcyjny do `dist/`
- `npm run preview` — podgląd produkcyjnego buildu
- `npm run lint` — sprawdzenie typów (tsc)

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
