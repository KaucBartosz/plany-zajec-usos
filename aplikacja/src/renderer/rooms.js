'use strict';

window.Staffa = (() => {
  const api = window.planerApi;
  const el = (id) => document.getElementById(id);
  const day = el('room-date'), from = el('room-start'), to = el('room-end');
  const duration = el('room-length'), sort = el('room-sort'), dialog = el('room-dialog');
  const results = el('room-results'), title = el('room-title'), note = el('room-note');
  const toggles = document.querySelectorAll('.room-toggle button');
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (n) => pad(Math.floor(n / 60)) + ':' + pad(n % 60);
  const localDay = (d) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
  const format = (s) => s ? s.slice(0, 16).replace('T', ' ') : 'brak';
  const esc = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const message = (err) => err.message.split('Error: ').at(-1);
  const range = (item) => clock(item.start) + '–' + clock(item.end);
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  if (now.getHours() === 23 && now.getMinutes()) now.setHours(24, 0, 0, 0);
  day.value = localDay(now);
  from.value = clock(now.getHours() * 60 + now.getMinutes());
  let view = 'list', data, serial = 0;
  try { if (localStorage.getItem('staffaView') === 'axis') view = 'axis'; } catch {}

  function showError(text) {
    title.textContent = text;
    results.replaceChildren();
    note.textContent = '';
    data = null;
  }

  async function search() {
    const current = ++serial;
    el('room-add').disabled = true;
    data = null;
    title.textContent = 'Sprawdzam dostępność…';
    results.replaceChildren();
    note.textContent = '';
    const start = from.valueAsNumber / 60000;
    const end = duration.value !== 'custom' ? start + Number(duration.value) : (to.value ? to.valueAsNumber / 60000 : start + 60);
    if (!day.value || !from.value) return showError('Wybierz datę i godzinę rozpoczęcia.');
    if (end > 1440 || (duration.value !== 'custom' && start + Number(duration.value) > 1440))
      return showError('Wybierz przedział w obrębie jednego dnia.');
    if (end <= start && to.value !== '00:00') return showError('Koniec musi wypadać później niż początek.');
    try {
      const row = await api.roomSearch({date: day.value, start: from.value, end: end === 1440 || to.value === '00:00' ? '24:00' : to.value});
      if (current !== serial) return;
      el('room-add').disabled = false;
      data = row;
      render();
    } catch (e) { if (current === serial) showError(message(e)); }
  }

  function description(e) {
    if (!e) return 'Brak kolejnych zajęć w planie';
    const details = e.id ? 'Blokada lokalna' :
      [e.teacher || 'Brak prowadzącego', e.group ? 'gr. ' + e.group : ''].filter(Boolean).join(' · ');
    return esc(e.name) + '<small>' + esc(details) + '</small>';
  }

  function number(r) {
    return '<strong>' + r.room + '</strong>' + (r.room === '205' ? '<small>Komputerowa</small>' : '');
  }

  function block(r) {
    return '<button data-block="' + r.room + '" aria-label="Zablokuj salę ' + r.room + '">Zablokuj</button>';
  }

  function available(r) {
    if (!r.next) return 'do końca planu';
    return 'do ' + clock(r.next.start);
  }

  function list(rooms) {
    if (!rooms.length) return data.known ? '<p>Brak potwierdzonych wolnych sal w całym przedziale.</p>' : '';
    return '<div class="room-row room-columns"><span>Sala</span><span>Dostępność</span><span>Następne zajęcia lub blokada</span><span></span></div>' +
      rooms.map((r) => {
        const t = r.next && r.next.start - data.start;
        const span = t ? '<small>' + (t >= 60 ? Math.floor(t/60) + ' godz. ' : '') +
          (t%60 ? t%60 + ' min' : '') + '</small>' : '';
        return '<div class="room-row"><div>' + number(r) + '</div><div><b class="room-free">' +
          available(r) + '</b>' + span + '</div><div>' + description(r.next) + '</div>' + block(r) + '</div>';
      }).join('');
  }

  function timeline(rooms) {
    const all = rooms.flatMap((r) => r.lessons);
    const lo = Math.floor(Math.min(420, data.start, ...all.map((e) => e.start))/60)*60;
    const hi = Math.ceil(Math.max(1320, data.end, ...all.map((e) => e.end))/60)*60;
    const pct = (n) => (n-lo)/(hi-lo)*100;
    const bar = (s,e) => 'left:' + pct(s) + '%;width:' + ((e-s)/(hi-lo)*100) + '%';
    const axis = [];
    for (let i=lo; i<=hi; i+=60) axis.push('<span style="left:' + pct(i) + '%">' + i/60 + '</span>');
    const labels = {busy:'Zajęta', unknown:'Brak danych', check:'Sprawdź obrony'};
    return '<div class="room-key"><span>Zajęcia USOS</span><span>Blokada lokalna</span><span>Wybrany czas</span></div>' +
      '<div class="room-scroll"><div class="room-axis" style="--step:' + 6000/(hi-lo) + '%">' +
      '<div class="room-track"><b>Sala</b><div class="room-rail">' + axis.join('') +
      '</div><b>Dostępność</b></div>' + rooms.map((r) => {
        const bars = r.lessons.map((e) => {
          const label = esc([range(e), e.name, e.teacher].filter(Boolean).join(' · '));
          return '<i tabindex="0" class="' + (e.id?'local':'') + '" aria-label="' + label +
            '" title="' + label + '" style="' + bar(e.start,e.end) + '"></i>';
        }).join('');
        return '<div class="room-track"><div>' + number(r) + '</div><div class="room-rail">' + bars +
          '<em style="' + bar(data.start,data.end) + '"></em></div><b class="room-' + r.state + '">' +
          (labels[r.state] || available(r)) + '</b>' + (r.state === 'busy' ? '' : block(r)) + '</div>';
      }).join('') + '</div></div>';
  }

  function render() {
    for (const b of toggles) b.setAttribute('aria-pressed', b.dataset.mode === view);
    if (!data) return;
    const free = data.rooms.filter((r) => r.state === 'free');
    const busy = data.rooms.filter((r) => r.state === 'busy');
    const check = data.rooms.filter((r) => r.state === 'check' || r.state === 'unknown');
    if (sort.value === 'longest') free.sort((a,b) => (b.next?.start ?? 1440) - (a.next?.start ?? 1440));
    title.textContent = range(data) + (data.known ? ' · Wolne sale (' + free.length + ' z ' +
      data.rooms.length + ')' : ' · Niepełny zakres planów');
    let html = data.known ? '' : '<p class="room-alert">Brak kompletnego planu na ten dzień. Nie można potwierdzić dostępności sal.</p>';
    html += view === 'axis' ? timeline([...free,...check,...busy]) : list(free);
    if (check.some((r) => r.room === '103')) {
      html += '<div class="room-alert"><div><b>103 · Sprawdź obrony</b> — przed skorzystaniem potwierdź dostępność sali.</div>' +
        block({room:'103'}) + '</div>';
    }
    if (busy.length) html += '<details class="room-busy"><summary>Zajęte sale (' + busy.length + ')</summary>' +
      busy.map((r) => r.busy.map((e) => '<div class="room-row"><div>' + number(r) + '</div><b>' +
        range(e) + '</b><div>' + description(e) + '</div></div>').join('')).join('') + '</details>';
    const local = data.rooms.flatMap((r) => r.lessons.filter((e) => e.id).map((e) =>
      '<div class="room-row"><div>' + number(r) + '</div><b>' + range(e) + '</b><div>' + esc(e.name) +
      '</div><button data-remove="' + e.id + '">Usuń blokadę</button></div>'));
    if (local.length) html += '<h3>Blokady lokalne tego dnia</h3>' + local.join('');
    results.innerHTML = html;
    note.textContent = data.source + ' z ' + format(data.updated) +
      '. Uwzględniamy zajęcia psychologii i blokady zapisane na tym komputerze. Puste pole „Do” oznacza 60 minut.';
  }

  function confirmAction(text) {
    const p = document.createElement('p');
    p.className = 'room-confirm';
    p.setAttribute('role','status');
    p.textContent = text;
    results.prepend(p);
  }

  function openBooking(room) {
    if (!data) return;
    const select = el('book-room');
    select.replaceChildren(...data.rooms.map((r) => new Option(r.room + (r.room === '205' ? ' · komputerowa' : ''),r.room)));
    select.value = room || data.rooms.find((r) => r.state === 'free')?.room || '103';
    el('book-date').value = data.date;
    el('book-start').value = clock(data.start);
    el('book-end').value = data.end === 1440 ? '00:00' : clock(data.end);
    el('book-reason').value = '';
    el('book-message').textContent = 'Puste pole „Do” oznacza 60 minut. 00:00 oznacza koniec dnia.';
    dialog.showModal();
  }

  el('room-book').onsubmit = async (e) => {
    e.preventDefault();
    const params = Object.fromEntries(['room','date','start','end','reason'].map((k) => [k, el('book-'+k).value]));
    el('book-save').disabled = true;
    try {
      await api.roomReserve({ ...params, end: params.end === '00:00' ? '24:00' : params.end });
      day.value = params.date;
      from.value = params.start;
      to.value = params.end;
      duration.value = to.value ? 'custom' : '60';
      dialog.close();
      await search();
      confirmAction('Zapisano blokadę sali ' + params.room + ' na ' + params.date + ' od ' + params.start + '.');
    } catch (err) { el('book-message').textContent = message(err); }
    finally { el('book-save').disabled = false; }
  };
  el('book-close').onclick = () => dialog.close();
  el('room-add').onclick = () => openBooking();
  results.onclick = async (event) => {
    const { block, remove } = event.target.dataset;
    if (block) openBooking(block);
    if (remove && window.confirm('Usunąć tę lokalną blokadę sali?')) {
      try { await api.roomCancel(Number(remove)); await search(); confirmAction('Usunięto blokadę.'); }
      catch (err) { window.alert(message(err)); }
    }
  };
  el('room-form').onsubmit = (e) => { e.preventDefault(); search(); };
  el('room-form').onchange = ({target}) => {
    if (target === to) duration.value = to.value ? 'custom' : '60';
    if (target === duration && duration.value === 'custom') to.focus();
    if (duration.value !== 'custom') {
      const end = from.valueAsNumber / 60000 + Number(duration.value);
      to.value = duration.value === '60' || !(end <= 1440) ? '' : clock(end % 1440);
    }
    search();
  };
  sort.onchange = render;
  for (const b of toggles) b.onclick = () => {
    view = b.dataset.mode;
    try { localStorage.setItem('staffaView', view); } catch {}
    render();
  };

  async function status() {
    if (!api?.databaseStatus) return;
    try {
      const db = await api.databaseStatus();
      const items = [['Rok akademicki', db.year + '/' + (db.year + 1)], ['Spotkania', db.count],
        ['Rozmiar bazy', (db.size / 1000000).toLocaleString('pl-PL',{maximumFractionDigits:2}) + ' MB'],
        ['Aktywne zmiany',db.changes], ['Plany',format(db.fetched)], ['Kalendarz',format(db.built)],
        ['Ostatnia kopia', format(db.backup)]];
      el('db-stats').innerHTML = items.map(([name,value]) => '<div>' + name + '<b>' + esc(value) + '</b></div>').join('');
      el('db-warning').hidden = !db.large;
      el('db-indicator').hidden = !db.large;
    } catch (e) { el('db-stats').textContent = message(e); }
  }
  function refresh() {
    status();
    if (el('page-rooms').classList.contains('active')) search();
  }
  render();
  return { open: search, status, refresh };
})();
