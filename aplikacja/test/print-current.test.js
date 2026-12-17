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
