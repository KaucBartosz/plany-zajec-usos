'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const filters = require('../src/shared/filters');
const { loadAll } = require('../src/shared/data');

function entry(overrides) {
  return {
    day: 'Poniedziałek', start: '9:45', end: '12:00', course: 'Test', code: 'T-1',
    type: 'WYK', group: '1', room: '102, bud. 009', teacher: 'Jan Kowalski',
    year: 'I', groupKey: 'SJ-I', source: 'semester', note: '', ...overrides,
  };
}

test('parseGroupKey rozpoznaje typ, rok i specjalność', () => {
  assert.deepEqual(filters.parseGroupKey('SJ-I'), {
    key: 'SJ-I', studyType: 'stacjonarne', year: 'I', speciality: '', label: 'I rok',
  });
  const parsed = filters.parseGroupKey('NJ-V-biznesu');
  assert.equal(parsed.studyType, 'niestacjonarne');
  assert.equal(parsed.year, 'V');
  assert.equal(parsed.speciality, 'biznesu');
});

test('filtr prowadzącego działa przy wielu nazwiskach w jednym polu', () => {
  const rows = [
    entry({ teacher: 'Jan Kowalski, Anna Nowak' }),
    entry({ teacher: 'Piotr Zieliński' }),
  ];
  const result = filters.filterEntries(rows, { teachers: ['Anna Nowak'] });
  assert.equal(result.length, 1);
  assert.equal(result[0].teacher, 'Jan Kowalski, Anna Nowak');
});

test('rocznik, grupa i typ łączą się koniunkcją', () => {
  const rows = [
    entry({ year: 'I', groupKey: 'SJ-I', group: '1', type: 'WYK' }),
    entry({ year: 'II', groupKey: 'SJ-II', group: '1', type: 'WYK' }),
    entry({ year: 'I', groupKey: 'SJ-I', group: '2', type: 'LAB' }),
  ];
  const result = filters.filterEntries(rows, {
    years: ['I'], groupKeys: ['SJ-I'], groupNumbers: ['1'], types: ['WYK'],
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'WYK');
});

test('weekend i źródło tygodnia ograniczają wyniki', () => {
  const rows = [
    entry({ day: 'Sobota', source: 'semester' }),
    entry({ day: 'Niedziela', source: 'week' }),
    entry({ day: 'Poniedziałek', source: 'week' }),
  ];
  const semester = filters.filterEntries(rows);
  assert.equal(semester.length, 1);
  const weekend = filters.filterEntries(rows, { weekendOnly: true });
  assert.equal(weekend.length, 1);
  assert.equal(weekend[0].source, 'semester');
  const week = filters.filterEntries(rows, { source: 'week' });
  assert.equal(week.length, 2);
  const weekWeekend = filters.filterEntries(rows, { source: 'week', weekendOnly: true });
  assert.equal(weekWeekend.length, 1);
  assert.equal(weekWeekend[0].day, 'Niedziela');
});

test('collectOptions zwraca unikalne wartości, dni w kolejności kalendarza', () => {
  const options = filters.collectOptions([
    entry({ teacher: 'A, B', day: 'Niedziela', type: 'LAB', year: 'II' }),
    entry({ teacher: 'B', day: 'Poniedziałek', type: 'WYK', year: 'I' }),
  ]);
  assert.deepEqual(options.teachers, ['A', 'B']);
  assert.deepEqual(options.days, ['Poniedziałek', 'Niedziela']);
  assert.deepEqual(options.years, ['I', 'II']);
});

test('sortEntries porządkuje dni i godziny', () => {
  const sorted = filters.sortEntries([
    entry({ day: 'Środa', start: '8:00' }),
    entry({ day: 'Poniedziałek', start: '12:00' }),
    entry({ day: 'Poniedziałek', start: '9:00' }),
  ]);
  assert.deepEqual(sorted.map((row) => [row.day, row.start]), [
    ['Poniedziałek', '9:00'], ['Poniedziałek', '12:00'], ['Środa', '8:00'],
  ]);
});

test('only009 przepuszcza salę 009 i gołą salę z jednym wariantem budynku', () => {
  const options = {
    building: '009',
    buildingRooms: ['2', '102', '103', '104', '205', '301', '302', '305', '405', '406', '407', '408'],
  };
  const rows = [
    entry({ id: 'explicit-301', room: '301, bud. 009' }),
    entry({ id: 'bare-102', room: '102' }),
    entry({ id: 'explicit-138', room: '138, bud. 001' }),
    entry({ id: 'bare-205', room: '205' }),
    entry({ id: 'bare-303', room: '303' }),
    entry({ id: 'variant-102', room: '102, bud. 009' }),
    entry({ id: 'variant-205-001', room: '205, bud. 001' }),
    entry({ id: 'variant-205-009', room: '205, bud. 009' }),
  ];

  const result = filters.filterEntries(rows, { only009: true }, options);
  assert.deepEqual(result.map((row) => row.id), [
    'explicit-301', 'bare-102', 'variant-102', 'variant-205-009',
  ]);

  const variants = new Map([
    ['102', new Set(['009'])],
    ['205', new Set(['001', '009'])],
  ]);
  assert.equal(filters.resolveRoomWithVariants('102', variants), '009');
  assert.equal(filters.resolveRoomWithVariants('205', variants), '');
  assert.equal(filters.resolveRoomWithVariants('303', variants), '');
  assert.equal(filters.resolveRoomWithVariants('301, bud. 009', variants), '009');
});

test('smoke test na realnym plan.json', () => {
  const root = path.resolve(__dirname, '..', '..');
  const data = loadAll(root);
  assert.ok(data.meta.semesterCount > 0);

  const firstTeacher = filters.collectOptions(data.entries).teachers[0];
  const result = filters.filterEntries(data.entries, { teachers: [firstTeacher] });
  assert.ok(result.length > 0);
  for (const row of result) {
    assert.ok(String(row.teacher).split(',').some((name) => name.trim() === firstTeacher));
  }

  const weekend = filters.filterEntries(data.entries, { source: 'week', weekendOnly: true });
  for (const row of weekend) {
    assert.ok(filters.WEEKEND.includes(row.day));
    assert.equal(row.source, 'week');
  }

  if (data.meta.weekPonPtCount > 0) {
    const weekRows = filters.filterEntries(data.entries, { source: 'week' });
    assert.ok(weekRows.some((row) => row.day === 'Poniedziałek'));
  }
});

test('kalendarz wymaga wskazania dnia i nie miesza tygodni', () => {
  const rows = [entry({ source: 'calendar', date: '2026-12-14' }),
    entry({ source: 'calendar', date: '2026-12-21' }), entry({ source: 'week' })];
  assert.deepEqual(filters.filterEntries(rows, { source: 'calendar' }), []);
  assert.deepEqual(filters.filterEntries(rows, { source: 'calendar', date: '2026-12-14' }), [rows[0]]);
});

test('zakres tygodniowy zaczyna się w poniedziałek i nie cofa się przed aktualny tydzień', () => {
  const range = (offset) => filters.weekRange('2026-12-27', offset, '2027-01-05');
  assert.equal(range(-1).start, '2026-12-21');
  assert.equal(range(1).title, '2026-12-28 - 2027-01-03');
  assert.equal(range(99).start, '2027-01-04');
  assert.equal(filters.weekRange('2027-03-22', 1, '2027-04-04').start, '2027-03-29');
});

test('plan tygodniowy korzysta z jednego źródła i zachowuje powiązania wspólnych zajęć', () => {
  const rows = [
    entry({ source: 'week', date: '2026-12-14', class_id: '77' }),
    entry({ source: 'week', date: '2026-12-14', class_id: '77', groupKey: 'SJ-II' }),
    entry({ source: 'calendar', date: '2026-12-14', meetingIndex: 1 }),
    entry({ source: 'calendar', date: '2026-12-27', meetingIndex: 2 }),
    entry({ source: 'calendar', date: '2026-12-28', meetingIndex: 3 }),
  ];
  const get = (offset, cached = '2026-12-14') => filters.weeklyEntries(rows,
    filters.weekRange('2026-12-17', offset, '2026-12-28'), cached);
  assert.equal(get(0).length, 2);
  assert.equal(get(0)[0].meetingIndex, get(0)[1].meetingIndex);
  assert.deepEqual(get(1).map((r) => r.meetingIndex), [2]);
  assert.equal(get(0, '2026-12-07')[0].meetingIndex, 1);
  assert.equal(get(1)[0].groupTitle, '2026-12-21 - 2026-12-27');
});
