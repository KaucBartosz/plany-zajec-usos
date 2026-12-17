"""Izolowane testy bazy i wyszukiwania. Żaden test nie zmienia plików użytkownika."""
import datetime as dt
import json
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from database import (backup, cleanup, connect, export, FILES, meta, read, snapshot, year)
from reset_database import reset
from service import handle

NOW = dt.datetime(2026, 12, 17, 8)
DAY = '2026-12-17'
GROUPS = [{'key': 'SJ-I', 'cykl': '2026Z'}, {'key': 'NJ-I', 'cykl': '2026'}]


def sample(key, room, start='9:00', end='10:00'):
    return dict(class_id=key, group='1', code='ABC', course='Test', type='LAB', group_keys=[key],
                teacher='Żaneta Test', teacher_ids=['8'], date=DAY, start=start, end=end,
                building='009', room_name=room, room=room + ', bud. 009', room_id='id' + room)


def fixture(root):
    (root / 'html/week').mkdir(parents=True, exist_ok=True)
    (root / 'out').mkdir(exist_ok=True)
    a, b = sample('SJ-I', '205'), sample('NJ-I', '301')
    def item(row):
        return dict(rows=[row], title='Plan 2026-12-14 - 2026-12-20')
    sources = dict(semester={'SJ-I': item(a), 'NJ-I': item(b)}, ponpt={'SJ-I': item(a)},
                   week={'NJ-I': item(b)}, calendar=dict(built='2026-12-17T09:00:00', meetings=[a,b]))
    for key, name in FILES.items():
        (root / name).write_text(json.dumps(sources[key]), encoding='utf8')


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / 'data/planer.sqlite'
        fixture(self.root)
        for mod in ('database', 'service'):
            fake = patch(mod + '.GROUPS', GROUPS)
            fake.start()
            self.addCleanup(fake.stop)
        self.call('status')

    def call(self, cmd, now=NOW, **kwargs):
        return handle(cmd, kwargs, self.path, self.root, now)

    def rooms(self, start='10:00', date=DAY, **args):
        return {r['room']:r for r in self.call('search', date=date, start=start, **args)['rooms']}

    def book(self, room='205', start='10:00', **kwargs):
        return self.call('reserve', date=DAY, start=start, room=room, reason='Próba', **kwargs)['id']

    def test_intervals_and_special_rooms(self):
        rooms = self.rooms()
        self.assertEqual(len(rooms), 12)
        self.assertNotIn('303', rooms)
        self.assertEqual(rooms['103']['state'], 'check')
        self.assertEqual(rooms['205']['state'], 'free')
        self.assertEqual(self.rooms('08:00')['205']['state'], 'free')
        self.assertEqual(self.rooms('08:01')['205']['state'], 'busy')
        self.assertEqual(self.rooms('08:00', end='11:00')['205']['state'], 'busy')
        self.assertEqual(self.rooms('08:00')['205']['next']['start'], 540)
        self.assertEqual(self.rooms(date='2027-07-14')['205']['state'], 'unknown')

    def test_invalid_times_and_past(self):
        for start,end in [('14:00','13:00'), ('14:00','14:00'), ('23:01',''), ('06:00','07:59')]:
            with self.assertRaises(ValueError):
                self.book(start=start,end=end)
        with self.assertRaises(ValueError):
            self.book('303')
        self.book(start='23:00')
        self.assertEqual(self.rooms('23:00')['205']['state'], 'busy')

    def test_local_block_survives_sync_and_can_be_removed(self):
        rid = self.book('103')
        self.call('data')
        self.call('calendar')
        self.assertEqual(self.rooms()['103']['busy'][0]['id'], rid)
        self.call('cancel',id=rid)
        self.assertEqual(self.rooms()['103']['state'], 'check')

    def test_conflicts_and_expiration(self):
        with self.assertRaises(ValueError):
            self.book(start='09:15')
        self.book()
        with self.assertRaises(ValueError):
            self.book(start='10:59')
        self.book(start='11:00')
        self.call('status',now=NOW.replace(hour=11))
        with closing(connect(self.path)) as db:
            self.assertEqual(db.execute('SELECT start FROM reservations').fetchall(), [(660,)])

    def test_failed_calendar_is_atomic(self):
        file = self.root / FILES['calendar']
        file.write_text('{"meetings":[]}', encoding='utf8')
        with self.assertRaises(ValueError):
            self.call('calendar')
        self.assertEqual(self.call('status')['count'], 2)

    def test_first_calendar_does_not_log_existing_future_meetings(self):
        path = self.root / FILES['calendar']
        cal = read(path)
        cal['meetings'].append(dict(cal['meetings'][0],date='2026-12-28'))
        path.write_text(json.dumps(cal), encoding='utf8')
        first = self.root / 'fresh' / 'planer.sqlite'
        state = handle('status', {}, first, self.root, NOW)
        self.assertEqual(state['count'], 3)
        self.assertEqual(state['changes'], 0)

    def test_change_logged_once_and_expires_at_new_end(self):
        file = self.root / FILES['calendar']
        cal = read(file)
        cal['meetings'][0]['end'] = '10:15'
        file.write_text(json.dumps(cal), encoding='utf8')
        self.call('calendar')
        self.call('calendar')
        self.assertEqual(self.call('status')['changes'], 1)
        self.assertEqual(self.call('status',now=NOW.replace(hour=10,minute=15))['changes'], 0)

    def test_newer_week_takes_precedence(self):
        file = self.root / FILES['ponpt']
        item = read(file)
        item['SJ-I']['rows'] = [sample('SJ-I','102')]
        file.write_text(json.dumps(item), encoding='utf8')
        self.call('data',now=NOW.replace(hour=12))
        self.assertEqual(self.rooms('09:30')['102']['state'], 'busy')
        self.assertEqual(self.rooms('09:30')['205']['state'], 'free')

    def test_week_then_calendar_do_not_duplicate_history(self):
        for source in ('calendar', 'ponpt'):
            file = self.root / FILES[source]
            data = read(file)
            if source == 'calendar':
                data['meetings'][0]['end'] = '10:15'
                data['built'] = '2026-12-17T09:10:00'
            else:
                data['SJ-I']['rows'][0]['end'] = '10:15'
            file.write_text(json.dumps(data), encoding='utf8')
        self.call('data',now=NOW.replace(hour=9,minute=5))
        self.assertEqual(self.call('status')['changes'], 1)
        self.call('calendar',now=NOW.replace(hour=9,minute=10))
        self.assertEqual(self.call('status')['changes'], 1)

    def test_retention_and_rollover(self):
        self.call('error', kind='fetch', error='test')
        with closing(connect(self.path)) as db, db:
            cleanup(db, NOW + dt.timedelta(days=31))
            self.assertEqual(db.execute('SELECT count(*) FROM sync_runs').fetchone()[0], 0)
            self.assertEqual(year(dt.date(2027,9,30)), 2026)
            cleanup(db, dt.datetime(2027,10,1))
            self.assertEqual(meta(db, 'year'), 2027)
            self.assertEqual(snapshot(db)['calendar']['meetings'], [])
            self.assertEqual(db.execute('SELECT count(*) FROM rooms').fetchone()[0], 12)

    def test_detail_cache_and_size_warning(self):
        cache = self.root / 'html/meetings'
        cache.mkdir()
        for filename in ['123-4.html', 'local.html']:
            (cache / filename).write_text('test')
        self.call('calendar')
        self.assertEqual([p.name for p in cache.iterdir()], ['local.html'])
        with closing(connect(self.path)) as db:
            from database import status
            from unittest.mock import Mock
            path = Mock()
            path.parent = self.path.parent
            path.stat.return_value.st_size = 1_000_000_001
            self.assertTrue(status(db, path)['large'])

    def test_daily_backup_rotation(self):
        with closing(connect(self.path)) as db:
            for n in range(10):
                for _ in range(2):
                    backup(db,self.path,NOW+dt.timedelta(days=n))
        files = sorted((self.path.parent / 'backups').glob('*.sqlite'))
        self.assertEqual(len(files), 7)
        self.assertEqual(files[0].name, 'planer-2026-12-20.sqlite')

    def test_reset_failure_and_success(self):
        self.book('103')
        before = self.path.read_bytes()
        with self.assertRaises(OSError):
            reset(self.path,self.root,lambda stage: None,NOW)
        self.assertEqual(before, self.path.read_bytes())
        reset(self.path,self.root,fixture,NOW)
        self.assertEqual(self.rooms()['103']['state'],'busy')
        self.assertEqual(self.call('status')['count'], 2)
        with closing(connect(self.path)) as db:
            self.assertEqual(db.execute('SELECT kind FROM sync_runs').fetchall(), [('reset',)])

    def test_export_restores_json(self):
        with closing(connect(self.path)) as db:
            expected = read(self.root / FILES['calendar'])
            export(db,self.root)
            self.assertEqual(expected, read(self.root / FILES['calendar']))
