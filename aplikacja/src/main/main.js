'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { loadAll } = require('../shared/data');
const { changedKeys, phaseStatusPatch } = require('../shared/status');
const { exportPlan } = require('./export');
const { printCurrentPdf } = require('./print-current');
const { listPrintFiles, readPrintDataUrl } = require('./print-files');

// aplikacja/src/main -> trzy poziomy w górę = folder główny projektu (plan.json)
const DATA_ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNTIME = path.join(DATA_ROOT, 'runtime');

function bundled(exe) {
  const file = exe === 'node' ? 'node.exe' : 'python.exe';
  const candidate = path.join(RUNTIME, exe, file);
  return fs.existsSync(candidate) ? candidate : exe;
}

function childEnv() {
  const env = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' };
  const browsers = path.join(RUNTIME, 'playwright-browsers');
  if (fs.existsSync(browsers)) env.PLAYWRIGHT_BROWSERS_PATH = browsers;
  const node = bundled('node');
  if (node !== 'node') env.PLANER_NODE = node;
  return env;
}

const PIPELINE = JSON.parse(fs.readFileSync(
  path.join(DATA_ROOT, 'scripts', 'pipeline.json'), 'utf8'));
const CHANGES_FILE = path.join(DATA_ROOT, 'html', 'week', 'changes.json');
const PON_PT_CHANGES_FILE = path.join(DATA_ROOT, 'html', 'week', 'pon-pt', 'changes.json');
const STATUS_FILE = path.join(DATA_ROOT, 'out', 'stan.json');

// Wydruki dodatkowe: ten sam skrypt co faza „Wydruki”, ale plik trafia tam,
// gdzie użytkownik wskaże w oknie zapisu.
const PRINTS = {
  groups: { dir: 'grupy-weekend', name: (b) => `grupy-weekend-bud-${b}.pdf`, title: 'Wydrukuj plan weekendowy' },
  rooms: { dir: 'sale-pon-pt', name: (b) => `sale-pon-pt-bud-${b}.pdf`, title: 'Wydrukuj plan semestralny sal' },
};

function printConfig() {
  return require(path.join(DATA_ROOT, 'scripts', 'print-config'))
    .loadConfig(path.join(DATA_ROOT, 'scripts'));
}

function printSource(mode) {
  const { building } = printConfig();
  return path.join(DATA_ROOT, 'out', 'druk', PRINTS[mode].dir, PRINTS[mode].name(building));
}

let fetchProcess = null;
let fetchCancelled = false;
let activePhases = [];
let phaseIndex = 0;
let completedSteps = 0;
let totalSteps = 0;

function sendLine(sender, text, label) {
  const progress = text.match(/\[(?:tydz\.\s*)?(\d+)\s*\/\s*(\d+)\]/);
  sender.send('fetch:progress', {
    type: 'log',
    text,
    label,
    progress: progress ? { current: Number(progress[1]), total: Number(progress[2]) } : null,
  });
}

function readReport(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function fetchChanges() {
  return changedKeys([readReport(CHANGES_FILE), readReport(PON_PT_CHANGES_FILE)]);
}

function writeStatus(patch) {
  let status = {};
  try {
    status = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
  } catch {
    status = {};
  }
  fs.mkdirSync(path.dirname(STATUS_FILE), { recursive: true });
  fs.writeFileSync(STATUS_FILE, JSON.stringify({ ...status, ...patch }, null, 1), 'utf8');
}

function finish(sender, code, extra) {
  fetchProcess = null;
  sender.send('fetch:done', { code, ...(extra || {}) });
}

function phaseFinished(sender, code) {
  const phase = activePhases[phaseIndex];
  if (code !== 0) {
    finish(sender, code, { phase: phase.id });
    return;
  }
  if (phase.id === 'reset') {
    writeStatus({ dataFetchedAt: new Date().toISOString(), changes: [] });
  }
  if (phase.id === 'data') {
    const changes = fetchChanges();
    writeStatus(phaseStatusPatch('data', changes, new Date().toISOString()));
    if (!changes.length) {
      sender.send('fetch:progress', {
        type: 'log', text: 'Brak nowych danych — wydruki nie zostały przebudowane.',
        label: phase.label,
      });
      finish(sender, 0, { noChanges: true });
      return;
    }
  } else if (phase.id === 'build') {
    writeStatus(phaseStatusPatch('build', [], new Date().toISOString()));
  }
  if (phaseIndex + 1 < activePhases.length) {
    phaseIndex++;
    const next = activePhases[phaseIndex];
    sender.send('fetch:phase', {
      phase: next.id, label: next.label, index: phaseIndex + 1, total: activePhases.length,
    });
    runStep(sender, next, 0);
    return;
  }
  finish(sender, 0, { phase: phase.id });
}

function runStep(sender, phase, index) {
  if (index >= phase.steps.length) {
    phaseFinished(sender, 0);
    return;
  }
  const step = phase.steps[index];
  sender.send('fetch:progress', {
    type: 'step', label: step.label,
    current: completedSteps + 1, total: totalSteps,
  });
  const child = spawn(bundled(step.exe || 'python'),
    [path.join(DATA_ROOT, 'scripts', step.script), ...(step.args || [])],
    { cwd: DATA_ROOT, env: childEnv() });
  fetchProcess = child;

  let buffer = '';
  let failure = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) sendLine(sender, line, step.label);
  });
  child.stderr.on('data', (chunk) => {
    failure = (failure + chunk).slice(-1800);
    sender.send('fetch:progress', { type: 'log', label: step.label, level: 'error', text: String(chunk) });
  });
  child.on('error', (error) => {
    sender.send('fetch:progress', { type: 'log', label: step.label, level: 'error', text: error.message });
  });
  child.on('close', (code) => {
    if (buffer.trim()) sendLine(sender, buffer, step.label);
    fetchProcess = null;
    if (fetchCancelled) {
      sender.send('fetch:done', { code: -1, cancelled: true, step: step.label, phase: phase.id });
      return;
    }
    if (code !== 0) {
      database('error', { kind: step.script, error: failure || step.label + ' (' + code + ')' })
        .catch((e) => console.error(e.message));
      sender.send('fetch:done', { code, step: step.label, phase: phase.id });
      return;
    }
    completedSteps++;
    runStep(sender, phase, index + 1);
  });
}

function runPhases(sender, ids) {
  activePhases = PIPELINE.phases.filter((phase) => ids.includes(phase.id));
  phaseIndex = 0;
  completedSteps = 0;
  totalSteps = activePhases.reduce((sum, phase) => sum + phase.steps.length, 0);
  fetchCancelled = false;
  const first = activePhases[0];
  sender.send('fetch:phase', {
    phase: first.id, label: first.label, index: 1, total: activePhases.length,
  });
  runStep(sender, first, 0);
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 650,
    title: 'Planer zajęć USOS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  window.on('closed', () => {
    if (fetchProcess) fetchProcess.kill();
    fetchProcess = null;
  });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function database(action, params = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bundled('python'), [path.join(DATA_ROOT, 'scripts', 'service.py'), action],
      { cwd: DATA_ROOT, env: childEnv(), windowsHide: true });
    let data = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { data += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { errors += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(errors.trim() || 'Nie udało się otworzyć bazy.'));
      try { resolve(data ? JSON.parse(data) : true); } catch (error) { reject(error); }
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify(params));
  });
}

let writing = false;
ipcMain.handle('data:load', async () => loadAll(DATA_ROOT, await database('load')));
ipcMain.handle('db:status', () => database('status'));
ipcMain.handle('rooms:search', (_, params) => database('search', params));
for (const action of ['reserve', 'cancel']) {
  ipcMain.handle('rooms:' + action, async (_, params) => {
    if (writing || fetchProcess) throw new Error('Zaczekaj na zakończenie aktualizacji.');
    writing = true;
    try { return await database(action, params); } finally { writing = false; }
  });
}
ipcMain.handle('db:reset', async (event) => {
  if (fetchProcess || writing) return { started: false, error: 'Aktualizacja trwa.' };
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: 'warning', buttons: ['Anuluj', 'Zresetuj bazę'], defaultId: 0, cancelId: 0,
    message: 'Pobrać plany i odtworzyć bazę od początku?',
    detail: 'Najpierw powstanie kopia. Po weryfikacji nowa baza zastąpi starą. Aktywne blokady i katalog sal zostaną zachowane. Historia zmian i logi zostaną usunięte.',
  });
  if (response !== 1 || fetchProcess || writing) return { started: false, error: 'Reset anulowany.' };
  runPhases(event.sender, ['reset']);
  return { started: true };
});
ipcMain.handle('export:run', async (event, payload) => {
  try {
    const formats = payload.formats || ['pdf', 'png'];
    const wantsPdf = formats.includes('pdf');
    const wantsPng = formats.includes('png');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const base = `plan-${payload.view || 'widok'}-${stamp}`;
    let target;
    if (wantsPdf && !wantsPng) {
      const { canceled, filePath } = await dialog.showSaveDialog(
        BrowserWindow.fromWebContents(event.sender), {
          title: 'Zapisz plan jako PDF',
          defaultPath: path.join(app.getPath('documents'), `${base}.pdf`),
          filters: [{ name: 'PDF', extensions: ['pdf'] }],
        });
      if (canceled || !filePath) return { ok: false, cancelled: true };
      target = { type: 'file', path: /\.pdf$/i.test(filePath) ? filePath : `${filePath}.pdf` };
    } else {
      const { canceled, filePaths } = await dialog.showOpenDialog(
        BrowserWindow.fromWebContents(event.sender), {
          title: 'Wybierz folder na eksport',
          properties: ['openDirectory', 'createDirectory'],
        });
      if (canceled || !filePaths || !filePaths[0]) return { ok: false, cancelled: true };
      target = { type: 'dir', path: filePaths[0] };
    }
    return { ok: true, ...(await exportPlan(DATA_ROOT, payload, target)) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('export:reveal', (_event, file) => {
  if (file && fs.existsSync(file)) shell.showItemInFolder(file);
  return true;
});
ipcMain.handle('print:current', async (_event, payload) => {
  try {
    return await printCurrentPdf(DATA_ROOT, payload, {
      openPath: (file) => shell.openPath(file),
    });
  } catch (error) {
    return { ok: false, error: error.message };
  }
});
ipcMain.handle('print:run', async (_event, mode) => {
  const spec = PRINTS[mode];
  if (!spec) return { ok: false, error: 'Nieznany wydruk.' };
  const generated = printSource(mode);
  const { canceled, filePath } = await dialog.showSaveDialog(
    BrowserWindow.getFocusedWindow(), {
      title: spec.title,
      defaultPath: path.join(app.getPath('documents'), path.basename(generated)),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
  if (canceled || !filePath) return { ok: false, cancelled: true };
  const target = /\.pdf$/i.test(filePath) ? filePath : `${filePath}.pdf`;
  return new Promise((resolve) => {
    const child = spawn(bundled('node'),
      [path.join(DATA_ROOT, 'scripts', 'print-additional.js'), mode],
      { cwd: DATA_ROOT, env: childEnv() });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => resolve({ ok: false, error: error.message }));
    child.on('close', (code) => {
      if (code !== 0) {
        const line = output.split(/\r?\n/).find((item) => item.includes('[BLAD]'));
        resolve({ ok: false, error: line || `Skrypt zakończył się kodem ${code}.` });
        return;
      }
      try {
        if (!fs.existsSync(generated) && mode === 'groups') {
          resolve({ ok: false, error: 'Brak zajęć weekendowych do wydruku.' });
          return;
        }
        if (path.resolve(generated) !== path.resolve(target)) {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(generated, target);
        }
        resolve({ ok: true, file: target });
      } catch (error) {
        resolve({ ok: false, error: error.message });
      }
    });
  });
});
ipcMain.handle('print:list', () =>
  listPrintFiles(DATA_ROOT, { building: printConfig().building }));
ipcMain.handle('print:get', (_event, rel) => readPrintDataUrl(DATA_ROOT, rel));
ipcMain.handle('fetch:start', (event) => {
  if (fetchProcess || writing) return { started: false, error: 'Pobieranie już trwa.' };
  runPhases(event.sender, ['data', 'build']);
  return { started: true };
});
ipcMain.handle('fetch:calendar', (event) => {
  if (fetchProcess || writing) return { started: false, error: 'Pobieranie już trwa.' };
  runPhases(event.sender, ['calendar']);
  return { started: true };
});
ipcMain.handle('fetch:startBuild', (event) => {
  if (fetchProcess || writing) return { started: false, error: 'Pobieranie już trwa.' };
  runPhases(event.sender, ['build']);
  return { started: true };
});
ipcMain.handle('fetch:cancel', () => {
  if (!fetchProcess) return { stopped: false };
  fetchCancelled = true;
  fetchProcess.kill();
  return { stopped: true };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
