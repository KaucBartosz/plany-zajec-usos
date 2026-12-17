"""Polecenia lokalne dla Electron. Dane użytkownika wyłącznie w JSON na stdin."""
import datetime as dt
import json
import sys
from pathlib import Path
from contextlib import closing

sys.path.insert(0, str(Path(__file__).resolve().parent))
from database import (DB, ROOT, GROUPS, backup, cleanup, connect, encode, export,
                      meta, prune_detail_cache, snapshot, stamp, status, sync, year)
from availability import search, reserve


def handle(action, payload, path=DB, root=ROOT, now=None):
    now = now or dt.datetime.now()
    with closing(connect(path)) as db:
        with db:
            if meta(db, 'year') not in (None, year(now)):
                backup(db, path, now)
            if meta(db, 'year') is None and (root / 'plan.json').exists() and all(
                    g['cykl'].startswith(str(year(now))) for g in GROUPS):
                sync(db, root, 'init', now)
            cleanup(db, now)
        if action == 'load':
            return snapshot(db)
        if action == 'status':
            return status(db, path)
        if action == 'prepare':
            backup(db, path, now)
            return True
        if action == 'export':
            export(db, root)
            return True
        if action in ('data', 'calendar'):
            backup(db, path, now)
            with db:
                sync(db, root, action, now)
            if action == 'calendar':
                prune_detail_cache(db, root)
            return True
        if action == 'search':
            return search(db, payload)
        with db:
            db.execute('BEGIN IMMEDIATE')
            if action == 'reserve':
                return reserve(db, payload, now)
            if action == 'cancel':
                rid = payload['id']
                if type(rid) is not int or db.execute('DELETE FROM reservations WHERE id=?', (rid,)).rowcount != 1:
                    raise ValueError('Rezerwacja już nie istnieje.')
                return True
            if action == 'error':
                db.execute('INSERT INTO sync_runs VALUES(?,?,?)',
                           (stamp(now), str(payload['kind'])[:80], str(payload['error'])[:2000]))
                return True
            raise ValueError('Nieznane polecenie')


if __name__ == '__main__':
    try:
        action = sys.argv[1]
        args = json.load(sys.stdin) if action in ('reserve', 'cancel', 'search', 'error') else {}
        result = handle(action, args)
        if result is not True:
            print(encode(result))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
