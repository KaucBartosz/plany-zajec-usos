'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const { chromium } = require(path.join(root, 'node_modules', 'playwright'));
const css = ['styles.css', 'rooms.css']
  .map((name) => fs.readFileSync(path.join(root, 'aplikacja/src/renderer', name), 'utf8'))
  .join('\n');

const markup = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><style>${css}</style></head>
<body><div id="page-rooms" class="page active"><section class="staffa">
  <div class="room-toolbar">
    <h3 id="room-title">2027-01-09 · Wolne sale (2 z 12)</h3>
    <select id="room-sort"><option>Według numeru</option></select>
    <div class="room-toggle"><button type="button">Lista</button><button type="button">Oś czasu</button></div>
  </div>
  <div id="room-results">
    <div class="room-row room-columns"><span>Sala</span><span>Dostępność</span><span>Następne zajęcia lub blokada</span><span></span></div>
    <div class="room-row"><div>101</div><div><b class="room-free">wolna</b></div><div>brak</div><button data-block="101">Zablokuj</button></div>
    <div class="room-scroll"><div class="room-axis"><div class="room-track"><b>Sala</b><div class="room-rail"></div><b>Dostępność</b></div></div></div>
  </div>
  <p class="room-note" id="room-note">notatka</p>
</section></div></body></html>`;

test('wydruk sal zachowuje nagłówek, ukrywa przyciski i nie obcina osi czasu', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1047, height: 800 } });
    await page.setContent(markup, { waitUntil: 'load' });
    await page.emulateMedia({ media: 'print' });
    const result = await page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return {
        titleWidth: document.querySelector('#room-title').getBoundingClientRect().width,
        sortDisplay: style('#room-sort').display,
        toggleDisplay: style('.room-toggle').display,
        buttonDisplay: style('#room-results button').display,
        scrollOverflowX: style('.room-scroll').overflowX,
        axisMinWidth: style('.room-axis').minWidth,
        trackColumns: style('.room-track').gridTemplateColumns.split(' ').filter(Boolean).length,
        rowColumns: style('.room-row:not(.room-columns)').gridTemplateColumns.split(' ').filter(Boolean).length,
      };
    });
    assert.ok(result.titleWidth > 0, 'nagłówek z datą i liczbą sal musi być widoczny przy druku');
    assert.equal(result.sortDisplay, 'none');
    assert.equal(result.toggleDisplay, 'none');
    assert.equal(result.buttonDisplay, 'none');
    assert.equal(result.scrollOverflowX, 'visible');
    assert.equal(result.axisMinWidth, '0px');
    assert.equal(result.trackColumns, 3);
    assert.equal(result.rowColumns, 3);
  } finally {
    await browser.close();
  }
});
