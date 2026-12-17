# Wydruk obecnego widoku przez podgląd PDF — plan implementacji

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Przycisk „Wydrukuj obecny widok” generuje PDF tym samym silnikiem co Eksport PDF/PNG (A4 poziomo, 1 plan = 1 kartka) i otwiera go w domyślnym czytniku PDF, żeby użytkownik miał podgląd i drukował z przeglądarki.

**Architecture:** Renderer buduje payload tym samym `buildExportPayload()` co eksport i tylko na zakładce Plan / w widokach planu wywołuje IPC `print:current`. Main deleguje do nowego modułu `print-current.js`, który wywołuje `exportPlan` z `formats:['pdf']`, `pack:false`, zapisuje plik w `<temp>/plany-zajec-usos`, sprząta pliki starsze niż 24 h i otwiera PDF przez `shell.openPath`. Stara ścieżka `webContents.print` i reguły `@media print` są usuwane.

**Tech Stack:** Electron 37 (CommonJS), Node `node:test`, Playwright (już w repo) do testów eksportu.

**Spec:** `docs/superpowers/specs/2026-12-17-drukuj-obecny-widok-design.md`

## Global Constraints

- Jeden plan (grupa/sala) = jedna kartka A4 poziomo; pełna szerokość, bez przycinania — reużywamy `exportPlan`/`fitPages` bez zmian w układzie eksportu.
- „Wydrukuj obecny widok” aktywny tylko na zakładce `page-plan` i tylko dla `state.view` w `table`, `groups`, `rooms`; nieaktywny na zakładkach `rooms`/`fetch` i dla `state.view === 'prints'`.
- Pliki tymczasowe: `<temp>/plany-zajec-usos/plan-<view>-<timestamp>.pdf`; usuwać tylko `plan-*.pdf` starsze niż 24 h, błędy usuwania ignorować.
- Komunikaty i nazwy w języku polskim, styl jak w istniejącym `app.js`/`main.js`.
- Test-first: każdy nowy test najpierw ma być uruchomiony i zobaczyć czerwony, potem implementacja.

## Review Focus

- Klik wydruku przy braku wyników (sekcje bez zajęć) → status „Brak zajęć do wydruku.”, brak wywołania `exportPlan`/otwierania pustego PDF.
- `shell.openPath` zwraca niepusty komunikat błędu (brak czytnika PDF) → `{ ok:false, error }` i status błędu w UI, nie fałszywe „Otwarto podgląd PDF”.
- Dwa wydruki pod rząd lub plik otwarty w Edge → każdy wydruk ma unikalny plik, a sprzątanie starych plików nie rzuca błędem.
- Klik/próba wywołania na nieaktywnej zakładce lub widoku `prints` → brak wywołania IPC.
- Wiele grup/sali w jednym wydruku → wszystkie sekcje przekazane do `exportPlan` z `pack:false` (1 sekcja = 1 strona), bez zmian w `fitPages`.

---

### Task 1: Moduł `print-current.js`

**Files:**
- Create: `aplikacja/src/main/print-current.js`
- Test: `aplikacja/test/print-current.test.js`

**Interfaces:**
- Consumes: `exportPlan(root, payload, target)` z `aplikacja/src/main/export.js`.
- Produces: `printCurrentPdf(root, payload, deps)` → `Promise<{ ok:true, file:string } | { ok:false, error:string }>`; `cleanupOldPrints(dir, now)` → `void`. `deps` może zawierać `{ exportPlan, openPath, tempDir, now }` (do testów).

- [ ] **Step 1: Write the failing test** w `aplikacja/test/print-current.test.js`

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { printCurrentPdf, cleanupOldPrints } = require('../src/main/print-current');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'print-current-test-'));
}
function section(title) {
  return { title, subtitle: '', days: [{ day: 'Sobota', events: [[{ course: 'X' }]] }] };
}

test('printCurrentPdf generuje PDF przez exportPlan i otwiera plik', async () => {
  const dir = tempDir();
  try {
    const opened = [];
    let call;
    const res = await printCurrentPdf('/root', {
      view: 'groups', kicker: 'Test', visible: ['course'],
      sections: [section('Grupa A'), section('Grupa B')],
    }, {
      tempDir: dir, now: 1700000000000,
      exportPlan: async (root, payload, target) => {
        call = { root, payload, target };
        fs.writeFileSync(target.path, '%PDF-1.4');
        return { dir, pdfs: [target.path], pngs: [] };
      },
      openPath: async (file) => { opened.push(file); return ''; },
    });
    assert.equal(res.ok, true);
    assert.equal(path.dirname(res.file), dir);
    assert.match(path.basename(res.file), /^plan-groups-1700000000000\.pdf$/);
    assert.equal(call.root, '/root');
    assert.deepEqual(call.payload.formats, ['pdf']);
    assert.equal(call.payload.pack, false);
    assert.equal(call.payload.sections.length, 2);
    assert.equal(call.target.type, 'file');
    assert.equal(call.target.path, res.file);
    assert.deepEqual(opened, [res.file]);
    assert.ok(fs.existsSync(res.file));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('printCurrentPdf odrzuca brak sekcji bez eksportu i otwierania', async () => {
  let called = 0;
  const res = await printCurrentPdf('/root', { view: 'groups', sections: [] }, {
    openPath: async () => { called++; return ''; },
    exportPlan: async () => { called++; return {}; },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /Brak zajęć do wydruku/);
  assert.equal(called, 0);
});

test('printCurrentPdf zwraca błąd openPath i błąd exportPlan', async () => {
  const dir = tempDir();
  try {
    const base = {
      tempDir: dir, now: 1700000000000,
      exportPlan: async (_r, _p, target) => { fs.writeFileSync(target.path, '%PDF'); return {}; },
    };
    const openFail = await printCurrentPdf('/root', { view: 'groups', sections: [section('A')] },
      { ...base, openPath: async () => 'Brak domyślnej aplikacji PDF' });
    assert.deepEqual(openFail, { ok: false, error: 'Brak domyślnej aplikacji PDF' });

    const exportFail = await printCurrentPdf('/root', { view: 'groups', sections: [section('A')] }, {
      ...base, exportPlan: async () => { throw new Error('Playwright padł'); },
      openPath: async () => { throw new Error('nie powinno otwierać'); },
    });
    assert.deepEqual(exportFail, { ok: false, error: 'Playwright padł' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('dwa wydruki pod rząd dostają różne pliki', async () => {
  const dir = tempDir();
  try {
    const deps = (now) => ({
      tempDir: dir, now,
      exportPlan: async (_r, _p, target) => { fs.writeFileSync(target.path, '%PDF'); return {}; },
      openPath: async () => '',
    });
    const payload = { view: 'groups', sections: [section('A')] };
    const first = await printCurrentPdf('/root', payload, deps(1700000000001));
    const second = await printCurrentPdf('/root', payload, deps(1700000000002));
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.notEqual(first.file, second.file);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('cleanupOldPrints usuwa tylko stare plan-*.pdf i ignoruje błędy', () => {
  const dir = tempDir();
  try {
    const now = 1700000000000;
    const files = ['plan-old.pdf', 'plan-fresh.pdf', 'other-old.pdf'];
    for (const name of files) fs.writeFileSync(path.join(dir, name), 'x');
    fs.utimesSync(path.join(dir, 'plan-old.pdf'), new Date(now - 25 * 3600 * 1000), new Date(now - 25 * 3600 * 1000));
    fs.utimesSync(path.join(dir, 'plan-fresh.pdf'), new Date(now - 3600 * 1000), new Date(now - 3600 * 1000));
    fs.utimesSync(path.join(dir, 'other-old.pdf'), new Date(now - 25 * 3600 * 1000), new Date(now - 25 * 3600 * 1000));
    cleanupOldPrints(dir, now);
    assert.equal(fs.existsSync(path.join(dir, 'plan-old.pdf')), false);
    assert.equal(fs.existsSync(path.join(dir, 'plan-fresh.pdf')), true);
    assert.equal(fs.existsSync(path.join(dir, 'other-old.pdf')), true);
    cleanupOldPrints(path.join(dir, 'nie-ma'), now);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd aplikacja; node --test --test-reporter=spec test/print-current.test.js`
Expected: FAIL — `Cannot find module '../src/main/print-current'`.

- [ ] **Step 3: Implement `print-current.js`**

W `aplikacja/src/main/print-current.js`: importuj `fs`, `os`, `path`, `{ exportPlan }` z `./export`. Stałe `PRINT_DIR_NAME = 'plany-zajec-usos'`, `MAX_AGE_MS = 24 * 60 * 60 * 1000`. `cleanupOldPrints(dir, now)` czyta katalog (błąd → return), dla nazw `/^plan-.+\.pdf$/i` sprawdza `mtimeMs`, usuwa gdy `now - mtimeMs > MAX_AGE_MS`, każdą operację na pliku w `try/catch` ignorującym błąd. `printCurrentPdf(root, payload, deps = {})`: waliduje `Array.isArray(payload?.sections) && payload.sections.length` (inaczej `{ ok:false, error:'Brak zajęć do wydruku.' }`); pobiera `exportPlan`/`openPath`/`now`/`tempDir` z `deps` (domyślnie `exportPlan`, `Date.now()`, `path.join(os.tmpdir(), PRINT_DIR_NAME)`); wymaga funkcji `openPath` (inaczej `{ ok:false, error:'Brak funkcji otwarcia pliku PDF.' }`); `fs.mkdirSync(tempDir, { recursive: true })`; `cleanupOldPrints(tempDir, now)`; `file = path.join(tempDir, \`plan-${payload.view || 'widok'}-${now}.pdf\`)`; wywołuje `await runExport(root, { ...payload, formats: ['pdf'], pack: false }, { type: 'file', path: file })` w `try/catch` zwracającym `{ ok:false, error: error.message }`; `const openError = await openPath(file); if (openError) return { ok:false, error: openError };`; zwraca `{ ok:true, file }`. Exportuj `{ printCurrentPdf, cleanupOldPrints }`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd aplikacja; node --test --test-reporter=spec test/print-current.test.js`
Expected: PASS (5 tests, 0 fail).

- [ ] **Step 5: Commit**

```bash
git add aplikacja/src/main/print-current.js aplikacja/test/print-current.test.js
git commit -m "Dodaj generowanie PDF do wydruku widoku"
```

---

### Task 2: Renderer — przycisk, payload i zakres

**Files:**
- Modify: `aplikacja/src/renderer/app.js`
- Modify: `aplikacja/test/renderer-prints.test.js`

**Interfaces:**
- Consumes: `window.planerApi.printCurrent(payload)` (podłączenie IPC w Task 3) i istniejące `buildExportPayload()`, `switchTab(name)`, `state.view`.
- Produces: `canPrintCurrentView()` → boolean, `updatePrintCurrentButton()` → void; klik `#druk-widok` wywołuje `printCurrent` z `{ ...buildExportPayload(), formats: ['pdf'], pack: false }` i statusem „Generowanie PDF…” / „Otwarto podgląd PDF: …”.

- [ ] **Step 1: Write the failing test** w `aplikacja/test/renderer-prints.test.js`

W `makeHarness()` dodaj do `calls` pole `printCurrent: []`, do `api`:
```js
printCurrent: async (payload) => {
  calls.printCurrent.push(payload);
  return { ok: true, file: 'C:\\temp\\plany-zajec-usos\\plan-groups-1.pdf' };
},
```
(dopisz przecinek po `printPlan`). Dodaj testy na końcu pliku:
```js
test('Wydrukuj obecny widok na zakładce Plan wysyła payload eksportu jako PDF bez pakowania', async () => {
  const h = makeHarness();
  vm.runInContext(`
    state.data = { meta: { building: '009', buildingRooms: [], semester: '2026/27' }, entries: [] };
    state.criteria.studyType = 'niestacjonarne';
    state.view = 'table';
    state.lastEntries = [{
      day: 'Sobota', start: '8:00', end: '9:30', course: 'Przedmiot', type: 'WYK',
      groupKey: 'N-I', meetingIndex: 1,
    }];
    updatePrintCurrentButton();
  `, h.context);
  const button = h.doc.querySelector('#druk-widok');
  await button.dispatch('click', { currentTarget: button });
  assert.equal(h.calls.printCurrent.length, 1);
  const payload = h.calls.printCurrent[0];
  assert.equal(payload.view, 'table');
  assert.deepEqual(payload.formats, ['pdf']);
  assert.equal(payload.pack, false);
  assert.equal(payload.sections.length, 1);
  assert.match(h.doc.querySelector('#druk-status').textContent, /Otwarto podgląd PDF/);
});

test('Wydrukuj obecny widok jest nieaktywny poza widokami planu i nie wywołuje IPC', async () => {
  const h = makeHarness();
  const button = h.doc.querySelector('#druk-widok');
  vm.runInContext("switchTab('rooms')", h.context);
  assert.equal(button.disabled, true);
  await button.dispatch('click', { currentTarget: button });
  assert.equal(h.calls.printCurrent.length, 0);

  vm.runInContext("switchTab('plan')", h.context);
  assert.equal(button.disabled, false);
  await h.setView('prints');
  assert.equal(button.disabled, true);
  await button.dispatch('click', { currentTarget: button });
  assert.equal(h.calls.printCurrent.length, 0);

  await h.setView('table');
  assert.equal(button.disabled, false);
});

test('Wydrukuj obecny widok przy braku zajęć nie wywołuje IPC', async () => {
  const h = makeHarness();
  vm.runInContext(`
    state.lastEntries = [];
    state.view = 'table';
    updatePrintCurrentButton();
  `, h.context);
  const button = h.doc.querySelector('#druk-widok');
  await button.dispatch('click', { currentTarget: button });
  assert.equal(h.calls.printCurrent.length, 0);
  assert.match(h.doc.querySelector('#druk-status').textContent, /Brak zajęć do wydruku/);
});
```
(Uwaga: `setView('print')` w harnessie aktualnie ustawia radio; `setView('table')`/`setView('prints')` wywołuje listener `change` z `target.name='view'`, więc `updatePrintCurrentButton()` musi być wywoływane w tej gałęzi. `makeHarness` ma domyślnie `'input[name="view"][value="groups"]': { checked: true }`; `setView` ustawia `radio.value = name`.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd aplikacja; node --test --test-reporter=spec test/renderer-prints.test.js`
Expected: FAIL — `calls.printCurrent` undefined / `printCurrent` nie jest wywoływane, przycisk nie ma `disabled`.

- [ ] **Step 3: Implement w `aplikacja/src/renderer/app.js`**

1. Przy definicji `state` (na początku pliku) dodaj `let activeTab = 'plan';`.
2. Po `applySettings();` (linia ~619) dodaj `updatePrintCurrentButton();`.
3. W `switchTab(name)` na początku ustaw `activeTab = name;`, a na końcu wywołaj `updatePrintCurrentButton();`.
4. W listenerze `change`, w gałęzi `target.name === 'view'` po `state.view = target.value;` wywołaj `updatePrintCurrentButton();`.
5. Dodaj funkcje przed `printCurrentView`:
```js
function canPrintCurrentView() {
  return activeTab === 'plan' && state.view !== 'prints';
}

function updatePrintCurrentButton() {
  const button = $('#druk-widok');
  if (!button) return;
  button.disabled = !canPrintCurrentView();
  button.title = canPrintCurrentView() ? ''
    : activeTab !== 'plan' ? 'Wydruk dostępny na zakładce Plan'
      : 'Wybierz widok Tabela, Karty grup lub Plansza sali';
}
```
6. Zamień `printCurrentView` na:
```js
async function printCurrentView(button) {
  if (!canPrintCurrentView()) return;
  const status = $('#druk-status');
  const payload = buildExportPayload();
  const hasEvents = payload.sections.some((section) =>
    (section.days || []).some((day) => day.events && day.events.length));
  if (!hasEvents) {
    status.textContent = 'Brak zajęć do wydruku.';
    status.title = '';
    return;
  }
  button.disabled = true;
  status.textContent = 'Generowanie PDF…';
  status.title = '';
  try {
    const result = await window.planerApi.printCurrent({
      ...payload, formats: ['pdf'], pack: false,
    });
    if (!result.ok) throw new Error(result.error || 'Nie udało się wygenerować PDF.');
    status.textContent = `Otwarto podgląd PDF: ${result.file.split(/[\\/]/).pop()} — wydrukuj z przeglądarki (Ctrl+P).`;
    status.title = result.file;
  } catch (error) {
    status.textContent = `Błąd drukowania: ${error.message}`;
  } finally {
    updatePrintCurrentButton();
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd aplikacja; node --test --test-reporter=spec test/renderer-prints.test.js`
Expected: PASS (wszystkie testy pliku zielone).

- [ ] **Step 5: Commit**

```bash
git add aplikacja/src/renderer/app.js aplikacja/test/renderer-prints.test.js
git commit -m "Podłącz wydruk widoku do podglądu PDF"
```

---

### Task 3: IPC, preload, porządki po starym wydruku

**Files:**
- Modify: `aplikacja/src/main/main.js`
- Modify: `aplikacja/src/main/preload.js`
- Modify: `aplikacja/src/renderer/styles.css`
- Modify: `aplikacja/src/renderer/rooms.css`
- Delete: `aplikacja/test/print-css.test.js`

**Interfaces:**
- Consumes: `printCurrentPdf(root, payload, deps)` z Task 1; `shell` z `electron` już jest importowany w `main.js`.
- Produces: `ipcMain.handle('print:current', async (_event, payload) => ...)` zwracające wynik `printCurrentPdf`; `preload.js` `printCurrent: (payload) => ipcRenderer.invoke('print:current', payload)`.

- [ ] **Step 1: Usuń stary wydruk i podłącz nowy handler**

- `preload.js`: zamień `printCurrent: () => ipcRenderer.invoke('print:current')` na `printCurrent: (payload) => ipcRenderer.invoke('print:current', payload)`.
- `main.js`: dodaj `const { printCurrentPdf } = require('./print-current');`; zamień cały handler:
```js
ipcMain.handle('print:current', (event) => new Promise((resolve) => {
  event.sender.print({ silent: false, printBackground: true }, (success, reason) => {
    resolve({ ok: success, error: success ? undefined : reason });
  });
}));
```
na:
```js
ipcMain.handle('print:current', async (_event, payload) => {
  try {
    return await printCurrentPdf(DATA_ROOT, payload, {
      openPath: (file) => shell.openPath(file),
    });
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
```
- `styles.css`: usuń blok `@media print { ... }` na końcu pliku (od `@media print {` do zamykającej `}`).
- `rooms.css`: usuń blok `@media print { ... }` na końcu pliku (obecnie zawiera `#room-form, #room-sort, ...`).
- Usuń plik `aplikacja/test/print-css.test.js`.
- Sprawdź, że w repo nie ma już `event.sender.print` ani `webContents.print` w `aplikacja/src` (poza ewentualnym nieużywanym importem — usuń go, jeśli nic innego nie używa).

- [ ] **Step 2: Run syntax check and full test suite**

Run: `node --check aplikacja/src/main/main.js; node --check aplikacja/src/main/preload.js; cd aplikacja; npm test`
Expected: syntax OK; `tests 82`, `pass 82`, `fail 0` (75 istniejących − 1 usunięty `print-css.test.js` + 3 nowe renderer + 5 print-current).

- [ ] **Step 3: Commit**

```bash
git add aplikacja/src/main/main.js aplikacja/src/main/preload.js aplikacja/src/renderer/styles.css aplikacja/src/renderer/rooms.css
git rm aplikacja/test/print-css.test.js
git commit -m "Usuń stary wydruk DOM i otwieraj PDF z podglądem"
```

---

### Task 4: Weryfikacja końcowa i synchronizacja Portable

**Files:**
- Modify (kopia): pliki zmienione w Task 1–3 w `C:\Users\Bartosz\Desktop\Praca_skrypty\PlanyZajec-USOS-Portable`
- Delete (kopia): `PlanyZajec-USOS-Portable\aplikacja\test\print-css.test.js` (jeśli istnieje)

**Interfaces:**
- Consumes: wszystkie zmiany Task 1–3.

- [ ] **Step 1: Uruchom testy źródła i Pythona**

Run: `cd aplikacja; npm test` → expect `fail 0`.
Run: `python -m unittest discover -s tests` (lub `runtime\python\python.exe -m unittest discover -s tests` wg repo) → expect `OK`.

- [ ] **Step 2: Sprawdź integracyjnie wygenerowanie PDF wydruku z prawdziwym `exportPlan`**

Napisz tymczasowy skrypt w `C:\Users\Bartosz\AppData\Local\Temp\opencode\verify-print-current.js`, który ładuje `loadAll`, buduje sekcje grup (np. N-I i N-III) jak w `verify-fix.js`, wywołuje `printCurrentPdf(root, payload, { tempDir: <temp>, exportPlan, openPath: async (f) => { otwórz? tylko zapisz ścieżkę; return ''; } })` i wypisuje `{ ok, file }`. Sprawdź, że plik istnieje, zaczyna się od `%PDF`, a liczba stron (np. `pdfinfo` lub `pdftoppm`) odpowiada liczbie sekcji i strona ma pełną szerokość A4 (render PNG przez `pdftoppm` i sprawdź, że treść sięga prawej krawędzi, jak w poprzedniej weryfikacji N-III). Skrypt tymczasowy usuń po weryfikacji.

- [ ] **Step 3: Skopiuj zmienione pliki do `PlanyZajec-USOS-Portable` i zweryfikuj hashe**

Skopiuj wszystkie zmienione pliki źródła (Task 1–3) do Portable, usuń `aplikacja\test\print-css.test.js` w Portable, porównaj `Get-FileHash`, uruchom `npm test` w `PlanyZajec-USOS-Portable\aplikacja` (expect `fail 0`) oraz `node --check` na zmienionych plikach JS.

- [ ] **Step 4: Raport dla użytkownika**

Podaj wyniki testów i weryfikacji PDF oraz jednoznacznie zaznacz, że ręczne sprawdzenie otwarcia PDF w Edge i okna drukowania (Ctrl+P) w GUI pozostaje po stronie użytkownika.
