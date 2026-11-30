"""Bounded, stdlib-only production observer. Never reads student records.

Nginx upstream timing measures server-side latency, not the user's network.
Raw request retention is short; minute/hour aggregates cover the full window.
"""
import argparse
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time
import urllib.request

UTC = dt.timezone.utc
LOG = Path('/var/log/weekly-learn')
DATA = Path('/var/lib/weekly-learn-monitor')
REQUESTS = LOG / 'requests.jsonl'
STATE = DATA / 'state.json'
STOP = False
ROUTE = re.compile(r'^(api|page)\.[a-z.-]+$|^asset$')


def stamp(epoch=None):
    return dt.datetime.fromtimestamp(epoch or time.time(), UTC).isoformat()


def atomic_json(path, value):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temporary.replace(path)


def latency():
    return {'n': 0, 'sum_ms': 0, 'max_ms': 0, 'slow_1s': 0, 'hist': {}}


def observe(hist, ms):
    # Upper-bound quantiles: 1 ms resolution up to 2 s; 10 ms to 10 s,
    # 100 ms to 60 s, and a bounded overflow bucket above that.
    step = 1 if ms <= 2000 else 10 if ms <= 10000 else 100
    bucket = str(min(60001, math.ceil(ms / step) * step))
    hist['n'] += 1
    hist['sum_ms'] += ms
    hist['max_ms'] = max(hist['max_ms'], ms)
    hist['slow_1s'] += int(ms >= 1000)
    hist['hist'][bucket] = hist['hist'].get(bucket, 0) + 1


def quantile(hist, q):
    target = math.ceil(hist['n'] * q)
    seen = 0
    for bucket, count in sorted(hist['hist'].items(), key=lambda pair: int(pair[0])):
        seen += count
        if target and seen >= target:
            return int(bucket)
    return None


def view_latency(hist):
    return {'count': hist['n'], 'mean_ms': round(hist['sum_ms'] / hist['n'], 2) if hist['n'] else None,
            'p50_ms_upper': quantile(hist, .5), 'p95_ms_upper': quantile(hist, .95),
            'p99_ms_upper': quantile(hist, .99), 'max_ms': round(hist['max_ms'], 2),
            'slow_1s': hist['slow_1s']}


def stats():
    return {'requests': 0, 'probes': 0, 'invalid_log_lines': 0, 'log_gaps': 0, 'statuses': {},
            'bytes': 0, 'api': latency(), 'upstream_api': latency(), 'pages': latency(), 'routes': {}}


def add_request(result, record):
    if record.get('route') == 'probe':
        result['probes'] += 1
        return
    route = record['route']
    method = record['method']
    status = int(record['status'])
    seconds = float(record['seconds'])
    if (not ROUTE.fullmatch(route) or method not in ('GET', 'POST', 'HEAD', 'OPTIONS', 'OTHER')
            or not 100 <= status <= 599 or not math.isfinite(seconds) or not 0 <= seconds <= 86400):
        raise ValueError('invalid normalized record')
    result['requests'] += 1
    result['bytes'] += max(0, int(record['bytes']))
    status_key = str(status)
    result['statuses'][status_key] = result['statuses'].get(status_key, 0) + 1
    key = method + ' ' + route
    by_route = result['routes'].setdefault(key, {'latency': latency(), '5xx': 0, '4xx': 0, '499': 0})
    observe(by_route['latency'], seconds * 1000)
    by_route['5xx'] += int(status >= 500)
    by_route['4xx'] += int(400 <= status < 500)
    by_route['499'] += int(status == 499)
    if route.startswith('api.'):
        observe(result['api'], seconds * 1000)
        upstream = record.get('upstream_seconds', '-')
        if upstream != '-':
            ms = float(upstream) * 1000
            if math.isfinite(ms) and ms >= 0:
                observe(result['upstream_api'], ms)
    elif route.startswith('page.'):
        observe(result['pages'], seconds * 1000)


def merge_latency(target, source):
    for key in ('n', 'sum_ms', 'slow_1s'):
        target[key] += source[key]
    target['max_ms'] = max(target['max_ms'], source['max_ms'])
    for key, count in source['hist'].items():
        target['hist'][key] = target['hist'].get(key, 0) + count


def merge_stats(target, source):
    for key in ('requests', 'probes', 'invalid_log_lines', 'log_gaps', 'bytes'):
        target[key] += source[key]
    for key, count in source['statuses'].items():
        target['statuses'][key] = target['statuses'].get(key, 0) + count
    for key in ('api', 'upstream_api', 'pages'):
        merge_latency(target[key], source[key])
    for key, source_route in source['routes'].items():
        target_route = target['routes'].setdefault(key, {'latency': latency(), '5xx': 0, '4xx': 0, '499': 0})
        merge_latency(target_route['latency'], source_route['latency'])
        for status in ('5xx', '4xx', '499'):
            target_route[status] += source_route[status]


def read_requests(cursor, path=REQUESTS):
    result = stats()
    candidates = [p for p in (Path(str(path) + '.1'), path) if p.exists()]
    offsets = dict(cursor.get('offsets', {}))
    if cursor.get('inode'):
        offsets.setdefault(str(cursor['inode']), cursor.get('offset', 0))
    active_inode = str(path.stat().st_ino) if path.exists() else None
    retired = Path(str(path) + '.1')
    # ext4 may immediately reuse the compressed/deleted retired inode for the
    # new active file. A rename rotation carries only the previous active
    # cursor forward; the older retired generation is no longer live.
    if (retired.exists() and str(retired.stat().st_ino) == str(cursor.get('inode'))
            and active_inode != str(cursor.get('inode'))):
        offsets = {str(cursor['inode']): cursor.get('offset', 0)}
    present = {str(p.stat().st_ino) for p in candidates}
    if cursor.get('inode') and str(cursor['inode']) not in present:
        result['log_gaps'] += 1
    if not offsets and path.exists():
        candidates = [path]
    elif offsets:
        # Keep a cursor for the retired file as well: workers can flush late
        # records to it while an Nginx reopen is still in progress.
        candidates = [p for p in candidates if p == path or str(p.stat().st_ino) in offsets]
    consumed = 0
    for source in candidates:
        with source.open('rb') as handle:
            inode = os.fstat(handle.fileno()).st_ino
            offset = offsets.get(str(inode), 0)
            if offset > os.fstat(handle.fileno()).st_size:
                result['log_gaps'] += 1
                offset = 0
            handle.seek(offset)
            while consumed < 64 * 1024 * 1024:
                before = handle.tell()
                line = handle.readline()
                if not line or not line.endswith(b'\n'):
                    handle.seek(before)
                    break
                consumed += len(line)
                try:
                    add_request(result, json.loads(line))
                except (ValueError, KeyError, TypeError):
                    result['invalid_log_lines'] += 1
            offsets[str(inode)] = handle.tell()
            cursor = {'inode': inode, 'offset': handle.tell()}
        if consumed >= 64 * 1024 * 1024:
            break
    cursor['offsets'] = {key: value for key, value in offsets.items() if key in present}
    return result, cursor


def proc_values(path):
    result = {}
    for line in Path(path).read_text().splitlines():
        parts = line.replace(':', '').split()
        if len(parts) >= 2 and parts[1].isdigit():
            result[parts[0]] = int(parts[1])
    return result


def service_int(service, key):
    value = service.get(key, '')
    return int(value) if value.isdigit() else 0


def collect_metrics(previous, host):
    now = time.time()
    cpu = [int(x) for x in Path('/proc/stat').read_text().splitlines()[0].split()[1:9]]
    mem = proc_values('/proc/meminfo')
    vm = proc_values('/proc/vmstat')
    proc = subprocess.run(['systemctl', 'show', 'weekly-learn', '-p', 'ActiveState', '-p', 'MainPID',
                           '-p', 'NRestarts', '-p', 'MemoryCurrent', '-p', 'MemoryPeak',
                           '-p', 'CPUUsageNSec', '-p', 'ControlGroup'],
                          capture_output=True, text=True, timeout=5, check=True)
    service = dict(line.split('=', 1) for line in proc.stdout.splitlines() if '=' in line)
    usage = shutil.disk_usage('/var/lib/weekly-learn')
    raw = {'ts': now, 'cpu_total': sum(cpu), 'cpu_idle': cpu[3] + cpu[4],
           'pswpin': vm.get('pswpin', 0), 'pswpout': vm.get('pswpout', 0),
           'app_cpu_ns': service_int(service, 'CPUUsageNSec'), 'pid': service_int(service, 'MainPID')}
    elapsed = now - previous.get('ts', now)
    stable_interval = elapsed >= 15
    cpu_delta = raw['cpu_total'] - previous.get('cpu_total', raw['cpu_total'])
    idle_delta = raw['cpu_idle'] - previous.get('cpu_idle', raw['cpu_idle'])
    metrics = {'sample_interval_s': round(elapsed, 2) if elapsed > 0 else None,
               'cpu_pct': round(100 * (1 - idle_delta / cpu_delta), 2) if cpu_delta > 0 and stable_interval else None,
               'load': os.getloadavg(), 'mem_available_bytes': mem['MemAvailable'] * 1024,
               'mem_total_bytes': mem['MemTotal'] * 1024,
               'swap_used_bytes': (mem.get('SwapTotal', 0) - mem.get('SwapFree', 0)) * 1024,
               'disk_free_bytes': usage.free, 'disk_used_pct': round(usage.used / usage.total * 100, 2),
               'app_active': service.get('ActiveState'), 'app_pid': raw['pid'],
               'app_restarts': service_int(service, 'NRestarts'),
               'app_memory_bytes': service_int(service, 'MemoryCurrent'),
               'app_peak_bytes': service_int(service, 'MemoryPeak'),
               'app_cpu_pct': None, 'swap_in_bytes_per_s': None, 'swap_out_bytes_per_s': None}
    if stable_interval:
        for counter, key in [('pswpin', 'swap_in_bytes_per_s'), ('pswpout', 'swap_out_bytes_per_s')]:
            delta = raw[counter] - previous.get(counter, raw[counter])
            metrics[key] = round(max(0, delta) * os.sysconf('SC_PAGE_SIZE') / elapsed, 2)
        if raw['pid'] and raw['pid'] == previous.get('pid'):
            metrics['app_cpu_pct'] = round(max(0, raw['app_cpu_ns'] - previous['app_cpu_ns']) / 1e9 / elapsed * 100, 2)
    for suffix, key in [('', 'db_bytes'), ('-wal', 'wal_bytes')]:
        path = Path('/var/lib/weekly-learn/app.sqlite' + suffix)
        metrics[key] = path.stat().st_size if path.exists() else 0
    cg = Path('/sys/fs/cgroup' + service.get('ControlGroup', '/system.slice/weekly-learn.service'))
    if service.get('ControlGroup') and (cg / 'memory.events').exists():
        metrics['app_memory_events'] = proc_values(cg / 'memory.events')
    for kind in ('cpu', 'memory', 'io'):
        metrics['psi_' + kind] = Path('/proc/pressure/' + kind).read_text().strip()
    started = time.perf_counter()
    try:
        # Local Nginx -> Node -> SQLite; separately labelled probe, never API traffic.
        request = urllib.request.Request('http://127.0.0.1/__weekly_health',
                                         headers={'Host': host, 'User-Agent': 'weekly-learn-monitor/1'})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=3) as response:
            metrics['health_ok'] = response.status == 200 and json.loads(response.read(2048)).get('ok') is True
    except Exception as error:
        metrics['health_ok'] = False
        metrics['health_error'] = type(error).__name__
    metrics['health_ms'] = round((time.perf_counter() - started) * 1000, 2)
    return metrics, raw


def update_resources(summary, metrics):
    resources = summary.setdefault('resources', {'samples': 0, 'health_failures': 0, 'cpu_pct_peak': 0,
                                                'app_memory_peak_bytes': 0, 'mem_available_min_bytes': None,
                                                'disk_free_min_bytes': None, 'app_pid_changes': 0})
    resources['samples'] += 1
    resources['health_failures'] += int(not metrics['health_ok'])
    resources['cpu_pct_peak'] = max(resources['cpu_pct_peak'], metrics['cpu_pct'] or 0)
    resources['app_memory_peak_bytes'] = max(resources['app_memory_peak_bytes'], metrics['app_memory_bytes'])
    for source, key in [('mem_available_bytes', 'mem_available_min_bytes'), ('disk_free_bytes', 'disk_free_min_bytes')]:
        resources[key] = min(resources[key], metrics[source]) if resources[key] is not None else metrics[source]
    if summary.get('last_metrics', {}).get('app_pid') not in (None, metrics['app_pid']):
        resources['app_pid_changes'] += 1
    summary['last_metrics'] = metrics


def warnings_for(metrics, requests):
    warnings = []
    if not metrics['health_ok'] or metrics['app_active'] != 'active':
        warnings.append('health_failed')
    if metrics['cpu_pct'] is not None and metrics['cpu_pct'] >= 85:
        warnings.append('cpu_above_85pct')
    if metrics['mem_available_bytes'] < 100 * 1024 * 1024:
        warnings.append('available_memory_below_100MiB')
    if metrics['app_memory_bytes'] >= 200 * 1024 * 1024:
        warnings.append('app_memory_above_200MiB')
    if metrics['disk_free_bytes'] < 1024 ** 3:
        warnings.append('disk_free_below_1GiB')
    if (metrics['swap_in_bytes_per_s'] or 0) + (metrics['swap_out_bytes_per_s'] or 0) >= 1024 ** 2:
        warnings.append('swap_io_above_1MiBps')
    if any(int(code) >= 500 and count for code, count in requests['statuses'].items()):
        warnings.append('http_5xx')
    if requests['api']['n'] >= 5 and (quantile(requests['api'], .95) or 0) >= 1000:
        warnings.append('api_p95_above_1s')
    if requests['log_gaps'] or requests['invalid_log_lines']:
        warnings.append('log_collection_gap_or_invalid_record')
    return warnings


def view_stats(source):
    result = {key: source[key] for key in ('requests', 'probes', 'invalid_log_lines', 'log_gaps', 'statuses', 'bytes')}
    for key in ('api', 'upstream_api', 'pages'):
        result[key] = view_latency(source[key])
    result['routes'] = {key: {**view_latency(value['latency']), **{x: value[x] for x in ('5xx', '4xx', '499')}}
                        for key, value in source['routes'].items()}
    return result


def write_report(state):
    report = {'started_at': state['started_at'], 'until': state['until'], 'updated_at': state['updated_at'],
              'finished': state.get('finished', False), 'requests': view_stats(state['total']),
              'resources': state.get('resources'), 'latest': state.get('last_metrics'),
              'warning_counts': state.get('warning_counts', {}),
              'verified_log_gap_events': state.get('verified_log_gap_events', 0),
              'collection_notes': state.get('collection_notes', []),
              'peak_observed_requests_per_minute': state.get('peak_rpm', 0),
              'hourly': {key: view_stats(value) for key, value in state.get('hourly', {}).items()}}
    atomic_json(DATA / 'report.json', report)
    api = report['requests']['api']
    resource = report['resources'] or {}
    text = ['# 每周自检：周末性能观测', '', f"开始：{report['started_at']}", f"结束计划：{report['until']}",
            f"更新：{report['updated_at']}；已结束：{report['finished']}", '',
            f"业务请求（不含健康探针）：{report['requests']['requests']}；API：{api['count']}",
            f"API p50 / p95 / p99：{api['p50_ms_upper']} / {api['p95_ms_upper']} / {api['p99_ms_upper']} ms（直方图上界）",
            f"API 最慢：{api['max_ms']} ms；≥1 秒：{api['slow_1s']}",
            f"状态码：{json.dumps(report['requests']['statuses'], ensure_ascii=False)}",
            f"采样：{resource.get('samples', 0)}；健康探针失败：{resource.get('health_failures', 0)}",
            f"CPU 采样峰值：{resource.get('cpu_pct_peak')}%；应用内存峰值：{resource.get('app_memory_peak_bytes')} bytes",
            f"机器可用内存最低：{resource.get('mem_available_min_bytes')} bytes",
            f"采样窗口请求数峰值：{report['peak_observed_requests_per_minute']}",
            f"告警累计：{json.dumps(report['warning_counts'], ensure_ascii=False)}",
            f"已对照完整原始日志核验的采集事件：{report['verified_log_gap_events']}",
            *report['collection_notes'], '',
            '分钟明细在 samples-UTC日期.jsonl；按小时及路由明细在 report.json。',
            '百分位聚合自原始直方图，不对各分钟 p95 求平均；大于 60 秒进入溢出桶，max 保留真实值。',
            '耗时来自服务器 Nginx，不代表中国大陆手机端到端延迟；资源为每分钟采样，不能捕获全部瞬时峰值。',
            '小样本、监控验收流量及互联网扫描不能证明容量上限，也不计为学生人数。', '']
    (DATA / 'report.md.tmp').write_text('\n'.join(text), encoding='utf-8')
    (DATA / 'report.md.tmp').replace(DATA / 'report.md')


def sample(state, host, rotate=True):
    now = time.time()
    requests, cursor = read_requests(state.get('cursor', {}))
    metrics, raw = collect_metrics(state.get('previous', {}), host)
    warnings = warnings_for(metrics, requests)
    hour = dt.datetime.fromtimestamp(now, UTC).strftime('%Y-%m-%dT%H:00Z')
    merge_stats(state['total'], requests)
    merge_stats(state.setdefault('hourly', {}).setdefault(hour, stats()), requests)
    update_resources(state, metrics)
    state.update({'cursor': cursor, 'previous': raw, 'updated_at': stamp(now),
                  'peak_rpm': max(state.get('peak_rpm', 0), requests['requests'])})
    for warning in warnings:
        state.setdefault('warning_counts', {})[warning] = state.get('warning_counts', {}).get(warning, 0) + 1
    record = {'ts': stamp(now), 'metrics': metrics, 'requests': requests, 'warnings': warnings}
    path = LOG / ('samples-' + dt.datetime.fromtimestamp(now, UTC).strftime('%Y-%m-%d') + '.jsonl')
    with path.open('a', encoding='utf-8') as handle:
        handle.write(json.dumps(record, separators=(',', ':')) + '\n')
    atomic_json(STATE, state)
    write_report(state)
    if rotate:
        rotated = subprocess.run(['/usr/sbin/logrotate', '--state', str(DATA / 'logrotate.status'),
                                  '/etc/weekly-learn-monitor.logrotate'],
                                 capture_output=True, timeout=15)
        if rotated.returncode:
            print(json.dumps({'ts': stamp(), 'monitor_error': 'logrotate_failed'}), flush=True)
    print(json.dumps({'ts': stamp(), 'requests': requests['requests'], 'health_ok': metrics['health_ok'],
                      'warnings': warnings}), flush=True)


def run(args):
    global STOP
    until = dt.datetime.fromisoformat(args.until.replace('Z', '+00:00'))
    if until.tzinfo is None:
        raise ValueError('until requires explicit timezone')
    end = until.timestamp()
    LOG.mkdir(parents=True, exist_ok=True, mode=0o750)
    DATA.mkdir(parents=True, exist_ok=True, mode=0o750)
    state = json.loads(STATE.read_text()) if STATE.exists() else {
        'started_at': stamp(), 'until': until.isoformat(), 'updated_at': stamp(), 'total': stats()}
    if state['until'] != until.isoformat():
        raise ValueError('new observation window needs a new state directory')
    def stop(_signum, _frame):
        global STOP
        STOP = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    while not STOP:
        started = time.monotonic()
        sample(state, args.host)
        if time.time() >= end + 6:  # Collect Nginx's final 5-second buffer.
            state['finished'] = True
            atomic_json(STATE, state)
            write_report(state)
            break
        delay = min(60 - (time.monotonic() - started), max(1, end + 6 - time.time()))
        while delay > 0 and not STOP:
            time.sleep(min(1, delay))
            delay -= 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['run'])
    parser.add_argument('--until', required=True)
    parser.add_argument('--host', required=True)
    run(parser.parse_args())
