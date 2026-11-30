import { z } from "zod";
import {
  learningColumnSchema,
  columnMetadataSchema,
  columnLessonSchema,
  columnStepWriteSchema,
  columnCompleteSchema,
  publicColumnLesson,
  type ColumnMetadata,
  type ColumnLesson,
  type ColumnStepProgress,
  type ColumnDetail,
  type ColumnSummary,
  type ColumnLessonResponse,
  type ColumnLocation,
  type ColumnPracticeResult,
} from "../shared/columns";
import { answerSchema, validAnswer, answersEqual } from "../shared/answers";
import {
  sealAnswer,
  sealSalt,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import { isCorrect } from "../shared/content";
import { ApiError, json, readJson, type Env } from "./env";
import { session, teacherAccess } from "./auth";
import { classRoster, resolveClassScope } from "./classes";
import { columnSeedStatements } from "../scripts/column-seed.mjs";
import { robotRuns, submitRobot } from "./robot";
import { getParkState, parkRanking, submitPark } from "./park";

type ProgressRow = ColumnStepProgress & {
  lesson_id: string;
  lesson_version: number;
};
type ResponseRow = {
  id: number;
  column_id: string;
  lesson_id: string;
  lesson_version: number;
  step_id: string;
  request_id: string;
  answer: string;
  correct: number | null;
  response_type: string;
  duration_ms: number | null;
};
type LessonRow = {
  id: string;
  version: number;
  sort_order: number;
  content: string;
};
type ColumnData = {
  column: ColumnMetadata;
  lessons: ColumnLesson[];
  rows: LessonRow[];
};
const visible = (env: Env) => env.APP_ENV === "local";

async function loadColumns(
  env: Env,
  includeHidden = false,
): Promise<ColumnData[]> {
  const [columns, lessons] = await Promise.all([
    env.DB.prepare(
      "SELECT content FROM learning_columns ORDER BY created_at,id",
    ).all<{ content: string }>(),
    env.DB.prepare(
      `SELECT column_id,id,version,sort_order,content FROM column_lessons ${visible(env) ? "" : "WHERE status='published'"} ORDER BY sort_order,id,version DESC`,
    ).all<LessonRow & { column_id: string }>(),
  ]);
  return columns.results
    .flatMap((row) => {
      const column = columnMetadataSchema.parse(JSON.parse(row.content));
      if (column.hidden && !includeHidden) return [];
      if (column.status !== "published" && !visible(env)) return [];
      const rows = lessons.results.filter((l) => l.column_id === column.id);
      const latest = new Map<string, ColumnLesson>();
      for (const item of rows)
        if (!latest.has(item.id))
          latest.set(
            item.id,
            columnLessonSchema.parse(JSON.parse(item.content)),
          );
      return latest.size
        ? [{ column, lessons: [...latest.values()], rows }]
        : [];
    })
    .sort((a, b) => a.column.sort_order - b.column.sort_order);
}
async function getColumn(env: Env, id: string) {
  const found = (await loadColumns(env, true)).find((c) => c.column.id === id);
  if (!found) throw new ApiError(404, "这个专栏还没有开放");
  return found;
}
export async function studentColumnCounts(env: Env, studentId: string) {
  const [available, visits] = await Promise.all([
    loadColumns(env),
    env.DB.prepare(
      "SELECT DISTINCT column_id FROM column_step_progress WHERE student_id=?",
    )
      .bind(studentId)
      .all<{ column_id: string }>(),
  ]);
  const seen = new Set(visits.results.map((row) => row.column_id));
  return {
    total: available.length,
    unseen: available.filter((c) => !seen.has(c.column.id)).length,
  };
}
async function progress(env: Env, studentId: string, columnId: string) {
  return (
    await env.DB.prepare(
      "SELECT lesson_id,lesson_version,step_id,last_visited_at,completed_at,completion_source,checked_at FROM column_step_progress WHERE student_id=? AND column_id=? ORDER BY last_visited_at DESC,step_id",
    )
      .bind(studentId, columnId)
      .all<ProgressRow>()
  ).results;
}
function lessonProgress(rows: ProgressRow[], lesson: ColumnLesson) {
  const ids = new Set(lesson.steps.map((s) => s.id));
  return rows.filter(
    (p) =>
      p.lesson_id === lesson.id &&
      p.lesson_version === lesson.version &&
      ids.has(p.step_id),
  );
}
function complete(rows: ProgressRow[], lesson: ColumnLesson) {
  return (
    lessonProgress(rows, lesson).filter((p) => p.completed_at !== null)
      .length === lesson.steps.length
  );
}
function location(lesson: ColumnLesson, rows: ProgressRow[]): ColumnLocation {
  const saved = lessonProgress(rows, lesson);
  const done = new Set(
    saved.filter((p) => p.completed_at !== null).map((p) => p.step_id),
  );
  const last = saved[0]?.step_id;
  return {
    lesson_id: lesson.id,
    version: lesson.version,
    title: lesson.title,
    step_id:
      last && !done.has(last)
        ? last
        : lesson.steps.find((s) => !done.has(s.id))?.id || lesson.steps[0].id,
  };
}
function detail(data: ColumnData, rows: ProgressRow[]): ColumnDetail {
  const completed = new Set(
    data.lessons.filter((l) => complete(rows, l)).map((l) => l.id),
  );
  const last = rows[0];
  let resume: ColumnLocation | null = null;
  if (last) {
    const original = data.rows.find(
      (l) => l.id === last.lesson_id && l.version === last.lesson_version,
    );
    if (original) {
      const lesson = columnLessonSchema.parse(JSON.parse(original.content));
      if (!complete(rows, lesson)) resume = location(lesson, rows);
    }
    if (!resume) {
      const next = data.lessons.find(
        (l) =>
          !completed.has(l.id) &&
          l.prerequisites.every((id) => completed.has(id)),
      );
      if (next) resume = location(next, rows);
    }
  }
  return {
    column: data.column,
    resume,
    lessons: data.lessons.map((lesson) => ({
      id: lesson.id,
      version: lesson.version,
      title: lesson.title,
      summary: lesson.summary,
      goals: lesson.goals,
      total_steps: lesson.steps.length,
      completed_steps: lessonProgress(rows, lesson).filter(
        (p) => p.completed_at !== null,
      ).length,
      started: lessonProgress(rows, lesson).length > 0,
      unlocked: lesson.prerequisites.every((id) => completed.has(id)),
    })),
  };
}
async function getLesson(
  env: Env,
  studentId: string,
  columnId: string,
  lessonId: string,
  version?: number,
) {
  const data = await getColumn(env, columnId);
  const row = data.rows.find(
    (l) =>
      l.id === lessonId && (version === undefined || l.version === version),
  );
  if (!row) throw new ApiError(404, "没有找到这节小课");
  const lesson = columnLessonSchema.parse(JSON.parse(row.content));
  const rows = await progress(env, studentId, columnId);
  const doneIds = new Set(
    data.lessons.filter((l) => complete(rows, l)).map((l) => l.id),
  );
  if (!lesson.prerequisites.every((id) => doneIds.has(id)))
    throw new ApiError(403, "先完成这节课需要的前置小课");
  return { data, lesson, rows };
}
async function responseRows(
  env: Env,
  studentId: string,
  columnId: string,
  lesson: ColumnLesson,
) {
  return (
    await env.DB.prepare(
      "SELECT * FROM column_responses WHERE student_id=? AND column_id=? AND lesson_id=? AND lesson_version=? ORDER BY id",
    )
      .bind(studentId, columnId, lesson.id, lesson.version)
      .all<ResponseRow>()
  ).results;
}
function practiceResult(
  step: Extract<ColumnLesson["steps"][number], { kind: "practice" }>,
  rows: ResponseRow[],
): ColumnPracticeResult {
  const last =
    [...rows].reverse().find((r) => r.correct === 1) || rows[rows.length - 1];
  const correct = Boolean(last.correct);
  return {
    correct,
    answer: JSON.parse(last.answer),
    attempt_count: rows.length,
    ...(correct
      ? {
          explanation: step.question.explanation,
          correct_answer: step.question.answer,
        }
      : { hint: step.question.scaffold_hint }),
  };
}
async function lessonResponse(
  env: Env,
  studentId: string,
  columnId: string,
  lessonId: string,
  version?: number,
): Promise<ColumnLessonResponse> {
  const { data, lesson, rows } = await getLesson(
    env,
    studentId,
    columnId,
    lessonId,
    version,
  );
  const answers = await responseRows(env, studentId, columnId, lesson);
  const responses: ColumnLessonResponse["responses"] = {};
  for (const step of lesson.steps) {
    const saved = answers.filter((a) => a.step_id === step.id);
    if (!saved.length) continue;
    if (step.kind === "practice")
      responses[step.id] = practiceResult(step, saved);
    if (step.kind === "reflection")
      responses[step.id] = { text: JSON.parse(saved[saved.length - 1].answer) };
  }
  const index = data.lessons.findIndex((l) => l.id === lessonId);
  const completedIds = new Set(
    data.lessons.filter((l) => complete(rows, l)).map((l) => l.id),
  );
  if (data.lessons[index]?.version === lesson.version)
    completedIds.add(lesson.id);
  const following = data.lessons[index + 1];
  const next = following?.prerequisites.every((id) => completedIds.has(id))
    ? following
    : null;
  const previous = data.lessons[index - 1];
  const previousVisit = rows.find((p) => p.lesson_id === previous?.id);
  const previousRevision =
    previousVisit &&
    data.rows.find(
      (l) =>
        l.id === previousVisit.lesson_id &&
        l.version === previousVisit.lesson_version,
    );
  const previousLesson = previousRevision
    ? columnLessonSchema.parse(JSON.parse(previousRevision.content))
    : previous;
  return {
    column: data.column,
    lesson: publicColumnLesson(lesson),
    lesson_number: index + 1,
    lesson_count: data.lessons.length,
    progress: lessonProgress(rows, lesson).map(
      ({ lesson_id: _id, lesson_version: _v, ...p }) => p,
    ),
    responses,
    seals: Object.fromEntries(
      lesson.steps.flatMap((step) =>
        step.kind === "practice"
          ? [
              [
                step.id,
                sealAnswer<QuestionSealPayload>(
                  `${columnId}:${lesson.id}:${lesson.version}`,
                  step.id,
                  step.question.answer,
                  {
                    a: step.question.answer,
                    e: step.question.explanation,
                    h: step.question.scaffold_hint,
                  },
                  sealSalt(
                    studentId,
                    `${columnId}:${lesson.id}:${lesson.version}`,
                    step.id,
                  ),
                ),
              ],
            ]
          : [],
      ),
    ),
    committed_requests: answers.map((a) => a.request_id),
    ...(lesson.steps.some((s) => s.kind === "park")
      ? {
          park_states: Object.fromEntries(
            await Promise.all(
              lesson.steps.flatMap((s) =>
                s.kind === "park"
                  ? [
                      getParkState(env, studentId, s.park).then((state) => [
                        s.id,
                        state,
                      ]),
                    ]
                  : [],
              ),
            ),
          ),
        }
      : {}),
    ...(lesson.steps.some((s) => s.kind === "robot")
      ? { robot_runs: await robotRuns(env, studentId, columnId, lesson) }
      : {}),
    current_step_id: location(lesson, rows).step_id,
    next_lesson: next
      ? { id: next.id, version: next.version, title: next.title }
      : null,
    previous_lesson: previousLesson
      ? {
          ...location(previousLesson, rows),
          ...(complete(rows, previousLesson)
            ? {
                step_id:
                  previousLesson.steps[previousLesson.steps.length - 1].id,
              }
            : {}),
        }
      : null,
  };
}
function progressStatement(
  env: Env,
  studentId: string,
  columnId: string,
  lesson: ColumnLesson,
  stepId: string,
  source: ColumnStepProgress["completion_source"],
  now: number,
  guard?: {
    requestId: string;
    answer: string;
    duration: number | null;
    correct: number | null;
    type: string;
  },
) {
  const where = guard
    ? " WHERE EXISTS(SELECT 1 FROM column_responses WHERE student_id=? AND request_id=? AND column_id=? AND lesson_id=? AND lesson_version=? AND step_id=? AND answer=? AND duration_ms IS ? AND correct IS ? AND response_type=?)"
    : "";
  return env.DB.prepare(
    "INSERT INTO column_step_progress(student_id,column_id,lesson_id,lesson_version,step_id,last_visited_at,completed_at,completion_source) SELECT ?,?,?,?,?,?,?,?" +
      where +
      " ON CONFLICT(student_id,column_id,lesson_id,lesson_version,step_id) DO UPDATE SET last_visited_at=MAX(column_step_progress.last_visited_at,excluded.last_visited_at),completed_at=COALESCE(column_step_progress.completed_at,excluded.completed_at),completion_source=COALESCE(column_step_progress.completion_source,excluded.completion_source)",
  ).bind(
    studentId,
    columnId,
    lesson.id,
    lesson.version,
    stepId,
    now,
    source ? now : null,
    source,
    ...(guard
      ? [
          studentId,
          guard.requestId,
          columnId,
          lesson.id,
          lesson.version,
          stepId,
          guard.answer,
          guard.duration,
          guard.correct,
          guard.type,
        ]
      : []),
  );
}
async function existingRequest(env: Env, studentId: string, key: string) {
  return env.DB.prepare(
    "SELECT * FROM column_responses WHERE student_id=? AND request_id=?",
  )
    .bind(studentId, key)
    .first<ResponseRow>();
}
function checkRequest(
  row: ResponseRow | null,
  columnId: string,
  lesson: ColumnLesson,
  stepId: string,
  answer: string,
  duration: number | null,
) {
  if (
    row &&
    (row.column_id !== columnId ||
      row.lesson_id !== lesson.id ||
      row.lesson_version !== lesson.version ||
      row.step_id !== stepId ||
      row.answer !== answer ||
      row.duration_ms !== duration)
  )
    throw new ApiError(409, "这次操作已保存，请刷新后继续");
}
const answerWriteSchema = columnStepWriteSchema
  .extend({
    request_id: z.string().uuid(),
    answer: answerSchema,
    duration_ms: z.number().int().min(0).max(86400000),
  })
  .strict();

async function teacherReport(request: Request, env: Env, url: URL) {
  const scope = await resolveClassScope(env, url);
  const cohort = z
    .enum(["real", "demo"])
    .parse(url.searchParams.get("cohort") || "real");
  const roster = (await classRoster(env, scope)).filter(
    (s) => Boolean(s.is_demo) === (cohort === "demo"),
  );
  const available = await loadColumns(env);
  const data = available.find(
    (c) =>
      c.column.id ===
      (url.searchParams.get("column_id") || available[0]?.column.id),
  );
  if (!data) throw new ApiError(404, "没有找到已开放的专栏");
  const ids = new Set(roster.map((s) => s.id));
  const cutoff = z.coerce
    .number()
    .int()
    .positive()
    .max(8640000000000000)
    .optional()
    .parse(url.searchParams.get("before") ?? undefined);
  const all = (
    await env.DB.prepare(
      "SELECT student_id,lesson_id,lesson_version,step_id,last_visited_at,completed_at,completion_source,checked_at FROM column_step_progress WHERE column_id=?",
    )
      .bind(data.column.id)
      .all<ProgressRow & { student_id: string }>()
  ).results
    .filter((p) => ids.has(p.student_id))
    .map((p) =>
      cutoff === undefined
        ? p
        : {
            ...p,
            completed_at:
              p.completed_at !== null && p.completed_at < cutoff
                ? p.completed_at
                : null,
            checked_at:
              p.checked_at !== null && p.checked_at < cutoff
                ? p.checked_at
                : null,
            last_visited_at: p.last_visited_at < cutoff ? p.last_visited_at : 0,
          },
    );
  const progressByStudent = new Map<string, typeof all>();
  for (const row of all) {
    const records = progressByStudent.get(row.student_id) ?? [];
    records.push(row);
    progressByStudent.set(row.student_id, records);
  }
  return json({
    class_scope: scope,
    cohort,
    column: data.column,
    lessons: data.lessons.map((l) => ({
      id: l.id,
      version: l.version,
      title: l.title,
    })),
    students: roster.map((student) => {
      const saved = progressByStudent.get(student.id) ?? [];
      return {
        id: student.id,
        alias: student.alias,
        completed_lessons: data.lessons.filter((l) => complete(saved, l))
          .length,
        total_lessons: data.lessons.length,
        last_visited_at: Math.max(0, ...saved.map((p) => p.last_visited_at)),
        paper: data.lessons.flatMap((l) =>
          l.steps
            .filter((s) => s.kind === "paper")
            .flatMap((s) => {
              const row = saved.find(
                (p) =>
                  p.lesson_id === l.id &&
                  p.lesson_version === l.version &&
                  p.step_id === s.id &&
                  p.completed_at !== null,
              );
              return row
                ? [
                    {
                      lesson_id: l.id,
                      version: l.version,
                      step_id: s.id,
                      title: l.title,
                      checked_at: row.checked_at,
                    },
                  ]
                : [];
            }),
        ),
      };
    }),
  });
}

export async function handleColumns(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "");
  if (path.startsWith("/api/teacher/")) await teacherAccess(request, env);
  if (path === "/api/teacher/columns/import" && request.method === "POST") {
    const column = learningColumnSchema.parse(await readJson(request));
    const existing = (
      await env.DB.prepare(
        "SELECT id,version,content FROM column_lessons WHERE column_id=?",
      )
        .bind(column.id)
        .all<LessonRow>()
    ).results;
    for (const lesson of column.lessons) {
      const old = existing.find(
        (r) => r.id === lesson.id && r.version === lesson.version,
      );
      if (
        old &&
        JSON.stringify(columnLessonSchema.parse(JSON.parse(old.content))) !==
          JSON.stringify(lesson)
      )
        throw new ApiError(409, "这个小课版本已存在，请增加 version 后再导入");
    }
    const { lessons: _lessons, ...metadata } = column;
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO learning_columns(id,content,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content",
      ).bind(column.id, JSON.stringify(metadata), now),
      ...columnSeedStatements([column], now)
        .slice(1)
        .map(({ sql, values }) => env.DB.prepare(sql).bind(...values)),
    ]);
    return json(
      { ok: true, column_id: column.id, lessons: column.lessons.length },
      201,
    );
  }
  if (path === "/api/teacher/columns/catalog" && request.method === "GET") {
    return json({
      columns: (await loadColumns(env)).map((data) => data.column),
    });
  }
  if (path === "/api/teacher/columns" && request.method === "GET")
    return teacherReport(request, env, url);
  if (path === "/api/teacher/columns/check" && request.method === "POST") {
    const body = z
      .object({
        student_id: z.string().regex(/^\d{2,6}$/),
        column_id: z.string().regex(/^[\w-]{1,64}$/),
        lesson_id: z.string().regex(/^[\w-]{1,64}$/),
        version: z.number().int().positive(),
        step_id: z.string().regex(/^[\w-]{1,64}$/),
      })
      .strict()
      .parse(await readJson(request));
    const scope = await resolveClassScope(env, url);
    const cohort = z
      .enum(["real", "demo"])
      .parse(url.searchParams.get("cohort") || "real");
    const roster = (await classRoster(env, scope)).filter(
      (s) => Boolean(s.is_demo) === (cohort === "demo"),
    );
    if (!roster.some((s) => s.id === body.student_id))
      throw new ApiError(404, "当前班级没有这个账号");
    const { lesson } = await getLesson(
      env,
      body.student_id,
      body.column_id,
      body.lesson_id,
      body.version,
    );
    if (!lesson.steps.some((s) => s.id === body.step_id && s.kind === "paper"))
      throw new ApiError(400, "请选择已练习的纸笔步骤");
    const checkedAt = Date.now();
    const result = await env.DB.prepare(
      "UPDATE column_step_progress SET checked_at=? WHERE student_id=? AND column_id=? AND lesson_id=? AND lesson_version=? AND step_id=? AND completed_at IS NOT NULL",
    )
      .bind(
        checkedAt,
        body.student_id,
        body.column_id,
        body.lesson_id,
        body.version,
        body.step_id,
      )
      .run();
    if (!result.meta.changes)
      throw new ApiError(400, "学生还没有记录这次纸笔练习");
    return json({ ok: true, checked_at: checkedAt });
  }
  if (path.startsWith("/api/teacher/"))
    throw new ApiError(404, "没有找到这个专栏信息接口");
  const auth = await session(request, env, "student");
  const studentId = auth.student_id!;
  if (path === "/api/columns" && request.method === "GET") {
    const data = await loadColumns(env);
    const columns: ColumnSummary[] = await Promise.all(
      data.map(async (c) => {
        const saved = await progress(env, studentId, c.column.id);
        const state = detail(c, saved);
        const first = c.lessons.find((l) =>
          state.lessons.some((s) => s.id === l.id && s.unlocked),
        );
        return {
          ...c.column,
          lesson_count: state.lessons.length,
          completed_lessons: state.lessons.filter(
            (l) => l.completed_steps === l.total_steps,
          ).length,
          resume: state.resume,
          entry: state.resume || (first ? location(first, saved) : null),
        };
      }),
    );
    return json({ columns });
  }
  const match =
    /^\/api\/columns\/([\w-]{1,64})(?:\/lessons\/([\w-]{1,64})(?:\/(visit|complete|answers|robot-run|park-command|park-help|park-ranking))?)?$/.exec(
      path,
    );
  if (!match) throw new ApiError(404, "没有找到这个专栏接口");
  const [, columnId, lessonId, action] = match;
  if (request.method === "GET" && action === "park-ranking") {
    const version = z.coerce
      .number()
      .int()
      .positive()
      .parse(url.searchParams.get("version"));
    const { lesson } = await getLesson(
      env,
      studentId,
      columnId,
      lessonId,
      version,
    );
    const step = lesson.steps.find(
      (s) => s.id === url.searchParams.get("step_id"),
    );
    if (step?.kind !== "park") throw new ApiError(404, "没有找到这个游乐场");
    return json(await parkRanking(env, studentId, step.park));
  }
  if (request.method === "GET" && !lessonId)
    return json(
      detail(
        await getColumn(env, columnId),
        await progress(env, studentId, columnId),
      ),
    );
  if (request.method === "GET" && !action) {
    const raw = url.searchParams.get("version");
    const version =
      raw === null ? undefined : z.coerce.number().int().positive().parse(raw);
    return json(
      await lessonResponse(env, studentId, columnId, lessonId, version),
    );
  }
  if (request.method !== "POST" || !lessonId || !action)
    throw new ApiError(404, "没有找到这个专栏接口");
  const raw = await readJson(request);
  const base = columnStepWriteSchema.passthrough().parse(raw);
  const { lesson } = await getLesson(
    env,
    studentId,
    columnId,
    lessonId,
    base.version,
  );
  const step = lesson.steps.find((s) => s.id === base.step_id);
  if (!step) throw new ApiError(404, "没有找到这个学习步骤");
  const now = Date.now();
  if (action === "park-command" || action === "park-help") {
    if (step.kind !== "park") throw new ApiError(400, "这一步不是游乐场");
    return json(
      await submitPark(
        raw,
        action,
        env,
        studentId,
        columnId,
        lesson,
        step.id,
        step.park,
      ),
    );
  }
  if (action === "robot-run") {
    if (step.kind !== "robot") throw new ApiError(400, "这一步不是机器人实验");
    return submitRobot(
      raw,
      env,
      studentId,
      columnId,
      lesson,
      step.id,
      step.robot,
    );
  }
  if (action === "visit") {
    columnStepWriteSchema.parse(raw);
    await progressStatement(
      env,
      studentId,
      columnId,
      lesson,
      step.id,
      null,
      now,
    ).run();
    return json({ ok: true });
  }
  if (action === "answers") {
    const body = answerWriteSchema.parse(raw);
    if (step.kind !== "practice" || !validAnswer(step.question, body.answer))
      throw new ApiError(400, "请选择这道题的有效选项");
    const encoded = JSON.stringify(body.answer);
    const previous = await existingRequest(env, studentId, body.request_id);
    checkRequest(
      previous,
      columnId,
      lesson,
      step.id,
      encoded,
      body.duration_ms,
    );
    const alreadyCorrect = (
      await responseRows(env, studentId, columnId, lesson)
    ).filter((r) => r.step_id === step.id);
    if (alreadyCorrect.some((r) => r.correct === 1) && !previous)
      return json(practiceResult(step, alreadyCorrect));
    if (!previous) {
      const correct = isCorrect(step.question, body.answer);
      await env.DB.batch([
        env.DB.prepare(
          "INSERT OR IGNORE INTO column_responses(student_id,column_id,lesson_id,lesson_version,step_id,request_id,response_type,answer,correct,duration_ms,created_at) VALUES(?,?,?,?,?,?,'answer',?,?,?,?)",
        ).bind(
          studentId,
          columnId,
          lesson.id,
          lesson.version,
          step.id,
          body.request_id,
          encoded,
          correct ? 1 : 0,
          body.duration_ms,
          now,
        ),
        progressStatement(
          env,
          studentId,
          columnId,
          lesson,
          step.id,
          correct ? "answer" : null,
          now,
          {
            requestId: body.request_id,
            answer: encoded,
            duration: body.duration_ms,
            correct: correct ? 1 : 0,
            type: "answer",
          },
        ),
      ]);
      checkRequest(
        await existingRequest(env, studentId, body.request_id),
        columnId,
        lesson,
        step.id,
        encoded,
        body.duration_ms,
      );
    }
    return json(
      practiceResult(
        step,
        (await responseRows(env, studentId, columnId, lesson)).filter(
          (r) => r.step_id === step.id,
        ),
      ),
    );
  }
  const body = columnCompleteSchema.parse(raw);
  if (step.kind === "practice" || step.kind === "robot" || step.kind === "park")
    throw new ApiError(400, "这一步需要完成练习");
  const source =
    step.kind === "explain"
      ? "viewed"
      : step.kind === "reflection"
        ? "reflection"
        : "self";
  if (step.kind === "reflection") {
    const answer = z
      .string()
      .trim()
      .min(1)
      .max(step.max_length)
      .parse(body.text);
    const encoded = JSON.stringify(answer);
    const previous = await existingRequest(env, studentId, body.request_id);
    checkRequest(previous, columnId, lesson, step.id, encoded, null);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO column_responses(student_id,column_id,lesson_id,lesson_version,step_id,request_id,response_type,answer,correct,duration_ms,created_at) VALUES(?,?,?,?,?,?,'reflection',?,NULL,NULL,?)",
      ).bind(
        studentId,
        columnId,
        lesson.id,
        lesson.version,
        step.id,
        body.request_id,
        encoded,
        now,
      ),
      progressStatement(
        env,
        studentId,
        columnId,
        lesson,
        step.id,
        source,
        now,
        {
          requestId: body.request_id,
          answer: encoded,
          duration: null,
          correct: null,
          type: "reflection",
        },
      ),
    ]);
  } else {
    if (body.text !== undefined)
      throw new ApiError(400, "这一步不需要文字回答");
    await progressStatement(
      env,
      studentId,
      columnId,
      lesson,
      step.id,
      source,
      now,
    ).run();
  }
  return json({ ok: true });
}
