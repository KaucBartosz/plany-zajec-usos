'use strict';

const fs = require('fs');
const path = require('path');
const { buildHtml } = require('./export-template');
const { loadPrintCss } = require('./print-css');

const PAGE_WIDTH = 1047;   // A4 landscape z 10 mm marginesem, px CSS
const PAGE_HEIGHT = 718;
const SCALE = 3;

function safeFileName(value) {
  return String(value || 'plan')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'plan';
}

function makeGroups(heights, pack) {
  if (!pack) return heights.map((_height, index) => [index]);
  const groups = [];
  let current = [];
  let used = 0;
  heights.forEach((height, index) => {
    const next = Math.ceil(height);
    if (current.length && used + next > PAGE_HEIGHT) {
      groups.push(current);
      current = [];
      used = 0;
    }
    current.push(index);
    used += next;
  });
  if (current.length) groups.push(current);
  return groups;
}

function loadChromium(root) {
  const candidates = [
    'playwright',
    path.join(root, 'node_modules', 'playwright'),
    path.join(__dirname, '..', '..', 'node_modules', 'playwright'),
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate).chromium;
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND' && !String(error.message).includes('Cannot find module')) {
        throw error;
      }
    }
  }
  throw new Error('Brak Playwright — uruchom npm install w folderze głównym projektu.');
}

async function fitPages(page) {
  await page.evaluate(({ pageWidth, pageHeight }) => {
    document.querySelectorAll('.pdf-page').forEach((sheet) => {
      const entries = [...sheet.querySelectorAll('.section')]
        .map((section) => ({ section, plan: section.querySelector('.screen-plan') }))
        .filter((entry) => entry.plan);
      if (!entries.length) return;

      entries.forEach(({ section, plan }) => {
        plan.style.width = '';
        plan.style.transform = '';
        plan.style.transformOrigin = '';
        section.style.width = '';
        section.style.height = '';
        section.style.overflow = '';
      });

      const measure = (width) => {
        entries.forEach(({ plan }) => { plan.style.width = `${width}px`; });
        return entries.reduce((sum, { plan }) => sum + plan.scrollHeight, 0);
      };
      const fits = (width) => measure(width) * pageWidth / width <= pageHeight + 0.01;

      let width = pageWidth;
      if (!fits(pageWidth)) {
        let lo = pageWidth;
        let hi = pageWidth * 2;
        for (let guard = 0; guard < 8 && !fits(hi); guard++) hi *= 2;
        for (let step = 0; step < 16; step++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid; else lo = mid;
        }
        width = Math.ceil(hi);
      }

      measure(width);
      const scale = Math.min(1, pageWidth / width);
      if (scale >= 1) return;
      entries.forEach(({ section, plan }) => {
        plan.style.transformOrigin = 'top left';
        plan.style.transform = `scale(${scale})`;
        section.style.width = `${Math.ceil(width * scale)}px`;
        section.style.height = `${Math.ceil(plan.scrollHeight * scale)}px`;
        section.style.overflow = 'hidden';
      });
    });
  }, { pageWidth: PAGE_WIDTH, pageHeight: PAGE_HEIGHT });
}

async function exportPlan(root, payload, target) {
  const sections = payload && payload.sections;
  if (!sections || !sections.length) throw new Error('Brak zaznaczonych planów do eksportu.');

  const formats = payload.formats || ['pdf', 'png'];
  const pack = Boolean(payload.pack);
  const chromium = loadChromium(root);
  const css = loadPrintCss(root);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = `plan-${payload.view || 'widok'}-${stamp}`;
  const pdfPath = target.type === 'file' ? target.path : path.join(target.path, `${base}.pdf`);
  const pngDir = target.type === 'file' ? path.dirname(target.path) : target.path;
  if (formats.includes('pdf')) fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
  if (formats.includes('png')) fs.mkdirSync(pngDir, { recursive: true });

  const pdfs = [];
  const pngs = [];
  const browser = await chromium.launch();
  try {
    const measurePage = await browser.newPage({ viewport: { width: PAGE_WIDTH, height: 1000 } });
    await measurePage.setContent(buildHtml(payload, css), { waitUntil: 'load' });
    const heights = await measurePage.evaluate(() =>
      [...document.querySelectorAll('.section')].map((section) => {
        const plan = section.querySelector('.screen-plan');
        return plan ? plan.scrollHeight : 0;
      }));
    await measurePage.close();
    const groups = makeGroups(heights, pack);

    if (formats.includes('png')) {
      const page = await browser.newPage({
        viewport: { width: PAGE_WIDTH, height: PAGE_HEIGHT },
        deviceScaleFactor: SCALE,
      });
      for (let i = 0; i < sections.length; i++) {
        const html = buildHtml({ ...payload, sections: [sections[i]] }, css);
        await page.setContent(html, { waitUntil: 'load' });
        await fitPages(page);
        const file = path.join(pngDir,
          `${base}-${String(i + 1).padStart(2, '0')}-${safeFileName(sections[i].title)}.png`);
        await page.locator('.pdf-page').screenshot({ path: file });
        pngs.push(file);
      }
      await page.close();
    }

    if (formats.includes('pdf')) {
      const groupedHtml = buildHtml({
        ...payload,
        groups: groups.map((group) => group.map((index) => sections[index])),
      }, css);
      const pdfPage = await browser.newPage({ viewport: { width: PAGE_WIDTH, height: PAGE_HEIGHT } });
      await pdfPage.setContent(groupedHtml, { waitUntil: 'load' });
      await fitPages(pdfPage);
      await pdfPage.pdf({
        format: 'A4',
        landscape: true,
        printBackground: true,
        preferCSSPageSize: true,
        path: pdfPath,
      });
      pdfs.push(pdfPath);
      await pdfPage.close();
    }

    return { dir: path.dirname(pdfPath), pdfs, pngs };
  } finally {
    await browser.close();
  }
}

module.exports = { exportPlan, fitPages, makeGroups, safeFileName };
