# Wydruk obecnego widoku przez podgląd PDF

Data: 2026-12-17

Zastępuje sekcję „1. Wydruk obecnego widoku” ze specyfikacji
`2026-12-17-eksport-a4-design.md`.

## Cel

Naprawa trzech problemów przycisku **Wydrukuj obecny widok**:

1. Systemowe okno drukowania z Electrona (`webContents.print`) na Windows
   pokazuje „Ta aplikacja nie obsługuje podglądu wydruku”.
2. Drukowany jest bieżący DOM w domyślnej orientacji — karty grup i plansze sal
   wylewają się poza kartkę.
3. Wygląd różni się od „Eksport PDF/PNG”.

Nowy przebieg: wygeneruj PDF tym samym silnikiem co **Eksport PDF/PNG**
(A4 poziomo, 1 plan = 1 kartka, dopasowanie do pełnej szerokości) i otwórz go
w domyślnym czytniku PDF (na Windows to Edge), który ma podgląd wydruku.

## Approaches

- **A. PDF do temp + otwarcie w domyślnym czytniku PDF (wybrany)** — podgląd
  i drukowanie w Edge, wygląd 1:1 z eksportem, A4 poziomo, pełna szerokość.
  Koszt: użytkownik przechodzi do okna przeglądarki PDF.
- B. PDF do temp + od razu systemowe okno drukowania — podglądu nadal brak.
- C. Zostawienie `webContents.print` i poprawki CSS — podglądu nadal brak,
  wygląd inny niż eksport.

## Projekt

### Zakres przycisku

- `#druk-widok` działa tylko na zakładce **Plan** i tylko w widokach planu:
  Tabela, Karty grup, Plansza sali.
- Na zakładkach „Wyszukiwanie wolnej sali” i „Pobieranie danych” oraz w
  wewnętrznym widoku „Wydruki” (lista plików) przycisk jest nieaktywny
  (`disabled`) z podpowiedzią, gdzie jest dostępny.
- Stan przycisku aktualizuje `switchTab` i zmiana widoku.

### Renderer

- Przycisk buduje payload tak samo jak okno eksportu
  (`buildExportPayload()`): aktualne filtry, widok, widoczne pola, wszystkie
  sekcje. Wywołuje `window.planerApi.printCurrent(payload)`.
- Status: „Generowanie PDF…”, po sukcesie „Otwarto podgląd PDF: <nazwa> —
  wydrukuj z przeglądarki (Ctrl+P).”, przy błędzie komunikat błędu.

### Main / IPC

- `preload.js`: `printCurrent: (payload) => ipcRenderer.invoke('print:current', payload)`.
- Nowy moduł `aplikacja/src/main/print-current.js` eksportuje
  `printCurrentPdf(root, payload, deps)`:
  - odrzuca pusty payload (brak sekcji),
  - docelowy folder: `<temp>/plany-zajec-usos` (tworzony, jeśli nie istnieje),
  - usuwa z tego folderu pliki `plan-*.pdf` starsze niż 24 h (błędy ignoruje),
  - wywołuje `exportPlan(root, { ...payload, formats: ['pdf'], pack: false },
    { type: 'file', path: unikalnyPlikPdf })`,
  - otwiera plik przez `shell.openPath`; niepusty wynik oznacza błąd,
  - zwraca `{ ok: true, file }`.
- `main.js` obsługuje `print:current` przez ten moduł; stara ścieżka
  `event.sender.print()` zostaje usunięta.

### Porządki

- Reguły `@media print` w `styles.css` i `rooms.css` oraz test
  `print-css.test.js` dotyczyły wyłącznie starego drukowania bieżącego DOM i
  zostają usunięte.

## Poza zakresem

- Drukowanie bez okna drukowania / automatyczne wysyłanie do drukarki.
- Generowanie PDF dla wyników zakładki „Wyszukiwanie wolnej sali” i pobierania.
- Zmiany w generatorach Pythona i `scripts/print-additional.js`.
- Zmiany w „Eksport PDF/PNG” (poza ponownym użyciem jego silnika).

## Testy i weryfikacja

- Test jednostkowy `print-current.test.js` z atrapami `exportPlan`, `openPath`
  i zegara: formaty `['pdf']`, `pack: false`, cel w temp, otwarcie pliku, błąd
  przy pustych sekcjach, błąd `openPath`, sprzątanie starych plików.
- Test renderera: klik na Plan przekazuje payload z sekcjami i `formats:['pdf']`,
  `pack:false`; przycisk nieaktywny poza obsługiwanymi widokami.
- Testy eksportu (w tym `export-fit.test.js`) muszą nadal przechodzić.
- Ręcznie: „Wydrukuj obecny widok” na kartach grup i planszy sali otwiera PDF
  w Edge z podglądem; 1 grupa/sala = 1 pozioma kartka A4 wypełniona w szerokości;
  wygląd zgodny z „Eksport PDF/PNG”.
