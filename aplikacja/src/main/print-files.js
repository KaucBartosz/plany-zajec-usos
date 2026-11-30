'use strict';

const fs = require('fs');
const path = require('path');

// Jedyna lista katalogów z wydrukami. Kolejność determinuje grupy w widoku
// Wydruki; etykiety kategorii są powtarzane w rendererze — brak require
// w kodzie renderera.
const CATEGORIES = [
  { id: 'semester', dir: path.join('out', 'png') },
  { id: 'a4', dir: path.join('out', 'a4', 'png') },
  { id: 'week', dir: path.join('out', 'tydzien-009', 'png') },
];

function allowedDirs(root) {
  return CATEGORIES.map((category) => path.resolve(root, category.dir));
}

function isInside(root, absolute) {
  return allowedDirs(root).some((dir) =>
    absolute === dir || absolute.startsWith(dir + path.sep));
}

function listPrintFiles(root) {
  const files = [];
  for (const category of CATEGORIES) {
    const absolute = path.resolve(root, category.dir);
    let entries;
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch {
      continue; // Świeża instalacja może nie mieć jeszcze wydruków.
    }
    const names = entries
      .filter((entry) => entry.isFile() && /\.png$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b, 'pl'));
    for (const name of names) {
      files.push({
        id: `${category.id}:${name}`,
        category: category.id,
        label: name.replace(/\.png$/i, ''),
        path: path.join(category.dir, name).split(path.sep).join('/'),
      });
    }
  }
  return files;
}

function readPrintDataUrl(root, rel) {
  try {
    if (typeof rel !== 'string' || !rel || path.isAbsolute(rel)) return { ok: false };
    if (rel.split(/[\\/]/).includes('..')) return { ok: false };
    const absolute = path.resolve(root, rel);
    if (!isInside(root, absolute) || !/\.png$/i.test(absolute)) return { ok: false };
    const bytes = fs.readFileSync(absolute);
    return { ok: true, dataUrl: `data:image/png;base64,${bytes.toString('base64')}` };
  } catch {
    return { ok: false };
  }
}

module.exports = { CATEGORIES, listPrintFiles, readPrintDataUrl };
