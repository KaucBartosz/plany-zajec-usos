'use strict';

const fs = require('fs');
const path = require('path');
const { parseGroupKey } = require('./filters');

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Nie mogę wczytać ${file}: ${error.message}`);
  }
}

function readBuildingConfig(root) {
  const readText = (name) => {
    const file = path.join(root, 'scripts', name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  const assignment = (text, name) => {
    const match = new RegExp('^' + name + '\\s*=\\s*([^\\r\\n]*)', 'm').exec(text);
    return match ? match[1].replace(/#.*$/, '').trim() : null;
  };
  const quoted = (value) => {
    const match = /^(['"])([^'"]*)\1/.exec(value || '');
    return match ? match[2] : null;
  };
  const roomList = (value) => {
    const match = /^\{([^}]*)\}/.exec(value || '');
    if (!match) return null;
    return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((item) => item[1]);
  };

  const result = { building: '', buildingRooms: [] };
  for (const name of ['config_default.py', 'config.py']) {
    const text = readText(name);
    const building = quoted(assignment(text, 'BUILDING'));
    if (building != null) result.building = building;
    const rooms = roomList(assignment(text, 'BUILDING_ROOMS'));
    if (rooms != null) result.buildingRooms = rooms;
  }
  return result;
}

function flatten(plan, source) {
  const entries = [];
  const groups = [];
  if (!plan) return { entries, groups };

  for (const [key, value] of Object.entries(plan)) {
    const meta = parseGroupKey(key);
    const label = value.label || meta.label;
    groups.push({ ...meta, label, title: value.title || '', rowCount: (value.rows || []).length, source });

    (value.rows || []).forEach((row, index) => {
      entries.push({
        ...row,
        id: `${source}:${key}:${index}`,
        groupKey: key,
        groupLabel: label,
        groupTitle: value.title || '',
        year: meta.year,
        studyType: meta.studyType,
        speciality: meta.speciality,
        source,
      });
    });
  }
  return { entries, groups };
}

function loadAll(rootDir, snapshot) {
  const root = rootDir || path.resolve(__dirname, '..', '..', '..');
  const configFile = path.join(root, 'scripts', 'config.py');
  const configText = fs.existsSync(configFile) ? fs.readFileSync(configFile, 'utf8') : '';
  const configValue = (name) =>
    configText.match(new RegExp(`^${name}\\s*=\\s*['"]([^'"]+)['"]`, 'm'))?.[1] || '';

  const buildingConfig = readBuildingConfig(root);
  const semesterPlan = snapshot ? snapshot.semester : readJson(path.join(root, 'plan.json'));
  const weekPlan = snapshot ? snapshot.week : readJson(path.join(root, 'html', 'week', 'plan.json'));
  const weekPonPtPlan = snapshot ? snapshot.ponpt : readJson(path.join(root, 'html', 'week', 'plan-pon-pt.json'));
  const calendar = snapshot ? snapshot.calendar : readJson(path.join(root, 'html', 'calendar.json'));
  const selected = {};
  for (const [meetingIndex, row] of (calendar?.meetings || []).entries()) {
    const details = [row.info];
    if (row.enrolled != null) details.push('zapisani: ' + row.enrolled);
    if (row.group_limit != null) details.push('limit grupy: ' + row.group_limit);
    if (row.teacher_source === 'group') details.push('prowadzący według opisu grupy');
    for (const key of row.group_keys) {
      if (!semesterPlan?.[key]) continue;
      selected[key] ??= { label: semesterPlan[key].label, rows: [] };
      selected[key].rows.push({ ...row, meetingIndex, info: details.filter(Boolean).join(' · ') });
    }
  }
  const dated = flatten(selected, 'calendar');
  const semester = flatten(semesterPlan, 'semester');
  const week = flatten(weekPlan, 'week');
  const weekPonPt = flatten(weekPonPtPlan, 'week');
  const status = readJson(path.join(root, 'out', 'stan.json')) || {};

  return {
    entries: [...semester.entries, ...week.entries, ...weekPonPt.entries, ...dated.entries],
    groups: [...semester.groups, ...week.groups, ...weekPonPt.groups, ...dated.groups],
    meta: {
      calendarAlerts: calendar?.alerts || {},
      calendarBuilt: calendar?.built || '',
      calendarDates: [...new Set(dated.entries.map((entry) => entry.date))].sort(),
      semesterAvailable: Boolean(semesterPlan),
      cachedMonday: [...week.groups, ...weekPonPt.groups][0]?.title.match(/\d{4}-\d\d-\d\d/)?.[0] || '',
      weekAvailable: Boolean(weekPlan) || Boolean(weekPonPtPlan),
      semesterCount: semester.entries.length,
      weekCount: week.entries.length + weekPonPt.entries.length,
      weekPonPtCount: weekPonPt.entries.length,
      building: buildingConfig.building,
      buildingRooms: buildingConfig.buildingRooms,
      faculty: configValue('FACULTY'),
      semester: configValue('SEMESTER'),
      dataFetchedAt: status.dataFetchedAt || null,
      buildFinishedAt: status.buildFinishedAt || null,
      changes: status.changes || [],
    },
  };
}

module.exports = { loadAll, readBuildingConfig, readJson, flatten };
