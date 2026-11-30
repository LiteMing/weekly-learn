import { afterEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { chinaCalendar } from "../../shared/ladder";
import { handleApi } from "../../server/api";
import type { Report } from "../../shared/types";
import type { Week } from "../../shared/content";
import type { ClassImport } from "../../shared/classes";
import type { ReviewSummary } from "../../shared/review";
import type {
  DashboardData,
  StudentProfile,
} from "../../shared/teacher-dashboard";

const databases: SqliteDatabase[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
const assignment: ClassImport = {
  schema_version: 1,
  classes: [
    {
      id: "sample-a",
      name: "示例班 A",
      external_source: "rollcall",
      external_id: "cls_seven",
    },
    { id: "sample-b", name: "示例班 B" },
  ],
  students: [
    {
      id: "990701",
      class_id: "sample-a",
      external_source: "rollcall",
      external_id: "stu_seven",
    },
    { id: "990702", class_id: "sample-a" },
    { id: "990801", class_id: "sample-b" },
    { id: "990802", class_id: "sample-b" },
  ],
};
async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["990701", "990702", "990801", "990802", "111111", "222222"].map((id) => ({
      id,
      alias: `测试${id}`,
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec("UPDATE students SET is_demo=1 WHERE id='111111'");
  const env = { DB: db.asD1(), APP_ENV: "production" };
  const origin = "http://127.0.0.1:18089";
  const teacher = (
    await newSession(new Request(origin), env, "teacher", null)
  ).split(";")[0];
  const student = (
    await newSession(new Request(origin), env, "student", "990701")
  ).split(";")[0];
  function api(path: string, body?: unknown, cookie = teacher) {
    return handleApi(
      new Request(origin + "/api/teacher" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  }
  function attempt(
    id: string,
    week: Week,
    question: string,
    correct: number,
    no = 1,
  ) {
    db.native
      .prepare(
        "INSERT INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) VALUES(?,?,?,?,?,?,5000,0,?,0)",
      )
      .run(
        id,
        week.week_id,
        question,
        no,
        JSON.stringify(correct ? "yes" : "wrong"),
        correct,
        Date.now(),
      );
  }
  return { db, api, student, attempt };
}

describe("explicit class membership and teacher scopes", () => {
  it("shares scoped dashboard statistics and reserves names and answers for teachers", async () => {
    const { api, db, student, attempt } = await fixture();
    expect((await api("/classes", assignment)).status).toBe(200);
    db.native
      .prepare("INSERT INTO teacher_student_names VALUES(?,?)")
      .run("990701", "示例学生");
    const week = rawWeek as Week;
    attempt("990701", week, week.stage1_base[0].id, 0);
    attempt("990701", week, week.stage1_base[0].id, 1, 2);
    attempt("990701", week, week.stage2_grammar[0].id, 0);
    attempt("990801", week, week.stage1_base[0].id, 1);
    attempt("111111", week, week.stage1_base[0].id, 0);
    const period = new URLSearchParams({
      view: "dashboard",
      summary: "1",
      class_id: "sample-a",
      period: "week:" + week.week_id,
    });
    const report = "/report?" + period;
    const profile = "/student/990701/profile?" + period;
    for (const path of [report, profile]) {
      expect((await api(path, undefined, "")).status).toBe(401);
      expect((await api(path, undefined, student)).status).toBe(200);
    }
    const legacy = await api("/report?cohort=real", undefined, student);
    expect(legacy.status).toBe(200);
    expect(await legacy.text()).not.toContain("示例学生");
    const data = (await (await api(report)).json()) as DashboardData;
    expect(data.students.map((s) => s.id)).toEqual(["990701", "990702"]);
    expect(data.students[0]).toMatchObject({
      name: "示例学生",
      homework: {
        firstAnswers: 2,
        corrected: 1,
        pending: 1,
        averageMs: 5000,
        totalMs: 15000,
      },
    });
    const publicData = (await (
      await api(report, undefined, student)
    ).json()) as DashboardData;
    expect(publicData.students.map((s) => s.id)).toEqual(["990701", "990702"]);
    expect(publicData.students[0]).toMatchObject({
      name: null,
      alias: "测试990701",
      homework: data.students[0].homework,
    });
    expect(publicData.students[0].homework.lastSubmissionDay).toBe(
      chinaCalendar(Date.now()).dayStart,
    );
    expect(publicData.students[1].homework.lastSubmissionDay).toBeNull();
    const firstQuestionId = week.stage1_base[0].id;
    expect(publicData.commonErrors?.["sample-a"]).toContainEqual(
      expect.objectContaining({ id: firstQuestionId, wrong: 1, total: 1 }),
    );
    period.delete("class_id");
    const overall = (await (
      await api("/report?" + period, undefined, student)
    ).json()) as DashboardData;
    expect(overall.commonErrors?.[""]).toContainEqual(
      expect.objectContaining({ id: firstQuestionId, wrong: 1, total: 2 }),
    );
    expect(overall.commonErrors?.["sample-b"]).toBeUndefined();
    period.set("period", "all");
    const term = (await (
      await api("/report?" + period, undefined, student)
    ).json()) as DashboardData;
    expect(term.commonErrors).toBeUndefined();
    const publicDetail = await (await api(profile, undefined, student)).json();
    expect(publicDetail).toMatchObject({
      student: { id: "990701", name: null, ladder: { late: 0 } },
      wrong: null,
      hours: null,
    });
    expect(JSON.stringify(publicDetail)).not.toContain("示例学生");
    const detail = (await (await api(profile)).json()) as StudentProfile;
    expect(detail.wrong?.map((q) => [q.selected, q.corrected])).toEqual([
      ["wrong", true],
      ["wrong", false],
    ]);
    expect(detail.studyHistory.length).toBeGreaterThan(1);
    expect((await api("/student/111111/profile")).status).toBe(404);
  });

  it("allows signed-in information reads and requires teacher authentication for class writes", async () => {
    const { api, student } = await fixture();
    for (const path of ["/classes", "/report?cohort=real", "/review"]) {
      expect((await api(path, undefined, "")).status).toBe(401);
      expect((await api(path, undefined, student)).status).toBe(200);
    }
    expect((await api("/classes", assignment, "")).status).toBe(401);
    expect((await api("/classes", assignment, student)).status).toBe(403);
  });

  it("imports idempotently, preserving credentials and learning rows", async () => {
    const { db, api, attempt } = await fixture();
    attempt("990701", rawWeek as Week, rawWeek.stage1_base[0].id, 1);
    const accounts = db.native
      .prepare(
        "SELECT id,alias,pin_hash,salt,is_demo FROM students ORDER BY id",
      )
      .all();
    const history = db.native.prepare("SELECT * FROM attempts").all();
    for (let run = 0; run < 2; run++) {
      const response = await api("/classes", assignment);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ classes: 2, students: 4 });
    }
    expect(
      db.native
        .prepare(
          "SELECT id,alias,pin_hash,salt,is_demo FROM students ORDER BY id",
        )
        .all(),
    ).toEqual(accounts);
    expect(db.native.prepare("SELECT * FROM attempts").all()).toEqual(history);
    expect(
      db.native.prepare("SELECT * FROM student_external_refs").all(),
    ).toHaveLength(1);
    expect(await (await api("/classes?cohort=real")).json()).toEqual({
      classes: [
        { id: "sample-a", name: "示例班 A", students: 2 },
        { id: "sample-b", name: "示例班 B", students: 2 },
      ],
      unassigned: 1,
    });
    const demo = await (await api("/classes?cohort=demo")).json();
    expect(demo).toMatchObject({ unassigned: 1 });
    expect(JSON.stringify(demo)).not.toMatch(/pin_hash|salt|external_id/);
    expect(db.native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("isolates report denominators, completion, error groups and exports by class and cohort", async () => {
    const { api, attempt } = await fixture();
    await api("/classes", assignment);
    for (const q of [...rawWeek.stage1_base, ...rawWeek.stage2_grammar])
      attempt("990701", rawWeek as Week, q.id, 1);
    attempt("990801", rawWeek as Week, rawWeek.stage1_base[0].id, 0);
    attempt("990801", rawWeek as Week, rawWeek.stage1_base[0].id, 0, 2);
    attempt("111111", rawWeek as Week, rawWeek.stage1_base[0].id, 0);
    const seven = (await (
      await api("/report?cohort=real&class_id=sample-a")
    ).json()) as Report;
    expect(seven).toMatchObject({
      class_scope: { id: "sample-a", name: "示例班 A" },
      roster_count: 2,
      participants: 1,
      completed: 1,
      first_answers: 10,
      first_accuracy: 1,
      top_errors: [],
      clusters: [],
    });
    expect(seven.students.map((s) => [s.id, s.class_id])).toEqual([
      ["990701", "sample-a"],
      ["990702", "sample-a"],
    ]);
    const eight = (await (
      await api("/report?cohort=real&class_id=sample-b")
    ).json()) as Report;
    expect(eight).toMatchObject({
      roster_count: 2,
      participants: 1,
      completed: 0,
      first_answers: 1,
      first_accuracy: 0,
    });
    expect(eight.top_errors[0]).toMatchObject({ total: 1, wrong: 1, rate: 1 });
    expect(eight.students[0].done).toBe(1);
    expect(JSON.stringify(eight.clusters)).not.toContain("990701");
    const unassigned = (await (
      await api("/report?cohort=real&class_id=unassigned")
    ).json()) as Report;
    expect(unassigned.students.map((s) => s.id)).toEqual(["222222"]);
    expect(unassigned.participants).toBe(0);
    const demo = (await (
      await api("/report?cohort=demo&class_id=unassigned")
    ).json()) as Report;
    expect(demo.students.map((s) => s.id)).toEqual(["111111"]);
    expect(
      (
        (await (
          await api("/report?cohort=demo&class_id=sample-a")
        ).json()) as Report
      ).roster_count,
    ).toBe(0);
    const all = (await (await api("/report?cohort=real")).json()) as Report;
    expect(all).toMatchObject({
      roster_count: 5,
      participants: 2,
      first_answers: 11,
    });
    expect(JSON.stringify(all)).not.toMatch(/pin_hash|salt|stu_seven/);
  });

  it("rejects duplicate or unknown assignments before writing any classes", async () => {
    const { db, api } = await fixture();
    const invalid = [
      {
        ...assignment,
        classes: [assignment.classes[0], assignment.classes[0]],
      },
      {
        ...assignment,
        students: [assignment.students[0], assignment.students[0]],
      },
      {
        ...assignment,
        students: [...assignment.students, { id: "123456", class_id: "sample-a" }],
      },
      { ...assignment, students: [{ id: "990701", class_id: "unknown" }] },
      {
        ...assignment,
        classes: [
          assignment.classes[0],
          { ...assignment.classes[0], id: "other" },
        ],
      },
      {
        ...assignment,
        students: [
          assignment.students[0],
          { ...assignment.students[0], id: "990702" },
        ],
      },
      {
        ...assignment,
        classes: [{ id: "unassigned", name: "保留值" }],
        students: [],
      },
      {
        ...assignment,
        classes: [
          { id: "test", name: "不完整外部标识", external_source: "rollcall" },
        ],
        students: [],
      },
    ];
    for (const body of invalid)
      expect((await api("/classes", body)).status).toBe(400);
    expect(db.native.prepare("SELECT * FROM classes").all()).toEqual([]);
    expect(
      db.native
        .prepare("SELECT COUNT(*) n FROM students WHERE class_id IS NOT NULL")
        .get()?.n,
    ).toBe(0);
  });

  it("rejects conflicting external links without partially updating memberships or class names", async () => {
    const { db, api } = await fixture();
    await api("/classes", assignment);
    const before = db.native.prepare("SELECT * FROM classes ORDER BY id").all();
    const invalid = [
      {
        ...assignment,
        classes: [
          { ...assignment.classes[0], external_id: "changed" },
          assignment.classes[1],
        ],
      },
      {
        ...assignment,
        classes: [
          { ...assignment.classes[0], external_source: "other" },
          assignment.classes[1],
        ],
      },
      {
        ...assignment,
        classes: [{ ...assignment.classes[0], id: "2609" }],
        students: [],
      },
      {
        ...assignment,
        students: [
          {
            ...assignment.students[0],
            external_id: "changed",
            class_id: "sample-b",
          },
        ],
      },
      {
        ...assignment,
        students: [{ ...assignment.students[0], id: "990801" }],
      },
    ];
    for (const body of invalid)
      expect((await api("/classes", body)).status).toBe(409);
    expect(
      db.native.prepare("SELECT * FROM classes ORDER BY id").all(),
    ).toEqual(before);
    expect(
      db.native.prepare("SELECT class_id FROM students WHERE id='990701'").get()
        ?.class_id,
    ).toBe("sample-a");
  });

  it("validates class scopes and keeps review summaries within the selected roster", async () => {
    const { db, api, attempt } = await fixture();
    await api("/classes", assignment);
    for (const path of ["/report", "/review"]) {
      expect((await api(`${path}?class_id=missing`)).status).toBe(404);
      expect((await api(`${path}?class_id=..%2F`)).status).toBe(400);
    }
    const prior = JSON.parse(
      db.native
        .prepare("SELECT content FROM weeks WHERE id != ? ORDER BY id LIMIT 1")
        .get(rawWeek.week_id)!.content as string,
    ) as Week;
    for (const id of ["990701", "990801", "111111"])
      attempt(id, prior, prior.stage1_base[0].id, 0);
    const seven = (await (
      await api("/review?cohort=real&class_id=sample-a")
    ).json()) as ReviewSummary;
    const eight = (await (
      await api("/review?cohort=real&class_id=sample-b")
    ).json()) as ReviewSummary;
    expect(seven.students).toHaveLength(1);
    expect(seven.students[0].student).toContain("990701");
    expect(eight.students).toHaveLength(1);
    expect(eight.students[0].student).toContain("990801");
    expect(
      (
        (await (
          await api("/review?cohort=real&class_id=unassigned")
        ).json()) as ReviewSummary
      ).students,
    ).toEqual([]);
  });

  it("can create an account in an existing class and rejects an unknown class atomically", async () => {
    const { db, api } = await fixture();
    await api("/classes", assignment);
    const row = {
      id: "333331",
      alias: "测试新增",
      pin: "392715",
      class_id: "sample-a",
    };
    expect(
      (
        await api("/roster", [
          row,
          { ...row, id: "333332", class_id: "unknown" },
        ])
      ).status,
    ).toBe(400);
    expect(
      db.native.prepare("SELECT id FROM students WHERE id LIKE '33333%'").all(),
    ).toEqual([]);
    expect((await api("/roster", [row])).status).toBe(201);
    expect(
      db.native.prepare("SELECT class_id FROM students WHERE id=?").get(row.id)
        ?.class_id,
    ).toBe("sample-a");
  });
});
