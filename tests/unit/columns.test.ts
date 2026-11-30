import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import rawColumns from "../../content/learning-columns.json";
import {
  learningColumnSchema,
  publicColumnLesson,
  type ColumnLessonResponse,
  type LearningColumn,
  type ColumnDetail,
  type ColumnTeacherReport,
  type ColumnSummary,
} from "../../shared/columns";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { columnSeedStatements } from "../../scripts/column-seed.mjs";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";
import {
  pronunciationColumn,
  pronunciationAudio,
} from "../../scripts/pronunciation-content.mjs";

const columns = rawColumns.map((c) => learningColumnSchema.parse(c));
const first = columns[0].lessons[0];
const databases: SqliteDatabase[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));

async function fixture() {
  const db = new SqliteDatabase(":memory:");
  databases.push(db);
  migrate(db, resolve("migrations"));
  seedProduction(db, resolve("content"));
  importAccounts(
    db,
    ["993701", "993801", "993999"].map((id) => ({
      id,
      alias: "专栏测试",
      salt: "a".repeat(32),
      pin_hash: "b".repeat(64),
    })),
  );
  db.native.exec(
    "INSERT INTO classes(id,name) VALUES('sample-a','示例班 A'),('sample-b','示例班 B'); UPDATE students SET class_id='sample-a' WHERE id='993701'; UPDATE students SET class_id='sample-b' WHERE id='993801'; UPDATE students SET is_demo=1 WHERE id='993999'",
  );
  const env = { DB: db.asD1(), APP_ENV: "local" };
  const origin = "http://127.0.0.1:18089";
  const token = async (id: string) =>
    (
      await newSession(
        new Request(origin),
        env,
        id === "teacher" ? "teacher" : "student",
        id === "teacher" ? null : id,
      )
    ).split(";")[0];
  const a = await token("993701"),
    b = await token("993801"),
    demo = await token("993999"),
    teacher = await token("teacher");
  const call = (path: string, body?: unknown, cookie = a) =>
    handleApi(
      new Request(origin + "/api" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { origin, cookie, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
  const base = "/columns/english-start/lessons/first-letters";
  const get = async (
    path = base,
    cookie = a,
  ): Promise<ColumnLessonResponse> => {
    const response = await call(path, undefined, cookie);
    expect(response.status).toBe(200);
    return response.json();
  };
  const write = (step_id: string) => ({
    version: 1,
    step_id,
    request_id: crypto.randomUUID(),
  });
  return { db, env, call, get, base, write, a, b, demo, teacher };
}
function seed(db: SqliteDatabase, items: LearningColumn[]) {
  db.transaction(() => {
    for (const { sql, values } of columnSeedStatements(items))
      db.native.prepare(sql).run(...values);
  });
}

describe("extensible learning column content", () => {
  it("contains six locally previewable literacy lessons with actual audio and handwriting activities", () => {
    expect(columns.map((c) => c.id)).toEqual([
      "english-start",
      "english-pronunciation",
    ]);
    expect(columns[0].status).toBe("draft");
    expect(columns[0].lessons).toHaveLength(6);
    for (const lesson of columns[0].lessons) {
      expect(lesson.steps.some((s) => s.kind === "paper")).toBe(true);
      expect(lesson.steps.some((s) => s.kind === "listen")).toBe(true);
      for (const step of lesson.steps) {
        const clips =
          step.kind === "listen"
            ? step.clips
            : step.kind === "practice"
              ? step.clips || []
              : step.kind === "paper"
                ? step.tasks.flatMap((t) => (t.clip ? [t.clip] : []))
                : [];
        for (const clip of clips) {
          const path = resolve("public", clip.src.slice(1));
          expect(existsSync(path), clip.src).toBe(true);
          expect(readFileSync(path).byteLength, clip.src).toBeGreaterThan(1000);
        }
      }
    }
    const publicLesson = publicColumnLesson(first);
    expect(publicLesson).not.toHaveProperty("source_note");
    for (const step of publicLesson.steps)
      if (step.kind === "practice") {
        expect(step.question).not.toHaveProperty("answer");
        expect(step.question).not.toHaveProperty("explanation");
        expect(step.question).not.toHaveProperty("scaffold_hint");
      }
  });
  it("adds a second pronunciation column with matching generated content and playable local audio for every listening exercise", () => {
    const pronunciation = columns[1];
    expect(pronunciation).toEqual(
      learningColumnSchema.parse(pronunciationColumn),
    );
    expect(pronunciation.status).toBe("draft");
    expect(pronunciation.lessons).toHaveLength(6);
    const referenced = new Set<string>();
    for (const lesson of pronunciation.lessons) {
      expect(lesson.steps.some((s) => s.kind === "listen")).toBe(true);
      expect(
        lesson.steps.every((s) =>
          ["explain", "listen", "practice"].includes(s.kind),
        ),
      ).toBe(true);
      for (const step of lesson.steps) {
        const clips =
          step.kind === "listen" || step.kind === "practice"
            ? step.clips || []
            : [];
        if (step.kind === "practice") {
          expect(clips).toHaveLength(1);
          expect(step.question.type).toBe("choice");
        }
        for (const clip of clips) {
          const path = resolve("public", clip.src.slice(1));
          expect(existsSync(path), clip.src).toBe(true);
          expect(readFileSync(path).byteLength, clip.src).toBeGreaterThan(1000);
          referenced.add(
            clip.src
              .split("/")
              .pop()!
              .replace(/\.mp3$/, ""),
          );
        }
      }
    }
    expect([...referenced].sort()).toEqual(
      Object.keys(pronunciationAudio).sort(),
    );
  });
  it("accepts a non-English inquiry lesson without a teaching week or a quiz, and rejects invalid references and unsupported blocks", () => {
    const inquiry = learningColumnSchema.parse({
      ...columns[0],
      id: "inquiry",
      title: "校园观察",
      subject: "综合实践",
      category: "探讨",
      lessons: [
        {
          ...first,
          steps: [
            {
              id: "observe",
              kind: "explain",
              title: "观察",
              instruction: "先看看。",
              paragraphs: ["比较两种校园指示牌。"],
            },
            {
              id: "why",
              kind: "reflection",
              title: "说说理由",
              instruction: "写下你自己的想法。",
              prompt: "哪种标识更清楚，为什么？",
            },
          ],
        },
      ],
    });
    expect(inquiry.lessons[0].steps[1].kind).toBe("reflection");
    expect(
      learningColumnSchema.safeParse({ ...inquiry, lessons: [first, first] })
        .success,
    ).toBe(false);
    expect(
      learningColumnSchema.safeParse({
        ...inquiry,
        lessons: [{ ...first, prerequisites: [first.id] }],
      }).success,
    ).toBe(false);
    expect(
      learningColumnSchema.safeParse({
        ...inquiry,
        lessons: [
          {
            ...first,
            steps: [{ ...first.steps[0], kind: "video-not-implemented" }],
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("column API and independent persistent progress", () => {
  it("provides a direct saved entry and preserves each lesson checkpoint during a continuous course", async () => {
    const { call, get, base, write } = await fixture();
    const catalogue = async () =>
      (
        (await (await call("/columns")).json()) as { columns: ColumnSummary[] }
      ).columns.find((c) => c.id === "english-start")!;
    expect((await catalogue()).entry).toMatchObject({
      lesson_id: first.id,
      version: 1,
      step_id: first.steps[0].id,
    });
    await call(base + "/visit", { version: 1, step_id: "letter-shapes" });
    expect((await catalogue()).entry).toMatchObject({
      lesson_id: first.id,
      step_id: "letter-shapes",
    });
    for (const step of first.steps) {
      const response =
        step.kind === "practice"
          ? await call(base + "/answers", {
              ...write(step.id),
              answer: step.question.answer,
              duration_ms: 5000,
            })
          : await call(base + "/complete", write(step.id));
      expect(response.status).toBe(200);
    }
    const next = columns[0].lessons[1];
    expect(await get()).toMatchObject({ lesson_number: 1, lesson_count: 6 });
    expect((await get()).next_lesson).toMatchObject({
      id: next.id,
      version: 1,
    });
    expect((await catalogue()).entry).toMatchObject({
      lesson_id: next.id,
      step_id: next.steps[0].id,
    });
    const second = await get(`/columns/english-start/lessons/${next.id}`);
    expect(second).toMatchObject({ lesson_number: 2, lesson_count: 6 });
    expect(second.progress).toEqual([]);
    expect(second.previous_lesson).toMatchObject({
      lesson_id: first.id,
      version: 1,
      step_id: first.steps.at(-1)!.id,
    });
    expect((await get()).progress.every((p) => p.completed_at !== null)).toBe(
      true,
    );
  });
  it("does not offer a direct entry into a lesson whose required draft is hidden", async () => {
    const { db, env, call } = await fixture();
    seed(db, [
      learningColumnSchema.parse({
        ...columns[0],
        id: "partial-release",
        status: "published",
        lessons: [
          { ...first, id: "before", status: "draft" },
          {
            ...first,
            id: "after",
            status: "published",
            prerequisites: ["before"],
          },
        ],
      }),
    ]);
    env.APP_ENV = "production";
    const catalog = (await (await call("/columns")).json()) as {
      columns: ColumnSummary[];
    };
    expect(
      catalog.columns.find((c) => c.id === "partial-release")?.entry,
    ).toBeNull();
    expect((await call("/columns/partial-release/lessons/after")).status).toBe(
      403,
    );
  });
  it("orders pronunciation second and keeps its listening progress separate from literacy and weekly learning", async () => {
    const { call, get, write } = await fixture();
    const catalogue = (await (await call("/columns")).json()) as {
      columns: { id: string }[];
    };
    expect(catalogue.columns.map((c) => c.id)).toEqual([
      "english-start",
      "english-pronunciation",
    ]);
    const base = "/columns/english-pronunciation/lessons/names-and-sounds";
    expect((await call(base + "/complete", write("hear-a"))).status).toBe(200);
    const pronunciation = await get(base);
    expect(pronunciation.progress).toEqual([
      expect.objectContaining({ step_id: "hear-a", completion_source: "self" }),
    ]);
    expect(pronunciation.responses).toEqual({});
    expect((await get()).progress).toEqual([]);
    const question = pronunciation.lesson.steps.find(
      (s) => s.kind === "practice",
    )!;
    if (question.kind === "practice")
      expect(question.question).not.toHaveProperty("answer");
  });
  it("imports extensible content only as a teacher and preserves existing lesson revisions", async () => {
    const { db, env, call, teacher } = await fixture();
    const reading = learningColumnSchema.parse({
      ...columns[0],
      id: "interest-reading",
      title: "兴趣阅读",
      status: "published",
      lessons: [{ ...first, status: "published", steps: [first.steps[0]] }],
    });
    expect((await call("/teacher/columns/import", reading)).status).toBe(403);
    expect(
      (await call("/teacher/columns/import", reading, teacher)).status,
    ).toBe(201);
    expect(
      (await call("/teacher/columns/import", reading, teacher)).status,
    ).toBe(201);
    const changed = {
      ...reading,
      title: "不得部分更新",
      lessons: [{ ...reading.lessons[0], title: "同版本改动" }],
    };
    expect(
      (await call("/teacher/columns/import", changed, teacher)).status,
    ).toBe(409);
    expect(
      JSON.parse(
        String(
          db.native
            .prepare(
              "SELECT content FROM learning_columns WHERE id='interest-reading'",
            )
            .get()?.content,
        ),
      ).title,
    ).toBe("兴趣阅读");
    env.APP_ENV = "production";
    expect(
      (
        (await (await call("/columns")).json()) as { columns: { id: string }[] }
      ).columns.map((c) => c.id),
    ).toEqual(["interest-reading"]);
    expect(
      (await call("/columns/interest-reading/lessons/first-letters")).status,
    ).toBe(200);
    expect(
      (await call("/columns/english-start/lessons/first-letters")).status,
    ).toBe(404);
  });
  it("is authenticated, hides draft content outside local preview, and works without any active week", async () => {
    const { db, env, call, teacher, demo } = await fixture();
    expect((await call("/columns", undefined, "")).status).toBe(401);
    expect((await call("/columns", undefined, teacher)).status).toBe(403);
    db.native.exec("DELETE FROM settings WHERE key='active_week'");
    expect((await call("/columns")).status).toBe(200);
    expect((await call("/columns/english-start")).status).toBe(200);
    env.APP_ENV = "production";
    expect(await (await call("/columns", undefined, demo)).json()).toEqual({
      columns: [],
    });
    expect(
      (
        await call(
          "/columns/english-start/lessons/first-letters",
          undefined,
          demo,
        )
      ).status,
    ).toBe(404);
  });
  it("persists self-reported paper practice separately from teacher checks and isolates students/classes/cohorts", async () => {
    const { db, call, get, base, write, b, demo, teacher } = await fixture();
    expect((await call(base + "/complete", write("write-mat"))).status).toBe(
      200,
    );
    const mine = await get();
    expect(mine.progress.find((p) => p.step_id === "write-mat")).toMatchObject({
      completion_source: "self",
      checked_at: null,
    });
    expect((await get(base, b)).progress).toHaveLength(0);
    expect((await get(base, demo)).progress).toHaveLength(0);
    const check = {
      student_id: "993701",
      column_id: "english-start",
      lesson_id: "first-letters",
      version: 1,
      step_id: "write-mat",
    };
    expect(
      (await call("/teacher/columns/check?class_id=sample-a", check)).status,
    ).toBe(403);
    expect(
      (await call("/teacher/columns/check?class_id=sample-b", check, teacher))
        .status,
    ).toBe(404);
    expect(
      (await call("/teacher/columns/check?cohort=demo", check, teacher)).status,
    ).toBe(404);
    expect(
      (await call("/teacher/columns/check?class_id=sample-a", check, teacher))
        .status,
    ).toBe(200);
    expect((await get()).progress[0].checked_at).toBeGreaterThan(0);
    const report = (await (
      await call("/teacher/columns?class_id=sample-a", undefined, teacher)
    ).json()) as ColumnTeacherReport;
    expect(report.students.map((s: { id: string }) => s.id)).toEqual([
      "993701",
    ]);
    expect(report.students[0].completed_lessons).toBe(0);
    expect(report.students[0].paper[0].checked_at).toBeGreaterThan(0);
    const other = (await (
      await call("/teacher/columns?class_id=sample-b", undefined, teacher)
    ).json()) as ColumnTeacherReport;
    expect(other.students[0].paper).toHaveLength(0);
    expect(
      (
        (await (
          await call("/teacher/columns?cohort=demo", undefined, teacher)
        ).json()) as ColumnTeacherReport
      ).students.map((s: { id: string }) => s.id),
    ).toEqual(["993999"]);
    expect(db.native.prepare("SELECT COUNT(*) n FROM attempts").get()?.n).toBe(
      0,
    );
  });
  it("does not inherit the two-attempt rule, validates answers and timing, and never completes a wrong answer", async () => {
    const { db, call, get, base, write } = await fixture();
    expect((await call(base + "/complete", write("match-m"))).status).toBe(400);
    expect(
      (
        await call(base + "/answers", {
          ...write("match-m"),
          answer: "not-an-option",
          duration_ms: 1000,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(base + "/answers", {
          ...write("match-m"),
          answer: "M",
          duration_ms: -1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(base + "/answers", {
          ...write("match-m"),
          answer: "M",
          duration_ms: 1000,
          student_id: "993801",
        })
      ).status,
    ).toBe(400);
    for (let i = 0; i < 3; i++) {
      const wrong = await call(base + "/answers", {
        ...write("match-m"),
        answer: "A",
        duration_ms: 3000,
      });
      expect(wrong.status).toBe(200);
      expect(await wrong.json()).toMatchObject({
        correct: false,
        attempt_count: i + 1,
      });
    }
    expect(
      (await get()).progress.find((p) => p.step_id === "match-m")?.completed_at,
    ).toBeNull();
    const wrongResponse = (await get()).responses["match-m"];
    expect(wrongResponse).not.toHaveProperty("correct_answer");
    expect(wrongResponse).not.toHaveProperty("explanation");
    const correct = await call(base + "/answers", {
      ...write("match-m"),
      answer: "M",
      duration_ms: 4000,
    });
    expect(await correct.json()).toMatchObject({
      correct: true,
      attempt_count: 4,
      correct_answer: "M",
    });
    expect(
      (await get()).progress.find((p) => p.step_id === "match-m")
        ?.completion_source,
    ).toBe("answer");
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM column_responses").get()?.n,
    ).toBe(4);
    expect(db.native.prepare("SELECT COUNT(*) n FROM attempts").get()?.n).toBe(
      0,
    );
  });
  it("makes network retries idempotent and rejects key collisions without completing another step, including a race", async () => {
    const { db, call, get, base, write } = await fixture();
    const body = { ...write("match-m"), answer: "M", duration_ms: 3000 };
    expect((await call(base + "/answers", body)).status).toBe(200);
    expect((await call(base + "/answers", body)).status).toBe(200);
    expect(
      db.native.prepare("SELECT COUNT(*) n FROM column_responses").get()?.n,
    ).toBe(1);
    expect(
      (
        await call(base + "/answers", {
          ...body,
          step_id: "mat-meaning",
          answer: "垫子",
        })
      ).status,
    ).toBe(409);
    expect(
      (await get()).progress.find((p) => p.step_id === "mat-meaning")
        ?.completed_at,
    ).toBeUndefined();
    const fresh = await fixture();
    const requestId = crypto.randomUUID();
    const results = await Promise.all([
      fresh.call(fresh.base + "/answers", {
        ...fresh.write("match-m"),
        request_id: requestId,
        answer: "M",
        duration_ms: 5000,
      }),
      fresh.call(fresh.base + "/answers", {
        ...fresh.write("mat-meaning"),
        request_id: requestId,
        answer: "垫子",
        duration_ms: 5000,
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      fresh.db.native.prepare("SELECT COUNT(*) n FROM column_responses").get()
        ?.n,
    ).toBe(1);
    expect(
      (await fresh.get()).progress.filter((p) => p.completed_at !== null),
    ).toHaveLength(1);
  });
  it("keeps existing revisions and progress intact when content is reordered, a revision is added, or the teaching week changes", async () => {
    const { db, call, get, base, write } = await fixture();
    await call(base + "/complete", write("start"));
    const saved = db.native.prepare("SELECT * FROM column_step_progress").all();
    const revised = learningColumnSchema.parse({
      ...columns[0],
      lessons: [
        { ...first, version: 2, title: "修订后的第一课" },
        ...columns[0].lessons.slice(1),
      ],
    });
    seed(db, [revised]);
    seed(db, [revised]);
    db.native.exec(
      "UPDATE settings SET value='another-week' WHERE key='active_week'; UPDATE column_lessons SET sort_order=99 WHERE id='first-letters'",
    );
    expect((await get()).lesson.version).toBe(2);
    expect((await get()).progress).toHaveLength(0);
    expect((await get(base + "?version=1")).lesson.title).toBe(first.title);
    expect((await get(base + "?version=1")).progress).toHaveLength(1);
    expect(
      db.native.prepare("SELECT * FROM column_step_progress").all(),
    ).toEqual(saved);
    expect(
      ((await (await call("/columns/english-start")).json()) as ColumnDetail)
        .resume?.version,
    ).toBe(1);
    const catalog = (await (await call("/columns")).json()) as {
      columns: ColumnSummary[];
    };
    expect(
      catalog.columns.find((c) => c.id === "english-start")?.entry?.version,
    ).toBe(1);
  });
  it("supports inquiry text and reflection without a quiz, persists the response and separates it from correctness", async () => {
    const { db, call, get, write } = await fixture();
    const inquiry = learningColumnSchema.parse({
      ...columns[0],
      id: "campus-inquiry",
      title: "校园观察",
      category: "探讨",
      subject: "综合实践",
      lessons: [
        {
          ...first,
          id: "signs",
          title: "看懂标识",
          steps: [
            {
              id: "observe",
              kind: "explain",
              title: "看看材料",
              instruction: "比较两种说法。",
              paragraphs: ["怎样让第一次来学校的人看懂指示牌？"],
            },
            {
              id: "think",
              kind: "reflection",
              title: "说说理由",
              instruction: "写自己的想法。",
              prompt: "你会怎样改进指示牌？",
            },
          ],
        },
      ],
    });
    seed(db, [inquiry]);
    const base = "/columns/campus-inquiry/lessons/signs";
    expect(
      (await call(base + "/complete", { ...write("think"), text: " " })).status,
    ).toBe(400);
    expect((await call(base + "/complete", write("observe"))).status).toBe(200);
    const response = {
      ...write("think"),
      text: "我会先把方向和地点写清楚，再找一位没来过学校的同学试读。",
    };
    expect((await call(base + "/complete", response)).status).toBe(200);
    expect((await call(base + "/complete", response)).status).toBe(200);
    const loaded = await get(base);
    expect(loaded.progress.every((p) => p.completed_at !== null)).toBe(true);
    expect(loaded.responses.think).toEqual({ text: response.text });
    expect(
      db.native
        .prepare(
          "SELECT correct FROM column_responses WHERE column_id='campus-inquiry'",
        )
        .get()?.correct,
    ).toBeNull();
    expect(
      db.native
        .prepare(
          "SELECT COUNT(*) n FROM column_responses WHERE column_id='campus-inquiry'",
        )
        .get()?.n,
    ).toBe(1);
    expect(
      ((await (await call("/columns/campus-inquiry")).json()) as ColumnDetail)
        .lessons[0].completed_steps,
    ).toBe(2);
  });
});
