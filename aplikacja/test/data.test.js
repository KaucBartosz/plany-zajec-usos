'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadAll } = require('../src/shared/data');

const ROOMS = ['2', '102', '103', '104', '205', '301', '302', '305', '405', '406', '407', '408'];
const DEFAULT_CONFIG = [
  "BUILDING = '009'",
  "FACULTY = 'Wydział Psychologii'",
  "SEMESTER = 'semestr zimowy'",
  "BUILDING_ROOMS = {" + ROOMS.map((room) => "'" + room + "'").join(', ') + "}",
  '',
].join('\n');

function fixture(configText) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planer-config-'));
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'config_default.py'), DEFAULT_CONFIG, 'utf8');
  fs.writeFileSync(path.join(root, 'scripts', 'config.py'), configText || '', 'utf8');
  fs.writeFileSync(path.join(root, 'plan.json'), '{}', 'utf8');
  return root;
}

test('loadAll czyta budynek i białą listę 12 sal z config_default.py', (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const data = loadAll(root);
  assert.equal(data.meta.building, '009');
  assert.deepEqual(data.meta.buildingRooms, ROOMS);
});

test('config.py nadpisuje budynek, a brak BUILDING_ROOMS zachowuje domyślne', (t) => {
  const root = fixture("# BUILDING_ROOMS = {'138'}\nBUILDING = '001'\n");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const data = loadAll(root);
  assert.equal(data.meta.building, '001');
  assert.deepEqual(data.meta.buildingRooms, ROOMS);
});

test('aktywne BUILDING_ROOMS w config.py wygrywa z domyślnym', (t) => {
  const root = fixture("BUILDING_ROOMS = {'301', '302'}\n");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const data = loadAll(root);
  assert.equal(data.meta.building, '009');
  assert.deepEqual(data.meta.buildingRooms, ['301', '302']);
});

test('jedno spotkanie jest dostępne w obu planach bez zmiany liczników tygodnia', (t) => {
  const root = fixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'plan.json'), JSON.stringify({ 'SJ-I': {}, 'SJ-II': {} }));
  fs.mkdirSync(path.join(root, 'html'));
  fs.writeFileSync(path.join(root, 'html/calendar.json'), JSON.stringify({
    meetings: [{ group_keys: ['SJ-I', 'SJ-II'], date: '2026-12-17' }],
  }));
  const { entries, meta } = loadAll(root);
  assert.deepEqual(entries.map((x) => x.groupKey), ['SJ-I', 'SJ-II']);
  assert.deepEqual(meta.calendarDates, ['2026-12-17']);
  assert.equal(meta.weekCount, 0);
});
