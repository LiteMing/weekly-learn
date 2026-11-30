import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('class_progress', ROOT / 'scripts/class-progress-report.py')
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class ClassProgressTests(unittest.TestCase):
    def fixture(self):
        rows = []
        for sid, done, answered in [('990701', 10, 10), ('990702', 0, 1), ('990801', 0, 0)]:
            rows.append(dict(id=sid, done=done, stage1_done=min(done, 6), stage2_done=max(0, done-6), first_answers=answered,
                             first_correct=done, memory_reviewed=0, memory_known=0, ladder_answers=0, ladder_correct=0,
                             best_streak=0, last_activity=1 if answered else None, pin='DONT_EXPORT', pin_hash='DONT_EXPORT_HASH'))
        snapshot = dict(as_of='2026-11-15T08:05:48+00:00',
                        week=dict(id='week1', title='Unit 3', label='本周', total=10, stage1_total=6, stage2_total=4, memory_total=10), students=rows)
        roster = {'records': [dict(id=r['id'], name='姓名'+str(i), number=i+1, class_id='sample-b' if i == 2 else 'sample-a', pin='PRIVATE_PIN') for i, r in enumerate(rows)]}
        return snapshot, roster

    def test_exact_membership_and_wrong_first_answer_still_in_progress(self):
        snapshot, roster = self.fixture()
        original = copy.deepcopy((snapshot, roster))
        report = module.build(snapshot, roster)
        self.assertEqual([r['status'] for r in report['students']], ['已完成', '进行中', '未开始'])
        self.assertEqual(report['classes'][0]['completed'], 1)
        self.assertEqual(report['classes'][0]['in_progress'], 1)
        self.assertEqual((snapshot, roster), original)
        text = json.dumps(report)
        for value in ('DONT_EXPORT', 'PRIVATE_PIN', 'pin_hash', '"pin"'):
            self.assertNotIn(value, text)

    def test_rejects_missing_extra_and_duplicate_accounts(self):
        snapshot, roster = self.fixture()
        for students in [snapshot['students'][:-1], [*snapshot['students'], snapshot['students'][0]],
                         [*snapshot['students'][:-1], {**snapshot['students'][-1], 'id':'999999'}]]:
            with self.assertRaises(ValueError):
                module.build({**snapshot, 'students': students}, roster)
        with self.assertRaises(ValueError):
            module.build(snapshot, {'records': [*roster['records'], roster['records'][0]]})

    def test_xlsx_csv_markdown_and_json_are_complete_and_credential_free(self):
        from openpyxl import load_workbook
        report = module.build(*self.fixture())
        with tempfile.TemporaryDirectory() as directory:
            target = module.export(report, Path(directory))
            book = load_workbook(target, read_only=True, data_only=True)
            self.assertEqual(book.sheetnames, ['两班汇总', 'sample-a班', 'sample-b班'])
            self.assertEqual(book['sample-a班'].max_row, 3)
            self.assertEqual(book['sample-b班'].max_row, 2)
            self.assertEqual(book['sample-a班']['D3'].value, '进行中')
            content = json.dumps([list(row) for sheet in book for row in sheet.values])
            book.close()
            content += '\n'.join(path.read_text(encoding='utf-8-sig') for path in Path(directory).iterdir() if path.suffix != '.xlsx')
            for value in ('DONT_EXPORT', 'PRIVATE_PIN', 'pin_hash', '"pin"'):
                self.assertNotIn(value, content)


if __name__ == '__main__':
    unittest.main()
