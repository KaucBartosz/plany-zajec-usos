# Eksport A4, wybór miejsca zapisu i wydruk obecnego widoku

Data: 2026-12-17

## Cel

Trzy zmiany w aplikacji Electron:

1. Przycisk **Wydrukuj obecny widok** otwierający systemowe okno drukowania.
2. **Eksport PDF/PNG** ma wykorzystywać całą poziomą kartkę A4 i być czytelny,
   tak jak wydruk weekendowy.
3. Eksport ma pozwalać wybrać miejsce zapisu, a PDF ma być zawsze jednym plikiem
   ze wszystkimi wybranymi planami.

## Poza zakresem

- Zmiany w generatorach wydruków z `scripts/` (`print-additional.js`,
  `build_sheets.py`, `to_pdf.py`).
- Zmiany układu ekranu aplikacji.
- Drukowanie bez okna dialogowego.

## Warianty układu A4

- **A. Reflow do szerokości kartki (wybrany)** — plan jest układany od nowa na
  szerokości obszaru A4 (1047 px CSS przy marginesie 10 mm). Tekst jest duży;
  tylko plan wyższy niż kartka jest proporcjonalnie zmniejszany.
- B. Skalowanie całego układu 1400 px — krótkie plany dostają ogromny tekst,
  długie nadal trzeba zmniejszać.
- C. Adaptacyjna szerokość układu — najwięcej pomiarów i ryzyko bardzo wąskich
  kolumn.

Wybrano A, bo powtarza sprawdzony wygląd wydruku weekendowego.

## Projekt

### 1. Wydruk obecnego widoku

- Nowy przycisk `#druk-widok` w `topbar-actions`, obok pozostałych wydruków.
- `preload.js`: `printCurrent()` → IPC `print:current`.
- `main.js`: `ipcMain.handle('print:current', (event) => event.sender.print({ silent: false, printBackground: true }))`.
- `styles.css`: reguły `@media print` ukrywają `header.topbar`, `aside`, `.toolbar`,
  `.count`, przyciski i komunikaty statusu; `#wyniki` zajmuje całą szerokość.
- `rooms.css`: analogiczne reguły dla zakładki wyszukiwania sali, żeby drukować
  tylko aktualne wyniki.
- Drukowany jest dokładnie aktualny stan: filtry, widok i zwinięte/rozwinięte karty.

### 2. Układ eksportu

- `export-template.js`: każda kartka to `.pdf-page` o stałych wymiarach
  `1047 × 718 px` (A4 poziomo, 10 mm marginesu), `overflow: hidden`.
- `.screen-plan` w eksporcie ma `width: 100%` i naturalną wysokość — bez
  wcześniejszego zmniejszania z 1400 px.
- Po wczytaniu HTML mierzymy wysokość planu. Jeśli przekracza 718 px, stosujemy
  `scale = 718 / height` (transformacja od lewego górnego rogu); w przeciwnym
  razie `scale = 1`.
- PNG: zrzut `.pdf-page` przy `deviceScaleFactor: 3` — zawsze proporcje A4
  poziomo, także dla krótkich planów.
- PDF: jedna strona na `.pdf-page`, `format: A4`, `landscape: true`,
  `preferCSSPageSize: true`.
- Opcja „więcej niż jeden plan na kartkę” zostaje; grupuje sekcje w obrębie
  jednej `.pdf-page` i nadal skaluje tylko to, co nie mieści się w wysokości.

### 3. Miejsce zapisu

- `main.js` wybiera cel przed renderowaniem:
  - tylko PDF → `dialog.showSaveDialog`, domyślnie
    `Dokumenty/plan-<widok>-<data>.pdf`,
  - tylko PNG → `dialog.showOpenDialog` z `openDirectory`,
  - PDF i PNG → wybór folderu; PDF i PNG trafiają do niego.
- Anulowanie okna kończy eksport bez błędu (`cancelled: true`).
- `exportPlan(root, payload, target)` zapisuje bezpośrednio pod wskazaną ścieżką
  (PDF) lub w folderze (PNG / oba).
- Usuwamy opcję „wszystkie plany w jednym pliku PDF” — PDF jest zawsze jeden.
- Po sukcesie status pokazuje liczbę plików i ścieżkę; przycisk **Pokaż plik**
  wywołuje `shell.showItemInFolder`.
- Usuwamy `export:openDir` i `openExportDir`.

### Nazwy plików

- PDF: `plan-<widok>-<RRRR-MM-DD-GG-MM-SS>.pdf`.
- PNG: `plan-<widok>-<data>-<nr>-<bezpieczny-tytuł>.png`, gdzie tytuł sekcji
  jest czyszczony z niedozwolonych znaków.

## Testy i weryfikacja

- `npm test` w `aplikacja/` — istniejące testy szablonu eksportu muszą przejść.
- Nowy test `export-template`: `buildHtml` owija sekcje w `.pdf-page` i zachowuje
  treść planu.
- Ręcznie: eksport PDF dla widoku grup i sal, sprawdzenie, że jedna strona =
  jedna kartka A4, tekst jest większy niż przed zmianą, a krótki plan nie ma
  mikroskopijnego tekstu.
- Ręcznie: eksport PNG ma proporcje A4; „Wydrukuj obecny widok” otwiera
  systemowe okno drukowania bez nagłówka i filtrów.
- `python -m unittest discover -s tests` — bez zmian w skryptach Pythona, ale
  uruchamiane jako kontrola regresji.
