'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeGroups, safeFileName } = require('../src/main/export');

test('makeGroups bez pakowania daje jedną stronę na sekcję', () => {
  assert.deepEqual(makeGroups([100, 200, 300], false), [[0], [1], [2]]);
});

test('makeGroups pakuje sekcje mieszczące się w 718 px', () => {
  assert.deepEqual(makeGroups([300, 300, 200, 700], true), [[0, 1], [2], [3]]);
});

test('safeFileName usuwa znaki niedozwolone w Windows', () => {
  assert.equal(safeFileName('Grupa S-III / test: 1?'), 'Grupa-S-III-test-1');
});
