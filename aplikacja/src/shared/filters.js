/* Czyste funkcje filtrowania. Działa w Node (module.exports) i w przeglądarce
 * (globalThis.PlanFilters) — bez zależności zewnętrznych. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PlanFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_ORDER = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
  const WEEKEND = ['Sobota', 'Niedziela'];
  const FIELD_KEYS = ['day', 'time', 'course', 'code', 'type', 'group', 'room', 'teacher', 'event', 'note', 'info'];
  const DEFAULT_VISIBLE = ['day', 'time', 'course', 'type', 'group', 'room', 'teacher'];

  function parseGroupKey(key) {
    const text = String(key || '');
    const match = /^(SJ|NJ)-([IVX]+)(?:-(.+))?$/.exec(text);
    if (!match) {
      return { key: text, studyType: '', year: '', speciality: '', label: text };
    }
    const year = match[2];
    const speciality = match[3] || '';
    return {
      key: text,
      studyType: match[1] === 'SJ' ? 'stacjonarne' : 'niestacjonarne',
      year,
      speciality,
      label: `${year} rok${speciality ? ' - ' + speciality : ''}`,
    };
  }

  function asSet(value) {
    if (value == null) return new Set();
    const list = Array.isArray(value) ? value : [value];
    return new Set(list.map((v) => String(v).trim()).filter(Boolean));
  }

  function norm(value) {
    return String(value == null ? '' : value).trim().toLocaleLowerCase('pl');
  }

  function teacherMatches(entry, selected) {
    if (!selected.size) return true;
    const names = String(entry.teacher || '').split(',').map(norm).filter(Boolean);
    return [...selected].some((name) => names.includes(norm(name)));
  }

  function timeValue(value) {
    const [hours, minutes] = String(value || '').split(':').map(Number);
    return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : Infinity;
  }

  const ROOM_BUILDING = /^(.+?),\s*bud\.\s*(\d+)$/;

  function parseRoomBuilding(room) {
    const match = ROOM_BUILDING.exec(String(room == null ? '' : room).trim());
    return match ? { name: match[1].trim(), building: match[2] } : null;
  }

  // Numer sali -> zbiór budynków, w których występuje w danych.
  function roomVariantMap(entries) {
    const map = new Map();
    for (const entry of entries || []) {
      const parsed = parseRoomBuilding(entry.room);
      if (!parsed) continue;
      if (!map.has(parsed.name)) map.set(parsed.name, new Set());
      map.get(parsed.name).add(parsed.building);
    }
    return map;
  }

  // Jawny budynek wygrywa; goła sala tylko przy jednym jednoznacznym wariancie.
  function resolveRoomWithVariants(room, variants) {
    const text = String(room == null ? '' : room).trim();
    const parsed = parseRoomBuilding(text);
    if (parsed) return parsed.building;
    const options = variants instanceof Map ? variants.get(text) : null;
    return options && options.size === 1 ? [...options][0] : '';
  }

  function weekRange(today, offset, lastDate) {
    // Operacje na datach kalendarzowych, niezależne od zmiany czasu.
    const monday = new Date(today + 'T00:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    const last = Date.parse(lastDate || today);
    const limit = Math.max(0, Math.floor((last - monday.getTime()) / (7 * 86400000)));
    const index = Math.max(0, Math.min(offset, limit));
    monday.setUTCDate(monday.getUTCDate() + index * 7);
    const start = monday.toISOString().slice(0, 10);
    monday.setUTCDate(monday.getUTCDate() + 6);
    const end = monday.toISOString().slice(0, 10);
    return { start, end, index, limit, title: start + ' - ' + end };
  }

  function weeklyEntries(entries, range, cachedMonday) {
    const source = cachedMonday === range.start ? 'week' : 'calendar';
    return entries.filter((row) => row.source === source && row.date >= range.start && row.date <= range.end)
      .map((row) => ({
        ...row, source: 'week', groupTitle: range.title,
        meetingIndex: row.meetingIndex ?? (row.class_id
          ? JSON.stringify([row.class_id, row.group, row.date, row.start, row.end, row.room, row.teacher])
          : row.id),
      }));
  }

  function filterEntries(entries, criteria, options = {}) {
    const c = criteria || {};
    const teachers = asSet(c.teachers);
    const years = asSet(c.years);
    const groupKeys = asSet(c.groupKeys);
    const groupNumbers = asSet(c.groupNumbers);
    const days = asSet(c.days);
    const types = asSet(c.types);
    const studyType = String(c.studyType || '');
    const query = norm(c.query);
    const source = ['calendar', 'week'].includes(c.source) ? c.source : 'semester';
    const weekendOnly = Boolean(c.weekendOnly);
    const building = String(options.building || '');
    const buildingRooms = asSet(options.buildingRooms);
    const onlyBuilding = Boolean(c.only009) && Boolean(building) && buildingRooms.size > 0;
    const variants = onlyBuilding ? roomVariantMap(entries) : null;

    return (entries || []).filter((entry) => {
      if (entry.source !== source) return false;
      if (source === 'calendar' && (!c.date || entry.date !== c.date)) return false;
      if (weekendOnly && !WEEKEND.includes(entry.day)) return false;
      if (years.size && !years.has(String(entry.year || ''))) return false;
      if (groupKeys.size && !groupKeys.has(String(entry.groupKey || ''))) return false;
      if (groupNumbers.size && !groupNumbers.has(String(entry.group || '').trim())) return false;
      if (days.size && !days.has(String(entry.day || ''))) return false;
      if (types.size && !types.has(String(entry.type || '').trim())) return false;
      if (studyType && entry.studyType !== studyType) return false;
      if (!teacherMatches(entry, teachers)) return false;
      if (query) {
        const haystack = norm([entry.course, entry.teacher, entry.room, entry.code, entry.note].join(' '));
        if (!haystack.includes(query)) return false;
      }
      if (onlyBuilding) {
        const room = String(entry.room || '').trim();
        if (resolveRoomWithVariants(room, variants) !== building) return false;
        const parsed = parseRoomBuilding(room);
        if (!buildingRooms.has(parsed ? parsed.name : room)) return false;
      }
      return true;
    });
  }

  function sortEntries(entries) {
    return [...(entries || [])].sort((a, b) =>
      DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day) ||
      timeValue(a.start) - timeValue(b.start) ||
      timeValue(a.end) - timeValue(b.end) ||
      String(a.course || '').localeCompare(String(b.course || ''), 'pl'));
  }

  function uniqueSorted(values) {
    return [...new Set((values || []).map((v) => String(v).trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'pl', { numeric: true }));
  }

  function collectOptions(entries) {
    const list = entries || [];
    const teachers = [];
    for (const entry of list) {
      for (const name of String(entry.teacher || '').split(',')) {
        if (name.trim()) teachers.push(name.trim());
      }
    }
    return {
      teachers: uniqueSorted(teachers),
      years: uniqueSorted(list.map((entry) => entry.year)),
      groupKeys: uniqueSorted(list.map((entry) => entry.groupKey)),
      groupNumbers: uniqueSorted(list.map((entry) => entry.group)),
      days: uniqueSorted(list.map((entry) => entry.day))
        .sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b)),
      types: uniqueSorted(list.map((entry) => entry.type)),
      studyTypes: uniqueSorted(list.map((entry) => entry.studyType)),
    };
  }

  return {
    DAY_ORDER,
    WEEKEND,
    FIELD_KEYS,
    DEFAULT_VISIBLE,
    parseGroupKey,
    weekRange, weeklyEntries,
    timeValue,
    filterEntries,
    resolveRoomWithVariants,
    sortEntries,
    collectOptions,
  };
});
