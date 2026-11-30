import {
  classImportSchema,
  type ClassImport,
  type ClassList,
  type ClassScope,
} from "../shared/classes";
import type { StudentRow } from "./report";
import { ApiError, type Env } from "./env";

export async function resolveClassScope(
  env: Env,
  url: URL,
): Promise<ClassScope> {
  const id = url.searchParams.get("class_id") || "";
  if (!id) return { id: "", name: "全部班级" };
  if (id === "unassigned") return { id, name: "未分班" };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id))
    throw new ApiError(400, "班级编号格式不正确");
  const row = await env.DB.prepare("SELECT id,name FROM classes WHERE id=?")
    .bind(id)
    .first<ClassScope>();
  if (!row) throw new ApiError(404, "没有找到这个班级");
  return row;
}

export async function classRoster(
  env: Env,
  scope: ClassScope,
): Promise<StudentRow[]> {
  const query =
    "SELECT id,alias,is_demo,class_id FROM students WHERE NOT EXISTS(SELECT 1 FROM whiteboard_panels p WHERE p.student_id=students.id)";
  const statement =
    scope.id === "unassigned"
      ? env.DB.prepare(query + " AND class_id IS NULL ORDER BY id")
      : scope.id
        ? env.DB.prepare(query + " AND class_id=? ORDER BY id").bind(scope.id)
        : env.DB.prepare(query + " ORDER BY id");
  return (await statement.all<StudentRow>()).results;
}

export async function listClasses(
  env: Env,
  cohort: "demo" | "real",
): Promise<ClassList> {
  const demo = cohort === "demo" ? 1 : 0;
  const [groups, unassigned] = await Promise.all([
    env.DB.prepare(
      "SELECT c.id,c.name,COUNT(s.id) AS students FROM classes c LEFT JOIN students s ON s.class_id=c.id AND s.is_demo=? GROUP BY c.id,c.name ORDER BY c.id",
    )
      .bind(demo)
      .all<ClassList["classes"][number]>(),
    env.DB.prepare(
      "SELECT COUNT(*) AS count FROM students WHERE class_id IS NULL AND is_demo=? AND NOT EXISTS(SELECT 1 FROM whiteboard_panels p WHERE p.student_id=students.id)",
    )
      .bind(demo)
      .first<{ count: number }>(),
  ]);
  return { classes: groups.results, unassigned: unassigned?.count || 0 };
}

function chunks<T>(rows: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) =>
    rows.slice(i * size, (i + 1) * size),
  );
}

export async function importClasses(env: Env, input: unknown) {
  const body: ClassImport = classImportSchema.parse(input);
  const ids = new Set(body.classes.map((c) => c.id));
  if (
    ids.size !== body.classes.length ||
    new Set(body.students.map((s) => s.id)).size !== body.students.length
  )
    throw new ApiError(400, "班级或平台学号重复");
  if (body.students.some((s) => !ids.has(s.class_id)))
    throw new ApiError(400, "每个学生的班级都须包含在本次班级列表中");
  const referenceKeys = body.students
    .filter((s) => s.external_source)
    .map((s) => JSON.stringify([s.external_source, s.external_id]));
  if (new Set(referenceKeys).size !== referenceKeys.length)
    throw new ApiError(400, "外部学生标识重复");
  const classReferenceKeys = body.classes
    .filter((c) => c.external_source)
    .map((c) => JSON.stringify([c.external_source, c.external_id]));
  if (new Set(classReferenceKeys).size !== classReferenceKeys.length)
    throw new ApiError(400, "外部班级标识重复");
  const found = new Set<string>();
  for (const group of chunks(body.students, 50)) {
    const result = await env.DB.prepare(
      `SELECT id FROM students WHERE id IN (${group.map(() => "?").join(",")})`,
    )
      .bind(...group.map((s) => s.id))
      .all<{ id: string }>();
    result.results.forEach((s) => found.add(s.id));
  }
  if (found.size !== body.students.length)
    throw new ApiError(400, "名册中有尚未创建的平台账号，请先核对账号");
  const [classRefs, studentRefs] = await Promise.all([
    env.DB.prepare(
      "SELECT id,external_source,external_id FROM classes WHERE external_source IS NOT NULL",
    ).all<{ id: string; external_source: string; external_id: string }>(),
    env.DB.prepare(
      "SELECT student_id,source,external_id FROM student_external_refs",
    ).all<{ student_id: string; source: string; external_id: string }>(),
  ]);
  for (const c of body.classes.filter((c) => c.external_source)) {
    if (
      classRefs.results.some(
        (r) =>
          (r.external_source === c.external_source &&
            r.external_id === c.external_id &&
            r.id !== c.id) ||
          (r.id === c.id &&
            (r.external_source !== c.external_source ||
              r.external_id !== c.external_id)),
      )
    )
      throw new ApiError(409, "外部班级标识已有关联，请核对映射");
  }
  for (const s of body.students.filter((s) => s.external_source)) {
    if (
      studentRefs.results.some(
        (r) =>
          r.source === s.external_source &&
          ((r.external_id === s.external_id && r.student_id !== s.id) ||
            (r.student_id === s.id && r.external_id !== s.external_id)),
      )
    )
      throw new ApiError(409, "外部学生标识已有关联，请核对映射");
  }
  const statements = body.classes.map((c) =>
    env.DB.prepare(
      "INSERT INTO classes(id,name,external_source,external_id) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,external_source=COALESCE(excluded.external_source,classes.external_source),external_id=COALESCE(excluded.external_id,classes.external_id)",
    ).bind(c.id, c.name, c.external_source || null, c.external_id || null),
  );
  // Group membership writes keep a 105-student import small on both D1/SQLite.
  for (const c of body.classes) {
    for (const group of chunks(
      body.students.filter((s) => s.class_id === c.id),
      50,
    ))
      statements.push(
        env.DB.prepare(
          `UPDATE students SET class_id=? WHERE id IN (${group.map(() => "?").join(",")})`,
        ).bind(c.id, ...group.map((s) => s.id)),
      );
  }
  for (const group of chunks(
    body.students.filter((s) => s.external_source),
    20,
  )) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO student_external_refs(student_id,source,external_id) VALUES ${group.map(() => "(?,?,?)").join(",")} ON CONFLICT(student_id,source) DO UPDATE SET external_id=excluded.external_id`,
      ).bind(
        ...group.flatMap((s) => [s.id, s.external_source!, s.external_id!]),
      ),
    );
  }
  await env.DB.batch(statements);
  return { classes: body.classes.length, students: body.students.length };
}
