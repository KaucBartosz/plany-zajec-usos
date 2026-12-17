'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..', '..');
const printsSource = fs.readFileSync(
  path.join(root, 'aplikacja/src/renderer/prints.js'), 'utf8');
const appSource = fs.readFileSync(
  path.join(root, 'aplikacja/src/renderer/app.js'), 'utf8');

const PRINT_FILES = [
  { id: 'semester:semestr.png', category: 'semester', categoryLabel: 'Plany sal — cały semestr', label: 'semestr', path: 'out/png/semestr.png' },
  { id: 'a4:a4.png', category: 'a4', categoryLabel: 'Kartki A4', label: 'a4', path: 'out/a4/png/a4.png' },
  { id: 'week:tydzien.png', category: 'week', categoryLabel: 'Plany sal — bieżący tydzień 009', label: 'tydzien', path: 'out/tydzien-009/png/tydzien.png' },
];

function makeHarness({ files = PRINT_FILES, cancelFetch } = {}) {
  const elements = new Map();
  const docListeners = new Map();
  const created = [];
  const calls = { listPrints: 0, getPrint: [], printCurrent: [] };
  const callbacks = {};
  let bytes = new Map(files.map((file) => [file.path, 'stare:' + file.path]));
  let doc;

  class El {
    constructor(selector) {
      this.selector = selector;
      this.dataset = {};
      this.style = {};
      this.attributes = {};
      this.children = [];
      this.listeners = new Map();
      this.hidden = selector === '#print-lightbox' || selector === '#eksport-modal';
      this.disabled = false;
      this.checked = false;
      this.value = '';
      this.textContent = '';
      this.className = '';
      this.scrollTop = 0;
      this.scrollHeight = 0;
      this._innerHTML = '';
      this._images = [];
      const defaults = {
        '#weekend-only': { checked: false },
        'input[name="view"][value="groups"]': { checked: true },
        'input[name="view"][value="prints"]': { checked: false },
        'input[name="export-format"]:checked': { value: 'pdf' },
        '#export-single-pdf': { checked: true },
        '#export-pack': { checked: false },
      };
      Object.assign(this, defaults[selector] || {});
      const classes = new Set();
      this.classList = {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
        contains: (name) => classes.has(name),
        toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
      };
    }
    set innerHTML(value) {
      this._innerHTML = value;
      this.children = [];
      this._images = [];
      if (this.selector === '#wyniki') {
        for (const match of value.matchAll(/data-print-path="([^"]+)"/g)) {
          const img = doc.createElement('img');
          img.dataset.printPath = match[1];
          this._images.push(img);
        }
      }
      if (this.selector === '#print-lightbox') {
        this._close = doc.createElement('[data-print-close]');
        this._imageArea = doc.createElement('.lightbox-image');
      }
    }
    get innerHTML() { return this._innerHTML; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, event) {
      const fns = this.listeners.get(type) || [];
      return Promise.all(fns.map((fn) => fn(event)));
    }
    querySelector(selector) {
      if (selector === '[data-print-close]') return this._close || null;
      if (selector === '.lightbox-image') return this._imageArea || null;
      if (selector === '#eksport-list input') return null;
      return null;
    }
    querySelectorAll(selector) {
      if (selector === '#wyniki img[data-print-path]') return this._images;
      return [];
    }
    appendChild(child) { this.children.push(child); }
    replaceChildren(...children) { this.children = children; }
    focus() { doc.activeElement = this; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    remove() {}
    closest(selector) {
      if (selector.startsWith('[') && selector.slice(1, -1) in this.dataset) return this;
      if (selector === '#' + this.id) return this;
      return null;
    }
  }

  doc = {
    activeElement: null,
    querySelector(selector) {
      if (!elements.has(selector)) {
        const el = new El(selector);
        if (selector === 'input[name="export-format"]:checked') el.value = 'pdf';
        elements.set(selector, el);
      }
      return elements.get(selector);
    },
    querySelectorAll(selector) {
      if (selector === 'input[name="export-format"]') {
        return ['pdf', 'png', 'both'].map((value) => {
          const el = new El('input[name="export-format"]');
          el.value = value;
          return el;
        });
      }
      if (selector === '#wyniki img[data-print-path]') {
        return doc.querySelector('#wyniki')._images;
      }
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type, event) {
      return Promise.all((docListeners.get(type) || []).map((fn) => fn(event)));
    },
    createElement(tag) { const el = new El(tag); created.push(el); return el; },
    contains(node) { return created.includes(node); },
  };

  const api = {
    loadData: async () => ({
      meta: { semesterCount: 0, weekCount: 0, building: '009', buildingRooms: [], changes: [] },
      entries: [],
    }),
    listPrints: async () => { calls.listPrints++; return files; },
    getPrint: async (rel) => {
      calls.getPrint.push(rel);
      return { ok: true, dataUrl: 'data:image/png;base64,' + (bytes.get(rel) || '') };
    },
    onFetchPhase: (fn) => { callbacks.phase = fn; },
    onFetchProgress: (fn) => { callbacks.progress = fn; },
    onFetchDone: (fn) => { callbacks.done = fn; },
    startFetch: async () => ({ started: true }),
    startBuild: async () => ({ started: true }),
    cancelFetch: cancelFetch || (async () => ({ stopped: true })),
    exportPlan: async () => ({ ok: true, pdfs: [], pngs: [], dir: 'out/eksport' }),
    openExportDir: async () => ({}),
    printPlan: async () => ({ ok: true, file: 'x.pdf' }),
    printCurrent: async (payload) => {
      calls.printCurrent.push(payload);
      return { ok: true, file: 'C:\\temp\\plany-zajec-usos\\plan-groups-1.pdf' };
    },
  };

  const sandbox = {
    console,
    document: doc,
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.window = sandbox;
  sandbox.window.confirm = () => true;
  sandbox.window.planerApi = api;
  sandbox.window.PlanFilters = {
    DAY_ORDER: ['Pon', 'Wt', 'Śr', 'Czw', 'Pt', 'Sob', 'Nd'],
    FIELD_KEYS: ['day', 'time', 'course'],
    DEFAULT_VISIBLE: ['day', 'time', 'course'],
    filterEntries: () => [],
    sortEntries: (entries) => entries,
    collectOptions: () => ({ groupKeys: [], teachers: [], years: [], days: [], types: [] }),
    parseGroupKey: () => ({}),
  };
  sandbox.window.PlanerViews = {
    groupEntriesByGroup: () => [], groupEntriesByPlan: () => [], groupEntriesByRoom: () => [],
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(printsSource, context, { filename: 'prints.js' });
  vm.runInContext(appSource, context, { filename: 'app.js' });

  const flush = async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const setView = async (name) => {
    const radio = doc.querySelector(`input[name="view"][value="${name}"]`);
    radio.checked = true;
    radio.name = 'view';
    radio.value = name;
    await doc.dispatch('change', { target: radio });
  };

  return {
    context, doc, api, calls, callbacks, flush, setView,
    setBytes: (rel, value) => bytes.set(rel, value),
    prints: () => context.window.PlanerPrints,
  };
}

test('renderer nie ma własnej mapy etykiet — grupy pochodzą z IPC', async () => {
  const h = makeHarness();
  const groups = h.prints().printCategoryGroups(PRINT_FILES);
  assert.deepEqual([...groups.map((group) => group.id)], ['semester', 'a4', 'week']);
  assert.deepEqual([...groups.map((group) => group.label)], [
    'Plany sal — cały semestr',
    'Kartki A4',
    'Plany sal — bieżący tydzień 009',
  ]);
  assert.doesNotMatch(appSource, /PRINT_CATEGORY_ORDER|Plany sal — cały semestr|Kartki A4/);

  await h.setView('prints');
  await h.flush();
  const html = h.doc.querySelector('#wyniki').innerHTML;
  assert.match(html, /Plany sal — cały semestr/);
  assert.match(html, /Kartki A4/);
  assert.match(html, /Plany sal — bieżący tydzień 009/);
  assert.equal(h.calls.listPrints, 1);
  assert.deepEqual(h.calls.getPrint, PRINT_FILES.map((file) => file.path));
});

for (const [name, result] of [
  ['anulowanego pobierania', { cancelled: true }],
  ['udanego pobierania', { code: 0 }],
]) {
  test(`fetch:done (${name}) czyści cache i ładuje świeże PNG`, async () => {
    const h = makeHarness();
    await h.setView('prints');
    await h.flush();
    assert.equal(h.prints().cacheSize(), 3);
    const before = h.calls.getPrint.length;

    h.setBytes('out/png/semestr.png', 'nowe:semestr.png');
    await h.callbacks.done(result);
    await h.flush();

    assert.ok(h.calls.getPrint.length > before, 'brak ponownego pobrania PNG po przerwaniu');
    const imgs = h.doc.querySelectorAll('#wyniki img[data-print-path]');
    const semestr = imgs.find((img) => img.dataset.printPath === 'out/png/semestr.png');
    assert.equal(semestr.src, 'data:image/png;base64,nowe:semestr.png');
  });
}

test('fetch:done z błędem czyści cache wydruków', async () => {
  const h = makeHarness();
  await h.setView('prints');
  await h.flush();
  assert.equal(h.prints().cacheSize(), 3);

  await h.callbacks.done({ code: 7, step: 'x' });
  assert.equal(h.prints().cacheSize(), 0);
});

test('Przerwij pobieranie odblokowuje przycisk po odrzuceniu IPC', async () => {
  const h = makeHarness({
    cancelFetch: async () => { throw new Error('IPC niedostępny'); },
  });
  const start = h.doc.querySelector('#start-fetch');
  const stop = h.doc.querySelector('#stop-fetch');
  const label = h.doc.querySelector('#progress-label');

  await start.dispatch('click', { target: start, currentTarget: start });
  assert.equal(stop.disabled, false);

  await stop.dispatch('click', { target: stop, currentTarget: stop });
  assert.equal(stop.disabled, false);
  assert.equal(label.textContent, 'Przerwanie nie udało się.');
});

test('plansza sali używa układu kart grup i zachowuje szczegóły wspólnego terminu', async () => {
  const h = makeHarness();
  await h.flush();
  const views = require('../src/shared/views');
  const base = { room: '205, bud. 009', groupKey: 'SJ-I', day: 'Wtorek', start: '8:00',
    end: '9:30', type: 'LAB', group: '1', course: 'Statystyka', teacher: 'Anna Nowak' };
  const rooms = views.groupEntriesByRoom([base,
    { ...base, group: '2', teacher: 'Jan Kowalski', course: 'Test <A>' }]);
  vm.runInContext("state.visible.add('teacher').add('group')", h.context);
  const html = h.context.renderPlanCards(rooms, 'room');
  assert.match(html, /group-card room-card/);
  assert.match(html, /Sala 205 <span>bud. 009/);
  assert.match(html, /g-dayhead">Wtorek/);
  assert.match(html, /g-event acc-LAB/);
  assert.equal(html.match(/8:00–9:30/g).length, 1);
  assert.match(html, /Statystyka.*gr\. 1.*Anna Nowak.*Test &lt;A&gt;.*gr\. 2.*Jan Kowalski/s);
  vm.runInContext("state.visible.delete('teacher')", h.context);
  assert.doesNotMatch(h.context.renderPlanCards(rooms, 'room'), /Anna Nowak|Jan Kowalski/);
});

test('podsumowanie eksportu nie zawiera filtra budynku', () => {
  const h = makeHarness();
  vm.runInContext(`
    state.data = { meta: { building: '009', buildingRooms: ['2', '102', '103'] } };
    state.criteria.only009 = true;
    state.criteria.studyType = 'niestacjonarne';
  `, h.context);
  const summary = vm.runInContext('filterSummary()', h.context);
  assert.match(summary, /NJ/);
  assert.doesNotMatch(summary, /tylko sale w budynku|budynku 009/i);
});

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
  assert.deepEqual([...payload.formats], ['pdf']);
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
