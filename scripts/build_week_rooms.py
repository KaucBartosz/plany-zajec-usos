"""Bieżący tydzień (Pon–Pt) -> plansze sal budynku 009 w out/tydzien-009/.

Renderer, scalanie bloków, kolory i legenda pochodzą z build_rooms.py,
więc wydruk tygodniowy wygląda tak samo jak semestralny.
Uruchomienie: `python build_week_rooms.py`.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_rooms  # noqa: E402
import config  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILDING = config.BUILDING
WEEK_PLAN = os.path.join(ROOT, 'html', 'week', 'plan-pon-pt.json')
OUT_DIR = os.path.join(ROOT, 'out', 'tydzien-009')
WEEK = build_rooms.WEEK
ROOM_BUILDING = re.compile(r'^(.+?),\s*bud\.\s*(\d+)$')


def load_week(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def room_variants(plan):
    """Numer sali -> zbiór budynków, w których występuje w danych tygodnia."""
    variants = {}
    for group in plan.values():
        for row in group['rows']:
            match = ROOM_BUILDING.match(row['room'].strip())
            if match:
                variants.setdefault(match.group(1).strip(), set()).add(match.group(2))
    return variants


def norm_room(room, variants, building):
    """Pełna nazwa sali tylko, gdy jej numer jednoznacznie wskazuje budynek.

    Dwa warianty (np. 205 w 001 i 009) odrzucamy razem z jawnym wpisem:
    w danych tygodnia nie wiadomo, o którą salę chodzi.
    """
    text = (room or '').strip()
    if not text:
        return ''
    match = ROOM_BUILDING.match(text)
    number = match.group(1).strip() if match else text
    if match and match.group(2) != building:
        return ''
    buds = variants.get(number, set())
    return f'{number}, bud. {building}' if buds == {building} else ''


def selected_rows(plan, building, rooms):
    """Wiersze SJ z bieżącego tygodnia pogrupowane po salach budynku."""
    variants = room_variants(plan)
    selected = {}
    for key, group in plan.items():
        if not key.startswith('SJ'):
            continue
        tag = build_rooms.short_tag(key)
        for row in group['rows']:
            room = norm_room(row['room'], variants, building)
            if not room or room.split(',', 1)[0] not in rooms:
                continue
            selected.setdefault(room, []).append(dict(row, tag=tag))
    return selected


def main():
    plan = load_week(WEEK_PLAN)
    selected = selected_rows(plan, BUILDING, config.BUILDING_ROOMS)
    card_dir = build_rooms.CARD_DIR
    build_rooms.CARD_DIR = OUT_DIR
    names = {}
    try:
        for number in sorted(config.BUILDING_ROOMS):
            room = f'{number}, bud. {BUILDING}'
            result = build_rooms.build(room, selected.get(room, []), WEEK, 'pn-pt')
            if not result:
                print(f'brak zajęć w tym tygodniu: {number}')
                continue
            names[result[0]] = result[1]
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(os.path.join(OUT_DIR, 'shots.json'), 'w', encoding='utf-8') as f:
            json.dump(names, f, indent=1, ensure_ascii=False)
    finally:
        build_rooms.CARD_DIR = card_dir
    print(f'zbudowano {len(names)} plansz -> {OUT_DIR}/shot-*.html')
    return 0


if __name__ == '__main__':
    sys.exit(main())
