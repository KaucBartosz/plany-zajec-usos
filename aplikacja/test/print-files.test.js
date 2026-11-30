'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CATEGORIES, listPrintFiles, readPrintDataUrl } = require('../src/main/print-files');

const DIRS = ['out/png', 'out/a4/png', 'out/tydzien-009/png'];

function fixture(names) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planer-prints-'));
  for (const dir of DIRS) fs.mkdirSync(path.join(root, dir), { recursive: true });
  for (const [dir, name, text] of names) {
    fs.writeFileSync(path.join(root, dir, name), text, 'utf8');
  }
  return root;
}

test('listPrintFiles zwraca pliki z trzech katalogów pogrupowane według kategorii', (t) => {
  const root = fixture([
    ['out/png', 'semestr.png', 'SEM'],
    ['out/a4/png', 'a4.png', 'A4'],
    ['out/tydzien-009/png', 'tydzien.png', 'TYD'],
    ['out/png', 'ignored.txt', 'nie png'],
  ]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const files = listPrintFiles(root, { building: '009' });
  assert.deepEqual(files, [
    { id: 'semester:semestr.png', category: 'semester', categoryLabel: 'Plany sal — cały semestr', label: 'semestr', path: 'out/png/semestr.png' },
    { id: 'a4:a4.png', category: 'a4', categoryLabel: 'Kartki A4', label: 'a4', path: 'out/a4/png/a4.png' },
    { id: 'week:tydzien.png', category: 'week', categoryLabel: 'Plany sal — bieżący tydzień 009', label: 'tydzien', path: 'out/tydzien-009/png/tydzien.png' },
  ]);
});

test('categoryLabel pochodzi z jednej definicji CATEGORIES', (t) => {
  const root = fixture([['out/tydzien-009/png', 'tydzien.png', 'TYD']]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.deepEqual(CATEGORIES.map((category) => category.label({ building: '009' })), [
    'Plany sal — cały semestr',
    'Kartki A4',
    'Plany sal — bieżący tydzień 009',
  ]);
  assert.deepEqual(CATEGORIES.map((category) => category.label({})), [
    'Plany sal — cały semestr',
    'Kartki A4',
    'Plany sal — bieżący tydzień',
  ]);
  assert.equal(listPrintFiles(root, { building: '009' })[0].categoryLabel,
    CATEGORIES[2].label({ building: '009' }));
});

test('listPrintFiles pomija katalogi, których nie ma', (t) => {
  const root = fixture([['out/a4/png', 'kartka.png', 'A4']]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of DIRS.slice(0, 1).concat(DIRS.slice(2))) {
    fs.rmSync(path.join(root, dir), { recursive: true, force: true });
  }

  const files = listPrintFiles(root);
  assert.deepEqual(files.map((file) => file.category), ['a4']);
  assert.deepEqual(files.map((file) => file.path), ['out/a4/png/kartka.png']);
});

test('readPrintDataUrl zwraca dane PNG tylko z dozwolonych katalogów', (t) => {
  const root = fixture([
    ['out/tydzien-009/png', 'tydzien.png', 'TYDZIEń'],
    ['out/png', 'semestr.png', 'SEM'],
  ]);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'plan.json'), '{}', 'utf8');

  const dataUrl = readPrintDataUrl(root, 'out/tydzien-009/png/tydzien.png');
  assert.equal(dataUrl.ok, true);
  assert.equal(dataUrl.dataUrl, 'data:image/png;base64,' + Buffer.from('TYDZIEń', 'utf8').toString('base64'));

  assert.deepEqual(readPrintDataUrl(root, '../plan.json'), { ok: false });
  assert.deepEqual(readPrintDataUrl(root, 'plan.json'), { ok: false });
  assert.deepEqual(readPrintDataUrl(root, 'out/png/semestr.png/../../plan.json'), { ok: false });
  assert.deepEqual(readPrintDataUrl(root, path.join(root, 'plan.json')), { ok: false });
  assert.deepEqual(readPrintDataUrl(root, 'out/png/brak.png'), { ok: false });
});
