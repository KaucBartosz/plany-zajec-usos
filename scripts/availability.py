"""Dostępność sal Staffa 1. Przedziały są lewostronnie domknięte."""
import datetime as dt
import json

from database import STAFFA, meta, minutes, use_week, week_rows


def interval(payload):
    date = dt.date.fromisoformat(payload['date'])
    start = minutes(payload['start'])
    end = start + 60
    if payload.get('end'):
        end = 1440 if payload['end'] == '24:00' else minutes(payload['end'])
    if not start < end <= 1440:
        raise ValueError('Koniec musi wypadać po początku, najpóźniej o północy.')
    return date, start, end


def schedule(db, date):
    day = str(date)
    calendar = meta(db, 'calendar', {}).get('built', '')
    fetched = meta(db, 'fetched', '')
    weekly = use_week(db, day)
    ranges = meta(db, 'ranges', {})
    # Pon–Pt wymagają również programu stacjonarnego. Dla weekendu mamy cykl roczny NJ.
    mode = 'NJ' if date.weekday() >= 5 else 'SJ'
    bounds = ranges.get(mode)
    known = bool(bounds and bounds[0] <= day <= bounds[1] and meta(db, 'catalog_ok'))
    if weekly:
        rows = [r for r in week_rows(db) if r['date'] == day and r['building'] == '009']
    else:
        rows = [json.loads(payload) for (payload,) in db.execute(
            "SELECT payload FROM meetings WHERE day=? AND building='009' ORDER BY start", (day,))]
    events = {room: [] for room in STAFFA}
    seen = set()
    for r in rows:
        room = r['room_name']
        key = (room, r['class_id'], r['group'], r['start'], r['end'])
        if room not in events or key in seen:
            continue
        seen.add(key)
        events[room].append(dict(start=minutes(r['start']), end=minutes(r['end']),
                                 name=r['course'], teacher=r['teacher'], group=r['group']))
    for rid, room, start, end, reason in db.execute(
            'SELECT id,room,start,end,reason FROM reservations WHERE day=?', (day,)):
        events[room].append(dict(id=rid, start=start, end=end, name=reason, teacher=''))
    return events, weekly or known, fetched if weekly else calendar, weekly


def search(db, payload):
    date, start, end = interval(payload)
    events, known, updated, weekly = schedule(db, date)
    rooms = []
    for room, lessons in events.items():
        lessons.sort(key=lambda e: e['start'])
        busy = [e for e in lessons if e['start'] < end and start < e['end']]
        upcoming = next((e for e in lessons if e['start'] >= end), None)
        state = 'busy' if busy else 'unknown' if not known else 'check' if room == '103' else 'free'
        rooms.append(dict(room=room, state=state, lessons=lessons, busy=busy, next=upcoming))
    return dict(date=str(date), start=start, end=end, known=known, updated=updated,
                source='Plan tygodniowy' if weekly else 'Kalendarz spotkań', rooms=rooms)


def reserve(db, payload, now):
    date, start, end = interval(payload)
    room = payload['room']
    reason = str(payload.get('reason') or '').strip() or 'Rezerwacja lokalna'
    if room not in STAFFA or len(reason) > 120:
        raise ValueError('Wybierz salę Staffa 1 i podaj opis do 120 znaków.')
    if dt.datetime.combine(date, dt.time()) + dt.timedelta(minutes=end) <= now:
        raise ValueError('Nie można zablokować zakończonego terminu.')
    # Wywoływane wewnątrz transakcji zapisu, po wygaśnięciu starych blokad.
    if any(e['start'] < end and start < e['end'] for e in schedule(db, date)[0][room]):
        raise ValueError('W tym terminie sala jest już zajęta. Zmień salę lub godziny.')
    rid = db.execute('INSERT INTO reservations(room,day,start,end,reason) VALUES(?,?,?,?,?)',
                     (room, str(date), start, end, reason)).lastrowid
    return {'id': rid}
