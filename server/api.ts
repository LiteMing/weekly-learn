import { z } from "zod";
import {
  isCorrect,
  publicWeek,
  weekSchema,
  type Week,
} from "../shared/content";
import type { Progress } from "../shared/types";
import { ApiError, json, readJson, type Env } from "./env";
import {
  sealAnswer,
  sealSalt,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import {
  limitLogin,
  newSession,
  pinHash,
  safeEqual,
  session,
  studentProfilePath,
  teacherAccess,
} from "./auth";
import { aiEnabled, handleTeacherAi } from "./ai";
import { gradeWithAi, rulesFeedback } from "./grading";
import { makeReport, type AttemptRow, type StudentRow } from "./report";
import { teacherDashboard, teacherStudentProfile } from "./teacher-dashboard";
import { handleLadder, settleExpiredSeasons } from "./ladder";
import { answerSchema, validAnswer } from "../shared/answers";
import { syncBatchSize, type SyncReceipt } from "../shared/answer-sync";
import { learningCalendar, pendingWeeks } from "../shared/calendar";
import { buildRoadmap } from "../shared/term";
import { handleReview, teacherReview } from "./review";
import { handleTeacherTerm } from "./term";
import { activeTerm, activeWeek, calendarContent } from "./weeks";
import { learningPath, previewAccess } from "./learning-path";
import {
  handleMemory,
  studentMemory,
  requireMemory,
  setMemoryRequirements,
} from "./memory";
import { memorySummary } from "../shared/memory";
import { studySummary } from "./study-summary";
import { walletBalance, walletPage } from "./wallet";
import { handleShop, studentEquipment } from "./shop";
import {
  handleSupport,
  openSupportEventIds,
  studentSupport,
  submitSupportedAnswer,
  supportReport,
  supportSeals,
} from "./practice-support";
import { handleColumns } from "./columns";
import {
  handleSimilarPractice,
  similarQuestionJobStatement,
  wakeSimilarQuestionWorker,
} from "./similar-practice";
import {
  classRoster,
  importClasses,
  listClasses,
  resolveClassScope,
} from "./classes";
import {
  openWhiteboard,
  resetWhiteboardPanel,
  whiteboardEnvironment,
} from "./whiteboard";

async function studentProgress(
  env: Env,
  id: string,
  week: Week,
): Promise<Progress[]> {
  const result = await env.DB.prepare(
    "SELECT * FROM attempts WHERE student_id=? AND week_id=? ORDER BY attempt_no",
  )
    .bind(id, week.week_id)
    .all<AttemptRow>();
  const map = new Map<string, Progress>();
  for (const a of result.results) {
    const q = [...week.stage1_base, ...week.stage2_grammar].find(
      (q) => q.id === a.question_id,
    );
    if (!q) continue;
    const old = map.get(a.question_id);
    const finished = Boolean(a.correct || a.attempt_no >= 2);
    const answer = JSON.parse(a.answer);
    map.set(a.question_id, {
      question_id: a.question_id,
      correct: a.correct,
      first_correct: old?.first_correct ?? a.correct,
      attempt_no: a.attempt_no,
      retry_after: a.retry_after,
      answer,
      ...(q.type === "cloze" && (!week.learning_support || finished)
        ? {
            gap_results: q.answer.map((word, i) => word === answer[i]),
          }
        : {}),
      ...(!finished
        ? week.learning_support
          ? {}
          : { hint: q.scaffold_hint }
        : { explanation: q.explanation, correct_answer: q.answer }),
    });
  }
  return [...map.values()];
}
export async function handleApi(
  request: Request,
  env: Env,
  context?: { waitUntil(task: Promise<unknown>): void },
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname.replace(/\/$/, "")}`;
    if (!["GET", "HEAD"].includes(request.method)) {
      const origin = request.headers.get("origin");
      // Vite proxies browser requests to a different loopback port locally.
      // Keep this exception unavailable in deployed production environments.
      const localOrigin =
        env.APP_ENV === "local" &&
        origin !== null &&
        [
          "http://127.0.0.1:5174",
          "http://127.0.0.1:5175",
          "http://localhost:5174",
          "http://localhost:5175",
        ].includes(origin);
      if (origin && origin !== url.origin && !localOrigin)
        throw new ApiError(403, "请求来源不匹配");
      if (request.headers.get("sec-fetch-site") === "cross-site")
        throw new ApiError(403, "不接受跨站请求");
    }
    env = await whiteboardEnvironment(request, env);
    if (route === "POST /api/answer-sync") {
      const student = await session(request, env, "student");
      const batch = z
        .object({
          account: z.string().max(128),
          operations: z
            .array(
              z.object({
                id: z.string().uuid(),
                endpoint: z
                  .string()
                  .regex(
                    /^(?:\/(?:answer|similar-practice\/answer|ladder\/answer|memory\/review)\?incremental=1|\/ladder\/board-attempt|\/practice-support\/[a-f\d-]{36}|\/review\/answer|\/columns\/[\w-]{1,64}\/lessons\/[\w-]{1,64}\/(?:answers|complete|robot-run))$/,
                  ),
                body: z.record(z.string(), z.unknown()),
              }),
            )
            .min(1)
            .max(syncBatchSize),
        })
        .parse(await readJson(request));
      if (student.student_id !== batch.account)
        throw new ApiError(403, "请重新登录作答时的账号");
      const receipts: SyncReceipt[] = [];
      let checkWallet = false;
      for (const operation of batch.operations) {
        const body =
          operation.endpoint.startsWith("/practice-support/") ||
          operation.endpoint.startsWith("/columns/")
            ? { ...operation.body, request_id: operation.id }
            : operation.endpoint === "/ladder/answer?incremental=1"
              ? operation.body
              : { ...operation.body, client_request_id: operation.id };
        // The resolved panel and authenticated account carry through to each handler.
        const headers = new Headers(request.headers);
        headers.delete("x-whiteboard-panel");
        headers.delete("content-length");
        const result = await handleApi(
          new Request(new URL("/api" + operation.endpoint, url), {
            method: "POST",
            headers,
            body: JSON.stringify(body),
          }),
          env,
          context,
        );
        const data = await result.json();
        receipts.push({
          id: operation.id,
          status: result.status,
          data,
        });
        checkWallet ||=
          result.ok &&
          (operation.endpoint.startsWith("/ladder/answer") ||
            ((data as { correct?: boolean }).correct === true &&
              (operation.endpoint.startsWith("/answer?") ||
                operation.body.action === "retry")));
        if (result.status >= 500 || [401, 429].includes(result.status)) break;
      }
      const wallet =
        checkWallet && !env.WHITEBOARD
          ? await walletBalance(env, student.student_id!)
          : undefined;
      return json({ receipts, wallet });
    }
    if (route === "POST /api/auth/whiteboard")
      return await openWhiteboard(request, env);
    if (route === "POST /api/auth/whiteboard/reset")
      return await resetWhiteboardPanel(request, env);
    if (route === "GET /api/config") {
      // 登录页抬头用：学期标题不含任何学生信息，可以在登录前返回。
      const term = await activeTerm(env).catch(() => null);
      return json({
        local_demo: env.APP_ENV === "local",
        ai_mode: aiEnabled(env) ? "ai" : "rules",
        term: term
          ? { title: term.title, subject: term.subject, grade: term.grade }
          : null,
      });
    }

    if (
      url.pathname === "/api/ladder" ||
      url.pathname.startsWith("/api/ladder/") ||
      url.pathname === "/api/teacher/ladder" ||
      url.pathname.startsWith("/api/teacher/ladder/")
    )
      return await handleLadder(request, env);

    if (route === "POST /api/auth/demo") {
      await limitLogin(request, env, "student:111111");
      const demo = await env.DB.prepare(
        "SELECT id FROM students WHERE id='111111' AND is_demo=1",
      ).first<{ id: string }>();
      if (!demo) throw new ApiError(503, "演示暂未开放，请稍后再试");
      return json({ ok: true }, 200, {
        "Set-Cookie": await newSession(request, env, "student", demo.id),
      });
    }
    if (route === "POST /api/auth/login") {
      const body = z
        .discriminatedUnion("role", [
          z.object({
            role: z.literal("student"),
            id: z.string().regex(/^\d{2,6}$/),
            pin: z.string().regex(/^\d{4,8}$/),
          }),
          z.object({
            role: z.literal("teacher"),
            password: z.string().min(1).max(200),
          }),
        ])
        .parse(await readJson(request));
      await limitLogin(
        request,
        env,
        body.role === "teacher" ? "teacher" : `student:${body.id}`,
      );
      let studentId: string | null = null;
      if (body.role === "teacher") {
        if (
          !env.TEACHER_PASSWORD ||
          env.TEACHER_PASSWORD.length < 12 ||
          (env.APP_ENV !== "local" &&
            env.TEACHER_PASSWORD === "Teacher-demo-2026!")
        )
          throw new ApiError(503, "请先在服务端配置至少 12 位的独立教师密码");
        if (!(await safeEqual(body.password, env.TEACHER_PASSWORD)))
          throw new ApiError(401, "教师密码不正确");
      } else {
        const student = await env.DB.prepare(
          "SELECT id,pin_hash,salt FROM students WHERE id=?",
        )
          .bind(body.id)
          .first<{ id: string; pin_hash: string; salt: string }>();
        const hash = await pinHash(
          body.pin,
          student?.salt || "invalid-student-salt",
        );
        if (!student || !(await safeEqual(hash, student.pin_hash)))
          throw new ApiError(401, "学号或口令不正确");
        studentId = student.id;
      }
      return json({ ok: true }, 200, {
        "Set-Cookie": await newSession(request, env, body.role, studentId),
      });
    }
    if (route === "POST /api/auth/logout") {
      try {
        const s = await session(request, env);
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?")
          .bind(s.token_hash)
          .run();
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 401) throw e;
      }
      return json({ ok: true }, 200, {
        "Set-Cookie":
          "wl_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0",
      });
    }
    if (route === "GET /api/auth/me") {
      const s = await session(request, env);
      const student = s.student_id
        ? await env.DB.prepare("SELECT alias,is_demo FROM students WHERE id=?")
            .bind(s.student_id)
            .first<{ alias: string; is_demo: number }>()
        : null;
      const personalization =
        student && !env.WHITEBOARD
          ? await Promise.all([
              walletBalance(env, s.student_id!),
              studentEquipment(env, s.student_id!),
            ])
          : null;
      return json({
        role: s.role,
        id: s.student_id,
        alias: student?.alias || "教师",
        is_demo: Boolean(student?.is_demo),
        wallet: personalization?.[0],
        equipped: personalization?.[1],
      });
    }
    if (url.pathname === "/api/shop" || url.pathname.startsWith("/api/shop/")) {
      const s = await session(request, env, "student");
      if (route !== "POST /api/shop/equip")
        await settleExpiredSeasons(env, Date.now());
      return await handleShop(request, env, s.student_id!, route);
    }
    if (route === "GET /api/wallet") {
      const s = await session(request, env, "student");
      const before = z.coerce
        .number()
        .int()
        .positive()
        .parse(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
      await settleExpiredSeasons(env, Date.now());
      return json(await walletPage(env, s.student_id!, before));
    }
    if (route === "GET /api/learning-path") {
      const s = await session(request, env, "student");
      return json(
        await learningPath(env, s.student_id!, await activeWeek(env)),
      );
    }
    if (
      url.pathname === "/api/similar-practice" ||
      url.pathname.startsWith("/api/similar-practice/")
    ) {
      const s = await session(request, env, "student");
      const week = await activeWeek(env);
      await requireMemory(
        env,
        s.student_id!,
        week,
        await previewAccess(env, s.student_id!),
      );
      const path = await learningPath(env, s.student_id!, week);
      if (!path.preview_access && path.week_done < path.week_total)
        throw new ApiError(403, "完成本周练习后再进入错点加练");
      return await handleSimilarPractice(
        request,
        env,
        week,
        s.student_id!,
        route,
        context,
      );
    }
    if (
      url.pathname === "/api/columns" ||
      url.pathname.startsWith("/api/columns/") ||
      url.pathname === "/api/teacher/columns" ||
      url.pathname.startsWith("/api/teacher/columns/")
    )
      return await handleColumns(request, env);
    if (route === "GET /api/week") {
      const s = await session(request, env, "student");
      const week = await activeWeek(env);
      const committed = await env.DB.prepare(
        "SELECT client_request_id FROM attempts WHERE student_id=? AND week_id=? AND client_request_id IS NOT NULL",
      )
        .bind(s.student_id!, week.week_id)
        .all<{ client_request_id: string }>();
      return json({
        week: publicWeek(week),
        progress: await studentProgress(env, s.student_id!, week),
        ai_mode: aiEnabled(env) ? "ai" : "rules",
        memory: memorySummary(await studentMemory(env, s.student_id!, week)),
        preview_access: await previewAccess(env, s.student_id!),
        committed_requests: committed.results.map((r) => r.client_request_id),
        ...(week.learning_support
          ? {
              support: await studentSupport(env, s.student_id!, week),
              support_seals: supportSeals(week, s.student_id!),
              support_events: await openSupportEventIds(
                env,
                s.student_id!,
                week,
              ),
            }
          : {
              seals: Object.fromEntries(
                [...week.stage1_base, ...week.stage2_grammar].map((q) => [
                  q.id,
                  sealAnswer<QuestionSealPayload>(
                    week.week_id,
                    q.id,
                    q.answer,
                    {
                      a: q.answer,
                      e: q.explanation,
                      h: q.scaffold_hint,
                    },
                    sealSalt(s.student_id!, week.week_id, q.id),
                  ),
                ]),
              ),
            }),
      });
    }
    if (
      url.pathname === "/api/practice-support" ||
      url.pathname.startsWith("/api/practice-support/")
    ) {
      const s = await session(request, env, "student");
      return await handleSupport(
        request,
        env,
        await activeWeek(env),
        s.student_id!,
      );
    }
    if (
      url.pathname === "/api/memory" ||
      url.pathname.startsWith("/api/memory/")
    ) {
      const s = await session(request, env, "student");
      return await handleMemory(request, env, route, s.student_id!);
    }
    if (route === "GET /api/calendar") {
      const s = await session(request, env, "student");
      const week = await activeWeek(env);
      const [{ published, planned }, progress, term, done] = await Promise.all([
        calendarContent(env),
        studentProgress(env, s.student_id!, week),
        activeTerm(env),
        env.DB.prepare(
          "SELECT week_id,COUNT(*) AS done FROM (SELECT week_id,question_id FROM attempts WHERE student_id=? GROUP BY week_id,question_id HAVING MAX(correct)=1 OR MAX(attempt_no)>=2) GROUP BY week_id",
        )
          .bind(s.student_id)
          .all<{ week_id: string; done: number }>(),
      ]);
      // 学期路线图 = 大纲 ∪ 已发布 ∪ 待发布；往期完成数按周统计，未发布的周不显示作答。
      return json(
        buildRoadmap(
          term,
          learningCalendar(published, planned, week, progress),
          Object.fromEntries(
            done.results.map((row) => [row.week_id, row.done]),
          ),
        ),
      );
    }
    if (route === "GET /api/review/summary") {
      const s = await session(request, env, "student");
      return json(await studySummary(env, s.student_id!));
    }
    if (
      url.pathname === "/api/review" ||
      url.pathname === "/api/review/answer"
    ) {
      const s = await session(request, env, "student");
      if (route === "POST /api/review/answer")
        await requireMemory(
          env,
          s.student_id!,
          await activeWeek(env),
          await previewAccess(env, s.student_id!),
        );
      const handled = await handleReview(request, env, route, s.student_id!);
      if (handled) return handled;
    }
    if (route === "POST /api/answer") {
      const s = await session(request, env, "student");
      const body = z
        .object({
          week_id: z.string(),
          question_id: z.string(),
          answer: answerSchema,
          duration_ms: z.number().int().min(0).max(86400000),
          client_request_id: z.string().uuid().optional(),
          support_id: z.string().uuid().optional(),
        })
        .parse(await readJson(request));
      const week = await activeWeek(env);
      if (body.week_id !== week.week_id)
        throw new ApiError(409, "本周内容已更新，请回到周计划刷新");
      await requireMemory(
        env,
        s.student_id!,
        week,
        await previewAccess(env, s.student_id!),
      );
      const q = [...week.stage1_base, ...week.stage2_grammar].find(
        (q) => q.id === body.question_id,
      );
      if (!q) throw new ApiError(404, "没有找到这道题");
      if (!validAnswer(q, body.answer))
        throw new ApiError(400, "请完成题目中的所有选项或空格");
      if (week.learning_support)
        return await submitSupportedAnswer(
          env,
          s.student_id!,
          week,
          q,
          body.answer,
          body.duration_ms,
          await previewAccess(env, s.student_id!),
          url.searchParams.get("incremental") === "1",
          body.support_id,
          body.client_request_id,
          context,
        );
      const responseFor = (
        row: Pick<AttemptRow, "correct" | "attempt_no" | "retry_after">,
      ) => {
        const correct = Boolean(row.correct);
        const finished = correct || row.attempt_no >= 2;
        return json({
          correct,
          finished,
          attempt_no: row.attempt_no,
          retry_after: row.retry_after,
          ...(q.type === "cloze" && Array.isArray(body.answer)
            ? {
                gap_results: q.answer.map((word, i) => word === body.answer[i]),
              }
            : {}),
          ...(!finished
            ? { hint: q.scaffold_hint }
            : { explanation: q.explanation, correct_answer: q.answer }),
        });
      };
      const replay = async () => {
        if (!body.client_request_id) return null;
        const saved = await env.DB.prepare(
          "SELECT * FROM attempts WHERE student_id=? AND client_request_id=?",
        )
          .bind(s.student_id, body.client_request_id)
          .first<AttemptRow & { week_id: string }>();
        if (!saved) return null;
        if (
          saved.week_id !== week.week_id ||
          saved.question_id !== q.id ||
          saved.answer !== JSON.stringify(body.answer)
        )
          throw new ApiError(409, "这次作答已用于另一道题");
        return responseFor(saved);
      };
      const saved = await replay();
      if (saved) return saved;
      const previous = await env.DB.prepare(
        "SELECT * FROM attempts WHERE student_id=? AND week_id=? AND question_id=? ORDER BY attempt_no DESC LIMIT 1",
      )
        .bind(s.student_id, week.week_id, q.id)
        .first<AttemptRow>();
      if (previous && (previous.correct || previous.attempt_no >= 2))
        throw new ApiError(409, "这道题已经完成，请继续下一题");
      if (previous && previous.retry_after > Date.now())
        throw new ApiError(429, "先读一读提示，稍等几秒再试");
      if (
        week.stage2_grammar.some((item) => item.id === q.id) &&
        !(await previewAccess(env, s.student_id!))
      ) {
        const progress = await studentProgress(env, s.student_id!, week);
        if (
          !week.stage1_base.every((q) =>
            progress.some(
              (p) => p.question_id === q.id && (p.correct || p.attempt_no >= 2),
            ),
          )
        )
          throw new ApiError(403, "请先完成第一阶练习");
      }
      const correct = isCorrect(q, body.answer);
      const attemptNo = (previous?.attempt_no || 0) + 1;
      const rapid = !correct && body.duration_ms < 2500;
      const retryAfter =
        !correct && attemptNo === 1 && rapid ? Date.now() + 3000 : 0;
      const statements = [
        env.DB.prepare(
          "INSERT OR IGNORE INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after,client_request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        ).bind(
          s.student_id,
          week.week_id,
          q.id,
          attemptNo,
          JSON.stringify(body.answer),
          correct ? 1 : 0,
          body.duration_ms,
          rapid ? 1 : 0,
          Date.now(),
          retryAfter,
          body.client_request_id ?? null,
        ),
      ];
      if (!correct && attemptNo === 1)
        statements.push(similarQuestionJobStatement(env, week, q));
      const [result] = await env.DB.batch(statements);
      if (!result.meta.changes) {
        const saved = await replay();
        if (saved) return saved;
        throw new ApiError(409, "作答已保存，请刷新后继续");
      }
      if (!correct && attemptNo === 1) wakeSimilarQuestionWorker(env, context);
      return responseFor({
        correct: Number(correct),
        attempt_no: attemptNo,
        retry_after: retryAfter,
      });
    }
    if (route === "POST /api/ai-grade") {
      const s = await session(request, env, "student");
      const body = z
        .object({
          week_id: z.string(),
          text: z.string().trim().min(10).max(1200),
          consent: z.boolean().optional(),
        })
        .parse(await readJson(request));
      const week = await activeWeek(env);
      if (body.week_id !== week.week_id)
        throw new ApiError(409, "周计划已更新，请刷新");
      await requireMemory(
        env,
        s.student_id!,
        week,
        await previewAccess(env, s.student_id!),
      );
      const progress = await studentProgress(env, s.student_id!, week);
      if (
        !(await previewAccess(env, s.student_id!)) &&
        ![...week.stage1_base, ...week.stage2_grammar].every((q) =>
          progress.some(
            (p) => p.question_id === q.id && (p.correct || p.attempt_no >= 2),
          ),
        )
      )
        throw new ApiError(403, "先完成前两阶，再试微表达");
      const useAi = aiEnabled(env);
      let mode: "ai" | "rules" = "rules";
      let remaining: number | null = null;
      let feedback;
      if (useAi) {
        if (body.consent !== true)
          throw new ApiError(
            400,
            "使用 AI 反馈前，请确认同意把本次作文发送给配置的模型服务",
          );
        const day = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Shanghai",
        }).format(new Date());
        const usage = await env.DB.prepare(
          "INSERT INTO ai_usage(student_id,day,calls) VALUES(?,?,1) ON CONFLICT(student_id,day) DO UPDATE SET calls=calls+1 WHERE calls<3 RETURNING calls",
        )
          .bind(s.student_id, day)
          .first<{ calls: number }>();
        if (!usage)
          throw new ApiError(
            429,
            "今天的 3 次 AI 建议已用完，明天再来；你仍然可以继续看本周练习",
          );
        remaining = 3 - usage.calls;
        try {
          feedback = await gradeWithAi(body.text, week, env);
          mode = "ai";
        } catch {
          await env.DB.prepare(
            "UPDATE ai_usage SET calls=MAX(0,calls-1) WHERE student_id=? AND day=?",
          )
            .bind(s.student_id, day)
            .run();
          remaining += 1;
          feedback = {
            ...rulesFeedback(body.text, week),
            upgrade_tip:
              "AI 暂时没有返回可靠结果，本次改用基础规则检查，未扣除 AI 建议次数。",
          };
        }
      } else feedback = rulesFeedback(body.text, week);
      await env.DB.prepare(
        "INSERT INTO writings(student_id,week_id,text,feedback,mode,created_at) VALUES(?,?,?,?,?,?)",
      )
        .bind(
          s.student_id,
          week.week_id,
          body.text,
          JSON.stringify(feedback),
          mode,
          Date.now(),
        )
        .run();
      return json({
        ...feedback,
        mode,
        remaining,
      });
    }
    if (url.pathname.startsWith("/api/teacher/")) {
      const access = await teacherAccess(request, env);
      const includePrivate = access.role === "teacher";
      if (
        route === "GET /api/teacher/report" &&
        url.searchParams.get("view") === "dashboard"
      ) {
        return json(await teacherDashboard(env, url, includePrivate));
      }
      const studentProfile = studentProfilePath.exec(url.pathname);
      if (request.method === "GET" && studentProfile)
        return json(
          await teacherStudentProfile(
            env,
            url,
            studentProfile[1],
            includePrivate,
          ),
        );
      if (route === "POST /api/teacher/memory-requirements")
        return await setMemoryRequirements(request, env);
      if (route === "GET /api/teacher/classes") {
        return json(
          await listClasses(
            env,
            url.searchParams.get("cohort") === "real" ? "real" : "demo",
          ),
        );
      }
      if (route === "POST /api/teacher/classes") {
        return json(await importClasses(env, await readJson(request)));
      }
      if (url.pathname.startsWith("/api/teacher/term")) {
        const handled = await handleTeacherTerm(request, env, route);
        if (handled) return handled;
      }
      if (url.pathname.startsWith("/api/teacher/ai")) {
        const handled = await handleTeacherAi(request, env, route, url);
        if (handled) return handled;
      }
      if (route === "GET /api/teacher/review") {
        const cohort =
          url.searchParams.get("cohort") === "real" ? "real" : "demo";
        const scope = await resolveClassScope(env, url);
        return json(
          await teacherReview(env, cohort, await classRoster(env, scope)),
        );
      }
      if (route === "GET /api/teacher/report") {
        const period = url.searchParams.get("period");
        let week: Week;
        if (access.role === "teacher" && period?.startsWith("week:")) {
          const archive = await env.DB.prepare(
            "SELECT content FROM weeks WHERE id=?",
          )
            .bind(period.slice(5))
            .first<{ content: string }>();
          if (!archive) throw new ApiError(404, "没有找到这个学习周");
          week = weekSchema.parse(JSON.parse(archive.content));
        } else week = await activeWeek(env);
        const cohort =
          url.searchParams.get("cohort") === "real" ? "real" : "demo";
        const scope = await resolveClassScope(env, url);
        const [roster, attempts] = await Promise.all([
          classRoster(env, scope),
          env.DB.prepare(
            "SELECT * FROM attempts WHERE week_id=? ORDER BY attempt_no",
          )
            .bind(week.week_id)
            .all<AttemptRow>(),
        ]);
        return json({
          ...makeReport(week, roster, attempts.results, cohort),
          ...(week.learning_support
            ? { support: await supportReport(env, week, roster, cohort) }
            : {}),
          class_scope: scope,
        });
      }
      if (route === "GET /api/teacher/content")
        return json(await activeWeek(env));
      if (route === "GET /api/teacher/planned-week") {
        const active = await activeWeek(env);
        const { published, planned } = await calendarContent(env);
        const next = pendingWeeks(published, planned, active)[0];
        if (!next) throw new ApiError(404, "还没有待发布的下周任务");
        return json(next);
      }
      if (route === "POST /api/teacher/import") {
        const body = z
          .object({
            content: weekSchema,
            confirmed: z.literal(true),
            preview: z.boolean().optional(),
          })
          .parse(await readJson(request));
        const week = body.content;
        if (
          [...week.stage1_base, ...week.stage2_grammar].some(
            (q) => q.type === "order",
          )
        )
          throw new ApiError(
            400,
            "周自检请使用选择或连续填空；连词成句请放到天梯拓展题池",
          );
        if (body.preview)
          return json({
            ok: true,
            questions: week.stage1_base.length + week.stage2_grammar.length,
            week_id: week.week_id,
          });
        const exists = await env.DB.prepare("SELECT id FROM weeks WHERE id=?")
          .bind(week.week_id)
          .first();
        if (exists)
          throw new ApiError(
            409,
            "这个周 ID 已存在。为保护历史答题，请给修订版使用新的 week_id",
          );
        await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO weeks(id,content,created_at) VALUES(?,?,?)",
          ).bind(week.week_id, JSON.stringify(week), Date.now()),
          env.DB.prepare(
            "INSERT INTO settings(key,value) VALUES('active_week',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          ).bind(week.week_id),
        ]);
        return json({ ok: true, week_id: week.week_id }, 201);
      }
      if (route === "POST /api/teacher/roster") {
        const body = z
          .array(
            z.object({
              id: z.string().regex(/^\d{2,6}$/),
              alias: z.string().trim().min(1).max(20),
              pin: z.string().regex(/^\d{4,8}$/),
              class_id: z
                .string()
                .regex(/^[A-Za-z0-9_-]{1,64}$/)
                .optional(),
            }),
          )
          .min(1)
          .max(30)
          .parse(await readJson(request));
        if (new Set(body.map((s) => s.id)).size !== body.length)
          throw new ApiError(400, "学号不能重复");
        const existing = await env.DB.prepare(
          `SELECT id FROM students WHERE id IN (${body.map(() => "?").join(",")})`,
        )
          .bind(...body.map((s) => s.id))
          .all();
        if (existing.results.length)
          throw new ApiError(
            409,
            "部分学号已存在，请使用新学号；此入口不会覆盖旧账号",
          );
        const statements = [];
        for (const student of body) {
          if (
            student.class_id &&
            !(await env.DB.prepare("SELECT id FROM classes WHERE id=?")
              .bind(student.class_id)
              .first())
          )
            throw new ApiError(400, "新账号的班级尚未创建");
          const salt = crypto.randomUUID();
          statements.push(
            env.DB.prepare(
              "INSERT INTO students(id,alias,pin_hash,salt,is_demo,class_id) VALUES(?,?,?,?,0,?)",
            ).bind(
              student.id,
              student.alias,
              await pinHash(student.pin, salt),
              salt,
              student.class_id || null,
            ),
          );
        }
        await env.DB.batch(statements);
        return json({ ok: true, created: body.length }, 201);
      }
    }
    throw new ApiError(404, "没有找到这个接口");
  } catch (error) {
    if (error instanceof ApiError)
      return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError)
      return json(
        {
          error: error.issues
            .map((i) => `${i.path.join(".") || "数据"}：${i.message}`)
            .join("；"),
        },
        400,
      );
    // Never return provider responses, secrets or submitted writing to the browser/log.
    console.error(
      "API failure:",
      error instanceof Error ? error.name : "unknown",
    );
    return json(
      { error: "服务暂时不可用，请稍后重试；如持续出现，请联系老师" },
      500,
    );
  }
}
