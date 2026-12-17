"""Reset tworzy osobny komplet danych. Przełączenie bazy następuje na końcu."""
import datetime as dt
import runpy
import shutil
import sys
import tempfile
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from database import DB, ROOT, backup, cleanup, connect, prune_detail_cache, sync


def download_all(stage):
    # Te same skrypty, lecz katalog danych wynika teraz z ich położenia w stagingu.
    scripts = stage / 'scripts'
    scripts.mkdir()
    for path in (ROOT / 'scripts').glob('*.py'):
        shutil.copyfile(path, scripts / path.name)
    sys.path.insert(0, str(scripts))
    previous = sys.argv
    try:
        for name, args in [('fetch', []), ('fetch_week_pon_pt', ['--html-only']),
                           ('parse', []), ('fetch_meetings', []), ('meetings', []),
                           ('check_conflicts', ['--report-only'])]:
            print(f'Uruchamiam {name}', flush=True)
            sys.argv = [str(scripts / (name + '.py')), *args]
            try:
                runpy.run_path(sys.argv[0], run_name='__main__')
            except SystemExit as exc:
                if exc.code:
                    raise RuntimeError(f'Niepowodzenie etapu {name}') from exc
    finally:
        sys.argv = previous
        sys.path.pop(0)


def reset(path=DB, root=ROOT, download=download_all, now=None):
    with closing(connect(path)) as old:
        backup(old, path, now or dt.datetime.now(), force=True)
    with tempfile.TemporaryDirectory(dir=path.parent, prefix='reset-') as tmp:
        stage = Path(tmp)
        download(stage)
        fresh = stage / 'new.sqlite'
        when = now or dt.datetime.now()
        with closing(connect(fresh)) as new, closing(connect(path)) as old, new:
            for table in ('buildings', 'rooms', 'reservations'):
                for row in old.execute('SELECT * FROM ' + table):
                    params = ','.join('?' for _ in row)
                    new.execute(f'INSERT OR REPLACE INTO {table} VALUES({params})', row)
            sync(new, stage, 'reset', when)
            cleanup(new, when)
            if new.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or new.execute('PRAGMA foreign_key_check').fetchone():
                raise ValueError('Nieprawidłowa baza po resecie')
        # Zachowaj eksporty użytkownika. Wymieniaj tylko pobrane pliki i raporty.
        for folder in ('html', 'out'):
            for source in (stage / folder).rglob('*'):
                if source.is_file():
                    target = root / source.relative_to(stage)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    source.replace(target)
        (stage / 'plan.json').replace(root / 'plan.json')
        fresh.replace(path)
    with closing(connect(path)) as current:
        prune_detail_cache(current, root)
    print('Baza odtworzona. Zachowano aktywne rezerwacje.')


if __name__ == '__main__':
    reset()
