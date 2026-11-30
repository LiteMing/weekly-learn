"""Focused checks for production log aggregation; no production requests."""
import copy
import argparse
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import monitor


def record(ms=10, route='api.week', status=200):
    return {'ts': 1794556800, 'route': route, 'method': 'GET', 'status': status,
            'bytes': 100, 'seconds': ms / 1000, 'upstream_seconds': str(ms / 1000)}


class MonitorTests(unittest.TestCase):
    def test_quantiles_are_merged_not_averaged(self):
        total, second = monitor.stats(), monitor.stats()
        for _ in range(99):
            monitor.add_request(total, record(10))
        monitor.add_request(second, record(1000, status=500))
        monitor.merge_stats(total, second)
        summary = monitor.view_stats(total)
        self.assertEqual(summary['api']['p95_ms_upper'], 10)
        self.assertEqual(summary['api']['p99_ms_upper'], 10)
        self.assertEqual(summary['api']['max_ms'], 1000)
        self.assertEqual(summary['api']['slow_1s'], 1)
        self.assertEqual(summary['routes']['GET api.week']['5xx'], 1)
        self.assertEqual(total['statuses'], {'200': 99, '500': 1})

    def test_probe_and_pages_not_in_api_latency(self):
        total = monitor.stats()
        monitor.add_request(total, record(999, 'probe'))
        monitor.add_request(total, record(500, 'page.home'))
        monitor.add_request(total, record(12))
        self.assertEqual(total['requests'], 2)
        self.assertEqual(total['probes'], 1)
        self.assertEqual(total['api']['n'], 1)
        self.assertEqual(total['pages']['n'], 1)
        self.assertEqual(total['upstream_api']['n'], 1)

    def test_finite_bounded_histogram_and_correct_upper_bound(self):
        hist = monitor.latency()
        for value in (0, .5, 2001, 10001, 65000, 90000):
            monitor.observe(hist, value)
        self.assertEqual(set(hist['hist']), {'0', '1', '2010', '10100', '60001'})
        self.assertEqual(hist['max_ms'], 90000)
        self.assertEqual(monitor.quantile(hist, .5), 2010)

    def test_log_rotation_offset_and_partial_line(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'requests.jsonl'
            first = json.dumps(record(10)).encode() + b'\n'
            second = json.dumps(record(20)).encode() + b'\n'
            path.write_bytes(first + second[:20])
            result, cursor = monitor.read_requests({}, path)
            self.assertEqual(result['requests'], 1)
            with path.open('ab') as stream:
                stream.write(second[20:])
            path.rename(str(path) + '.1')
            path.write_bytes(json.dumps(record(30)).encode() + b'\n')
            result, cursor = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 2)
            self.assertEqual(result['log_gaps'], 0)
            result, _ = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 0)

    def test_lost_inode_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'requests.jsonl'
            path.write_text(json.dumps(record()) + '\n')
            result, _ = monitor.read_requests({'inode': -1, 'offset': 100}, path)
            self.assertEqual(result['log_gaps'], 1)
            self.assertEqual(result['requests'], 1)

    def test_late_worker_writes_to_retired_log_are_not_lost(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'requests.jsonl'
            path.write_text(json.dumps(record(10)) + '\n')
            _, cursor = monitor.read_requests({}, path)
            retired = Path(str(path) + '.1')
            path.rename(retired)
            path.write_text(json.dumps(record(20)) + '\n')
            result, cursor = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 1)
            with retired.open('a') as stream:
                stream.write(json.dumps(record(30)) + '\n')
            result, cursor = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 1)
            self.assertEqual(result['log_gaps'], 0)
            self.assertEqual(result['api']['max_ms'], 30)
            result, _ = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 0)

    def test_rotated_file_inode_reuse_is_not_a_truncation_gap(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'requests.jsonl'
            retired = Path(str(path) + '.1')
            retired.write_text(json.dumps(record(10)) + '\n')
            path.write_text(json.dumps(record(20)) + '\n')
            old_inode = retired.stat().st_ino
            new_inode = path.stat().st_ino
            cursor = {'inode': old_inode, 'offset': retired.stat().st_size,
                      'offsets': {str(old_inode): retired.stat().st_size, str(new_inode): 99999}}
            result, _ = monitor.read_requests(cursor, path)
            self.assertEqual(result['requests'], 1)
            self.assertEqual(result['log_gaps'], 0)
            self.assertEqual(result['api']['max_ms'], 20)

    def test_user_text_never_becomes_a_report_route(self):
        with self.assertRaises(ValueError):
            monitor.add_request(monitor.stats(), record(route='/api/week?student=secret'))
        with self.assertRaises(ValueError):
            monitor.add_request(monitor.stats(), record(ms=float('nan')))

    def test_alerts_include_5xx_and_health_failure(self):
        metrics = {'health_ok': False, 'app_active': 'failed', 'cpu_pct': 2,
                   'mem_available_bytes': 400 * 1024 ** 2, 'app_memory_bytes': 0,
                   'disk_free_bytes': 4 * 1024 ** 3, 'swap_in_bytes_per_s': 0, 'swap_out_bytes_per_s': 0}
        requests = monitor.stats()
        monitor.add_request(requests, record(status=503))
        self.assertEqual(monitor.warnings_for(metrics, requests), ['health_failed', 'http_5xx'])

    def test_down_service_counter_values(self):
        self.assertEqual(monitor.service_int({'MemoryCurrent': '[not set]'}, 'MemoryCurrent'), 0)
        self.assertEqual(monitor.service_int({}, 'MemoryCurrent'), 0)
        self.assertEqual(monitor.service_int({'MemoryCurrent': '123'}, 'MemoryCurrent'), 123)

    def test_report_uses_merged_totals_and_does_not_write_raw_request(self):
        total = monitor.stats()
        monitor.add_request(total, record())
        state = {'started_at': '2026-11-13T00:00:00Z', 'until': '2026-11-16T00:00:00Z',
                 'updated_at': '2026-11-13T00:01:00Z', 'total': total}
        with tempfile.TemporaryDirectory() as directory, patch.object(monitor, 'DATA', Path(directory)):
            monitor.write_report(copy.deepcopy(state))
            report = json.loads((Path(directory) / 'report.json').read_text())
            self.assertEqual(report['requests']['api']['count'], 1)
            self.assertNotIn('upstream_seconds', json.dumps(report))
            self.assertTrue((Path(directory) / 'report.md').exists())

    def test_after_cutoff_drains_once_and_finishes(self):
        end = dt.datetime(2026, 11, 16, tzinfo=dt.timezone.utc)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with (patch.object(monitor, 'DATA', root), patch.object(monitor, 'LOG', root),
                  patch.object(monitor, 'STATE', root / 'state.json'),
                  patch.object(monitor.time, 'time', return_value=end.timestamp() + 7),
                  patch.object(monitor.signal, 'signal'), patch.object(monitor, 'STOP', False),
                  patch.object(monitor, 'sample') as sample):
                monitor.run(argparse.Namespace(until=end.isoformat(), host='127.0.0.1'))
                self.assertEqual(sample.call_count, 1)
                self.assertTrue(json.loads((root / 'report.json').read_text())['finished'])


if __name__ == '__main__':
    unittest.main()
