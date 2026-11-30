"""Offline identity mapping: no servers, real names or production credentials."""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("rollcall_roster", ROOT / "scripts" / "rollcall-roster.py")
adapter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(adapter)


def printed_roster():
    return {"schema_version": 1, "records": [
        {"id": "990701", "class_id": "sample-a", "name": "学生甲", "pin": "839201", "pin_hash": "HASH_SENTINEL"},
        {"id": "990702", "class_id": "sample-a", "name": "学生乙", "pin": "753198"},
        {"id": "990801", "class_id": "sample-b", "name": "学生丙", "pin": "615738"},
    ]}


def bundle():
    return {"class_id": "cls_local_123", "class_name": "显示名不用于猜班级", "students": [
        {"student_id": "stu_first", "student_no": "990701", "name": "学生甲", "aliases": ["ignored"]},
        {"student_id": "stu_second", "student_no": "school_002", "name": " 学 生 乙 ", "aliases": []},
    ]}


class RollcallRosterTests(unittest.TestCase):
    def test_maps_exact_account_then_normalized_name_without_credentials(self):
        source = printed_roster()
        frozen = copy.deepcopy(source)
        payload, counts = adapter.build_payload(bundle(), source, "sample-a")
        self.assertEqual(source, frozen)
        self.assertEqual(counts["matched_by_account"], 1)
        self.assertEqual(counts["matched_by_name"], 1)
        self.assertEqual(payload["classes"], [{"id": "sample-a", "name": "sample-a班",
                                             "external_source": "rollcall", "external_id": "cls_local_123"}])
        self.assertEqual([row["id"] for row in payload["students"]], ["990701", "990702"])
        text = json.dumps(payload, ensure_ascii=False)
        for private in ("学生甲", "学生乙", "学生丙", "839201", "753198", "615738", "HASH_SENTINEL", "aliases", "pin"):
            self.assertNotIn(private, text)

    def assert_mapping_error(self, incoming, source, code, class_id="sample-a"):
        with self.assertRaises(adapter.MappingError) as caught:
            adapter.build_payload(incoming, source, class_id)
        self.assertIn(code, {item["type"] for item in caught.exception.issues})

    def test_same_name_in_class_is_ambiguous_without_exact_account(self):
        source = printed_roster()
        source["records"][0]["name"] = "学生乙"
        incoming = bundle()
        incoming["students"] = [incoming["students"][1]]
        self.assert_mapping_error(incoming, source, "ambiguous_name")

    def test_exact_account_disambiguates_two_same_names(self):
        source = printed_roster()
        source["records"][1]["name"] = "学生甲"
        incoming = bundle()
        incoming["students"] = [incoming["students"][0]]
        payload, counts = adapter.build_payload(incoming, source, "sample-a")
        self.assertEqual(payload["students"][0]["id"], "990701")
        self.assertEqual(counts["matched_by_account"], 1)

    def test_unknown_student_does_not_use_fuzzy_name_or_alias(self):
        incoming = bundle()
        incoming["students"][1]["name"] = "学生丁"
        incoming["students"][1]["aliases"] = ["学生乙"]
        self.assert_mapping_error(incoming, printed_roster(), "unmatched_student")

    def test_cannot_match_another_class_account_or_name(self):
        incoming = bundle()
        incoming["students"] = [{"student_id": "stu_wrongclass", "student_no": "990801", "name": "学生乙"}]
        self.assert_mapping_error(incoming, printed_roster(), "cross_class_account")
        incoming["students"][0]["student_no"] = "unknown"
        incoming["students"][0]["name"] = "学生丙"
        self.assert_mapping_error(incoming, printed_roster(), "unmatched_student")

    def test_duplicate_external_id_and_duplicate_mapping_are_rejected(self):
        incoming = bundle()
        incoming["students"][1]["student_id"] = "stu_first"
        self.assert_mapping_error(incoming, printed_roster(), "duplicate_external_id")
        incoming = bundle()
        incoming["students"][1].update({"name": "学生甲", "student_no": "other"})
        self.assert_mapping_error(incoming, printed_roster(), "duplicate_platform_mapping")

    def test_duplicate_source_account_and_duplicate_student_number_are_rejected(self):
        source = printed_roster()
        source["records"].append(copy.deepcopy(source["records"][0]))
        self.assert_mapping_error(bundle(), source, "duplicate_platform_account")
        incoming = bundle()
        incoming["students"][1]["student_no"] = "990701"
        self.assert_mapping_error(incoming, printed_roster(), "duplicate_student_no")

    def run_cli(self, root, incoming, source, existing=None):
        bundle_path, roster_path, output = root / "bundle.json", root / "private.json", root / "class-map.json"
        bundle_path.write_text(json.dumps(incoming, ensure_ascii=False), encoding="utf-8")
        roster_path.write_text(json.dumps(source, ensure_ascii=False), encoding="utf-8")
        if existing is not None:
            output.write_bytes(existing)
        before = {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in (bundle_path, roster_path)}
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            result = adapter.main(["--bundle", str(bundle_path), "--class-id", "sample-a",
                                   "--roster", str(roster_path), "--output", str(output)])
        for path, digest in before.items():
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest)
        return result, output, stdout.getvalue(), stderr.getvalue()

    def test_success_cli_preserves_source_and_only_prints_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            code, output, stdout, stderr = self.run_cli(Path(directory), bundle(), printed_roster())
            self.assertEqual(code, 0)
            self.assertEqual(stderr, "")
            self.assertEqual(json.loads(stdout)["students"], 2)
            for private in ("学生甲", "学生乙", "839201", "HASH_SENTINEL"):
                self.assertNotIn(private, stdout + output.read_text(encoding="utf-8"))

    def test_failure_keeps_existing_output_and_places_names_only_in_local_review(self):
        incoming = bundle()
        incoming["students"][1]["name"] = "待核对姓名"
        previous = b'{"previous":"valid output must survive"}\n'
        with tempfile.TemporaryDirectory() as directory:
            code, output, stdout, stderr = self.run_cli(Path(directory), incoming, printed_roster(), previous)
            self.assertEqual(code, 2)
            self.assertEqual(stdout, "")
            self.assertEqual(output.read_bytes(), previous)
            self.assertNotIn("待核对姓名", stderr)
            review = json.loads(output.with_name("class-map.review.local.json").read_text(encoding="utf-8"))
            self.assertTrue(review["not_for_import"])
            self.assertEqual(review["issues"][0]["name"], "待核对姓名")
            for private in ("839201", "753198", "615738", "HASH_SENTINEL", '"pin"'):
                self.assertNotIn(private, json.dumps(review, ensure_ascii=False) + stderr)

    def test_new_failure_does_not_leave_a_partial_import_payload(self):
        incoming = bundle()
        incoming["students"].append({"student_id": "stu_unknown", "student_no": "", "name": "未知姓名"})
        with tempfile.TemporaryDirectory() as directory:
            code, output, _, _ = self.run_cli(Path(directory), incoming, printed_roster())
            self.assertNotEqual(code, 0)
            self.assertFalse(output.exists())
            self.assertFalse(list(Path(directory).glob("*.tmp")))

    def test_output_cannot_replace_the_source_roster(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            roster_path, bundle_path = root / "private.json", root / "bundle.json"
            roster_path.write_text(json.dumps(printed_roster()), encoding="utf-8")
            bundle_path.write_text(json.dumps(bundle()), encoding="utf-8")
            before = roster_path.read_bytes()
            with contextlib.redirect_stderr(io.StringIO()):
                code = adapter.main(["--bundle", str(bundle_path), "--class-id", "sample-a",
                                     "--roster", str(roster_path), "--output", str(roster_path)])
            self.assertEqual(code, 2)
            self.assertEqual(roster_path.read_bytes(), before)

    def test_invalid_json_does_not_echo_its_private_contents(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, incoming, output = root / "private.json", root / "bundle.json", root / "output.json"
            source.write_text('{"pin":"SECRET_PIN" invalid json', encoding="utf-8")
            incoming.write_text(json.dumps(bundle()), encoding="utf-8")
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = adapter.main(["--bundle", str(incoming), "--class-id", "sample-a",
                                     "--roster", str(source), "--output", str(output)])
            self.assertEqual(code, 2)
            self.assertFalse(output.exists())
            self.assertEqual(json.loads(stderr.getvalue())["error_types"], {"invalid_json": 1})
            self.assertNotIn("SECRET_PIN", stderr.getvalue())

    def test_argument_errors_do_not_echo_values(self):
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            code = adapter.main(["--unexpected-private-name", "SECRET_NAME"])
        self.assertEqual(code, 2)
        self.assertEqual(json.loads(stderr.getvalue())["error_types"], {"invalid_arguments": 1})
        self.assertNotIn("SECRET_NAME", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
