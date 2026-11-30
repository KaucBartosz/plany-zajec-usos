# Plan tygodniowy dla budynku 009 — plan wdrożenia

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** Wygenerować tygodniowe plansze 12 wybranych sal budynku 009 w stylu obecnych wydruków i pokazać je w podglądzie aplikacji, usuwając też salę 138 z widoku.

**Architecture:** Nowy skrypt Python czyta istniejący tydzień SJ, filtruje po białej liście sal i używa funkcji oraz CSS z build_rooms.py. Jeden silnik screenshotów (shot_rooms.js z flagą) robi PNG. Renderer ładuje gotowe PNG jako dane obrazu, więc podgląd jest tym samym plikiem co wydruk. Aktualizator dostaje nowe pliki przez manifest i wydanie tagu.

**Tech Stack:** Python 3.12 (runtime), Playwright/Chromium, Electron 37, Node 22, unittest, node:test.

**Spec:** docs/superpowers/specs/2026-11-30-plan-tygodniowy-009-design.md

## Global Constraints

- BUILDING = '009'.
- Biała lista sal: 2, 102, 103, 104, 205, 301, 302, 305, 405, 406, 407, 408.
- „Dany tydzień" = bieżący tydzień z USOS (plan_division=week), dni Pon–Pt, grupy SJ.
- Źródło danych tygodniowych: html/week/plan-pon-pt.json (227 wierszy w aktualnych danych). Nie pobieramy nic z USOS.
- print_default.css jest jedynym źródłem stylu wydruków i eksportu.
- UTF-8 wszędzie; polskie znaki muszą przetrwać.
- Nie wymyślać sal, prowadzących ani godzin; brak danych to „—".
- Jeden blok = jedna pora w jednej sali; parz. + nieparz. = co tydzień.
- Format html/week/changes.json pozostaje bez zmian (warunek STOP planu 002).
- config.py, groups.py, print.css są plikami LOCAL i nie są nadpisywane przez aktualizator.
- Testy: python -m unittest discover -s tests -v oraz npm test (katalog aplikacja).
- Wydanie: release.js --apply po zielonej weryfikacji; klucz ~/.planer-update/ed25519.key jest dostępny.
- Wersja wyjściowa: 2026.11.24-9.

## Review Focus

- Sala podana goło (205) ma dwa warianty budynków (001 i 009) — musi wypaść zarówno z wydruku, jak i z widoku sal; testy w zadaniach 1 i 2.
- Sala 302 nie ma zajęć w tygodniu SJ — ma zostać pominięta z komunikatem, a nie wygenerować pustej karty ani błędu; test w zadaniu 2.
- Zmiana wyłącznie w html/week/pon-pt/ musi uruchomić fazę wydruków; test w zadaniu 3.
- Świeża instalacja nie ma plików out/tydzien-009 — widok Wydruki musi pokazać pusty stan z komunikatem o Ponów wydruki, nie błąd; weryfikacja w zadaniu 5.
- Zmiana Zakresu na „ten tydzień" przy aktywnych innych filtrach nie może ich czyścić; weryfikacja w zadaniu 5.

---

### Task 1: Biała lista sal i filtr 009 w danych aplikacji

Files:
- Modify: scripts/config_default.py
- Modify: scripts/config.py
- Modify: aplikacja/src/shared/data.js
- Modify: aplikacja/src/shared/filters.js
- Modify: aplikacja/src/renderer/app.js
- Test: aplikacja/test/filters.test.js (rozszerzenie)
- Create: aplikacja/test/data.test.js

Interfaces:
- Consumes: config_default.py i config.py jako tekst źródłowy; istniejąca sygnatura filterEntries(entries, criteria).
- Produces: meta.building (string) i meta.buildingRooms (string[]) w loadAll; filterEntries(entries, criteria, options) gdzie options = {building, buildingRooms}; kryterium only009 (boolean, domyślnie true w UI).

- [ ] Step 1: Napisz test w aplikacja/test/data.test.js: loadAll(fixtureRoot) zwraca meta.building === '009' oraz meta.buildingRooms zawierający dokładnie 12 numerów z listy. Użyj tymczasowego katalogu z minimalnymi plikami config_default.py, config.py, plan.json.
- [ ] Step 2: Uruchom npm test --prefix aplikacja — test ma FAILować brakiem pól w meta.
- [ ] Step 3: Dodaj BUILDING_ROOMS do config_default.py jako zbiór 12 stringów. W config.py dodaj zakomentowany przykład nadpisania. W data.js dodaj funkcję readBuildingConfig(root) parsującą wyrażenia BUILDING i BUILDING_ROOMS z obu plików (config.py wygrywa) i dodaj wynik do meta.
- [ ] Step 4: Uruchom npm test --prefix aplikacja — test data ma PASS.
- [ ] Step 5: Dopisz test do aplikacja/test/filters.test.js: filterEntries z options {building:'009', buildingRooms:[12 sal]} i kryterium only009:true przepuszcza wpisy „301, bud. 009" i gołe „102", a odrzuca „138, bud. 001", gołe „205" (dwa warianty) i gołe „303" (bez wariantu). Rozwiązanie sali gołej licz z mapy wariantów budynku zbudowanej ze wszystkich wpisów.
- [ ] Step 6: Uruchom npm test --prefix aplikacja — nowy test ma FAILować.
- [ ] Step 7: Zmień sygnaturę na filterEntries(entries, criteria, options = {}) w filters.js. Gdy only009 i buildingRooms są ustawione, odrzuć wpis, którego rozwiązana sala nie kończy się na „bud. 009" lub którego numer nie jest na liście. Zachowaj dotychczasowe zachowanie przy wywołaniach bez options. Wyeksportuj helper resolveRoomWithVariants.
- [ ] Step 8: W app.js dodaj only009:true do state.criteria i do zapisu/odczytu localStorage (domyślnie true). Dodaj checkbox „tylko sale w budynku 009 (12 sal)" do renderFilters, obsłuż zmianę w listenerze change i przekazuj state.data.meta jako trzeci argument do filterEntries. Dodaj etykietę do filterSummary.
- [ ] Step 9: Uruchom npm test --prefix aplikacja — wszystkie testy PASS.
- [ ] Step 10: Commit: git add i git commit -m "Filter room plans to selected building 009 rooms".

### Task 2: Generator tygodniowych plansz 009

Files:
- Create: scripts/build_week_rooms.py
- Create: tests/fixtures/week-pon-pt-sample.json
- Create: tests/test_week_rooms.py

Interfaces:
- Consumes: html/week/plan-pon-pt.json (structure {key: {title, label, folder, rows}}), helpers z build_rooms.py: merge_slots, box_roomy, section_cols, tmin, esc, room_slug, T, FOOT, WEEK oraz build().
- Produces: out/tydzien-009/shot-*.html i out/tydzien-009/shots.json; funkcje load_week(path), room_variants(plan), norm_room(room, variants, building), selected_rows(plan, building, rooms), main() -> int.

- [ ] Step 1: Stwórz fixture z pięcioma grupami i wierszami: (a) „301, bud. 009" WYK pon 8:00-9:30 z parz., (b) ten sam slot z nieparz., (c) „138, bud. 001" SEM wt 10:00-11:00, (d) gołe „102" wt 11:00-12:00 oraz „102, bud. 009" w innej grupie (jednoznaczny wariant), (e) gołe „205" oraz „205, bud. 001" i „205, bud. 009" (dwa warianty), (f) gołe „303" bez wariantu, (g) „302, bud. 009" bez wierszy w ogóle.
- [ ] Step 2: Napisz tests/test_week_rooms.py z importem modułu i testami: selected_rows zwraca klucze dokładnie {'301, bud. 009', '102, bud. 009'}; żaden klucz nie zawiera '138', '205' ani '303'; main() zapisuje shots.json z 2 wpisami; wygenerowany HTML dla 301 nie zawiera 'parz.' (parz.+nieparz. się kasuje) i zawiera 'acc-WYK'.
- [ ] Step 3: Uruchom python -m unittest discover -s tests -v — test ma FAILować brakiem modułu.
- [ ] Step 4: Zaimplementuj build_week_rooms.py. Wywołaj build_rooms.build() po ustawieniu build_rooms.CARD_DIR na katalog out/tydzien-009 — dzięki temu HTML, merge, bloki, kolorystyka i legenda są identyczne jak w wydruku semestralnym. Dodaj każdemu wierszowi pole tag przez short_tag z build_rooms. Zapisz wynik do shots.json. Dla sali bez merged bloków wypisz „brak zajęć w tym tygodniu: <nr>" i pomiń.
- [ ] Step 5: Uruchom python -m unittest discover -s tests -v — testy PASS.
- [ ] Step 6: Commit: git add i git commit -m "Generate weekly 009 room boards from current week".

### Task 3: Raport zmian Pon–Pt i rozszerzenie pipeline

Files:
- Modify: scripts/fetch_week_pon_pt.py
- Modify: aplikacja/src/shared/status.js
- Modify: aplikacja/src/main/main.js
- Modify: scripts/pipeline.json
- Test: aplikacja/test/status.test.js, aplikacja/test/pipeline.test.js

Interfaces:
- Consumes: manifest html/week/pon-pt/manifest.json i istniejący format html/week/changes.json.
- Produces: html/week/pon-pt/changes.json {checked, changed: [{key, previous_sha256, sha256}], failed}; changedKeys(reports) -> string[] w status.js; pipeline z 9 krokami w fazie build.

- [ ] Step 1: Dopisz test do status.test.js: changedKeys([{semester:['SJ-I'], changed:[{key:'NJ-I'}]}, {changed:[{key:'SJ-II'}]}]) zwraca ['SJ-I','NJ-I','SJ-II'] bez duplikatów; puste raporty zwracają [].
- [ ] Step 2: Uruchom npm test --prefix aplikacja — FAIL, funkcja nie istnieje.
- [ ] Step 3: Dodaj changedKeys(reports) do status.js i wyeksportuj ją obok phaseStatusPatch.
- [ ] Step 4: W main.js dodaj PON_PT_CHANGES_FILE i zmień fetchChanges(): czyta oba pliki przez helper readReport i zwraca changedKeys([report, ponPtReport]). Istniejący warunek pomijania parse.py przy pustym fetchChanges() zostaje bez zmian — teraz będzie widział też zmiany Pon–Pt.
- [ ] Step 5: Uruchom npm test --prefix aplikacja — test status PASS.
- [ ] Step 6: Zmień fetch_week_pon_pt.py: zbieraj previous_sha256 dla każdej zmiany i zawsze zapisuj changes.json przed ewentualnym wczesnym wyjściem przy braku zmian.
- [ ] Step 7: Dopisz test do pipeline.test.js: faza build ma 9 kroków, zawiera build_week_rooms.py oraz shot_rooms.js z args ['--week'], a build_week_rooms.py jest w MANAGED. Uruchom npm test --prefix aplikacja — FAIL.
- [ ] Step 8: Dodaj dwa kroki do pipeline.json przed verify.py zgodnie ze specem (labels: „Plansze sal — bieżący tydzień 009" i „PNG tygodniowe 009").
- [ ] Step 9: Uruchom npm test --prefix aplikacja — wszystkie PASS.
- [ ] Step 10: Commit: git add i git commit -m "Track weekly changes and extend pipeline".

### Task 4: Render PNG tygodniowych i weryfikacja

Files:
- Modify: scripts/shot_rooms.js
- Modify: scripts/verify.py

Interfaces:
- Consumes: out/tydzien-009/shots.json i shot-*.html z zadania 2.
- Produces: out/tydzien-009/png/*.png; verify.py sprawdza je razem z resztą wydruków.

- [ ] Step 1: Dopisz do verify.py sekcję czytającą out/tydzien-009/shots.json: dla każdego wpisu PNG musi istnieć w out/tydzien-009/png, mieć szerokość co najmniej 3000 px, a numer sali w kluczu musi być w config.BUILDING_ROOMS. Brak pliku lub zły numer to błąd; brak wpisów to ostrzeżenie, nie błąd.
- [ ] Step 2: Uruchom python scripts/verify.py — powinien zgłosić błąd braku tygodniowych PNG (oczekiwany czerwony krok).
- [ ] Step 3: W shot_rooms.js dodaj rozpoznanie process.argv.includes('--week'). W trybie tygodniowym czytaj out/tydzien-009/shots.json, HTML z tego katalogu i zapisuj do out/tydzien-009/png; reszta logiki (zoom, deviceScaleFactor 3, WARN low zoom) bez zmian.
- [ ] Step 4: Uruchom polecenia: python scripts/build_week_rooms.py, node scripts/shot_rooms.js --week, python scripts/verify.py. Oczekiwany wynik: verify.py kod 0, komunikat o 2 PNG tygodniowych dla fixture'u nie dotyczy danych produkcyjnych — dla realnych danych oczekiwano 11 PNG (302 puste).
- [ ] Step 5: Obejrzyj out/tydzien-009/png/plan-sali-...-sala-301-pn-pt.png i porównaj z out/png/plan-sali-...-sala-301-pn-pt.png. Nagłówek, kolory krawędzi, kremowebloki, czcionka i legenda muszą być identyczne. Jeśli nie są — wróć do zadania 2 i usuń różnicę u źródła.
- [ ] Step 6: Commit: git add i git commit -m "Render weekly room PNGs and verify them".

### Task 5: Podgląd Wydruki i poprawki UX

Files:
- Create: aplikacja/src/main/print-files.js
- Create: aplikacja/test/print-files.test.js
- Modify: aplikacja/src/main/main.js
- Modify: aplikacja/src/main/preload.js
- Modify: aplikacja/src/renderer/index.html
- Modify: aplikacja/src/renderer/app.js
- Modify: aplikacja/src/renderer/styles.css

Interfaces:
- Consumes: trzy katalogi out/png, out/a4/png, out/tydzien-009/png; meta.changes oraz meta z zadania 1.
- Produces: IPC print:list -> Array<{id, category, label, path}>; IPC print:get(rel) -> {ok, dataUrl}; funkcje listPrintFiles(root) i readPrintDataUrl(root, rel) w print-files.js; widok state.view === 'prints'.

- [ ] Step 1: Napisz aplikacja/test/print-files.test.js z tymczasowym katalogiem: listPrintFiles(root) zwraca pliki z trzech katalogów pogrupowane według kategorii, a readPrintDataUrl(root, '../plan.json') zwraca {ok:false}. Uruchom npm test --prefix aplikacja — FAIL.
- [ ] Step 2: Zaimplementuj print-files.js. listPrintFiles(root) zwraca metadane z trzech dozwolonych katalogów, pomijając katalogi nieistniejące. readPrintDataUrl(root, rel) sprawdza path.resolve i prefiks jednego z dozwolonych katalogów, odrzuca '..', zwraca 'data:image/png;base64,...'. Uruchom test — PASS.
- [ ] Step 3: W main.js dodaj ipcMain.handle('print:list') i ('print:get') wywołujące funkcje z print-files.js. W preload.js dodaj listPrints i getPrint.
- [ ] Step 4: W index.html dodaj radio Wydruki (value prints) do view-switch, usunąć disabled z przycisku #ponow-wydruki i dodać div id="print-lightbox" class="lightbox" hidden.
- [ ] Step 5: W app.js: pozwól na 'prints' w applySettings; dodaj renderPrints() ładujący listę przez IPC, grupujący według kategorii i wyświetlający wybrany obraz w lightboxie przez getPrint; pusty stan z tekstem „Uruchom Ponów wydruki, aby wygenerować pliki"; dodaj rozgałęzienie w renderResults().
- [ ] Step 6: W app.js: dopisz do statusu „zmiany: N" z meta.changes.length; w onFetchProgress dla payload.type === 'step' wywołaj setProgress(payload.current, payload.total, payload.label) i usuń aktualizację paska z payload.progress; w handlerze stop-fetch ustaw „Przerywanie…" i zablokuj przycisk przed IPC; w obsłudze zmiany source zachowaj pozostałe kryteria zamiast resetować cały obiekt.
- [ ] Step 7: W styles.css dodaj style listy wydruków, miniaturek i lightboxu, używając istniejących zmiennych --panel, --line, --ink, --accent.
- [ ] Step 8: Uruchom npm test --prefix aplikacja — wszystkie PASS.
- [ ] Step 9: Uruchom aplikację (npm start w aplikacja lub URUCHOM.cmd). Sprawdź: brak sali 138 w widoku Plansza sali, widok Wydruki pokazuje pliki z trzech katalogów i powiększa obraz, Ponów wydruki jest aktywne od startu, pasek postępu pokazuje i/N.
- [ ] Step 10: Commit: git add i git commit -m "Add print preview and fix UX friction".

### Task 6: Manifest i publikacja wersji

Files:
- Modify: scripts/make_manifest.js
- Generate: API.json, aplikacja/src/main/app-version.json

Interfaces:
- Consumes: MANAGED i LOCAL z make_manifest.js; klucz ~/.planer-update/ed25519.key.
- Produces: podpisany API.json z nowymi plikami; tag v<nowa-wersja> w repozytorium.

- [ ] Step 1: Dodaj do MANAGED nowe pliki: scripts/build_week_rooms.py, aplikacja/src/main/print-files.js, aplikacja/test/data.test.js, aplikacja/test/print-files.test.js, tests/test_week_rooms.py, tests/fixtures/week-pon-pt-sample.json, docs/superpowers/specs/2026-11-30-plan-tygodniowy-009-design.md, docs/superpowers/plans/2026-11-30-plan-tygodniowy-009.md.
- [ ] Step 2: Uruchom pełną weryfikację przed wydaniem: python -m unittest discover -s tests -v oraz npm test --prefix aplikacja. Oba muszą mieć 0 błędów. release.js sam podbija wersję przy każdym uruchomieniu — nie uruchamiaj go próbnie.
- [ ] Step 3: Uruchom node scripts/release.js --apply. Oczekiwany wynik: podpis manifestu poprawny, testy zielone, commit Release <wersja>, push, tag v<wersja>, push tagu.
- [ ] Step 4: Sprawdź git log -1 --oneline oraz git tag --list 'v*' | Select-Object -Last 1 — tag musi odpowiadać wersji w API.json. Uruchom runtime\node\node.exe aplikacja\src\main\update.js --check — kod 0 lub 1, nigdy 2.
- [ ] Step 5: Commit (jeśli release.js nie dodał design doc i planu): git add docs i git commit -m "Add weekly 009 design and implementation plan".

## Self-review notes

- Spec section 2 (12 sal) -> Task 1 i 2.
- Spec 5.2 (generator) -> Task 2, 4.
- Spec 5.3 (changes) -> Task 3.
- Spec 5.4 (pipeline, verify) -> Task 3, 4.
- Spec 5.5 (podgląd) -> Task 5.
- Spec 5.6 (UX) -> Task 5.
- Spec 5.7 (wydanie, testy) -> Task 6.
- Uproszczenia wobec specu: liczba zmian pochodzi z już istniejącego meta.changes (bez nowego IPC), a postęp z już istniejącego zdarzenia fetch:progress typu step (poprawka tylko w rendererze).
