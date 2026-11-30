"""Run as root from an uploaded copy of this directory; no app restart."""
import argparse
import datetime as dt
import grp
import json
import os
from pathlib import Path
import shutil
import subprocess
import time


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=25)
    if result.returncode:
        # No app environment, access log or student information in diagnostics.
        raise RuntimeError(' '.join(args) + ': ' + result.stderr[-1500:])
    return result.stdout.strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--until', required=True)
    parser.add_argument('--host', required=True)
    args = parser.parse_args()
    end = dt.datetime.fromisoformat(args.until.replace('Z', '+00:00'))
    now = dt.datetime.now(dt.timezone.utc)
    if (os.geteuid() != 0 or end.utcoffset() != dt.timedelta(0) or end.hour or end.minute or end.second
            or not now < end <= now + dt.timedelta(days=14) or time.localtime().tm_gmtoff != 0):
        raise ValueError('root, UTC host, and a future midnight UTC cutoff within 14 days required')
    if not args.host or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-' for c in args.host):
        raise ValueError('host must be an IP address or hostname')
    source = Path(__file__).resolve().parent
    site = Path('/etc/nginx/sites-available/youkai-market')
    original_site = site.read_text()
    anchor = 'include /etc/nginx/snippets/weekly-learn-locations.conf;'
    include = 'include /etc/nginx/snippets/weekly-learn-performance-access.conf;'
    if original_site.count(anchor) != 1:
        raise ValueError('expected one existing learning server include')
    existing = Path('/var/lib/weekly-learn-monitor/state.json')
    if existing.exists() and json.loads(existing.read_text())['until'] != end.isoformat():
        raise ValueError('archive previous observation state before a new window')
    files = {
        source / 'nginx-http.conf': Path('/etc/nginx/conf.d/weekly-learn-performance.conf'),
        source / 'nginx-access.conf': Path('/etc/nginx/snippets/weekly-learn-performance-access.conf'),
        source / 'monitor.py': Path('/opt/weekly-learn-monitor/monitor.py'),
        source / 'weekly-learn-monitor.service': Path('/etc/systemd/system/weekly-learn-monitor.service'),
        source / 'logrotate.conf': Path('/etc/weekly-learn-monitor.logrotate'),
    }
    window = Path('/etc/nginx/snippets/weekly-learn-performance-window.map')
    env = Path('/etc/weekly-learn-monitor.env')
    targets = [*files.values(), site, window, env]
    backup = Path('/root/weekly-learn-monitor-backups') / now.strftime('%Y%m%dT%H%M%SZ')
    backup.mkdir(parents=True, mode=0o700)
    manifest = {}
    for index, target in enumerate(targets):
        saved = backup / str(index)
        manifest[str(target)] = str(saved) if target.exists() else None
        if target.exists():
            shutil.copy2(target, saved)
    (backup / 'manifest.json').write_text(json.dumps(manifest, indent=2))
    was_enabled = subprocess.run(['systemctl', 'is-enabled', '--quiet', 'weekly-learn-monitor']).returncode == 0
    try:
        for directory in ('/var/log/weekly-learn', '/var/lib/weekly-learn-monitor'):
            path = Path(directory)
            path.mkdir(parents=True, exist_ok=True, mode=0o750)
            os.chown(path, 0, grp.getgrnam('adm').gr_gid)
            # Workers reopen log files as www-data; parent must be traversable.
            path.chmod(0o755 if directory == '/var/log/weekly-learn' else 0o750)
        for local, remote in files.items():
            remote.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(local, remote)
            remote.chmod(0o644)
        dates = []
        day = now.date()
        while day < end.date():
            dates.append('~^' + day.isoformat() + 'T 1;')
            day += dt.timedelta(days=1)
        window.write_text('# UTC dates, automatically disabled outside this window.\n' + '\n'.join(dates) + '\n')
        env.write_text('MONITOR_UNTIL=' + end.isoformat() + '\nMONITOR_HOST=' + args.host + '\n')
        env.chmod(0o640)
        if include not in original_site:
            site.write_text(original_site.replace(anchor, anchor + '\n    ' + include))
        command('nginx', '-t')
        command('systemd-analyze', 'verify', '/etc/systemd/system/weekly-learn-monitor.service')
        command('systemctl', 'daemon-reload')
        command('systemctl', 'reload', 'nginx')
        command('systemctl', 'enable', '--now', 'weekly-learn-monitor')
        print(json.dumps({'installed': True, 'until': end.isoformat(), 'backup': str(backup),
                          'monitor': command('systemctl', 'is-active', 'weekly-learn-monitor'),
                          'app_pid': command('systemctl', 'show', 'weekly-learn', '-p', 'MainPID', '--value')}))
    except Exception:
        if not was_enabled:
            subprocess.run(['systemctl', 'disable', '--now', 'weekly-learn-monitor'], capture_output=True)
        for target, saved in manifest.items():
            path = Path(target)
            if saved:
                shutil.copy2(saved, path)
            elif path.exists():
                path.unlink()
        subprocess.run(['systemctl', 'daemon-reload'], capture_output=True)
        if subprocess.run(['nginx', '-t'], capture_output=True).returncode == 0:
            subprocess.run(['systemctl', 'reload', 'nginx'], capture_output=True)
        raise


if __name__ == '__main__':
    main()
