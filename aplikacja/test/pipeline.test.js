'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const pipeline = JSON.parse(fs.readFileSync(path.join(root, 'scripts/pipeline.json'), 'utf8'));
const { MANAGED, LOCAL } = require(path.join(root, 'scripts/make_manifest.js'));
const steps = pipeline.phases.flatMap((phase) => phase.steps);

test('dane i wydruki oraz niezależny kalendarz', () => {
  assert.deepEqual(pipeline.phases.map((phase) => phase.id), ['data', 'build', 'calendar', 'reset']);
  assert.deepEqual(pipeline.phases.map((phase) => phase.label),
    ['Pobieranie danych', 'Wydruki', 'Kalendarz spotkań', 'Odtworzenie bazy']);
});

test('faza danych pobiera i parsuje, faza wydruków buduje PDF', () => {
  assert.equal(pipeline.phases[0].steps.length, 6);
  assert.equal(pipeline.phases[1].steps.length, 10);
  const weekend = pipeline.phases[1].steps.find((step) => step.script === 'print-additional.js');
  assert.deepEqual(weekend.args, ['groups']);
});

test('faza wydruków buduje plansze i PNG dla bieżącego tygodnia 009', () => {
  const build = pipeline.phases[1].steps.find((step) => step.script === 'build_week_rooms.py');
  const shot = pipeline.phases[1].steps.find((step) => step.script === 'shot_rooms.js'
    && (step.args || []).includes('--week'));
  assert.ok(build, 'brak kroku build_week_rooms.py');
  assert.deepEqual(build.args, []);
  assert.ok(shot, 'brak kroku shot_rooms.js --week');
  assert.deepEqual(shot.args, ['--week']);
  assert.ok(MANAGED.includes('scripts/build_week_rooms.py'),
    'brak w MANAGED: scripts/build_week_rooms.py');
});

test('każdy skrypt z przebiegu jest w manifeście aktualizacji', () => {
  for (const step of steps) {
    assert.ok(MANAGED.includes('scripts/' + step.script),
      'brak w MANAGED: scripts/' + step.script);
    assert.ok(!LOCAL.includes('scripts/' + step.script),
      'krok przebiegu nie może być plikiem local: ' + step.script);
  }
});

test('każdy plik źródłowy aplikacji jest objęty manifestem', () => {
  const known = new Set([...MANAGED, ...LOCAL]);
  const srcRoot = path.join(root, 'aplikacja/src');
  const missing = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const relative = path.relative(root, full).split(path.sep).join('/');
        if (!known.has(relative)) missing.push(relative);
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(missing, []);
});

test('każdy krok ma opis, egzekutor i istniejący plik', () => {
  for (const step of steps) {
    assert.ok(step.label, 'brak etykiety kroku');
    assert.ok(['python', 'node'].includes(step.exe), 'zły exe: ' + step.exe);
    assert.ok(fs.existsSync(path.join(root, 'scripts', step.script)),
      'brak pliku: ' + step.script);
  }
});
