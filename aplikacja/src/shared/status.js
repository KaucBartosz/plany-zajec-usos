'use strict';

/* Czysta reguła zapisu stanu faz. Przy braku zmian nie aktualizujemy
 * dataFetchedAt — inaczej UI pokazałby "wydruki nieaktualne" mimo że nic
 * się nie zmieniło. */

function changedKeys(reports) {
  const keys = new Set();
  for (const report of reports) {
    for (const key of (report && report.semester) || []) {
      if (key) keys.add(key);
    }
    for (const item of (report && report.changed) || []) {
      const key = item && typeof item === 'object' ? item.key : item;
      if (key) keys.add(key);
    }
  }
  return [...keys];
}

function phaseStatusPatch(phaseId, changes, now) {
  if (phaseId === 'data') {
    return changes.length ? { dataFetchedAt: now, changes } : { changes: [] };
  }
  if (phaseId === 'build') return { buildFinishedAt: now };
  return {};
}

module.exports = { changedKeys, phaseStatusPatch };
