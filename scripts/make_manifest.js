'use strict';

/* Generuje podpisany API.json z listy plików kodu. Lista jest jedynym
 * źródłem prawdy o tym, co aktualizator może nadpisać. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { canonicalJson } = require('../aplikacja/src/main/update-core');
const trust = require('../aplikacja/src/main/update-trust');
const appVersion = require('../aplikacja/src/main/app-version.json');

const ROOT = path.resolve(__dirname, '..');

function baseUrl() {
  const repo = /raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//.exec(trust.manifestUrl)?.[1];
  if (!repo) throw new Error('Nie mogę odczytać repozytorium z update-trust.js');
  return `https://raw.githubusercontent.com/${repo}/v${appVersion.version}/`;
}

const MANAGED = [
  'INSTRUKCJA.md',
  'launcher.cmd',
  'package.json',
  'requirements.txt',
  'plans/README.md',
  'plans/001-aktualizacja-kodu-z-github.md',
  'docs/superpowers/plans/2026-11-30-plan-tygodniowy-009.md',
  'docs/superpowers/specs/2026-11-30-plan-tygodniowy-009-design.md',
  'scripts/build_rooms.py',
  'scripts/build_sheets.py',
  'scripts/build_week_rooms.py',
  'scripts/check_conflicts.py',
  'scripts/config_default.py',
  'scripts/css.py',
  'scripts/fetch.py',
  'scripts/fetch_meetings.py',
  'scripts/meetings.py',
  'scripts/database.py',
  'scripts/service.py',
  'scripts/reset_database.py',
  'scripts/availability.py',
  'aplikacja/src/renderer/rooms.js',
  'aplikacja/src/renderer/rooms.css',
  'tests/test_database.py',
  'scripts/fetch_week_pon_pt.py',
  'scripts/groups_default.py',
  'scripts/make_manifest.js',
  'scripts/pipeline.json',
  'scripts/parse.py',
  'scripts/print-additional.js',
  'scripts/print-config.js',
  'scripts/print_default.css',
  'scripts/release.js',
  'scripts/sheets.js',
  'scripts/shot_rooms.js',
  'scripts/to_pdf.py',
  'scripts/verify.py',
  'aplikacja/README.md',
  'aplikacja/PLAN.md',
  'aplikacja/package.json',
  'aplikacja/src/main/app-version.json',
  'aplikacja/src/main/export-template.js',
  'aplikacja/src/main/export.js',
  'aplikacja/src/main/print-css.js',
  'aplikacja/src/main/print-current.js',
  'aplikacja/src/main/print-files.js',
  'aplikacja/src/main/main.js',
  'aplikacja/src/main/preload.js',
  'aplikacja/src/main/update-core.js',
  'aplikacja/src/main/update.js',
  'aplikacja/src/renderer/app.js',
  'aplikacja/src/renderer/index.html',
  'aplikacja/src/renderer/prints.js',
  'aplikacja/src/renderer/styles.css',
  'aplikacja/src/shared/data.js',
  'aplikacja/src/shared/filters.js',
  'aplikacja/src/shared/status.js',
  'aplikacja/src/shared/views.js',
  'aplikacja/test/data.test.js',
  'aplikacja/test/export-template.test.js',
  'aplikacja/test/filters.test.js',
  'aplikacja/test/pipeline.test.js',
  'aplikacja/test/print-config.test.js',
  'aplikacja/test/print-files.test.js',
  'aplikacja/test/renderer-prints.test.js',
  'aplikacja/test/status.test.js',
  'aplikacja/test/update-core.test.js',
  'aplikacja/test/views.test.js',
  'tests/fixtures/plan-sample.html',
  'tests/fixtures/week-pon-pt-sample.json',
  'tests/test_conflicts.py',
  'tests/test_fetch_changed.py',
  'tests/test_parse.py',
  'tests/test_week_rooms.py',
];

// Pliki lokalne: użytkownik może je edytować — aktualizator je pomija.
const LOCAL = [
  'URUCHOM.cmd',
  'scripts/config.py',
  'scripts/groups.py',
  'scripts/print.css',
  'aplikacja/src/main/update-trust.js',
];

function describe(relative, mode) {
  const full = path.join(ROOT, relative);
  if (!fs.existsSync(full)) throw new Error('Brak pliku: ' + relative);
  const text = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  return {
    path: relative,
    sha256: crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'),
    bytes: Buffer.byteLength(text, 'utf8'),
    mode,
  };
}

function main() {
  const files = [
    ...MANAGED.map((item) => describe(item, 'managed')),
    ...LOCAL.map((item) => describe(item, 'local')),
  ].sort((a, b) => a.path.localeCompare(b.path));

  const keyFile = process.env.PLANER_UPDATE_KEY ||
    path.join(os.homedir(), '.planer-update', 'ed25519.key');
  if (!fs.existsSync(keyFile)) {
    throw new Error('Brak klucza prywatnego: ' + keyFile);
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));

  const unsigned = {
    schema: 1,
    version: appVersion.version,
    publishedAt: new Date().toISOString(),
    minRuntime: trust.minRuntime,
    base: baseUrl(),
    // Starszy klient potrafi jedynie wymienić istniejący aktualizator.
    files: files.filter(f => f.path === 'aplikacja/src/main/update-core.js'),
    additionalFiles: files.filter(f => f.path !== 'aplikacja/src/main/update-core.js'),
  };
  const sig = crypto.sign(null, Buffer.from(canonicalJson(unsigned), 'utf8'), privateKey)
    .toString('base64');
  fs.writeFileSync(path.join(ROOT, 'API.json'),
    JSON.stringify({ ...unsigned, sig }, null, 2) + '\n', 'utf8');
  console.log(`API.json: ${MANAGED.length} plików managed, ${LOCAL.length} plików local.`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('[BLAD] ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = { MANAGED, LOCAL };
