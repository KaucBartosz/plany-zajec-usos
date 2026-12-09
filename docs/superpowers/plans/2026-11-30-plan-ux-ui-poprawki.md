# Plan poprawek UX/UI — wersja 3 (wszystkie priorytety + nowe funkcje)

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Podnieść użyteczność i dostępność aplikacji Electron (Planer zajęć USOS): dostępność zakładek, empty state przy starcie, potwierdzenie czyszczenia filtrów, auto-czyszczenie toastu, skróty klawiszowe, otwórz folder dla wydruków, blokada eksportu z widoku „Wydruki" oraz informacja o whitelistce 12 sal budynku 009.

**Architecture:** Wszystkie zmiany w rendererze Electron (`aplikacja/src/renderer/`) plus jeden nowy handler IPC w `aplikacja/src/main/main.js` i nowa metoda w `preload.js`. Każde zadanie to osobny commit z własnym testem. Zadania modyfikują te same pliki (`app.js`, `index.html`, `styles.css`), więc wykonują się sekwencyjnie.

**Tech Stack:** Electron 37, Node 22, plain JS/CSS, node:test dla testów rendererowych. Brak zmian w Pythonie.

**Spec:** Raport critique z analizy UX/UI (przekazany w czacie, zatwierdzony przez użytkownika opcją 3).

## Global Constraints

- Język interfejsu: polski, polskie znaki diakrytyczne (UTF-8).
- Żadnych zmian w skryptach Python (`scripts/`) ani w `config.py`/`groups.py`/`print.css` (pliki LOCAL).
- Żadnych zewnętrznych bibliotek UI — tylko istniejący `styles.css` i natywne przyciski/checkboxy/radia.
- Skróty klawiszowe nie mogą kolidować z istniejącymi (Escape/Tab trap w modalach już istnieje).
- Toast `#druk-status` musi zniknąć automatycznie, ale nie wcześniej niż użytkownik zdąży przeczytać.
- Eksport z widoku „Wydruki" nie może generować planu z `state.lastEntries` z innego widoku.
- Testy: `node --test aplikacja/test/*.test.js` (baseline 59/59 pass) — wszystkie muszą przejść po każdym zadaniu.

## Review Focus

1. **Użytkownik klawiaturowy** nie wie, która zakładka jest aktywna (brak `role="tab"`, `aria-selected`, `:focus-visible`) → nawigacja bez myszy niemożliwa. Test w zadaniu 1.
2. **Brak danych przy pierwszym uruchomieniu** — `#wyniki` pusty, użytkownik nie wie że musi iść do zakładki „Pobieranie danych". Empty state z przyciskiem „Rozpocznij pobieranie". Test w zadaniu 2.
3. **`Wyczyść filtry` niszczy wszystkie kryteria bez potwierdzenia ani undo** — strata konfiguracji. `confirm()` przed czyszczeniem. Test w zadaniu 3.
4. **Eksport z widoku „Wydruki"** używa `state.lastEntries` z poprzedniego widoku, generując niepowiązany plan. Blokada lub wyczyszczenie `lastEntries` przy zmianie widoku na `prints`. Test w zadaniu 7.
5. **Użytkownik nie wie, które sale są uwzględniane** — whitelistka 12 sal widoczna tylko w etykiecie checkboxa. Dodatkowa informacja pod statusem lub w filtrze. Test w zadaniu 8.

---

### Task 1: Dostępność zakładek i focus-visible

Files:
- Modify: `aplikacja/src/renderer/index.html`
- Modify: `aplikacja/src/renderer/styles.css`
- Create: `aplikacja/test/accessibility.test.js`

Interfaces:
- Consumes: none
- Produces: zakładki z `role="tab"`, `aria-selected`, `aria-controls`, `tabindex`; strony z `role="tabpanel"`, `aria-labelledby`; CSS `:focus-visible` z obwódką `var(--accent)`.

- [ ] Step 1: Napisz test w `accessibility.test.js` — zakładki mają `role="tab"`, `aria-controls="page-plan"`, `aria-controls="page-fetch"`.
- [ ] Step 2: Uruchom test — FAIL (brak atrybutów).
- [ ] Step 3: W `index.html` dodać `role="tab"`, `aria-selected`, `aria-controls`, `tabindex` na przyciskach zakładek; `role="tabpanel"`, `aria-labelledby` na stronach `.page`.
- [ ] Step 4: W `styles.css` dodać `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`.
- [ ] Step 5: Uruchom test — PASS.
- [ ] Step 6: Uruchom pełny zestaw `node --test aplikacja/test/*.test.js` — wszystkie pass.
- [ ] Step 7: Commit: `git add aplikacja/src/renderer/index.html aplikacja/src/renderer/styles.css aplikacja/test/accessibility.test.js && git commit -m "feat: add tab accessibility and focus-visible styles"`.

---

### Task 2: Empty state przy starcie bez danych

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/empty-state.test.js`

Interfaces:
- Consumes: `state.data`, `state.data.entries`
- Produces: gdy `!state.data` lub `entries.length === 0` i brak filtrów, renderuje empty state z przyciskiem wywołującym `startFetch()`.

- [ ] Step 1: Napisz test — empty state pokazuje się przy braku danych.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `renderResults()` dodać warunek empty state z przyciskiem wywołującym `startFetch()`.
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/empty-state.test.js && git commit -m "feat: add empty state with fetch call-to-action"`.

---

### Task 3: Potwierdzenie przy „Wyczyść filtry"

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/filters.test.js` (rozszerzenie)

Interfaces:
- Consumes: `window.confirm()`
- Produces: przed wyczyszczeniem filtrów przez `#wyczysc` wyświetl `confirm('Wyczyścić wszystkie filtry?')`; przy anulowaniu nie zmieniaj stanu.

- [ ] Step 1: Napisz test — `Wyczyść filtry` wymaga potwierdzenia.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W handlerze `click` na `#wyczysc` dodać `if (!window.confirm('Wyczyścić wszystkie filtry?')) return;`.
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/filters.test.js && git commit -m "feat: confirm before clearing filters"`.

---

### Task 4: Auto-czyszczenie toastu `#druk-status`

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/ui.test.js`

Interfaces:
- Consumes: `setTimeout`, `$('#druk-status')`
- Produces: po ustawieniu tekstu w `#druk-status`, automatycznie wyczyść go po 6 sekundach.

- [ ] Step 1: Napisz test — toast znika po 6s.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `printPlan()` dodać `setTimeout` czyszczący `#druk-status` po 6s (z timerem zapobiegającym nakładaniu się).
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/ui.test.js && git commit -m "feat: auto-clear print status toast after 6s"`.

---

### Task 5: Skróty klawiszowe globalne

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/keyboard.test.js`

Interfaces:
- Consumes: `document.addEventListener('keydown')`
- Produces: `Ctrl+O` → pobieranie, `Ctrl+P` → ponów wydruki, `Ctrl+E` → eksport, `Esc` → zamknij modale/lightbox (nie aktywuj w polach tekstowych).

- [ ] Step 1: Napisz test — `Ctrl+O` rozpoczyna pobieranie.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `app.js` dodać listener `keydown` z obsługą skrótów (pominięcie gdy focus w INPUT/TEXTAREA).
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/keyboard.test.js && git commit -m "feat: add global keyboard shortcuts"`.

---

### Task 6: „Otwórz folder" dla wygenerowanych wydruków

Files:
- Modify: `aplikacja/src/main/main.js`
- Modify: `aplikacja/src/main/preload.js`
- Modify: `aplikacja/src/renderer/app.js`
- Modify: `aplikacja/src/renderer/index.html`
- Test: `aplikacja/test/print-folders.test.js`

Interfaces:
- Consumes: IPC `print:openDir`, `shell.openPath(out/druk)`
- Produces: przycisk „Otwórz folder wydruków" otwierający folder z wygenerowanymi PNG/PDF.

- [ ] Step 1: Napisz test — `print:openDir` wywołuje `shell.openPath` z folderem wydruków.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `main.js` dodać `ipcMain.handle('print:openDir')`; w `preload.js` dodać `openPrintDir`.
- [ ] Step 4: W `app.js` i `index.html` dodać przycisk w widoku „Wydruki" lub toolbarze.
- [ ] Step 5: Uruchom test — PASS.
- [ ] Step 6: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 7: Commit: `git add ... && git commit -m "feat: add open folder for printed outputs"`.

---

### Task 7: Blokada eksportu z widoku „Wydruki"

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/export.test.js` (rozszerzenie)

Interfaces:
- Consumes: `state.view`, `state.lastEntries`
- Produces: gdy `state.view === 'prints'`, przycisk „Eksportuj" wyłączony lub komunikat; przy zmianie widoku na `prints` wyczyść `state.lastEntries`.

- [ ] Step 1: Napisz test — eksport zablokowany w widoku Wydruki.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `openExportModal()` zablokować eksport dla widoku `prints`; przy zmianie widoku wyczyścić `lastEntries`.
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/export.test.js && git commit -m "feat: block export from prints preview view"`.

---

### Task 8: Informacja o whitelistce 12 sal budynku 009

Files:
- Modify: `aplikacja/src/renderer/app.js`
- Test: `aplikacja/test/whitelist-info.test.js`

Interfaces:
- Consumes: `state.data.meta.building`, `state.data.meta.buildingRooms`
- Produces: pod statusem lub w filtrze linia: „Wyświetlane sale: 2, 102, 103, 104, 205, 301, 302, 305, 405, 406, 407, 408 (budynek {building})".

- [ ] Step 1: Napisz test — informacja o whitelistce sal pokazuje się pod statusem.
- [ ] Step 2: Uruchom test — FAIL.
- [ ] Step 3: W `load()` dodać linię z listą sal z `meta.buildingRooms.join(', ')`.
- [ ] Step 4: Uruchom test — PASS.
- [ ] Step 5: Uruchom pełny zestaw — wszystkie pass.
- [ ] Step 6: Commit: `git add aplikacja/src/renderer/app.js aplikacja/test/whitelist-info.test.js && git commit -m "feat: show whitelisted rooms info in UI"`.

## Self-review notes

- Spec: wszystkie 5 priorytetów (P1–P2) i 3 nowe funkcje pokojone zadaniami 1–8.
- Zadania 1, 2, 3, 4, 5, 7, 8 modyfikują `app.js` — sekwencyjne wykonywanie, brak równoległości.
- Zadanie 6 modyfikuje też `main.js` i `preload.js` — wykonaj osobno.
- Wszystkie zadania mają własne testy i własny commit.
- Brak zmian w Pythonie, `config.py`, `groups.py`, `print.css`.
- Wersja aplikacji pozostaje `2026.11.24-11` (poprawki UX to kolejna wersja po weryfikacji).