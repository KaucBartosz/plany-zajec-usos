"""Lokalny magazyn planów. Wszystkie terminy dotyczą czasu lokalnego UKW."""
import datetime as dt
import json
import re
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from groups import GROUPS
from parse import week_dates

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / 'data' / 'planer.sqlite'
STAFFA = ('2', '102', '103', '104', '205', '301', '302', '305', '405', '406', '407', '408')
FILES = {'semester': 'plan.json', 'week': 'html/week/plan.json',
         'ponpt': 'html/week/plan-pon-pt.json', 'calendar': 'html/calendar.json'}

SCHEMA = """
CREATE TABLE IF NOT EXISTS buildings(code TEXT PRIMARY KEY, address TEXT);
CREATE TABLE IF NOT EXISTS rooms(building TEXT REFERENCES buildings, name TEXT, usos_id TEXT,
    PRIMARY KEY(building,name));
CREATE TABLE IF NOT EXISTS reservations(id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT NOT NULL,
    day TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, reason TEXT NOT NULL,
    CHECK(0<=start AND start<end AND end<=1440));
CREATE INDEX IF NOT EXISTS local_day ON reservations(day, room, start);
CREATE TABLE IF NOT EXISTS sync_runs(stamp TEXT, kind TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS changes(stamp TEXT, kind TEXT, expires TEXT, previous TEXT, current TEXT);
CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS plans(source TEXT, key TEXT, payload TEXT, PRIMARY KEY(source,key));
CREATE TABLE IF NOT EXISTS courses(code TEXT PRIMARY KEY, title TEXT);
CREATE TABLE IF NOT EXISTS teachers(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS class_groups(cid TEXT, nr TEXT, course TEXT REFERENCES courses,
    type TEXT, enrolled INTEGER, capacity INTEGER, PRIMARY KEY(cid,nr));
CREATE TABLE IF NOT EXISTS memberships(cid TEXT, nr TEXT, plan TEXT,
    PRIMARY KEY(cid,nr,plan), FOREIGN KEY(cid,nr) REFERENCES class_groups ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS meetings(id INTEGER PRIMARY KEY, cid TEXT, nr TEXT, day TEXT,
    start INTEGER, end INTEGER, building TEXT, room TEXT, payload TEXT NOT NULL,
    CHECK(0<=start AND start<end AND end<=1440),
    FOREIGN KEY(cid,nr) REFERENCES class_groups ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS room_day ON meetings(day,building,room,start,end);
CREATE TABLE IF NOT EXISTS meeting_teachers(meeting INTEGER REFERENCES meetings ON DELETE CASCADE,
    teacher TEXT REFERENCES teachers, PRIMARY KEY(meeting,teacher));
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def read(path):
    return json.loads(path.read_text(encoding='utf8'))


def year(now):
    return now.year if now.month >= 10 else now.year - 1


def stamp(now):
    return now.isoformat(timespec='seconds')


def minutes(value):
    hour, minute = map(int, value.split(':'))
    if not (0 <= hour < 24 and 0 <= minute < 60):
        raise ValueError('Nieprawidłowa godzina')
    return hour * 60 + minute


def meta(db, key, fallback=None):
    row = db.execute('SELECT value FROM metadata WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else fallback


def set_meta(db, key, value):
    db.execute('INSERT OR REPLACE INTO metadata VALUES(?,?)', (key, encode(value)))


def connect(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(SCHEMA)
    with db:
        db.execute("INSERT OR IGNORE INTO buildings VALUES('009','Staffa 1')")
        db.executemany("INSERT OR IGNORE INTO rooms VALUES('009',?,NULL)", [(r,) for r in STAFFA])
    return db


def backup(db, path, now, force=False):
    folder = path.parent / 'backups'
    folder.mkdir(exist_ok=True)
    target = folder / f'planer-{now.date()}.sqlite'
    if force or not target.exists():
        tmp = target.with_suffix('.tmp')
        with closing(sqlite3.connect(tmp)) as copy:
            db.backup(copy)
        tmp.replace(target)
    for old in sorted(folder.glob('planer-????-??-??.sqlite'))[:-7]:
        old.unlink()


def cleanup(db, now):
    current = year(now)
    if meta(db, 'year') != current:
        for table in ('plans', 'class_groups', 'courses', 'teachers', 'changes', 'metadata'):
            db.execute('DELETE FROM ' + table)
        set_meta(db, 'year', current)
    db.execute('DELETE FROM reservations WHERE day<? OR (day=? AND end<=?)',
               (now.date().isoformat(), now.date().isoformat(), now.hour * 60 + now.minute))
    db.execute('DELETE FROM changes WHERE expires<=?', (stamp(now),))
    db.execute('DELETE FROM sync_runs WHERE stamp<?', (stamp(now - dt.timedelta(days=30)),))


def snapshot(db):
    result = {key: {} for key in FILES if key != 'calendar'}
    for source, key, value in db.execute('SELECT source,key,payload FROM plans ORDER BY rowid'):
        result[source][key] = json.loads(value)
    calendar = meta(db, 'calendar', {})
    calendar['meetings'] = [json.loads(row[0]) for row in db.execute('SELECT payload FROM meetings ORDER BY id')]
    result['calendar'] = calendar
    return result


def export(db, root):
    data = snapshot(db)
    if not data['semester']:
        raise ValueError('Brak planu bieżącego roku. Pobierz dane.')
    for key, name in FILES.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix('.json.tmp')
        tmp.write_text(json.dumps(data[key], ensure_ascii=False, indent=1), encoding='utf8')
        tmp.replace(path)


def identity(r):
    return r['class_id'], r['group'], r['date'], minutes(r['start'])


def end_stamp(r):
    return r['date'] + 'T' + r['end'].zfill(5) + ':00'


def week_rows(db):
    for (raw,) in db.execute("SELECT payload FROM plans WHERE source IN ('week','ponpt')"):
        yield from json.loads(raw)['rows']


def use_week(db, day):
    return day in meta(db, 'week', []) and meta(db, 'fetched', '')[:19] >= meta(db, 'calendar', {}).get('built', '')[:19]


def log_changes(db, rows, now, dates=None):
    # USOS nie podaje stałego ID pojedynczego spotkania. Najpierw porównaj
    # stałe terminy, potem tylko jednoznaczne przesunięcia w tej samej grupie.
    before = {identity(r): r for (raw,) in db.execute('SELECT payload FROM meetings')
              for r in [json.loads(raw)] if not dates or r['date'] in dates}
    # Porównuj z ostatnim widocznym stanem, również po szybkiej aktualizacji tygodnia.
    week = set(meta(db, 'week', []))
    if week and (not dates or dates == week) and use_week(db, min(week)):
        before = {k:v for k,v in before.items() if v['date'] not in week}
        before.update({identity(row): row for row in week_rows(db)})
    if not before and not (dates and dates == week):
        return
    after = {identity(r): r for r in rows}

    def record(a, b):
        expires = end_stamp(b or a)
        if expires > stamp(now) and year(dt.date.fromisoformat(expires[:10])) == year(now):
            kind = 'zmiana' if a and b else ('dodano' if b else 'usunięto')
            db.execute('INSERT INTO changes VALUES(?,?,?,?,?)',
                       (stamp(now), kind, expires, encode(a), encode(b)))

    for key in before.keys() & after.keys():
        a, b = before.pop(key), after.pop(key)
        if any(a.get(f) != b.get(f) for f in ('end', 'room', 'teacher', 'teacher_ids')):
            record(a, b)
    for group in {k[:2] for k in before} & {k[:2] for k in after}:
        old = [k for k in before if k[:2] == group]
        new = [k for k in after if k[:2] == group]
        if len(old) == len(new) == 1:
            record(before.pop(old[0]), after.pop(new[0]))
    for row in before.values():
        record(row, None)
    for row in after.values():
        record(None, row)


def import_calendar(db, calendar, plan, now):
    rows = calendar['meetings']
    expected = {(r['class_id'], r['group'], key) for key, g in plan.items() for r in g['rows']}
    actual = {(r['class_id'], r['group'], key) for r in rows for key in r['group_keys']}
    if not rows or expected != actual:
        raise ValueError('Kalendarz nie obejmuje wszystkich grup aktualnego planu.')
    if any(year(dt.date.fromisoformat(r['date'])) != year(now) for r in rows):
        raise ValueError('Kalendarz zawiera daty spoza bieżącego roku akademickiego.')
    if meta(db, 'calendar'):
        log_changes(db, rows, now)
    for table in ('class_groups', 'courses', 'teachers'):
        db.execute('DELETE FROM ' + table)
    for r in rows:
        cid, nr, building, room = r['class_id'], r['group'], r['building'], r['room_name']
        if building:
            db.execute('INSERT OR IGNORE INTO buildings VALUES(?,NULL)', (building,))
            db.execute('INSERT INTO rooms VALUES(?,?,?) ON CONFLICT(building,name) DO UPDATE SET usos_id=excluded.usos_id',
                       (building, room, r['room_id']))
        db.execute('INSERT OR IGNORE INTO courses VALUES(?,?)', (r['code'], r['course']))
        db.execute('INSERT OR IGNORE INTO class_groups VALUES(?,?,?,?,?,?)',
                   (cid, nr, r['code'], r['type'], r.get('enrolled'), r.get('group_limit')))
        db.executemany('INSERT OR IGNORE INTO memberships VALUES(?,?,?)',
                       [(cid, nr, key) for key in r['group_keys']])
        mid = db.execute('INSERT INTO meetings(cid,nr,day,start,end,building,room,payload) VALUES(?,?,?,?,?,?,?,?)',
                         (cid, nr, r['date'], minutes(r['start']), minutes(r['end']), building, room, encode(r))).lastrowid
        names = r['teacher'].split(', ')
        for i, uid in enumerate(r['teacher_ids']):
            db.execute('INSERT OR IGNORE INTO teachers VALUES(?,?)', (uid, names[i] if i < len(names) else ''))
            db.execute('INSERT INTO meeting_teachers VALUES(?,?)', (mid, uid))
    set_meta(db, 'calendar', {k: v for k, v in calendar.items() if k != 'meetings'})
    set_meta(db, 'ranges', {mode: [min(days), max(days)] for mode in ('SJ','NJ')
                            if (days := [r['date'] for r in rows if any(k.startswith(mode) for k in r['group_keys'])])})
    set_meta(db, 'catalog_ok', True)


def sync(db, root, kind, now):
    plan = read(root / FILES['semester'])
    if set(plan) != {g['key'] for g in GROUPS} or not all(g['rows'] for g in plan.values()):
        raise ValueError('Niepełny plan semestralny')
    if any(not g['cykl'].startswith(str(year(now))) for g in GROUPS):
        raise ValueError('Zaktualizuj cykle grup na bieżący rok akademicki.')
    cleanup(db, now)
    if kind != 'calendar':
        updated = []
        week = set()
        for source in ('semester', 'week', 'ponpt'):
            groups = plan if source == 'semester' else read(root / FILES[source])
            if source != 'semester':
                prefix = 'NJ-' if source == 'week' else 'SJ-'
                if set(groups) != {k for k in plan if k.startswith(prefix)}:
                    raise ValueError('Brak grup w planie tygodniowym')
                for group in groups.values():
                    dates = set(week_dates(group['title']).values())
                    if not dates or (week and dates != week) or any(r['date'] not in dates for r in group['rows']):
                        raise ValueError('Niespójne daty tygodnia')
                    week = dates
            updated.extend((source,k,encode(v)) for k,v in groups.items())
        if kind == 'data':
            log_changes(db, (r for source, _, raw in updated if source != 'semester'
                             for r in json.loads(raw)['rows']), now, week)
        db.execute('DELETE FROM plans')
        db.executemany('INSERT INTO plans VALUES(?,?,?)', updated)
        set_meta(db, 'week', sorted(week))
        fetched = stamp(now)
        status = root / 'out/stan.json'
        if kind == 'init' and status.exists():
            date = read(status).get('dataFetchedAt')
            if date:
                fetched = stamp(dt.datetime.fromisoformat(date).astimezone().replace(tzinfo=None))
        set_meta(db, 'fetched', fetched)
        expected = {(r['class_id'], r['group'], k) for k,g in plan.items() for r in g['rows']}
        set_meta(db, 'catalog_ok', expected == set(db.execute('SELECT cid,nr,plan FROM memberships')))
    if kind in ('calendar', 'reset') or (kind == 'init' and (root / FILES['calendar']).exists()):
        import_calendar(db, read(root / FILES['calendar']), plan, now)
    db.execute('INSERT INTO sync_runs VALUES(?,?,NULL)', (stamp(now), kind))


def prune_detail_cache(db, root):
    # Tylko automatyczne pliki zaj_cyk_id-gr_nr.html po udanej synchronizacji.
    expected = {f'{cid}-{nr}.html' for cid,nr in db.execute('SELECT cid,nr FROM class_groups')}
    if expected:
        for path in (root / 'html/meetings').glob('*.html'):
            if path.name not in expected and re.fullmatch(r'[0-9]+-[0-9]+\.html', path.name):
                path.unlink(missing_ok=True)


def status(db, path):
    copies = sorted((path.parent / 'backups').glob('planer-????-??-??.sqlite'))
    size = path.stat().st_size
    return dict(year=meta(db,'year'), size=size, large=size > 1_000_000_000,
                count=db.execute('SELECT count(*) FROM meetings').fetchone()[0],
                changes=db.execute('SELECT count(*) FROM changes').fetchone()[0],
                backup=dt.datetime.fromtimestamp(copies[-1].stat().st_mtime).isoformat() if copies else '',
                fetched=meta(db,'fetched'), built=meta(db,'calendar',{}).get('built'))
