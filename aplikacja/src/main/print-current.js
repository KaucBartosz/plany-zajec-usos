'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportPlan } = require('./export');

const PRINT_DIR_NAME = 'plany-zajec-usos';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function cleanupOldPrints(dir, now) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^plan-.+\.pdf$/i.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > MAX_AGE_MS) fs.unlinkSync(file);
    } catch {
      // Plik mógł zostać otwarty w czytniku PDF.
    }
  }
}

async function printCurrentPdf(root, payload, deps = {}) {
  const sections = payload && payload.sections;
  if (!Array.isArray(sections) || !sections.length) {
    return { ok: false, error: 'Brak zajęć do wydruku.' };
  }
  const runExport = deps.exportPlan || exportPlan;
  const openPath = deps.openPath;
  if (typeof openPath !== 'function') {
    return { ok: false, error: 'Brak funkcji otwarcia pliku PDF.' };
  }
  const now = deps.now != null ? deps.now : Date.now();
  const tempDir = deps.tempDir || path.join(os.tmpdir(), PRINT_DIR_NAME);
  fs.mkdirSync(tempDir, { recursive: true });
  cleanupOldPrints(tempDir, now);
  const file = path.join(tempDir, `plan-${payload.view || 'widok'}-${now}.pdf`);
  try {
    await runExport(root, { ...payload, formats: ['pdf'], pack: false }, { type: 'file', path: file });
  } catch (error) {
    return { ok: false, error: error.message };
  }
  const openError = await openPath(file);
  if (openError) return { ok: false, error: openError };
  return { ok: true, file };
}

module.exports = { printCurrentPdf, cleanupOldPrints };
