CREATE TABLE classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  external_source TEXT,
  external_id TEXT,
  CHECK ((external_source IS NULL) = (external_id IS NULL)),
  UNIQUE(external_source, external_id)
);
ALTER TABLE students ADD COLUMN class_id TEXT REFERENCES classes(id);
CREATE INDEX students_class ON students(class_id, is_demo);
CREATE TABLE student_external_refs (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  PRIMARY KEY(student_id, source),
  UNIQUE(source, external_id)
);
