# Plan tygodniowy dla budynku 009 — ujednolicenie obrazów i podglądu

Data: 2026-11-30
Status: projekt do akceptacji (wybrano drogę 1)

## 1. Cel i dlaczego

Plany stacjonarnych (głównie I i II rok) zawierają zajęcia również w innych
budynkach. Użytkownik pracuje wyłącznie na budynku 009 (Staffa 1) i potrzebuje
widzieć zajęcia w bieżącym tygodniu tylko w wybranych salach. Dziś istnieje
tydzień SJ (fetch_week_pon_pt.py, Pn–Pt), ale nie ma z niego wydruku ani
podglądu, a dane z innych budynków trzeba ręcznie ignorować.

Dodatkowo podgląd w aplikacji jest żywym DOM z własnym styles.css, więc
nie jest identyczny z obrazami produkowanymi przez skrypty. Wymaganie: obrazy
i podgląd mają mieć ten sam wygląd.

Dane z USOS są aktualne na dzień rozpoczęcia — w trakcie prac nie pobieramy
nic z sieci. Zmiany dotyczą kodu i przetwarzania już pobranych plików.

## 2. Ustalone z użytkownikiem

- Lista sal budynku 009 (12 pozycji): 2, 102, 103, 104, 205, 301, 302, 305,
  405, 406, 407, 408.
- „Dany tydzień" = bieżący tydzień z USOS (plan_division=week), nie dowolnie
  wybrany tydzień z historii.
- Widok tygodniowy ma powstać w stylu istniejących plansz sal i być dostępny
  w podglądzie aplikacji.
- Zatwierdzono pięć poprawek UX z poprzedniej rundy (rozdział 5.6).

## 3. Cele / cele negatywne / antycele

Cele:
1. Wygenerować planszę Pn–Pt dla każdej sali z listy, która ma zajęcia
   w bieżącym tygodniu SJ, w identycznym stylu co out/png/*-pn-pt.png.
2. Odfiltrować wszystkie wpisy spoza listy sal i spoza budynku 009.
3. Pokazać te obrazy (oraz dotychczasowe wydruki) w aplikacji jako podgląd.
4. Usunąć wskazane tarcia UX bez zmiany sposobu pracy skryptów.

Non-goals:
- Wybór dowolnego tygodnia, historia tygodni, kalendarz w UI.
- Edycja listy sal z poziomu UI (pozostaje w config.py / config_default.py).
- Zmiana stylu interaktywnych widoków Tabela / Karty grup / Plansza sali.
- Zmiana ścieżki wydruku grup weekendowych (print-additional.js groups).
- Ponowne pobieranie HTML z USOS w ramach tego zadania.

Antycele:
- Wymyślanie sal, prowadzących lub godzin — brak danych zostaje „—".
- Łamanie reguły jeden blok = jedna pora w jednej sali oraz scalania
  parzystych z nieparzystymi.
- Zmiana formatu html/week/changes.json (warunek STOP z planu 002).

## 4. Rozważane drogi

| Droga | Co robi | Koszt / ryzyko | Decyzja |
|---|---|---|---|
| 1. Osobny tryb tygodniowy w skryptach + podgląd z gotowych PNG | Nowy skrypt czyta tydzień SJ, filtruje 12 sal, używa funkcji i CSS z build_rooms.py; UI wyświetla wygenerowany plik jako obraz | plus 1 skrypt, plus 1 krok pipeline, mała zmiana UI | wybrana |
| 2. Flaga --week w build_rooms.py | Jeden skrypt, pliki z prefiksem obok out/png | Mniej plików, ale mieszanie trybów i ryzyko zmiany obecnych wydruków; podgląd i tak osobno | odrzucona |
| 3. Wszystko w aplikacji przez export.js | Widok liczony w views.js, eksport przez istniejący mechanizm | Eksport skaluje do 1047×718, więc obraz nie jest identyczny; brak automatycznego wydruku | odrzucona |

Droga 1 daje jedno źródło stylu (print_default.css) i sprawia, że podgląd
jest tym samym plikiem co wydruk — nie drugim stylesheetem do utrzymania.

## 5. Architektura

### 5.1 Konfiguracja

scripts/config_default.py: dodać BUILDING_ROOMS z 12 salami i komentarzem,
że to biała lista dla wydruków 009. scripts/config.py pozostaje plikiem
lokalnym — użytkownik może nadpisać tę wartość. Nie zmieniamy BUILDING,
ULTRA_ROOMS, NO_FOOT_ROOMS, BUDGET ani kodów grup.

### 5.2 Dane tygodniowe

Źródłem jest html/week/plan-pon-pt.json (227 wierszy w aktualnych danych),
już produkowany przez fetch_week_pon_pt.py.

Nowy scripts/build_week_rooms.py:

- importuje z build_rooms.py czyste funkcje: merge_slots, box_roomy,
  section_cols, tmin, esc, room_slug, T, FOOT oraz WEEK;
- buduje własny zbiór wariantów budynku z danych tygodniowych (ta sama
  reguła co build_rooms.norm_room: sala goła dostaje budynek tylko wtedy,
  gdy ma dokładnie jeden wariant) — nie używa globalnego with_bud z
  plan.json, bo wykazałoby to błędne budynki;
- zatrzymuje tylko wpisy, których znormalizowana sala kończy się na
  „bud. 009" i których numer jest w BUILDING_ROOMS;
- dla każdej sali z co najmniej jednym wierszem wywołuje build() z
  days=WEEK i mode pn-pt, czyli identyczny układ jak w semestralnej planszy
  Pn–Pt; sala bez zajęć w tym tygodniu (np. 302) jest pomijana z komunikatem
  „brak zajęć w tym tygodniu: 302";
- zapisuje out/tydzien-009/shot-*.html i out/tydzien-009/shots.json.

Uwaga dla wykonawcy: import build_rooms wykonuje jego kod na poziomie modułu
(odczyt plan.json). Jest to nieszkodliwe, ale nowy skrypt musi samodzielnie
policzyć warianty budynku z danych tygodniowych.

scripts/shot_rooms.js: dodać opcjonalny przełącznik --week. Zmienia tylko
katalogi wejścia/wyjścia: out/tydzien-009/shots.json,
out/tydzien-009/shot-<key>.html i out/tydzien-009/png; logika zoomu,
deviceScaleFactor 3 i ostrzeżenie WARN low zoom pozostają bez zmian.
Domyślne wywołanie (bez flagi) działa dokładnie jak dziś. Jeden silnik
renderu zamiast dwóch kopii.

### 5.3 Niepomijanie zmian tygodnia

Dziś main.js decyduje o pominięciu fazy wydruków wyłącznie na podstawie
html/week/changes.json, który pisze tylko fetch.py. Zmiana w
html/week/pon-pt/ jest więc niewidoczna.

- fetch_week_pon_pt.py: zawsze zapisuje html/week/pon-pt/changes.json
  w tym samym kształcie co istniejący raport (checked, changed, failed),
  także gdy nic się nie zmieniło. Istniejący html/week/changes.json nie
  zmienia formatu ani znaczenia.
- aplikacja/src/shared/status.js: dodać czystą funkcję
  mergeChangeReports(a, b) łączącą oba raporty.
- aplikacja/src/main/main.js: fetchChanges() czyta oba pliki i używa
  połączonego wyniku. Test powinien pokryć przypadek „zmiana tylko w pon-pt".

### 5.4 Pipeline i kontrola jakości

scripts/pipeline.json, faza build, przed verify.py:

1. python scripts/build_week_rooms.py — „Plansze sal — bieżący tydzień 009"
2. node scripts/shot_rooms.js --week — „PNG tygodniowe 009"

scripts/verify.py: sprawdzić, że każdy plik z out/tydzien-009/shots.json ma
PNG w out/tydzien-009/png o szerokości co najmniej 3000 px, oraz że numer
sali każdego wpisu jest w BUILDING_ROOMS. Puste sale nie są błędem.

### 5.5 Podgląd w aplikacji

Nowy widok Wydruki w przełączniku widoków (index.html obok Tabela / Karty
grup / Plansza sali, wartość prints).

- aplikacja/src/main/main.js: IPC print:list zwraca metadane (id, kategoria,
  etykieta, ścieżka) z trzech katalogów: out/png/, out/a4/png/,
  out/tydzien-009/png; print:get zwraca dane jednego obrazu jako data URL.
- aplikacja/src/main/preload.js: listPrints, getPrint.
- aplikacja/src/renderer/app.js: renderPrints() grupuje listę według
  kategorii, wyświetla miniaturę i powiększenie w lightboxie po kliknięciu.
  Podgląd pokazuje ten sam plik PNG, który trafia do wydruku — dzięki temu
  nie ma drugiego stylesheetu do utrzymania.
- aplikacja/src/renderer/styles.css: style listy, miniaturek i lightboxu
  wykorzystujące istniejące zmienne --line, --panel, --ink, --accent.
- main.js sprawdza ścieżki: path.resolve i prefiks jednego z trzech
  dozwolonych katalogów; odrzuca „..".

Interaktywne widoki zachowują swój wygląd — to nie są reprodukcje wydruku
i nie wchodzą w zakres (decyzja własna, aby nie rozdmuchać zmiany).

Decyzja własna: aktualizator kodu nie przekazuje plików z katalogu out/, więc
nowe PNG nie pojawią się w starych instalacjach automatycznie. Widok Wydruki
ma pusty stan z komunikatem „Uruchom Ponów wydruki, aby wygenerować pliki"
i nie wymaga żadnego nowego mechanizmu dostarczania danych.

### 5.6 Poprawki UX (zatwierdzone)

1. Ponów wydruki bez disabled — dostępne zaraz po starcie aplikacji.
2. Prawdziwy postęp: main.js wysyła fetch:step z index, total, label przed
   każdym krokiem; renderer ustawia pasek według index/total. Dotychczasowe
   wyciąganie [i/n] z logu znika jako źródło postępu (log zostaje).
3. Przerwij pobieranie: natychmiastowy komunikat „Przerywanie…" i zablokowanie
   przycisku startu; fetchCancelled jest zerowany przy fetch:start, żeby stare
   przerwanie nie dotknęło nowego przebiegu.
4. Rozpocznij pobieranie: confirm() przed startem (dwufazowy przebieg); po
   fazie danych do istniejącego wiersza #status dopisywany jest krótki
   dopisek „zmiany: N" (N z połączonego raportu). Bez nowego pola UI —
   pełna lista zmian pozostaje w out/stan.json (decyzja własna).
   Automatyczne przejście do wydruków pozostaje — drugie potwierdzenie
   nie jest dodawane (decyzja własna).
5. Zmiana Zakresu (cały semestr / ten tydzień) nie czyści pozostałych
   kryteriów — zmienia tylko source. Puste wyniki nadal mają komunikat
   „Brak zajęć dla wybranych kryteriów."

### 5.7 Wydanie i testy

- scripts/make_manifest.js: dodać scripts/build_week_rooms.py do MANAGED;
  reszta zmienionych plików już tam jest. config.py, groups.py, print.css
  pozostają LOCAL.
- API.json wygenerować ponownie przez release.js (klucz prywatny
  ~/.planer-update/ed25519.key jest dostępny), zweryfikować podpis poleceniem
  update.js --check.
- Wydanie obejmuje publikację: po przejściu wszystkich testów i weryfikacji
  wywołać release.js --apply (commit, push, tag, push tagu). Repozytorium jest
  prywatne, więc ewentualną poprawkę można wydać jako kolejną wersję.
  Publikacja następuje wyłącznie po zielonym przebiegu weryfikacji — błąd
  przed tym punktem zatrzymuje pracę bez pushed commitów.
- Testy: tests/test_week_rooms.py (fixture z salą z listy, salą spoza listy,
  innym budynkiem, salą gołą jednoznaczną i wieloznaczną, parz./nieparz.,
  salą pustą), aplikacja/test/status.test.js (mergeChangeReports),
  aktualizacja aplikacja/test/pipeline.test.js.
- Uruchomić pełny zestaw: python -m unittest discover -s tests -v oraz
  testy Node w katalogu aplikacja.

## 6. Kolejność i rozmiar

Projekt dzieli się na trzy części. Kolejność:

1. Dane i filtr — konfiguracja sal, build_week_rooms.py, raport zmian pon-pt,
   pipeline.json, verify.py, testy Python.
2. Obrazy — przełącznik --week w shot_rooms.js, wygenerowanie PNG, wizualne
   porównanie z semestralną planszą.
3. UI i UX — widok Wydruki, poprawki 1–5, testy Node, manifest i wydanie.

Szacunek: około 1–2 godzin na części 1–2 (gdy dane są już pobrane) i około
2–3 godzin na część 3 razem z testami. Nie obejmuje oczekiwania na
publikację wersji.

## 7. Kryteria ukończenia

- W out/tydzien-009/png jest dokładnie po jednym PNG dla każdej sali z listy,
  która ma zajęcia w tygodniu SJ; nie ma plików dla innych budynków ani sal
  spoza listy.
- Wybrany PNG tygodniowy ma ten sam nagłówek, kolory krawędzi, kremowe bloki,
  czcionki i legendę co out/png/plan-sali-...-pn-pt.png.
- Widok Wydruki pokazuje pliki ze wszystkich trzech katalogów, a kliknięcie
  otwiera pełny rozmiar.
- Ponów wydruki jest klikalne od razu po uruchomieniu aplikacji.
- Pasek postępu pokazuje i/N zgodne z liczbą kroków w pipeline.json.
- verify.py kończy się kodem 0; oba zestawy testów przechodzą.
- API.json ma poprawny podpis; update.js --check zwraca 0 lub 1, nigdy 2
  z powodu błędu manifestu.
- git diff nie zawiera zmian w danych (plan.json, html/, out/).

## 8. Co zostawiamy wykonawcy

Dokładne nazwy funkcji pomocniczych, kolejność argumentów build(), strukturę
shots.json i detale CSS lightboxu wykonawca dobiera sam, o ile zachowane są
kryteria z rozdziału 7 oraz reguły niezmienne z INSTRUKCJA.md (UTF-8, kolejność
dni, brak wymyślania danych, jedna legenda, jedna sekcja na jedną salę).
