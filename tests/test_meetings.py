"""Spotkania z publicznych szczegółów grupy, bez dostępu do serwera."""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import fetch_meetings
from meetings import compare_week, by_group, compile_calendar, parse_meetings
from check_conflicts import find_conflicts

BASE = dict(course='Test', class_id='11', code='ABC', type='LAB', typ_full='Laboratorium',
            group='2', teacher='Osoba z planu', teacher_ids=['4'], room='205, bud. 009')
PAGE = """
<table id="lista_dat_spotkan"><thead><tr><td>Data</td></tr></thead>
<tbody><tr class="hidden"><td><a href="?week_sel_week=2026-12-17">2026-12-17</a>
08:00 : 09:30 <a href="?sala_id=89">sala 405</a>
<a href="?x=1&amp;bud_kod=009"><span>Staffa</span></a></td>
<td><a href="?os_id=3">Osoba na spotkaniu</a></td></tr>
<tr><td>2026-12-24 08:00 : 09:30</td></tr></tbody></table>
<tr><td>Liczba osób w grupie:</td><td>0</td></tr>
<tr><td>Limit miejsc:</td><td>12</td></tr>
<tr><td>Prowadzący:</td><td><a href="?os_id=5">Osoba z grupy</a></td></tr>
"""


class MeetingsTests(unittest.TestCase):
    def test_hidden_meeting_and_empty_room(self):
        a, b = parse_meetings(PAGE, BASE, ['SJ-I'])
        self.assertEqual((a['day'], a['start'], a['room']), ('Czwartek', '8:00', '405, bud. 009'))
        self.assertEqual((a['teacher_ids'], a['teacher_source']), (['3'], 'meeting'))
        self.assertEqual((b['teacher_ids'], b['teacher_source']), (['5'], 'group'))
        self.assertEqual(b['room'], '')
        self.assertEqual((b['enrolled'], b['group_limit']), (0, 12))

    def test_teacher_link_abbreviation_is_resolved_by_id(self):
        page = PAGE.replace('Osoba na spotkaniu', 'AK')
        first, _ = parse_meetings(page, BASE, ['SJ-I'], {'3': 'Anna Kowalska'})
        self.assertEqual(first['teacher'], 'Anna Kowalska')

    def test_shared_class_preserves_both_plans(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp)
            (cache / '11-2.html').write_text(PAGE, encoding='utf8')
            rows = compile_calendar({key: {'rows': [BASE]} for key in ['SJ-I', 'SJ-II']}, cache)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['group_keys'], ['SJ-I', 'SJ-II'])
        self.assertEqual(find_conflicts(by_group(rows), 'calendar'), ([], 0))

    def test_invalid_page_and_time_stop_generation(self):
        for page in ['', PAGE.replace('08:00', '25:01'), PAGE.replace('09:30', '07:30')]:
            with self.assertRaises(ValueError):
                parse_meetings(page, BASE, ['SJ-I'])

    def test_week_comparison_detects_change_of_room_not_duplicate_plan(self):
        rows = parse_meetings(PAGE, BASE, ['SJ-I'])
        plan = {'title': '2026-12-14 - 2026-12-20', 'rows': [rows[0]]}
        week = {'SJ-I': plan, 'SJ-II': plan}
        self.assertEqual(compare_week(rows, week)['matched'], 1)
        report = compare_week([dict(rows[0], room_id='1')], week)
        self.assertEqual(len(report['only_week']), 1)
        self.assertEqual(len(report['only_calendar']), 1)

    def test_missing_page_stops_calendar(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(ValueError):
            compile_calendar({'SJ-I': {'rows': [BASE]}}, Path(tmp))

    def test_invalid_identity_does_not_replace_cache(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(fetch_meetings, 'CACHE', Path(tmp)), \
                patch.object(fetch_meetings, 'download', return_value='inna grupa'), \
                patch.object(fetch_meetings.time, 'sleep'):
            path = Path(tmp) / '11-2.html'
            path.write_text('poprzednia')
            os.utime(path, (1, 1))
            with self.assertRaises(RuntimeError):
                fetch_meetings.fetch([('11', '2')], True)
            self.assertEqual(path.read_text(), 'poprzednia')

    def test_group_number_alone_is_not_resource_evidence(self):
        first, _ = parse_meetings(PAGE, BASE, ['SJ-I'])
        other = dict(first, class_id='12', teacher='', teacher_ids=[], room='', room_id='')
        found, _ = find_conflicts(by_group([first, other]), 'calendar')
        self.assertEqual([x['evidence'] for x in found], ['group_number'])
