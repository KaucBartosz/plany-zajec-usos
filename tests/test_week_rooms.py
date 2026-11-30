"""Generator tygodniowych plansz 009 — testy na małym fixture'cie Pon–Pt."""
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import build_rooms  # noqa: E402
import build_week_rooms as week  # noqa: E402
import config  # noqa: E402

FIXTURE = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                       'fixtures', 'week-pon-pt-sample.json')
SHOT_301 = 'shot-room-bud-009_sala-301-pn-pt.html'


class WeekRoomsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = week.load_week(FIXTURE)
        cls.selected = week.selected_rows(cls.plan, week.BUILDING,
                                          config.BUILDING_ROOMS)
        cls.temp = tempfile.TemporaryDirectory()
        old = (week.WEEK_PLAN, week.OUT_DIR, build_rooms.CARD_DIR)
        week.WEEK_PLAN, week.OUT_DIR = FIXTURE, cls.temp.name
        try:
            cls.rc = week.main()
        finally:
            week.WEEK_PLAN, week.OUT_DIR, build_rooms.CARD_DIR = old
        with open(os.path.join(cls.temp.name, 'shots.json'), encoding='utf-8') as f:
            cls.shots = json.load(f)
        with open(os.path.join(cls.temp.name, SHOT_301), encoding='utf-8') as f:
            cls.html = f.read()

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_selected_rows_are_exactly_301_and_102(self):
        self.assertEqual(set(self.selected), {'301, bud. 009', '102, bud. 009'})
        for rows in self.selected.values():
            self.assertTrue(all('tag' in row for row in rows))

    def test_ambiguous_and_out_of_scope_rooms_are_absent(self):
        for room in self.selected:
            for bad in ('138', '205', '303'):
                self.assertNotIn(bad, room)

    def test_main_writes_two_shots(self):
        self.assertEqual(self.rc, 0)
        self.assertEqual(len(self.shots), 2)
        self.assertEqual(set(self.shots), {
            'room-bud-009_sala-301-pn-pt', 'room-bud-009_sala-102-pn-pt',
        })

    def test_weekly_301_html_merges_parity_and_keeps_legend(self):
        self.assertIn('acc-WYK', self.html)
        self.assertNotIn('parz.', self.html.split('<div class="foot">')[0])
        self.assertIn('<div class="foot">', self.html)


if __name__ == '__main__':
    unittest.main()
