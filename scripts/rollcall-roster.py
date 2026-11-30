"""Convert a local Roll-call StudentBundle into existing-account class mappings.

This command does not connect to either application or create accounts. Names
remain local; the import payload contains only IDs and class relationships.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import datetime as dt
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unicodedata


IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")


class MappingError(Exception):
    def __init__(self, issues: list[dict], counts: dict | None = None):
        super().__init__("mapping_failed")
        self.issues = issues
        self.counts = counts or {}


def normalized_name(value: str) -> str:
    return "".join(unicodedata.normalize("NFKC", value).split()).casefold()


def identifier(value: object, prefix: str = "") -> bool:
    return (isinstance(value, str) and bool(IDENTIFIER.fullmatch(value))
            and (not prefix or value.startswith(prefix)))


def issue(code: str, row: int | None = None, name: object = "", **counts: int) -> dict:
    result: dict = {"type": code, **counts}
    if row is not None:
        result["bundle_row"] = row
    if isinstance(name, str) and name.strip():
        result["name"] = " ".join(name.split())[:120].encode("utf-8", errors="replace").decode("utf-8")
    return result


def build_payload(bundle: object, roster: object, class_id: str) -> tuple[dict, dict]:
    """Validate the whole mapping before returning an allowlisted payload."""
    if not identifier(class_id):
        raise MappingError([issue("invalid_class_id")])
    if (not isinstance(bundle, dict) or not identifier(bundle.get("class_id"), "cls_")
            or not isinstance(bundle.get("students"), list)):
        raise MappingError([issue("invalid_bundle")])
    if (not isinstance(roster, dict) or roster.get("schema_version") != 1
            or not isinstance(roster.get("records"), list)):
        raise MappingError([issue("invalid_printed_roster")])
    if not bundle["students"]:
        raise MappingError([issue("empty_bundle")])

    all_ids: dict[str, dict] = {}
    selected: dict[str, dict] = {}
    names: dict[str, list[dict]] = defaultdict(list)
    issues = []
    for record in roster["records"]:
        if (not isinstance(record, dict) or not identifier(record.get("id"))
                or not identifier(record.get("class_id"))
                or not isinstance(record.get("name"), str)
                or not normalized_name(record["name"])):
            issues.append(issue("invalid_printed_student"))
            continue
        if record["id"] in all_ids:
            issues.append(issue("duplicate_platform_account"))
            continue
        all_ids[record["id"]] = record
        if record["class_id"] == class_id:
            selected[record["id"]] = record
            names[normalized_name(record["name"])].append(record)
    if not selected:
        issues.append(issue("class_not_in_printed_roster"))
    if issues:
        raise MappingError(issues)

    seen_external: set[str] = set()
    seen_numbers: set[str] = set()
    mapped_accounts: set[str] = set()
    mappings = []
    counts = {"source_class_students": len(selected), "bundle_students": len(bundle["students"]),
              "matched_by_account": 0, "matched_by_name": 0}
    for number, student in enumerate(bundle["students"], 1):
        if not isinstance(student, dict):
            issues.append(issue("invalid_bundle_student", number))
            continue
        name = student.get("name", "")
        external_id = student.get("student_id")
        student_no = student.get("student_no", "")
        if (not identifier(external_id, "stu_") or not isinstance(student_no, str)
                or not isinstance(name, str) or len(name) > 120 or len(student_no) > 120):
            issues.append(issue("invalid_bundle_student", number, name))
            continue
        if external_id in seen_external:
            issues.append(issue("duplicate_external_id", number, name))
            continue
        seen_external.add(external_id)
        if student_no and student_no in seen_numbers:
            issues.append(issue("duplicate_student_no", number, name))
            continue
        if student_no:
            seen_numbers.add(student_no)

        # Explicit class selection is authoritative; never infer membership
        # from a name, account prefix, or Roll-call's display label.
        if student_no in all_ids and student_no not in selected:
            issues.append(issue("cross_class_account", number, name))
            continue
        target = selected.get(student_no)
        matched_by = "matched_by_account"
        if target is None:
            candidates = names.get(normalized_name(name), [])
            if len(candidates) != 1:
                issues.append(issue("ambiguous_name" if candidates else "unmatched_student",
                                    number, name, candidate_count=len(candidates)))
                continue
            target = candidates[0]
            matched_by = "matched_by_name"
        if target["id"] in mapped_accounts:
            issues.append(issue("duplicate_platform_mapping", number, name))
            continue
        mapped_accounts.add(target["id"])
        counts[matched_by] += 1
        mappings.append({"id": target["id"], "class_id": class_id,
                         "external_source": "rollcall", "external_id": external_id})
    if issues:
        raise MappingError(issues, counts)
    return {"schema_version": 1,
            "classes": [{"id": class_id, "name": class_id + "班",
                         "external_source": "rollcall", "external_id": bundle["class_id"]}],
            "students": sorted(mappings, key=lambda item: item["id"])}, counts


def atomic_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                         prefix="." + path.name + ".", suffix=".tmp", delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def same_path(left: Path, right: Path) -> bool:
    return left.resolve() == right.resolve() or (
        left.exists() and right.exists() and os.path.samefile(left, right))


class SafeParser(argparse.ArgumentParser):
    def error(self, _message: str) -> None:
        raise MappingError([issue("invalid_arguments")])


def main(argv: list[str] | None = None) -> int:
    parser = SafeParser(description=__doc__)
    parser.add_argument("--bundle", required=True, type=Path)
    parser.add_argument("--class-id", required=True)
    parser.add_argument("--roster", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    review = None
    counts: dict = {}
    try:
        args = parser.parse_args(argv)
        review = args.output.with_name(args.output.stem + ".review.local.json")
        try:
            overlapping = any(same_path(target, source) for target in (args.output, review)
                              for source in (args.roster, args.bundle))
        except (OSError, RuntimeError):
            review = None
            raise MappingError([issue("path_check_failed")]) from None
        if overlapping:
            review = None
            raise MappingError([issue("output_overlaps_input")])
        try:
            bundle = json.loads(args.bundle.read_text(encoding="utf-8-sig"))
            roster = json.loads(args.roster.read_text(encoding="utf-8-sig"))
        except (ValueError, UnicodeError):
            raise MappingError([issue("invalid_json")]) from None
        except OSError:
            raise MappingError([issue("input_read_failed")]) from None
        payload, counts = build_payload(bundle, roster, args.class_id)
        try:
            atomic_json(args.output, payload)
        except OSError:
            raise MappingError([issue("output_write_failed")], counts) from None
        print(json.dumps({"ok": True, "classes": 1, "students": len(payload["students"]), **counts}))
        return 0
    except MappingError as error:
        codes = Counter(item["type"] for item in error.issues)
        review_written = False
        if review is not None:
            try:
                atomic_json(review, {"kind": "rollcall_roster_local_review", "not_for_import": True,
                                     "created_at": dt.datetime.now(dt.timezone.utc).isoformat(),
                                     "counts": error.counts, "issues": error.issues})
                review_written = True
            except OSError:
                codes["review_write_failed"] += 1
        print(json.dumps({"ok": False, "error_types": dict(codes),
                          "error_count": sum(codes.values()), "review_written": review_written,
                          **error.counts}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
