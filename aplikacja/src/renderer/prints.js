(() => {
'use strict';

/* Podgląd gotowych wydruków — ten sam plik PNG, który trafia do druku.
 * Etykiety kategorii przychodzą z IPC (jedna definicja w print-files.js). */

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

const printState = {
  files: null,
  data: new Map(),
  lastFocus: null,
};

function isPrintsView() {
  const radio = document.querySelector('input[name="view"][value="prints"]');
  return Boolean(radio && radio.checked);
}

function printCategoryGroups(files) {
  const groups = [];
  const byId = new Map();
  for (const file of files) {
    let group = byId.get(file.category);
    if (!group) {
      group = { id: file.category, label: file.categoryLabel || file.category, files: [] };
      groups.push(group);
      byId.set(file.category, group);
    }
    group.files.push(file);
  }
  return groups.filter((group) => group.files.length);
}

async function getPrintDataUrl(rel) {
  if (printState.data.has(rel)) return printState.data.get(rel);
  const result = await window.planerApi.getPrint(rel);
  if (!result.ok || !result.dataUrl) {
    throw new Error(result.error || 'Nie udało się wczytać wydruku.');
  }
  printState.data.set(rel, result.dataUrl);
  return result.dataUrl;
}

function invalidatePrints() {
  printState.files = null;
  printState.data.clear();
}

async function loadPrintThumbnails() {
  const images = [...document.querySelectorAll('#wyniki img[data-print-path]')]
    .filter((img) => !img.src);
  for (const img of images) {
    if (!isPrintsView() || !document.contains(img)) return;
    try {
      img.src = await getPrintDataUrl(img.dataset.printPath);
    } catch {
      // Jeden uszkodzony plik nie blokuje pozostałych miniaturek.
    }
  }
}

function renderPrints() {
  const target = $('#wyniki');
  if (!window.planerApi) {
    target.innerHTML = '<p class="empty">Uruchom aplikację przez npm start (Electron).</p>';
    return;
  }
  if (printState.files === null) {
    target.innerHTML = '<p class="count">Wczytywanie listy wydruków…</p>';
    window.planerApi.listPrints().then((files) => {
      printState.files = Array.isArray(files) ? files : [];
      if (isPrintsView()) renderPrints();
    }).catch((error) => {
      printState.files = [];
      if (isPrintsView()) {
        target.innerHTML = `<p class="empty">Błąd wczytania wydruków: ${escapeHtml(error.message)}</p>`;
      }
    });
    return;
  }
  if (!printState.files.length) {
    target.innerHTML = '<p class="empty">Uruchom Ponów wydruki, aby wygenerować pliki</p>';
    return;
  }
  target.innerHTML = printCategoryGroups(printState.files).map((group) => `
    <section class="print-group">
      <h2>${escapeHtml(group.label)} <small>${group.files.length}</small></h2>
      <div class="print-grid">${group.files.map((file) => `
        <button type="button" class="print-thumb" data-print-id="${escapeHtml(file.id)}" title="${escapeHtml(file.label)}">
          <img data-print-path="${escapeHtml(file.path)}" alt="">
          <span>${escapeHtml(file.label)}</span>
        </button>`).join('')}</div>
    </section>`).join('');
  loadPrintThumbnails();
}

function closePrintLightbox() {
  const box = $('#print-lightbox');
  if (box.hidden) return;
  box.hidden = true;
  box.replaceChildren();
  if (printState.lastFocus && printState.lastFocus.focus) printState.lastFocus.focus();
  printState.lastFocus = null;
}

async function openPrintLightbox(file) {
  const box = $('#print-lightbox');
  printState.lastFocus = document.activeElement;
  box.hidden = false;
  box.innerHTML = `<div class="lightbox-box" role="dialog" aria-modal="true" aria-label="Podgląd wydruku">
    <div class="lightbox-bar"><strong>${escapeHtml(file.label)}</strong>
      <button type="button" data-print-close>Zamknij</button></div>
    <div class="lightbox-image">Wczytywanie…</div>
  </div>`;
  const close = box.querySelector('[data-print-close]');
  close.focus();
  const imageArea = box.querySelector('.lightbox-image');
  try {
    const dataUrl = await getPrintDataUrl(file.path);
    if (box.hidden) return;
    const img = document.createElement('img');
    img.src = dataUrl;
    img.alt = file.label;
    imageArea.replaceChildren(img);
  } catch (error) {
    if (!box.hidden) imageArea.textContent = `Błąd podglądu: ${error.message}`;
  }
}

function focusPrintClose() {
  const close = $('#print-lightbox').querySelector('[data-print-close]');
  if (close) close.focus();
}

window.PlanerPrints = {
  printCategoryGroups,
  getPrintDataUrl,
  renderPrints,
  invalidatePrints,
  openPrintById(id) {
    const file = (printState.files || []).find((item) => item.id === id);
    if (file) return openPrintLightbox(file);
    return Promise.resolve();
  },
  closePrintLightbox,
  focusPrintClose,
  cacheSize: () => printState.data.size,
};
})();
