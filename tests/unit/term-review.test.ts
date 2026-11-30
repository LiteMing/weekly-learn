import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import rawWeek from "../../content/demo-week.json";
import rawNext from "../../content/demo-next-week.json";
import rawTerm from "../../content/term-plan.json";
import { weekSchema, type Week } from "../../shared/content";
import { learningCalendar } from "../../shared/calendar";
import { buildRoadmap, termPlanSchema } from "../../shared/term";
import {
  reviewSummary,
  selectReviewItems,
  type FirstAttempt,
  type ReviewAttempt,
  type ReviewResponse,
} from "../../shared/review";
import { rulesFeedback } from "../../server/grading";
import { SqliteDatabase } from "../../server/sqlite";
import {
  importAccounts,
  migrate,
  seedProduction,
} from "../../server/production";
import { newSession } from "../../server/auth";
import { handleApi } from "../../server/api";

const week1 = weekSchema.parse(rawWeek);
const week2 = weekSchema.parse(rawNext);
const term = termPlanSchema.parse(rawTerm);
const wrong = (week_id: string, question_id: string): FirstAttempt => ({
  week_id,
  question_id,
  correct: 0,
});

describe("学期大纲与路线图", () => {
  it("拒绝重复的学习周序号", () => {
    const duplicate = {
      ...rawTerm,
      weeks: [rawTerm.weeks[0], { ...rawTerm.weeks[1], study_week: 1 }],
    };
    expect(termPlanSchema.safeParse(duplicate).success).toBe(false);
  });

  it("大纲里没有题目的周显示为待准备，有题目的周以题库为准", () => {
    const calendar = learningCalendar([week1], [week2], week1, []);
    const roadmap = buildRoadmap(term, calendar);
    expect(roadmap.term?.term_id).toBe("demo-G7-A");
    expect(roadmap.current_study_week).toBe(8);
    expect(roadmap.weeks.map((w) => w.study_week)).toEqual(
      Array.from({ length: 15 }, (_, i) => i + 1),
    );
    expect(roadmap.weeks.map((w) => w.status)).toEqual([
      ...Array(7).fill("past"),
      "current",
      "planned",
      "outline",
      "outline",
      "outline",
      "outline",
      "outline",
      "outline",
    ]);
    const outline = roadmap.weeks[9];
    expect(outline.week_id).toBeNull();
    expect(outline.tasks).toEqual([]);
    expect(outline.focus).toBe(term.weeks[9].focus);
    // 有题库的周沿用题库里的知识点，大纲只补充主线说明。
    expect(roadmap.weeks[7].focus).toBe(term.weeks[7].focus);
    expect(roadmap.weeks[7].total).toBe(10);
  });

  it("已过去但没有题库的周记为往期，待发布周不显示完成数", () => {
    const calendar = learningCalendar([week1, week2], [], week2, []);
    const early = {
      ...term,
      weeks: [
        { ...term.weeks[0], study_week: 1 },
        { ...term.weeks[4], study_week: 3 },
      ],
    };
    const shifted = {
      ...calendar,
      weeks: calendar.weeks.map((w) => ({
        ...w,
        study_week: w.study_week + 3,
      })),
    };
    const roadmap = buildRoadmap(early, shifted, { [week1.week_id]: 6 });
    const past = roadmap.weeks.find((w) => w.study_week === 3)!;
    expect(past.status).toBe("past");
    expect(past.week_id).toBeNull();
    const done = roadmap.weeks.find((w) => w.week_id === week1.week_id)!;
    expect(done.status).toBe("past");
    expect(done.completed).toBe(6);
    const planned = buildRoadmap(
      term,
      learningCalendar([week1], [week2], week1, []),
    ).weeks[1];
    expect(planned.completed).toBeNull();
  });

  it("没有学期大纲时退回到已发布与待发布的周", () => {
    const roadmap = buildRoadmap(
      null,
      learningCalendar([week1], [week2], week1, []),
    );
    expect(roadmap.term).toBeNull();
    expect(roadmap.weeks).toHaveLength(2);
  });
});

describe("错点回访", () => {
  const first = [
    wrong(week1.week_id, "s1_q1"), // 方位词块
    wrong(week1.week_id, "s1_q4"), // 方位词块
    wrong(week1.week_id, "s2_q1"), // There be 单复数
    wrong(week1.week_id, "s2_q2"), // some / any
    { week_id: week1.week_id, question_id: "s1_q2", correct: 1 },
    wrong(week2.week_id, week2.stage1_base[0].id), // 本周的题不回访
  ];

  it("错得多的标签优先，各标签轮流出题，且不超过上限", () => {
    const items = selectReviewItems([week1, week2], week2.week_id, first, []);
    expect(items).toHaveLength(3);
    expect(items[0].question.id).toBe("s1_q1");
    expect(items[0].tag_wrong).toBe(2);
    expect(new Set(items.map((i) => i.question.id))).toEqual(
      new Set(["s1_q1", "s2_q1", "s2_q2"]),
    );
    expect(items.every((i) => i.source_week_id === week1.week_id)).toBe(true);
    expect(items.every((i) => i.status === "due")).toBe(true);
  });

  it("回访题不携带答案、解析与提示", () => {
    const items = selectReviewItems([week1, week2], week2.week_id, first, []);
    for (const item of items) {
      expect(item.question).not.toHaveProperty("answer");
      expect(item.question).not.toHaveProperty("explanation");
      expect(item.question).not.toHaveProperty("scaffold_hint");
    }
  });

  it("当前周没有往期错题时清单为空", () => {
    expect(
      selectReviewItems([week1, week2], week1.week_id, first.slice(0, 5), []),
    ).toEqual([]);
  });

  it("本周内的回访只改变状态，不改变名单", () => {
    const reviews: ReviewAttempt[] = [
      {
        week_id: week2.week_id,
        source_week_id: week1.week_id,
        question_id: "s1_q1",
        attempt_no: 1,
        correct: 1,
      },
      {
        week_id: week2.week_id,
        source_week_id: week1.week_id,
        question_id: "s2_q1",
        attempt_no: 1,
        correct: 0,
      },
      {
        week_id: week2.week_id,
        source_week_id: week1.week_id,
        question_id: "s2_q2",
        attempt_no: 1,
        correct: 0,
      },
      {
        week_id: week2.week_id,
        source_week_id: week1.week_id,
        question_id: "s2_q2",
        attempt_no: 2,
        correct: 0,
      },
    ];
    const items = selectReviewItems(
      [week1, week2],
      week2.week_id,
      first,
      reviews,
    );
    const status = Object.fromEntries(
      items.map((i) => [i.question.id, i.status]),
    );
    expect(status).toEqual({ s1_q1: "done", s2_q1: "retry", s2_q2: "missed" });
  });

  it("往周已回访答对的题不再出现，腾出位置给其他错点", () => {
    const week3 = { ...week2, week_id: "later-week" };
    const reviews: ReviewAttempt[] = [
      {
        week_id: week2.week_id,
        source_week_id: week1.week_id,
        question_id: "s1_q1",
        attempt_no: 1,
        correct: 1,
      },
    ];
    const items = selectReviewItems(
      [week1, week2, week3],
      week3.week_id,
      first.slice(0, 5),
      reviews,
    );
    const ids = items.map((i) => i.question.id);
    expect(ids).not.toContain("s1_q1");
    expect(ids).toContain("s1_q4");
  });

  it("教师汇总按标签聚合代号，并统计已完成的回访", () => {
    const summary = reviewSummary(
      [week1, week2],
      week2.week_id,
      [
        { id: "02", alias: "小海獭" },
        { id: "03", alias: "赤狐" },
        { id: "04", alias: "雪鸮" },
      ],
      [
        { ...wrong(week1.week_id, "s1_q1"), student_id: "02" },
        { ...wrong(week1.week_id, "s1_q1"), student_id: "03" },
        { ...wrong(week1.week_id, "s2_q2"), student_id: "03" },
      ],
      [
        {
          student_id: "02",
          week_id: week2.week_id,
          source_week_id: week1.week_id,
          question_id: "s1_q1",
          attempt_no: 1,
          correct: 1,
        },
      ],
    );
    expect(summary.students).toEqual([
      { student: "02号·小海獭", items: 1, done: 1, tags: ["方位词块"] },
      {
        student: "03号·赤狐",
        items: 2,
        done: 0,
        tags: expect.arrayContaining(["方位词块", "some / any"]),
      },
    ]);
    expect(summary.tags[0]).toEqual({
      tag: "方位词块",
      students: ["02号·小海獭", "03号·赤狐"],
    });
  });
});

describe("微表达规则反馈不写死某个单元", () => {
  const text =
    "I like maths because it is fun. My favourite subject is art. I have music on Monday.";
  const other = {
    ...week1,
    stage3_challenge: {
      title: "说说喜欢的科目",
      prompt: "用 3 句话说说你喜欢的科目和原因。",
      min_sentences: 3,
      required_keywords: ["because", "favourite"],
      target_phrases: ["My favourite subject is", "because"],
    },
  };

  it("按本周声明的句型给反馈，不再提示 There be", () => {
    const feedback = rulesFeedback(text, other);
    expect(feedback.is_valid).toBe(true);
    expect(feedback.score_stars).toBe(3);
    expect(feedback.praise).toContain("My favourite subject is");
    expect(JSON.stringify(feedback)).not.toContain("There");
  });

  it("只有本周在练 There be 时才提示它的误用", () => {
    const misuse = "There have a gym in my school. It is big. I like it.";
    expect(rulesFeedback(misuse, week1).correction).toContain("There is");
    expect(rulesFeedback(misuse, other).correction).not.toContain("There is");
  });

  it("旧内容没有声明句型时跳过句型判断", () => {
    const { target_phrases: _omit, ...legacy } = week1.stage3_challenge;
    const feedback = rulesFeedback(
      "There is a gym next to the library. It is across from the hall. I like it.",
      { ...week1, stage3_challenge: legacy },
    );
    expect(feedback.is_valid).toBe(true);
    expect(feedback.score_stars).toBe(2);
    expect(feedback.praise).not.toContain("目标句型");
  });
});

describe("错点回访 seals 与 expected_attempt_no 幂等重试", () => {
  it("returns opaque seals without plaintext answers and replays expected_attempt_no idempotently", async () => {
    const db = new SqliteDatabase(":memory:");
    try {
      migrate(db, resolve("migrations"));
      seedProduction(db, resolve("content"));
      importAccounts(db, [
        {
          id: "880001",
          alias: "回访测试",
          salt: "a".repeat(32),
          pin_hash: "b".repeat(64),
        },
      ]);
      const past: Week = {
        ...week1,
        week_id: "review-past-1",
        week_label: "第 1 周",
      };
      const later: Week = {
        ...week1,
        week_id: "review-later-2",
        week_label: "第 2 周",
      };
      db.native
        .prepare("INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(?,?,?)")
        .run(past.week_id, JSON.stringify(past), Date.now());
      db.native
        .prepare("INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(?,?,?)")
        .run(later.week_id, JSON.stringify(later), Date.now());
      db.native
        .prepare("UPDATE settings SET value=? WHERE key='active_week'")
        .run(later.week_id);

      const target = past.stage1_base[0];
      if (target.type !== "choice") throw new Error("Expected choice");
      const wrongOption = target.options.find((o) => o !== target.answer)!;
      db.native
        .prepare(
          "INSERT INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) VALUES(?,?,?,1,?,0,5000,0,?,0)",
        )
        .run(
          "880001",
          past.week_id,
          target.id,
          JSON.stringify(wrongOption),
          Date.now(),
        );
      const env = { DB: db.asD1(), APP_ENV: "local" };
      const origin = "http://127.0.0.1:5175";
      const cookie = (
        await newSession(new Request(origin), env, "student", "880001")
      ).split(";")[0];
      const call = (path: string, body?: unknown) =>
        handleApi(
          new Request(origin + "/api" + path, {
            method: body === undefined ? "GET" : "POST",
            headers: {
              origin,
              cookie,
              "content-type": "application/json",
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
          env,
        );

      const deckRes = (await (await call("/memory")).json()) as {
        week_id: string;
        cards: { id: string; zh: string }[];
      };
      for (const card of deckRes.cards.slice(0, 10)) {
        expect(
          (
            await call("/memory/review", {
              week_id: deckRes.week_id,
              card_id: card.id,
              meaning: card.zh,
            })
          ).status,
        ).toBe(200);
      }

      const listRes = await call("/review");
      expect(listRes.status).toBe(200);
      const reviewPayload = (await listRes.json()) as ReviewResponse;
      expect(reviewPayload.items).toHaveLength(1);
      const item = reviewPayload.items[0];
      expect(reviewPayload.seals?.[item.key]).toBeTruthy();
      expect(JSON.stringify(reviewPayload)).not.toMatch(
        /"(?:answer|explanation|scaffold_hint|hint|correct_answer)":/,
      );

      const r1 = await call("/review/answer", {
        key: item.key,
        answer: wrongOption,
        expected_attempt_no: 1,
      });
      expect(r1.status).toBe(200);
      expect(await r1.json()).toMatchObject({ correct: false, attempt_no: 1 });

      const r2 = await call("/review/answer", {
        key: item.key,
        answer: target.answer,
        expected_attempt_no: 2,
      });
      expect(r2.status).toBe(200);
      expect(await r2.json()).toMatchObject({
        correct: true,
        finished: true,
        attempt_no: 2,
      });

      const replay1 = await call("/review/answer", {
        key: item.key,
        answer: wrongOption,
        expected_attempt_no: 1,
      });
      expect(replay1.status).toBe(200);
      expect(await replay1.json()).toMatchObject({
        correct: false,
        attempt_no: 1,
      });

      const conflict = await call("/review/answer", {
        key: item.key,
        answer: target.answer,
        expected_attempt_no: 1,
      });
      expect(conflict.status).toBe(409);
    } finally {
      db.close();
    }
  });
});
