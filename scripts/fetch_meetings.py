"""Pobierz raz każdą parę zaj_cyk_id/gr_nr, zachowując możliwość wznowienia."""
import argparse
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch import download, make_opener
from groups import USOS

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'html' / 'meetings'


def catalog(plan):
    result = {}
    for key, group in plan.items():
        for row in group['rows']:
            pair = (row['class_id'], row['group'])
            if not all(re.fullmatch(r'[0-9]+', part) for part in pair):
                raise ValueError(f'Niepoprawny identyfikator {key}: {pair}')
            result.setdefault(pair, {})[key] = row
    return result


def fetch(pairs, refresh):
    CACHE.mkdir(parents=True, exist_ok=True)
    # Przerwane pełne odświeżanie można wznowić przez dobę.
    marker = CACHE / 'refresh.started'
    if refresh and (not marker.exists() or time.time() - marker.stat().st_mtime > 86400):
        marker.touch()
    since = marker.stat().st_mtime if refresh else 0
    op = make_opener()
    errors = []
    for i, (cid, number) in enumerate(pairs, 1):
        path = CACHE / f'{cid}-{number}.html'
        if path.exists() and path.stat().st_mtime >= since:
            continue
        url = (f'{USOS}?_action=katalog2/przedmioty/pokazZajecia'
               f'&zaj_cyk_id={cid}&gr_nr={number}')
        time.sleep(0.35)
        try:
            page = download(op, url, tries=2)
            if f'"zaj_cyk_id":"{cid}","gr_nr":"{number}"' not in page:
                raise ValueError('Nie potwierdzono tożsamości grupy')
            tmp = path.with_suffix('.tmp')
            tmp.write_text(page, encoding='utf8')
            tmp.replace(path)
        except (RuntimeError, ValueError) as exc:
            errors.append(path.name)
            print(path.name, exc, flush=True)
            if len(errors) >= 5 or '429' in str(exc):
                break
        if i % 25 == 0:
            print(f'{i}/{len(pairs)}', flush=True)
    if errors:
        raise RuntimeError(f'Nie pobrano wszystkich stron: {errors}')
    if refresh:
        marker.unlink(missing_ok=True)
    print(f'Gotowe: {len(pairs)} grup', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--refresh', action='store_true', help='pobierz ponownie wszystkie grupy')
    args = parser.parse_args()
    fetch(catalog(json.loads((ROOT / 'plan.json').read_text(encoding='utf8'))), args.refresh)
