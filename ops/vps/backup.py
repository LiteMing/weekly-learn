"""Online SQLite snapshot; run as the weekly-learn service user."""
import datetime
import os
from pathlib import Path
import sqlite3

directory = Path('/var/lib/weekly-learn/backups')
directory.mkdir(mode=0o700, exist_ok=True)
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')
target = directory / f'app-{stamp}.sqlite'
temporary = target.with_suffix('.tmp')
source = sqlite3.connect('file:/var/lib/weekly-learn/app.sqlite?mode=ro', uri=True)
snapshot = sqlite3.connect(temporary)
try:
    source.backup(snapshot)
    if snapshot.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
        raise RuntimeError('Snapshot integrity check failed')
finally:
    snapshot.close()
    source.close()
os.chmod(temporary, 0o600)
os.replace(temporary, target)
for previous in sorted(directory.glob('app-????????-??????.sqlite'), reverse=True)[14:]:
    if previous.is_file() and previous.resolve().parent == directory.resolve():
        previous.unlink()
print('SQLite backup verified; retained up to 14 snapshots')
