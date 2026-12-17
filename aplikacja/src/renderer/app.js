'use strict';

const {
  DAY_ORDER, FIELD_KEYS, DEFAULT_VISIBLE,
  filterEntries, sortEntries, collectOptions, parseGroupKey, timeValue,
} = window.PlanFilters;
const { groupEntriesByGroup, groupEntriesByPlan, groupEntriesByRoom } = window.PlanerViews;

const FIELD_LABELS = {
  day: 'Dzień', time: 'Godzina', course: 'Przedmiot', code: 'Kod', type: 'Typ',
  group: 'Grupa', room: 'Sala', teacher: 'Prowadzący', event: 'Częstotliwość',
  note: 'Uwagi', info: 'Info z USOS',
};

// Pola, których przełącznik realnie zmienia dany widok. Pozostałe to nagłówek
// kolumny, tytuł karty albo treść pokazywana niezależnie od flagi.
const VIEW_COLUMNS = {
  table: FIELD_KEYS,
  groups: ['time', 'course', 'teacher', 'code', 'event', 'note', 'info'],
  rooms: ['time', 'type', 'course', 'code', 'group', 'teacher', 'event', 'note'],
};

const state = {
  data: null,
  view: 'groups',
  openSections: new Set(['source', 'study']),
  closedCards: new Set(),
  exportPayload: null,
  lastFocus: null,
  criteria: {
    source: 'semester', studyType: '', teachers: [], years: [], groupKeys: [],
    groupNumbers: [], days: [], types: [], weekendOnly: false, only009: true, query: '',
  },
  visible: new Set(DEFAULT_VISIBLE),
};

let activeTab = 'plan';

const SETTINGS_KEY = 'planer-ustawienia-v1';

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveSettings() {
  try {
    const format = document.querySelector('input[name="export-format"]:checked');
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      view: state.view,
      criteria: state.criteria,
      visible: [...state.visible],
      openSections: [...state.openSections],
      exportFormat: format ? format.value : 'pdf',
      pack: $('#export-pack').checked,
    }));
  } catch {
    // Brak localStorage (np. tryb prywatny) — aplikacja działa dalej bez zapisu.
  }
}

function applySettings() {
  const saved = loadSettings();
  const raw = saved.criteria && typeof saved.criteria === 'object' ? saved.criteria : {};
  const listKeys = ['teachers', 'years', 'groupKeys', 'groupNumbers', 'days', 'types'];
  for (const key of listKeys) {
    state.criteria[key] = Array.isArray(raw[key])
      ? raw[key].filter((value) => typeof value === 'string') : [];
  }
  if (typeof raw.date === 'string') state.criteria.date = raw.date;
  if (['semester', 'week', 'calendar'].includes(raw.source)) state.criteria.source = raw.source;
  state.criteria.studyType = typeof raw.studyType === 'string' ? raw.studyType : '';
  state.criteria.weekendOnly = Boolean(raw.weekendOnly);
  state.criteria.only009 = raw.only009 !== false;
  state.criteria.query = typeof raw.query === 'string' ? raw.query : '';
  if (['table', 'groups', 'rooms', 'prints'].includes(saved.view)) state.view = saved.view;
  state.visible = new Set(Array.isArray(saved.visible)
    ? saved.visible.filter((key) => FIELD_KEYS.includes(key)) : DEFAULT_VISIBLE);
  if (Array.isArray(saved.openSections)) {
    state.openSections = new Set(saved.openSections.filter((key) => typeof key === 'string'));
  }

  $('#query').value = state.criteria.query;
  $('#weekend-only').checked = state.criteria.weekendOnly;
  const viewRadio = document.querySelector(`input[name="view"][value="${state.view}"]`);
  if (viewRadio) viewRadio.checked = true;
  const format = ['pdf', 'png', 'both'].includes(saved.exportFormat) ? saved.exportFormat : 'pdf';
  const formatRadio = document.querySelector(`input[name="export-format"][value="${format}"]`);
  if (formatRadio) formatRadio.checked = true;
  $('#export-pack').checked = Boolean(saved.pack);
  syncPdfOptions();
}

let searchTimer = null;

function zajeciaLabel(count) {
  if (count % 10 === 1 && count % 100 !== 11) return 'zajęcie';
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) return 'zajęcia';
  return 'zajęć';
}

function setQuery(value) {
  clearTimeout(searchTimer);
  state.criteria.query = value;
  $('#query').value = value;
}

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function fieldValue(entry, key) {
  if (key === 'time') return `${entry.start || '—'}–${entry.end || '—'}`;
  return entry[key] || '—';
}

function section(key, title, content, withBadge) {
  const open = state.openSections.has(key) ? ' open' : '';
  const count = withBadge ? state.criteria[key].length : 0;
  const badge = count ? ` <span class="badge">${count}</span>` : '';
  return `<details class="filter-group" data-section="${key}"${open}>
    <summary>${title}${badge}</summary>${content}</details>`;
}

function updateBadge(key) {
  const summary = document.querySelector(`#filtry details[data-section="${key}"] summary`);
  if (!summary) return;
  const count = state.criteria[key].length;
  let badge = summary.querySelector('.badge');
  if (!count) {
    if (badge) badge.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'badge';
    summary.appendChild(badge);
  }
  badge.textContent = String(count);
}

function checkboxGroup(title, key, values) {
  if (!values.length) return '';
  return section(key, title, optionItems(key, values), true);
}

function groupKeyOptions(sourceEntries) {
  const options = collectOptions(sourceEntries);
  return options.groupKeys.filter((key) => {
    const info = parseGroupKey(key);
    if (state.criteria.studyType && info.studyType !== state.criteria.studyType) return false;
    if (state.criteria.years.length && !state.criteria.years.includes(info.year)) return false;
    return true;
  });
}

function groupNumberOptions(sourceEntries) {
  const allowed = new Set(groupKeyOptions(sourceEntries));
  if (state.criteria.groupKeys.length) {
    for (const key of [...allowed]) {
      if (!state.criteria.groupKeys.includes(key)) allowed.delete(key);
    }
  }
  const numbers = new Set();
  for (const entry of sourceEntries) {
    if (allowed.has(entry.groupKey) && entry.group) numbers.add(String(entry.group).trim());
  }
  return [...numbers].sort((a, b) => a.localeCompare(b, 'pl', { numeric: true }));
}

function optionItems(key, values) {
  return values.map((value) => {
    const checked = state.criteria[key].includes(value) ? ' checked' : '';
    return `<label class="opt"><input type="checkbox" data-filter="${key}" value="${escapeHtml(value)}"${checked}> <span>${escapeHtml(value)}</span></label>`;
  }).join('');
}

function renderFiltersPreservingScroll() {
  const scroll = $('#filtry').scrollTop;
  renderFilters();
  $('#filtry').scrollTop = scroll;
}

let weekOffset = 0;

function selectedWeek() {
  const today = new Date().toLocaleDateString('sv-SE');
  const { calendarDates, cachedMonday } = state.data.meta;
  const last = [calendarDates?.at(-1), cachedMonday, today].filter(Boolean).sort().at(-1);
  return window.PlanFilters.weekRange(today, weekOffset, last);
}

function weekNavigation() {
  if (state.criteria.source !== 'week') return '';
  const range = selectedWeek();
  weekOffset = range.index;
  const label = window.PlanerViews.formatWeekRange(range.title);
  const hint = range.limit === 0 ? '<small class="calendar-stamp">Aby sprawdzić kolejne tygodnie, pobierz kalendarz spotkań.</small>' : '';
  return '<div class="week-nav">' +
    '<button type="button" data-week="-1" aria-label="Poprzedni tydzień"' +
    (range.index ? '' : ' disabled') + '>←</button>' +
    '<span aria-live="polite">' + label + '</span>' +
    '<button type="button" data-week="1" aria-label="Następny tydzień"' +
    (range.index < range.limit ? '' : ' disabled') + '>→</button></div>' + hint;
}

function filterOptionsEntries() {
  // Filtry pozostają dostępne również w tygodniach przerwy.
  const source = state.criteria.source;
  return state.data.entries.filter((row) => row.source === source ||
    (source === 'week' && row.source === 'calendar'));
}

function renderFilters() {
  if (!state.data) return;
  const meta = state.data.meta;
  const sourceEntries = filterOptionsEntries();
  const options = collectOptions(sourceEntries);
  const keys = groupKeyOptions(sourceEntries);
  const numbers = groupNumberOptions(sourceEntries);
  const sourceRadio = (value, label) => {
    const checked = state.criteria.source === value ? ' checked' : '';
    return `<label class="opt"><input type="radio" name="source" value="${value}"${checked}> <span>${label}</span></label>`;
  };

  let calendar = '';
  if (meta.calendarDates?.length) {
    calendar = sourceRadio('calendar', 'wybrany dzień');
    if (state.criteria.source === 'calendar') {
      const options = meta.calendarDates.map((date) => {
        const label = new Date(date + 'T12:00:00').toLocaleDateString('pl-PL',
          { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
        return '<option value="' + escapeHtml(date) + '"' +
          (date === state.criteria.date ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
      });
      calendar += '<select id="calendar-date" aria-label="Dzień zajęć">' + options.join('') +
        '</select><small class="calendar-stamp">Kalendarz z ' +
        escapeHtml(meta.calendarBuilt.slice(0, 16).replace('T', ' ')) + '</small>';
    }
  }

  $('#filtry').innerHTML = `
    <button type="button" id="wyczysc" class="clear">Wyczyść filtry</button>
    ${section('source', 'Zakres',
      sourceRadio('semester', 'cały semestr') + sourceRadio('week', 'Tygodniowy') + weekNavigation() + calendar +
      `<label class="opt"><input type="checkbox" id="only-009"${state.criteria.only009 ? ' checked' : ''}> <span>tylko sale w budynku ${escapeHtml(meta.building)} (${meta.buildingRooms.length} sal)</span></label>`)}
    ${section('study', 'Tryb studiów', [
      ['', 'wszyscy (SJ + NJ)'],
      ['stacjonarne', 'SJ — stacjonarne'],
      ['niestacjonarne', 'NJ — niestacjonarne'],
    ].map(([value, label]) => {
      const checked = state.criteria.studyType === value ? ' checked' : '';
      return `<label class="opt"><input type="radio" name="study-type" value="${value}"${checked}> <span>${label}</span></label>`;
    }).join(''))}
    ${checkboxGroup('Prowadzący', 'teachers', options.teachers)}
    ${checkboxGroup('Rocznik', 'years', options.years)}
    ${checkboxGroup('Specjalność', 'groupKeys', keys)}
    ${checkboxGroup('Numer grupy', 'groupNumbers', numbers)}
    ${checkboxGroup('Dzień', 'days', options.days)}
    ${checkboxGroup('Typ zajęć', 'types', options.types)}
    ${section('visible', 'Widoczne kolumny', (VIEW_COLUMNS[state.view] || FIELD_KEYS).map((key) => {
      const checked = state.visible.has(key) ? ' checked' : '';
      return `<label class="opt"><input type="checkbox" data-visible="${key}"${checked}> <span>${FIELD_LABELS[key]}</span></label>`;
    }).join('') + '<p class="hint">Pozostałe pola są stałymi elementami tego widoku.</p>')}
  `;
}

function pruneGroupKeys() {
  if (!state.criteria.groupKeys.length) return;
  state.criteria.groupKeys = state.criteria.groupKeys.filter((key) => {
    const info = parseGroupKey(key);
    return (!state.criteria.studyType || info.studyType === state.criteria.studyType)
      && (!state.criteria.years.length || state.criteria.years.includes(info.year));
  });
  updateBadge('groupKeys');
}

function pruneGroupNumbers() {
  if (!state.criteria.groupNumbers.length || !state.data) return;
  const sourceEntries = filterOptionsEntries();
  const allowed = new Set(groupNumberOptions(sourceEntries));
  state.criteria.groupNumbers = state.criteria.groupNumbers.filter((number) => allowed.has(number));
  updateBadge('groupNumbers');
}

function renderTable(entries) {
  const columns = FIELD_KEYS.filter((key) => state.visible.has(key));
  const byDay = new Map();
  for (const entry of entries) {
    if (!byDay.has(entry.day)) byDay.set(entry.day, []);
    byDay.get(entry.day).push(entry);
  }
  return DAY_ORDER.filter((day) => byDay.has(day)).map((day) => {
    const rows = byDay.get(day);
    const key = `table:${day}`;
    const head = columns.map((column) => `<th>${FIELD_LABELS[column]}</th>`).join('');
    const body = rows.map((entry) => `<tr>${columns.map((column) =>
      `<td class="cell-${column}">${escapeHtml(fieldValue(entry, column))}</td>`).join('')}</tr>`).join('');
    return `<details class="day" data-card="${key}"${state.closedCards.has(key) ? '' : ' open'}>
      <summary>${day} <small>${rows.length}</small></summary>
      <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></details>`;
  }).join('');
}

const accents = ['WYK', 'LAB', 'KON', 'SEM', 'PRZ'];

function roomSlotHtml(slot) {
  const show = (key) => state.visible.has(key);
  const types = new Set(slot.lines.map((line) => line.type));
  const accent = types.size > 1 ? ' acc-MIX' : accents.includes(slot.type) ? ' acc-' + slot.type : '';
  const time = show('time') ? '<div class="g-time">' + escapeHtml(fieldValue(slot, 'time')) + '</div>' : '';
  const lines = slot.lines.map((line) => {
    const meta = [];
    if (show('type') && line.type) meta.push('<b>' + escapeHtml(line.type) + '</b>');
    if (show('group') && line.groups.length) meta.push('gr. ' + escapeHtml(line.groups.join(', ')));
    if (line.tags.length) meta.push(escapeHtml(line.tags.join(', ')));
    if (show('code') && line.codes.length) meta.push(escapeHtml(line.codes.join(', ')));
    if ((show('note') || show('event')) && line.note.length) meta.push(escapeHtml(line.note.join(', ')));
    const course = show('course') && line.courses.length
      ? '<div class="g-course">' + escapeHtml(line.courses.join(', ')) + '</div>' : '';
    const teacher = show('teacher')
      ? '<div class="g-teacher">' + escapeHtml(line.teacher || '—') + '</div>' : '';
    return '<div class="room-assignment">' + course +
      '<div class="g-meta">' + meta.join(' · ') + '</div>' + teacher + '</div>';
  }).join('');
  return '<article class="g-event' + accent + '">' + time + lines + '</article>';
}

// --- Karty grup w układzie wydruku grup-weekend ---------------------------
function groupAssignmentHtml(row, yearGroupCount) {
  return row.locations.map((location) => {
    const group = yearGroupCount > 1 && location.groups.length
      ? `gr. ${escapeHtml(location.groups.join(', '))} — ` : '';
    return `<span class="g-assignment">${group}<b>${escapeHtml(location.room || '—')}</b></span>`;
  }).join('<span class="g-sep"> | </span>');
}

function groupMetaHtml(event, yearGroupCount) {
  const parts = [groupAssignmentHtml(event, yearGroupCount)];
  if (event.tags && event.tags.length) parts.push(escapeHtml(event.tags.join(' · ')));
  if (state.visible.has('code') && event.code) parts.push(escapeHtml(event.code));
  if (state.visible.has('event') && event.event) parts.push(escapeHtml(event.event));
  if (state.visible.has('note') && event.note) parts.push(escapeHtml(event.note));
  if (state.visible.has('info') && event.info) parts.push(escapeHtml(event.info));
  return parts.join(' · ');
}

function groupTeacherHtml(event, inline) {
  const names = [...new Set((event.teachers || []).filter(Boolean))];
  if (!names.length) return '';
  const html = escapeHtml(names.join(', '));
  return inline ? `<span class="g-teacher"> (${html})</span>` : `<span class="g-teacher">, ${html}</span>`;
}

function groupRowsHtml(rows, yearGroupCount) {
  return rows.map((row) => {
    if (row.length === 1) {
      const e = row[0];
      const accent = accents.includes(e.type) ? ` acc-${e.type}` : '';
      const time = state.visible.has('time')
        ? `<div class="g-time">${escapeHtml(`${e.start || '—'}–${e.end || '—'}`)}</div>` : '';
      const course = state.visible.has('course')
        ? `<div class="g-course">${escapeHtml(e.course || '—')}</div>` : '';
      const teacher = state.visible.has('teacher') ? groupTeacherHtml(e) : '';
      return `<article class="g-event${accent}">${time}${course}<div class="g-meta">${
        groupMetaHtml(e, yearGroupCount)}${teacher}</div></article>`;
    }
    const types = new Set(row.map((e) => e.type).filter(Boolean));
    const single = [...types][0];
    const accent = types.size === 1 && accents.includes(single) ? ` acc-${single}` : ' acc-MIX';
    const segments = row.map((e, index) => {
      const time = state.visible.has('time')
        ? `<span class="g-time">${escapeHtml(`${e.start || '—'}–${e.end || '—'}`)}</span>` : '';
      const course = state.visible.has('course')
        ? `<span class="g-course">${escapeHtml(e.course || '—')}</span>` : '';
      const teacher = state.visible.has('teacher') ? groupTeacherHtml(e, true) : '';
      return `<span class="g-segment">${index ? '<span class="g-sep">|</span>' : ''}<span class="g-item">${
        time} ${course}<span class="g-meta">${groupMetaHtml(e, yearGroupCount)}${teacher}</span></span></span>`;
    }).join('');
    return `<article class="g-event g-parallel${accent}">${segments}</article>`;
  }).join('');
}

function renderPlanCards(cards, kind) {
  const room = kind === 'room';
  const { meta } = state.data;
  return cards.map((card) => {
    const key = kind + ':' + card.key;
    const total = card.days.reduce((n, day) => n + (room ? day.entries.length :
      day.rows.reduce((count, row) => count + row.length, 0)), 0);
    const groupTitle = card.key.replace(/^NJ-/, 'N-').replace(/^SJ-/, 'S-');
    const [name, building] = card.label.split(', bud. ');
    const title = room ? (card.key ? 'Sala ' + name : card.label) : 'Grupa ' + groupTitle;
    const subtitle = room ? (building ? 'bud. ' + building : '') : card.label;
    const period = state.criteria.source === 'calendar' ? state.criteria.date : state.criteria.source === 'week' ? '' : meta.semester;
    const scope = room && !period && !card.week ? (state.criteria.source === 'week' ? 'Tygodniowy' : 'Cały semestr') : '';
    const kicker = [meta.faculty, period, scope, card.week ? 'tydzień ' + card.week : ''].filter(Boolean).join(' · ');
    const days = card.days.map((day) => {
      const body = room ? day.entries.map(roomSlotHtml).join('') : groupRowsHtml(day.rows, card.yearGroupCount);
      return `<div class="g-daycol"><div class="g-dayhead">${escapeHtml(day.day)}</div>
        <div class="g-daybody">${body}</div></div>`;
    }).join('');
    return `<details class="view-card group-card${room ? ' room-card' : ''}" data-card="${escapeHtml(key)}"${
      state.closedCards.has(key) ? '' : ' open'}>
      <summary><div class="g-kicker">${escapeHtml(kicker)}</div>
        <h1>${escapeHtml(title)} <span>${escapeHtml(subtitle)}</span></h1>
        <small>${total} ${zajeciaLabel(total)}</small></summary>
      <div class="group-plan"><div class="g-days">${days}</div></div>
    </details>`;
  }).join('');
}

function calendarWarnings(entries) {
  if (state.criteria.source !== 'calendar') return '';
  const alerts = state.data.meta.calendarAlerts[state.criteria.date] || [];
  const matches = (side) => entries.some((entry) =>
    entry.class_id === side.class_id && entry.group === side.group &&
    timeValue(entry.start) === side.start && timeValue(entry.end) === side.end);
  const items = alerts.filter((alert) => matches(alert.a) || matches(alert.b));
  if (!items.length) return '';
  const describe = (side) => side.course + ' (' + side.group_keys.join(', ') + ', gr. ' + side.group + ')';
  const lines = items.map((alert) => {
    const source = alert.evidence === 'group_teacher' ? ' · prowadzący przypisany do grupy' : '';
    return '<li><b>' + escapeHtml(alert.time + ' · ' + alert.place) + '</b> ' +
      escapeHtml(describe(alert.a) + ' / ' + describe(alert.b) + source) + '</li>';
  });
  return '<details class="calendar-warnings"><summary>Możliwe kolizje sal lub prowadzących (' +
    items.length + ')</summary><ul>' + lines.join('') + '</ul></details>';
}

function renderResults() {
  if (!state.data) return;
  if (state.view === 'prints') {
    window.PlanerPrints.renderPrints();
    return;
  }
  const week = state.criteria.source === 'week' ? selectedWeek() : null;
  const rows = week ? window.PlanFilters.weeklyEntries(state.data.entries, week, state.data.meta.cachedMonday)
    : state.data.entries;
  const entries = sortEntries(filterEntries(rows, state.criteria, state.data.meta));
  state.lastEntries = entries;
  let content = '';
  if (state.view === 'groups') {
    content = renderPlanCards(groupEntriesByGroup(entries), 'group');
  } else if (state.view === 'rooms') {
    content = renderPlanCards(groupEntriesByRoom(entries), 'room');
  } else {
    content = renderTable(entries);
  }
  const calendar = state.criteria.source === 'calendar';
  const dateLabel = week ? window.PlanerViews.formatWeekRange(week.title) + ' · ' :
    calendar ? escapeHtml(state.criteria.date) + ' · ' : '';
  const count = (calendar || week) ? new Set(entries.map((entry) => entry.meetingIndex)).size : entries.length;
  const copies = count === entries.length ? '' : ' Wpisy w planach: ' + entries.length + '.';
  if (week && !rows.length) {
    const dates = state.data.meta.calendarDates || [];
    const covered = state.data.meta.cachedMonday === week.start ||
      (dates[0] <= week.end && dates.at(-1) >= week.start);
    content = '<p class="empty">' + (covered ? 'Brak zajęć w zapisanym planie tego tygodnia.' :
      'Brak danych na ten tydzień. Odśwież plany i kalendarz spotkań.') + '</p>';
  }
  $('#wyniki').innerHTML = `<p class="count">${dateLabel}Znaleziono ${count} ${zajeciaLabel(count)}.${copies}</p>` +
    calendarWarnings(entries) + (content || '<p class="empty">Brak zajęć dla wybranych kryteriów.</p>');
}

function toggle(list, value, checked) {
  const index = list.indexOf(value);
  if (checked && index === -1) list.push(value);
  if (!checked && index !== -1) list.splice(index, 1);
}

// toggle nie bąbluje — przechwytujemy w fazie capture
document.addEventListener('toggle', (event) => {
  const target = event.target;
  if (target.tagName !== 'DETAILS') return;
  if (target.dataset.section) {
    if (target.open) state.openSections.add(target.dataset.section);
    else state.openSections.delete(target.dataset.section);
  } else if (target.dataset.card) {
    if (target.open) state.closedCards.delete(target.dataset.card);
    else state.closedCards.add(target.dataset.card);
  }
  saveSettings();
}, true);

document.addEventListener('change', (event) => {
  const target = event.target;
  if (target.dataset.filter) {
    toggle(state.criteria[target.dataset.filter], target.value, target.checked);
    updateBadge(target.dataset.filter);
    if (target.dataset.filter === 'years') {
      pruneGroupKeys();
      pruneGroupNumbers();
      renderFiltersPreservingScroll();
    } else if (target.dataset.filter === 'groupKeys') {
      pruneGroupNumbers();
      renderFiltersPreservingScroll();
    }
    renderResults();
  } else if (target.dataset.visible) {
    if (target.checked) state.visible.add(target.dataset.visible);
    else state.visible.delete(target.dataset.visible);
    renderResults();
  } else if (target.id === 'calendar-date') {
    state.criteria.date = target.value;
    renderResults();
  } else if (target.name === 'source') {
    // Zmiana zakresu nie czyści pozostałych kryteriów.
    state.criteria.source = target.value;
    if (target.value === 'week') weekOffset = 0;
    renderFilters();
    renderResults();
  } else if (target.name === 'study-type') {
    state.criteria.studyType = target.value;
    pruneGroupKeys();
    pruneGroupNumbers();
    renderFiltersPreservingScroll();
    renderResults();
  } else if (target.name === 'view') {
    state.view = target.value;
    updatePrintCurrentButton();
    renderFilters();
    renderResults();
  } else if (target.id === 'weekend-only') {
    state.criteria.weekendOnly = target.checked;
    renderResults();
  } else if (target.id === 'only-009') {
    state.criteria.only009 = target.checked;
    renderResults();
  }
  saveSettings();
});

document.addEventListener('input', (event) => {
  if (event.target.id !== 'query') return;
  clearTimeout(searchTimer);
  const value = event.target.value;
  searchTimer = setTimeout(() => {
    state.criteria.query = value;
    renderResults();
    saveSettings();
  }, 150);
});

document.addEventListener('click', (event) => {
  if (event.target.id === 'print-lightbox' || event.target.closest('[data-print-close]')) {
    window.PlanerPrints.closePrintLightbox();
    return;
  }
  const thumb = event.target.closest('[data-print-id]');
  if (thumb) {
    window.PlanerPrints.openPrintById(thumb.dataset.printId);
    return;
  }
  if (event.target.dataset.week && state.criteria.source === 'week') {
    weekOffset += Number(event.target.dataset.week);
    renderFiltersPreservingScroll();
    renderResults();
    const button = $('.week-nav button[data-week="' + event.target.dataset.week + '"]');
    (button.disabled ? $('.week-nav button:enabled') : button)?.focus({ preventScroll: true });
    $('#wyniki').parentElement.scrollTop = 0;
    return;
  }
  const tabButton = event.target.closest('[data-tab]');
  if (tabButton) {
    switchTab(tabButton.dataset.tab);
    return;
  }
  if (event.target.id !== 'wyczysc') return;
  state.criteria = {
    source: state.criteria.source, date: state.criteria.date, studyType: '', teachers: [], years: [],
    groupKeys: [], groupNumbers: [], days: [], types: [], weekendOnly: false, only009: true, query: '',
  };
  setQuery('');
  $('#weekend-only').checked = false;
  renderFilters();
  renderResults();
  saveSettings();
});

$('#odswiez').addEventListener('click', load);

async function load() {
  if (!window.planerApi) {
    $('#status').textContent = 'Uruchom aplikację przez npm start (Electron).';
    return;
  }
  try {
    state.data = await window.planerApi.loadData();
    window.Staffa?.refresh();
    const dates = state.data.meta.calendarDates || [];
    if (!dates.length && state.criteria.source === 'calendar') state.criteria.source = 'semester';
    if (!dates.includes(state.criteria.date)) {
      const today = new Date().toLocaleDateString('sv-SE');
      state.criteria.date = dates.find((date) => date >= today) || dates.at(-1) || '';
    }
    const { semesterCount, weekCount, dataFetchedAt, buildFinishedAt } = state.data.meta;
    const changes = state.data.meta.changes || [];
    let statusText = `Dane: ${semesterCount} zajęć w semestrze, ${weekCount} w zapisanym tygodniu.`;
    if (dataFetchedAt) statusText += ` · pobrano ${dataFetchedAt.slice(0, 16).replace('T', ' ')}`;
    if (dataFetchedAt && (!buildFinishedAt || buildFinishedAt < dataFetchedAt)) {
      statusText += ' · wydruki nieaktualne';
    }
    statusText += ` · zmiany: ${changes.length}`;
    $('#status').textContent = statusText;
    pruneGroupKeys();
    pruneGroupNumbers();
    renderFilters();
    renderResults();
  } catch (error) {
    $('#status').textContent = `Błąd wczytania: ${error.message}`;
  }
}

applySettings();
updatePrintCurrentButton();
load();

// --- Zakładka pobierania danych -------------------------------------------
let fetchRunning = false;

function switchTab(name) {
  activeTab = name;
  if (name === 'rooms') window.Staffa?.open();
  if (name === 'fetch') window.Staffa?.status();
  document.querySelectorAll('.tabs button').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === name);
  });
  document.querySelectorAll('.page').forEach((page) => {
    page.classList.toggle('active', page.id === `page-${name}`);
  });
  updatePrintCurrentButton();
}

function appendLog(text, level) {
  const line = document.createElement('div');
  if (level === 'error') line.className = 'err';
  line.textContent = text;
  $('#fetch-log').appendChild(line);
  $('#fetch-log').scrollTop = $('#fetch-log').scrollHeight;
}

function setProgress(current, total, label) {
  if (!total) return;
  const percent = Math.round((current / total) * 100);
  const bar = $('#progress-bar');
  bar.classList.remove('indeterminate');
  bar.style.width = `${percent}%`;
  $('#progress-track').setAttribute('aria-valuenow', String(percent));
  $('#progress-label').textContent = `${label}: ${current}/${total} (${percent}%)`;
}

async function startFetchMode(start) {
  if (fetchRunning) return;
  fetchRunning = true;
  $('#reset-db').disabled = $('#start-calendar').disabled = $('#start-fetch').disabled = true;
  $('#ponow-wydruki').disabled = true;
  $('#stop-fetch').disabled = false;
  $('#fetch-log').textContent = '';
  const bar = $('#progress-bar');
  bar.style.width = '';
  bar.classList.add('indeterminate');
  $('#progress-track').setAttribute('aria-valuenow', '0');
  $('#progress-label').textContent = 'Łączenie z USOS…';
  try {
    const result = await start();
    if (!result.started) {
      appendLog(result.error || 'Nie udało się rozpocząć pobierania.', 'error');
      fetchRunning = false;
      $('#reset-db').disabled = $('#start-calendar').disabled = $('#start-fetch').disabled = false;
      $('#stop-fetch').disabled = true;
      $('#ponow-wydruki').disabled = false;
    }
  } catch (error) {
    appendLog(error.message, 'error');
    fetchRunning = false;
    $('#reset-db').disabled = $('#start-calendar').disabled = $('#start-fetch').disabled = false;
    $('#stop-fetch').disabled = true;
    $('#ponow-wydruki').disabled = false;
  }
}

function startFetch() {
  const confirmed = window.confirm(
    'Pobieranie odświeży dane z USOS i ponownie zbuduje wydruki. Kontynuować?');
  if (!confirmed) return;
  return startFetchMode(() => window.planerApi.startFetch());
}

function startBuild() {
  return startFetchMode(() => window.planerApi.startBuild());
}

if (window.planerApi) {
  window.planerApi.onFetchPhase((payload) => {
    appendLog(`== Faza ${payload.index}/${payload.total}: ${payload.label}`);
    $('#progress-label').textContent = `Faza ${payload.index}/${payload.total}: ${payload.label}`;
  });

  window.planerApi.onFetchProgress((payload) => {
    if (payload.type === 'step') {
      appendLog(`== ${payload.label} (${payload.current}/${payload.total})`);
      setProgress(payload.current, payload.total, payload.label);
      return;
    }
    appendLog(payload.text, payload.level);
  });

  window.planerApi.onFetchDone(async (result) => {
    fetchRunning = false;
    $('#reset-db').disabled = $('#start-calendar').disabled = $('#start-fetch').disabled = false;
    $('#stop-fetch').disabled = true;
    const bar = $('#progress-bar');
    bar.classList.remove('indeterminate');
    window.PlanerPrints.invalidatePrints();
    if (result.cancelled) {
      bar.style.width = '0%';
      $('#progress-track').setAttribute('aria-valuenow', '0');
      $('#progress-label').textContent = 'Przerwano pobieranie.';
      appendLog(`Pobieranie przerwane: ${result.step || 'bieżący krok'}`, 'error');
      $('#ponow-wydruki').disabled = false;
      await load();
    } else if (result.code === 0) {
      bar.style.width = '100%';
      $('#progress-label').textContent = result.phase === 'reset' ? 'Baza odtworzona. Kliknij „Ponów wydruki”, aby odświeżyć pliki.' : result.phase === 'calendar'
        ? 'Kalendarz spotkań i raport kolizji odświeżone.' : result.noChanges
        ? 'Brak nowych danych.' : 'Zakończono. Dane i wydruki odświeżone.';
      $('#ponow-wydruki').disabled = false;
      await load();
    } else {
      $('#ponow-wydruki').disabled = false;
      window.Staffa?.refresh();
      $('#progress-label').textContent = `Zakończono z błędem (kod ${result.code}${result.step ? ', ' + result.step : ''}${result.phase ? ', faza: ' + result.phase : ''}).`;
      appendLog(`Pobieranie przerwane: ${result.step || 'nieznany krok'}`, 'error');
    }
  });
}

$('#reset-db').addEventListener('click', () =>
  startFetchMode(() => window.planerApi.resetDatabase()));
$('#start-calendar').addEventListener('click', () =>
  startFetchMode(() => window.planerApi.startCalendar()));
$('#start-fetch').addEventListener('click', startFetch);
$('#ponow-wydruki').addEventListener('click', startBuild);
$('#stop-fetch').addEventListener('click', async () => {
  const button = $('#stop-fetch');
  button.disabled = true;
  $('#progress-label').textContent = 'Przerywanie…';
  try {
    await window.planerApi.cancelFetch();
  } catch (error) {
    appendLog(error.message, 'error');
    button.disabled = false;
    $('#progress-label').textContent = 'Przerwanie nie udało się.';
  }
});

// --- Eksport do PDF/PNG ---------------------------------------------------
function filterSummary() {
  const labels = {
    teachers: 'prowadzący', years: 'rok', groupKeys: 'grupa planu',
    groupNumbers: 'nr grupy', days: 'dzień', types: 'typ',
  };
  const parts = [];
  if (state.criteria.studyType === 'stacjonarne') parts.push('SJ — stacjonarne');
  if (state.criteria.studyType === 'niestacjonarne') parts.push('NJ — niestacjonarne');
  if (state.criteria.source === 'calendar') parts.push(state.criteria.date);
  if (state.criteria.source === 'week') parts.push('tydzień ' + window.PlanerViews.formatWeekRange(selectedWeek().title));
  if (state.criteria.weekendOnly) parts.push('tylko weekend');
  for (const [key, label] of Object.entries(labels)) {
    const values = state.criteria[key];
    if (!values.length) continue;
    parts.push(`${label}: ${values.slice(0, 3).join(', ')}${values.length > 3 ? '…' : ''}`);
  }
  if (state.criteria.query) parts.push(`szukanie: ${state.criteria.query}`);
  return parts.join(' | ') || 'wszystkie zajęcia';
}

function sectionFromEntries(title, subtitle, list) {
  const byDay = new Map();
  for (const entry of list) {
    if (!byDay.has(entry.day)) byDay.set(entry.day, []);
    byDay.get(entry.day).push(entry);
  }
  const days = [...byDay.entries()].map(([day, events]) => ({ day, events })).sort((a, b) => {
    const ia = DAY_ORDER.indexOf(a.day);
    const ib = DAY_ORDER.indexOf(b.day);
    return (ia === -1 ? DAY_ORDER.length : ia) - (ib === -1 ? DAY_ORDER.length : ib);
  });
  return { title, subtitle, days };
}

function buildExportPayload() {
  const entries = state.lastEntries || [];
  const summary = filterSummary();
  const views = window.PlanerViews;
  let sections;

  if (state.view === 'groups') {
    sections = views.groupEntriesByPlan(entries).map((group) => ({
      title: `Grupa ${group.key.replace(/^NJ-/, 'N-').replace(/^SJ-/, 'S-')}`,
      subtitle: group.label,
      week: state.criteria.source === 'week' ? '' : group.week,
      yearGroupCount: group.yearGroupCount,
      days: group.days.map((day) => ({ day: day.day, events: day.rows })),
    }));
  } else if (state.view === 'rooms') {
    sections = views.groupEntriesByRoom(entries).map((room) => ({
      title: `Sala ${room.label}`,
      subtitle: `${room.days.reduce((sum, day) => sum + day.entries.length, 0)} zajęć`,
      days: room.days.map((day) => ({ day: day.day, events: day.entries })),
    }));
  } else if (entries.length <= 40) {
    sections = [sectionFromEntries('Plan zajęć', summary, entries)];
  } else {
    const byDay = new Map();
    for (const entry of entries) {
      if (!byDay.has(entry.day)) byDay.set(entry.day, []);
      byDay.get(entry.day).push(entry);
    }
    sections = [...byDay.entries()]
      .sort((a, b) => DAY_ORDER.indexOf(a[0]) - DAY_ORDER.indexOf(b[0]))
      .map(([day, list]) => sectionFromEntries(`Plan zajęć — ${day}`, summary, list));
  }

  const meta = state.data ? state.data.meta : {};
  return {
    view: state.view,
    kicker: [meta.faculty, state.criteria.source === 'semester' ? meta.semester : '', summary].filter(Boolean).join(' · '),
    visible: [...state.visible],
    sections,
  };
}

function openExportModal() {
  state.exportPayload = buildExportPayload();
  const sections = state.exportPayload.sections;
  $('#eksport-status').textContent = '';
  $('#eksport-list').innerHTML = sections.map((section, index) => {
    const label = `${section.title}${section.subtitle ? ' — ' + section.subtitle : ''}`;
    const count = section.days.reduce((sum, day) => sum + day.events.length, 0);
    return `<label><input type="checkbox" data-export-index="${index}" checked>
      ${escapeHtml(label)} <small>(${count})</small></label>`;
  }).join('') || '<p class="hint">Brak zajęć do eksportu.</p>';
  state.lastFocus = document.activeElement;
  $('#eksport-modal').hidden = false;
  const first = $('#eksport-list input') || $('#eksport-potwierdz');
  first.focus();
}

function closeExportModal() {
  $('#eksport-modal').hidden = true;
  if (state.lastFocus && state.lastFocus.focus) state.lastFocus.focus();
}

function syncPdfOptions() {
  const format = document.querySelector('input[name="export-format"]:checked').value;
  $('#export-pack').disabled = format === 'png';
}

async function confirmExport() {
  const selected = [...document.querySelectorAll('#eksport-list input:checked')]
    .map((input) => state.exportPayload.sections[Number(input.dataset.exportIndex)]);
  if (!selected.length) {
    $('#eksport-status').textContent = 'Zaznacz co najmniej jeden plan.';
    return;
  }

  const format = document.querySelector('input[name="export-format"]:checked').value;
  const button = $('#eksport-potwierdz');
  button.disabled = true;
  $('#eksport-status').textContent = 'Eksportowanie…';
  try {
    const result = await window.planerApi.exportPlan({
      ...state.exportPayload,
      sections: selected,
      formats: format === 'both' ? ['pdf', 'png'] : [format],
      pack: $('#export-pack').checked,
    });
    if (result.cancelled) {
      $('#eksport-status').textContent = 'Anulowano wybór miejsca zapisu.';
      return;
    }
    if (!result.ok) throw new Error(result.error || 'Eksport nie udał się.');
    const status = $('#eksport-status');
    status.textContent = '';
    const info = document.createElement('span');
    const pdf = result.pdfs && result.pdfs[0];
    info.textContent = pdf
      ? `Zapisano PDF: ${pdf}`
      : `Zapisano ${result.pngs.length} PNG w ${result.dir}`;
    const reveal = document.createElement('button');
    reveal.type = 'button';
    reveal.textContent = 'Pokaż plik';
    reveal.addEventListener('click', () => window.planerApi.revealExport(pdf || result.pngs[0]));
    status.append(info, reveal);
  } catch (error) {
    $('#eksport-status').textContent = `Błąd eksportu: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

$('#eksport').addEventListener('click', openExportModal);
$('#eksport-anuluj').addEventListener('click', closeExportModal);
$('#eksport-potwierdz').addEventListener('click', confirmExport);
$('#eksport-all').addEventListener('click', () => {
  document.querySelectorAll('#eksport-list input').forEach((input) => { input.checked = true; });
});
$('#eksport-none').addEventListener('click', () => {
  document.querySelectorAll('#eksport-list input').forEach((input) => { input.checked = false; });
});
document.querySelectorAll('input[name="export-format"]').forEach((input) => {
  input.addEventListener('change', () => {
    syncPdfOptions();
    saveSettings();
  });
});
$('#export-pack').addEventListener('change', saveSettings);
document.addEventListener('keydown', (event) => {
  const lightbox = $('#print-lightbox');
  if (!lightbox.hidden) {
    if (event.key === 'Escape') {
      window.PlanerPrints.closePrintLightbox();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      window.PlanerPrints.focusPrintClose();
    }
    return;
  }
  const modal = $('#eksport-modal');
  if (modal.hidden) return;
  if (event.key === 'Escape') {
    closeExportModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...modal.querySelectorAll('button, input, [href]')]
    .filter((element) => !element.disabled && element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
$('#eksport-modal').addEventListener('click', (event) => {
  if (event.target.id === 'eksport-modal') closeExportModal();
});
syncPdfOptions();

// --- Wydruki do wybranego miejsca ----------------------------------------
async function printPlan(mode, button) {
  button.disabled = true;
  const status = $('#druk-status');
  status.textContent = 'Generowanie PDF…';
  status.title = '';
  try {
    const result = await window.planerApi.printPlan(mode);
    if (result.cancelled) {
      status.textContent = 'Anulowano wybór miejsca zapisu.';
      return;
    }
    if (!result.ok) throw new Error(result.error || 'Wydruk nie udał się.');
    status.textContent = `Zapisano: ${result.file.split(/[\\/]/).pop()}`;
    status.title = result.file;
  } catch (error) {
    status.textContent = `Błąd wydruku: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

$('#druk-weekend').addEventListener('click',
  (event) => printPlan('groups', event.currentTarget));
$('#druk-sale').addEventListener('click',
  (event) => printPlan('rooms', event.currentTarget));

function canPrintCurrentView() {
  return activeTab === 'plan' && state.view !== 'prints';
}

function updatePrintCurrentButton() {
  const button = $('#druk-widok');
  if (!button) return;
  button.disabled = !canPrintCurrentView();
  button.title = canPrintCurrentView() ? ''
    : activeTab !== 'plan' ? 'Wydruk dostępny na zakładce Plan'
      : 'Wybierz widok Tabela, Karty grup lub Plansza sali';
}

async function printCurrentView(button) {
  if (!canPrintCurrentView()) return;
  const status = $('#druk-status');
  const payload = buildExportPayload();
  const hasEvents = payload.sections.some((section) =>
    (section.days || []).some((day) => day.events && day.events.length));
  if (!hasEvents) {
    status.textContent = 'Brak zajęć do wydruku.';
    status.title = '';
    return;
  }
  button.disabled = true;
  status.textContent = 'Generowanie PDF…';
  status.title = '';
  try {
    const result = await window.planerApi.printCurrent({
      ...payload, formats: ['pdf'], pack: false,
    });
    if (!result.ok) throw new Error(result.error || 'Nie udało się wygenerować PDF.');
    status.textContent = `Otwarto podgląd PDF: ${result.file.split(/[\\/]/).pop()} — wydrukuj z przeglądarki (Ctrl+P).`;
    status.title = result.file;
  } catch (error) {
    status.textContent = `Błąd drukowania: ${error.message}`;
  } finally {
    updatePrintCurrentButton();
  }
}

$('#druk-widok').addEventListener('click',
  (event) => printCurrentView(event.currentTarget));
