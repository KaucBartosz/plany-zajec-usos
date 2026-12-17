"""Kalendarz konkretnych spotkań USOS dla planów SJ i NJ."""
import datetime as dt
import json
import re
import sys
from pathlib import Path
from collections import defaultdict
from html.parser import HTMLParser
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_conflicts import find_conflicts, minutes, clock
from fetch_meetings import CACHE, ROOT, catalog
from parse import DAYS, clean, week_dates


class MeetingTable(HTMLParser):
    """Czyta również wiersze ukryte przez USOS pod 'pokaż wszystkie'."""

    def __init__(self):
        super().__init__()
        self.active = False
        self.row = None
        self.anchor = None
        self.rows = []
        self.after_dates = False
        self.group_teachers = {}
        self.counts = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'table' and attrs.get('id') == 'lista_dat_spotkan':
            self.active = True
        if not (self.active or self.after_dates):
            return
        if tag == 'tr':
            self.row = {'text': [], 'links': defaultdict(list)}
        if tag == 'a' and self.row is not None:
            self.anchor = parse_qs(urlsplit(attrs.get('href') or '').query)
            self.label = []

    def handle_data(self, data):
        if self.row is not None:
            self.row['text'].append(data)
        if self.anchor is not None:
            self.label.append(data)

    def handle_endtag(self, tag):
        if not (self.active or self.after_dates):
            return
        if tag == 'a' and self.anchor is not None:
            for key, values in self.anchor.items():
                self.row['links'][key].append((values[0], clean(''.join(self.label))))
            self.anchor = None
        elif tag == 'tr' and self.row is not None:
            text = clean(' '.join(self.row['text']))
            if self.after_dates:
                if text.startswith('Prowadzący:'):
                    self.group_teachers = dict(self.row['links']['os_id'])
                for label, key in [('Liczba osób w grupie', 'enrolled'), ('Limit miejsc', 'group_limit')]:
                    count = re.fullmatch(label + r':\s*(\d+)', text)
                    if count:
                        self.counts[key] = int(count.group(1))
            elif 'week_sel_week' in self.row['links'] or re.search(r'\d{4}-\d\d-\d\d', text):
                self.rows.append((text, self.row['links']))
            self.row = None
        elif tag == 'table':
            self.after_dates = self.active
            self.active = False


def canonical_time(value):
    hour, minute = value.split(':')
    return f'{int(hour)}:{minute}'


def parse_meetings(page, base, keys, directory=None):
    table = MeetingTable()
    table.feed(page)
    table.close()
    if not table.rows:
        raise ValueError('Brak tabeli z datami spotkań')
    rows = []
    for text, links in table.rows:
        match = re.search(r'(\d{4}-\d\d-\d\d)\s+(\d{1,2}:\d\d)\s*[:–—-]\s*(\d{1,2}:\d\d)', text)
        if not match:
            raise ValueError(f'Nieczytelny termin: {text}')
        date, start, end = match.groups()
        day = DAYS[dt.date.fromisoformat(date).weekday()]
        if None in (minutes(start), minutes(end)) or minutes(start) >= minutes(end):
            raise ValueError(f'Nieprawidłowe godziny: {text}')
        if len(links['sala_id']) > 1 or len(links['bud_kod']) > 1:
            raise ValueError(f'Wiele lokalizacji: {text}')
        room_id, label = next(iter(links['sala_id']), ('', ''))
        name = re.sub(r'^sala\s+', '', label, flags=re.I).rstrip(',')
        building = next(iter(links['bud_kod']), ('', ''))[0]
        room = f'{name}, bud. {building}' if name and building else name
        teachers = dict(links['os_id']) or table.group_teachers
        # Tekst łącza spotkania bywa skrótem (np. JP) lub pustym napisem.
        if directory:
            teachers = {uid: directory.get(uid, label) for uid, label in teachers.items()}
        # Puste pole spotkania nie uprawnia do przypisania sali z semestru.
        row = {k: base[k] for k in ('course', 'code', 'class_id', 'type', 'typ_full', 'group')}
        row.update(date=date, day=day, start=canonical_time(start),
                   end=canonical_time(end), room_id=room_id, room_name=name,
                   building=building, room=room, group_keys=sorted(keys),
                   teacher=', '.join(teachers.values()) if teachers else base['teacher'],
                   teacher_ids=list(teachers) if teachers else base['teacher_ids'],
                   teacher_source='meeting' if links['os_id'] else ('group' if teachers or base['teacher'] else ''),
                   event=f'{date} {start}–{end}', note='', info=base['typ_full'])
        row.update(table.counts)
        rows.append(row)
    return rows


def by_group(rows):
    groups = defaultdict(lambda: {'rows': []})
    for row in rows:
        for key in row['group_keys']:
            groups[key]['rows'].append(row)
    return groups


def teacher_directory(plan):
    names = defaultdict(set)
    for group in plan.values():
        for row in group['rows']:
            ids = row['teacher_ids']
            labels = [v.strip() for v in row['teacher'].split(',')]
            if len(ids) == len(labels):
                for uid, label in zip(ids, labels):
                    if label:
                        names[uid].add(label)
    return {uid: next(iter(labels)) for uid, labels in names.items() if len(labels) == 1}


def compile_calendar(plan, cache=CACHE):
    pairs = catalog(plan)
    if not pairs:
        raise ValueError("Brak grup w planie")
    directory = teacher_directory(plan)
    meetings = []
    failures = []
    for (cid, number), groups in pairs.items():
        path = cache / f'{cid}-{number}.html'
        try:
            page = path.read_text(encoding='utf8')
            base = next(iter(groups.values()))
            if any(row['code'] != base['code'] for row in groups.values()):
                raise ValueError('Niezgodne kody przedmiotu dla tego samego identyfikatora grupy')
            meetings.extend(parse_meetings(page, base, groups, directory))
        except (OSError, ValueError) as exc:
            failures.append(f'{path.name}: {exc}')
    if failures:
        raise ValueError(f'Niepełny kalendarz ({len(failures)} grup):\n' + '\n'.join(failures[:10]))
    return sorted(meetings, key=lambda x: (x['date'], minutes(x['start']), x['class_id'], x['group']))


def compare_week(rows, week):
    """Porównaj konkretne daty, godziny i sale, niezależnie od powtórzeń specjalności."""
    dates = [set(week_dates(g['title']).values()) for g in week.values()]
    if not dates or not dates[0] or any(d != dates[0] for d in dates):
        raise ValueError('Niespójny zakres planu tygodniowego')

    def index(entries):
        result = {}
        for r in entries:
            if r['date'] not in dates[0]:
                continue
            key = (r['class_id'], r['group'], r['date'], minutes(r['start']),
                   minutes(r['end']), r.get('room_id') or r['room'])
            result[key] = {k: r[k] for k in ('date', 'start', 'end', 'code', 'class_id', 'group', 'room')}
        return result

    weekly = index(r for g in week.values() for r in g['rows'])
    calendar = index(rows)
    return {
        'week_start': min(dates[0]), 'matched': len(weekly.keys() & calendar.keys()),
        'only_week': [weekly[k] for k in sorted(weekly.keys() - calendar.keys())],
        'only_calendar': [calendar[k] for k in sorted(calendar.keys() - weekly.keys())],
    }


def main():
    plan = json.loads((ROOT / 'plan.json').read_text(encoding='utf8'))
    rows = compile_calendar(plan)
    conflicts, skipped = find_conflicts(by_group(rows), 'calendar')
    if skipped:
        raise ValueError(f'Pominięte spotkania: {skipped}')
    report = sorted(conflicts, key=lambda x: (x['date'], x['start'], x['kind']))
    for conflict in report:
        conflict['time'] = clock(conflict['start']) + '–' + clock(conflict['end'])
    stamp = dt.datetime.now().astimezone().isoformat(timespec='seconds')
    alerts = defaultdict(list)
    for conflict in report:
        if conflict['evidence'] != 'group_number':
            alerts[conflict['date']].append(conflict)
    week = {}
    for filename in ('plan.json', 'plan-pon-pt.json'):
        path = ROOT / 'html' / 'week' / filename
        if path.exists():
            week.update(json.loads(path.read_text(encoding='utf8')))
    comparison = compare_week(rows, week) if week else {}
    if comparison:
        print(f"Tydzień od {comparison['week_start']}: zgodne {comparison['matched']}, "
              f"tylko w tygodniu {len(comparison['only_week'])}, "
              f"tylko w kalendarzu {len(comparison['only_calendar'])}")
    calendar = {'built': stamp, 'meetings': rows, 'alerts': alerts}
    for path, data in [(ROOT / 'out' / 'porownanie-tygodnia.json', comparison),
                       (ROOT / 'out' / 'kolizje-daty.json', report),
                       (ROOT / 'html' / 'calendar.json', calendar)]:
        path.parent.mkdir(exist_ok=True)
        tmp = path.with_suffix('.tmp')
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf8')
        tmp.replace(path)
    print(f"{len(rows)} spotkań od {rows[0]['date']} do {rows[-1]['date']}, "
          f"{len(report)} możliwych kolizji")


if __name__ == '__main__':
    main()
