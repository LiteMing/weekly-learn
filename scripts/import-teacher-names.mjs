import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [path, rosterFile] = process.argv.slice(2);
if (!path || !rosterFile)
  throw new Error(
    "Usage: node scripts/import-teacher-names.mjs <db> <local-roster.json>",
  );
const input = JSON.parse(
  readFileSync(rosterFile, "utf8").replace(/^\uFEFF/, ""),
);
const records = Array.isArray(input) ? input : input.records;
if (!Array.isArray(records))
  throw new Error("Invalid roster: records array required");

const db = new DatabaseSync(path);
try {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
  const student = db.prepare(
    "SELECT class_id FROM students WHERE id=? AND is_demo=0",
  );
  const save = db.prepare(
    "INSERT INTO teacher_student_names VALUES(?,?) ON CONFLICT(student_id) DO UPDATE SET name=excluded.name",
  );
  const seen = new Set();
  for (const record of records) {
    const id = String(record.id);
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const found = student.get(id);
    if (
      !/^\d{2,6}$/.test(id) ||
      !name ||
      name.length > 80 ||
      seen.has(id) ||
      !found ||
      String(record.class_id ?? "") !== (found.class_id ?? "")
    )
      throw new Error(
        "Roster row does not match a unique formal student and class at row " +
          (seen.size + 1),
      );
    seen.add(id);
    save.run(id, name);
  }
  db.exec("COMMIT");
  console.log("Teacher names imported:", seen.size);
} finally {
  db.close();
}
