'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const { chromium } = require(path.join(root, 'node_modules', 'playwright'));
const { buildHtml } = require('../src/main/export-template');
const { loadPrintCss } = require('../src/main/print-css');
const { fitPages } = require('../src/main/export');

const visible = ['day', 'time', 'course', 'type', 'group', 'room', 'teacher'];

function event(course, group, offset) {
  return {
    day: 'Sobota', start: '8:00', end: '9:30', course, type: 'LAB',
    teachers: ['Jan Kowalski'],
    locations: [{ room: `30${offset}, bud. 009`, groups: [String(group)] }],
  };
}

function tallSection(title, rows = 10) {
  const makeRows = (prefix) => Array.from({ length: rows }, (_value, index) => [
    event(`${prefix} ${title} przedmiot ${index} z długą nazwą opisową`, 1, index % 3 + 1),
    event(`${prefix} ${title} seminarium ${index} równoległe`, 2, (index + 1) % 3 + 1),
  ]);
  return {
    title,
    subtitle: 'III rok',
    days: [
      { day: 'Sobota', events: makeRows('Sobota') },
      { day: 'Niedziela', events: makeRows('Niedziela') },
    ],
  };
}

function shortSection(title) {
  return {
    title,
    subtitle: 'I rok',
    days: [{ day: 'Sobota', events: [[event('Krótki przedmiot', 1, 1)]] }],
  };
}

function payload(sections) {
  return { view: 'groups', kicker: 'Test', visible, sections };
}

async function measure(page) {
  return page.evaluate(() => {
    const sheets = [...document.querySelectorAll('.pdf-page')].map((sheet) => {
      const sr = sheet.getBoundingClientRect();
      const plans = [...sheet.querySelectorAll('.screen-plan')].map((plan) => {
        const pr = plan.getBoundingClientRect();
        return { width: pr.width, height: pr.height, top: pr.top, right: pr.right, bottom: pr.bottom };
      });
      return { width: sr.width, height: sr.height, top: sr.top, right: sr.right, bottom: sr.bottom, plans };
    });
    return sheets;
  });
}

test('fitPages rozciąga wysoki plan na całą szerokość kartki A4', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1047, height: 718 } });
    await page.setContent(buildHtml(payload([tallSection('Grupa N-III')]), loadPrintCss(root)), { waitUntil: 'load' });
    const before = await page.evaluate(() => document.querySelector('.screen-plan').scrollHeight);
    assert.ok(before > 718, `fixture powinien być wyższy niż kartka (jest ${before})`);

    await fitPages(page);
    const [sheet] = await measure(page);
    const [plan] = sheet.plans;
    assert.ok(plan.width >= 1040 && plan.width <= 1048, `plan ma szerokość ${plan.width}, oczekiwano 1047`);
    assert.ok(plan.height <= 719, `plan ma wysokość ${plan.height}, oczekiwano <= 718`);
    assert.ok(plan.right <= sheet.right + 1, 'plan wystaje poza prawą krawędź kartki');
    assert.ok(plan.bottom <= sheet.bottom + 1, 'plan wystaje poza dolną krawędź kartki');
  } finally {
    await browser.close();
  }
});

test('fitPages zostawia krótki plan w skali 1:1', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1047, height: 718 } });
    await page.setContent(buildHtml(payload([shortSection('Grupa N-V')]), loadPrintCss(root)), { waitUntil: 'load' });
    const before = await page.evaluate(() => document.querySelector('.screen-plan').scrollHeight);
    await fitPages(page);
    const [sheet] = await measure(page);
    const [plan] = sheet.plans;
    assert.ok(plan.width >= 1040 && plan.width <= 1048);
    assert.ok(Math.abs(plan.height - before) < 1.5, `wysokość zmieniona z ${before} na ${plan.height}`);
  } finally {
    await browser.close();
  }
});

test('fitPages skaluje wszystkie plany spakowane na jednej kartce', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1047, height: 718 } });
    const html = buildHtml({
      view: 'groups', kicker: 'Test', visible,
      groups: [[tallSection('Grupa A', 6), tallSection('Grupa B', 6)]],
    }, loadPrintCss(root));
    await page.setContent(html, { waitUntil: 'load' });
    await fitPages(page);
    const [sheet] = await measure(page);
    assert.equal(sheet.plans.length, 2);
    for (const plan of sheet.plans) {
      assert.ok(plan.width >= 1040 && plan.width <= 1048, `plan ma szerokość ${plan.width}`);
      assert.ok(plan.bottom <= sheet.bottom + 1, 'plan wystaje poza dolną krawędź kartki');
    }
    assert.ok(sheet.plans[1].top >= sheet.plans[0].bottom - 1, 'plany nachodzą na siebie');
  } finally {
    await browser.close();
  }
});
