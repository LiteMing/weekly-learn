import { z } from "zod";
import { answerSchema, validAnswer } from "../shared/answers";
import {
  sealAnswer,
  sealSalt,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import { isCorrect } from "../shared/content";
import {
  REVIEW_LIMIT,
  reviewSummary,
  selectReviewItems,
  weekQuestions,
  type FirstAttempt,
  type ReviewAttempt,
  type ReviewItem,
} from "../shared/review";
import { ApiError, json, readJson, type Env } from "./env";
import { activeWeek, publishedWeeks } from "./weeks";
import type { StudentRow } from "./report";

async function studentReview(env: Env, studentId: string) {
  const [week, weeks, first, reviews] = await Promise.all([
    activeWeek(env),
    publishedWeeks(env),
    env.DB.prepare(
      "SELECT week_id,question_id,correct FROM attempts WHERE student_id=? AND attempt_no=1",
    )
      .bind(studentId)
      .all<FirstAttempt>(),
    env.DB.prepare(
      "SELECT week_id,source_week_id,question_id,attempt_no,correct FROM review_attempts WHERE student_id=?",
    )
      .bind(studentId)
      .all<ReviewAttempt>(),
  ]);
  const items = selectReviewItems(
    weeks,
    week.week_id,
    first.results,
    reviews.results,
  );
  const source = (item: ReviewItem) =>
    weekQuestions(weeks.find((w) => w.week_id === item.source_week_id)!).find(
      (q) => q.id === item.question.id,
    )!;
  return { week, items, source };
}

// 调用方已校验学生会话。
export async function handleReview(
  request: Request,
  env: Env,
  route: string,
  studentId: string,
): Promise<Response | null> {
  if (route === "GET /api/review") {
    const { week, items, source } = await studentReview(env, studentId);
    // 选取函数不携带答案；这里按状态只补上"当下该看的那一部分"。
    return json({
      limit: REVIEW_LIMIT,
      items: items.map((item) => {
        const q = source(item);
        return {
          ...item,
          ...(item.status === "retry" ? { hint: q.scaffold_hint } : {}),
          ...(item.status === "done" || item.status === "missed"
            ? { explanation: q.explanation, correct_answer: q.answer }
            : {}),
        };
      }),
      seals: Object.fromEntries(
        items.map((item) => {
          const q = source(item);
          return [
            item.key,
            sealAnswer<QuestionSealPayload>(
              item.source_week_id,
              item.key,
              q.answer,
              {
                a: q.answer,
                e: q.explanation,
                h: q.scaffold_hint,
              },
              sealSalt(studentId, item.source_week_id, item.key),
            ),
          ];
        }),
      ),
    });
  }
  if (route === "POST /api/review/answer") {
    const body = z
      .object({
        key: z.string().min(1).max(200),
        answer: answerSchema,
        expected_attempt_no: z.number().int().min(1).max(2).optional(),
        client_request_id: z.string().uuid().optional(),
      })
      .parse(await readJson(request));
    const { week, items, source } = await studentReview(env, studentId);
    const item = items.find((i) => i.key === body.key);
    if (!item) throw new ApiError(404, "这道题不在本周的回访清单里，请刷新");
    const question = source(item);
    if (!validAnswer(question, body.answer))
      throw new ApiError(400, "请完成题目中的所有选项或空格");
    const encodedAnswer = JSON.stringify(body.answer);
    const buildReviewResult = (attemptNo: number, correct: boolean) => {
      const finished = correct || attemptNo === 2;
      return {
        correct,
        finished,
        attempt_no: attemptNo,
        ...(question.type === "cloze" && Array.isArray(body.answer)
          ? {
              gap_results: question.answer.map(
                (word, i) => word === body.answer[i],
              ),
            }
          : {}),
        ...(finished
          ? { explanation: question.explanation, correct_answer: question.answer }
          : { hint: question.scaffold_hint }),
      };
    };
    if (body.expected_attempt_no !== undefined) {
      const existing = await env.DB.prepare(
        "SELECT answer,correct FROM review_attempts WHERE student_id=? AND week_id=? AND source_week_id=? AND question_id=? AND attempt_no=?",
      )
        .bind(
          studentId,
          week.week_id,
          item.source_week_id,
          question.id,
          body.expected_attempt_no,
        )
        .first<{ answer: string; correct: number }>();
      if (existing) {
        if (existing.answer !== encodedAnswer)
          throw new ApiError(409, "这次回访已保存，请刷新后继续");
        return json(
          buildReviewResult(body.expected_attempt_no, Boolean(existing.correct)),
        );
      }
    }
    if (item.status === "done" || item.status === "missed")
      throw new ApiError(409, "这道回访题已经完成");
    if (
      body.expected_attempt_no !== undefined &&
      body.expected_attempt_no !== item.attempt_no + 1
    )
      throw new ApiError(409, "回访状态已更新，请刷新后继续");
    const correct = isCorrect(question, body.answer);
    const attemptNo = item.attempt_no + 1;
    const saved = await env.DB.prepare(
      "INSERT OR IGNORE INTO review_attempts(student_id,week_id,source_week_id,question_id,attempt_no,answer,correct,created_at) VALUES(?,?,?,?,?,?,?,?)",
    )
      .bind(
        studentId,
        week.week_id,
        item.source_week_id,
        question.id,
        attemptNo,
        encodedAnswer,
        correct ? 1 : 0,
        Date.now(),
      )
      .run();
    if (!saved.meta.changes) {
      const replay = await env.DB.prepare(
        "SELECT answer,correct FROM review_attempts WHERE student_id=? AND week_id=? AND source_week_id=? AND question_id=? AND attempt_no=?",
      )
        .bind(
          studentId,
          week.week_id,
          item.source_week_id,
          question.id,
          attemptNo,
        )
        .first<{ answer: string; correct: number }>();
      if (replay && replay.answer === encodedAnswer)
        return json(buildReviewResult(attemptNo, Boolean(replay.correct)));
      throw new ApiError(409, "作答已保存，请刷新后继续");
    }
    return json(buildReviewResult(attemptNo, correct));
  }
  return null;
}

export async function teacherReview(
  env: Env,
  cohort: "demo" | "real",
  scopedRoster?: StudentRow[],
) {
  const [week, weeks, roster, first, reviews] = await Promise.all([
    activeWeek(env),
    publishedWeeks(env),
    scopedRoster
      ? Promise.resolve({
          results: scopedRoster.filter(
            (s) => Boolean(s.is_demo) === (cohort === "demo"),
          ),
        })
      : env.DB.prepare(
          "SELECT id,alias FROM students WHERE is_demo=? ORDER BY id",
        )
          .bind(cohort === "demo" ? 1 : 0)
          .all<{ id: string; alias: string }>(),
    env.DB.prepare(
      "SELECT student_id,week_id,question_id,correct FROM attempts WHERE attempt_no=1",
    ).all<FirstAttempt & { student_id: string }>(),
    env.DB.prepare(
      "SELECT student_id,week_id,source_week_id,question_id,attempt_no,correct FROM review_attempts",
    ).all<ReviewAttempt & { student_id: string }>(),
  ]);
  return reviewSummary(
    weeks,
    week.week_id,
    roster.results,
    first.results,
    reviews.results,
  );
}
