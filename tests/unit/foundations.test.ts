import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import pastRaw from "../../content/foundation-weeks.json";
import weekRaw from "../../content/demo-week.json";
import nextRaw from "../../content/demo-next-week.json";
import termRaw from "../../content/term-plan.json";
import bankRaw from "../../content/ladder-bank.json";
import legacy from "../fixtures/foundation-legacy.json";
import { weekSchema, publicWeek } from "../../shared/content";
import { ladderBankSchema } from "../../shared/ladder";
import { buildRoadmap, termPlanSchema } from "../../shared/term";
import { learningCalendar } from "../../shared/calendar";
import { selectReviewItems } from "../../shared/review";
import {
  fingerprint,
  planFoundationRelease,
  previousDefaults,
  type FoundationSnapshot,
} from "../../scripts/foundation-release.mjs";

const release = {
  past: weekSchema.array().parse(pastRaw),
  week: weekSchema.parse(weekRaw),
  next: weekSchema.parse(nextRaw),
  term: termPlanSchema.parse(termRaw),
  bank: ladderBankSchema.parse(bankRaw),
};
const old = {
  week: weekSchema.parse(legacy.week),
  next: weekSchema.parse(legacy.next),
  term: termPlanSchema.parse(legacy.term),
  bank: ladderBankSchema.parse(legacy.bank),
};

describe("Starter 到 U2 的复习内容", () => {
  it("covers seven chronological teaching weeks with six questions each and readable hints", () => {
    expect(release.past.map((w) => w.study_plan?.study_week)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(release.past.map((w) => w.week_id)).toEqual([
      "demo-G7-SU1-W1",
      "demo-G7-SU2-W1",
      "demo-G7-SU3-W1",
      "demo-G7-U1-W1",
      "demo-G7-U1-W2",
      "demo-G7-U2-W1",
      "demo-G7-U2-W2",
    ]);
    for (const w of release.past) {
      expect(w.source_status).toBe("demo");
      const all = [...w.stage1_base, ...w.stage2_grammar];
      expect(all).toHaveLength(6);
      expect(all.filter((q) => q.type === "cloze")).toHaveLength(2);
      expect(all.some((q) => q.type === "order")).toBe(false);
      expect(
        all.every(
          (q) => q.scaffold_hint.length > 10 && q.explanation.length > 10,
        ),
      ).toBe(true);
      expect(JSON.stringify(publicWeek(w))).not.toMatch(
        /"(?:answer|explanation|scaffold_hint)":/,
      );
    }
  });
  it("retains every original question and adds exactly two short prior-knowledge questions this week", () => {
    const all = [...release.week.stage1_base, ...release.week.stage2_grammar];
    expect(all).toHaveLength(10);
    for (const q of [...old.week.stage1_base, ...old.week.stage2_grammar])
      expect(all.find((n) => n.id === q.id)).toEqual(q);
    expect(all.filter((q) => q.id.startsWith("review_"))).toHaveLength(2);
    expect(release.week.stage1_base).toEqual(old.week.stage1_base);
  });
  it("transfers every foundation question into core practice and keeps full ordering in extension", () => {
    expect(release.bank.questions).toHaveLength(106);
    expect(
      release.bank.questions.filter((q) => q.pool === "core"),
    ).toHaveLength(68);
    expect(
      release.bank.questions.filter((q) => q.pool === "preview"),
    ).toHaveLength(12);
    expect(
      release.bank.questions.filter((q) => q.pool === "extension"),
    ).toHaveLength(26);
    for (const q of old.bank.questions)
      expect(release.bank.questions.find((n) => n.id === q.id)).toEqual(q);
    for (const w of release.past)
      for (const q of [...w.stage1_base, ...w.stage2_grammar]) {
        if (q.type === "choice")
          expect(
            release.bank.questions.find((n) => n.id === `foundation-${q.id}`),
          ).toMatchObject({
            pool: "core",
            answer: q.answer,
            options: q.options,
          });
        else if (q.type === "cloze")
          for (const [gap, answer] of q.answer.entries())
            expect(
              release.bank.questions.find(
                (n) => n.id === `foundation-${q.id}-g${gap + 1}`,
              ),
            ).toMatchObject({ pool: "core", answer, options: q.options[gap] });
      }
    expect(
      release.bank.questions.filter((q) => q.type === "order"),
    ).toHaveLength(9);
    expect(
      release.bank.questions.every(
        (q) => q.type !== "order" || q.pool === "extension",
      ),
    ).toBe(true);
  });
  it("shows the seven past weeks, current U3, next U3 and future outline without leaking answers", () => {
    const roadmap = buildRoadmap(
      release.term,
      learningCalendar(
        [...release.past, release.week],
        [release.next],
        release.week,
        [],
      ),
    );
    expect(roadmap.current_study_week).toBe(8);
    expect(roadmap.weeks).toHaveLength(15);
    expect(roadmap.weeks.map((w) => w.status)).toEqual([
      ...Array(7).fill("past"),
      "current",
      "planned",
      ...Array(6).fill("outline"),
    ]);
    expect(
      roadmap.weeks
        .slice(0, 7)
        .every(
          (w) => w.total === 6 && w.tasks.length === 3 && w.completed === 0,
        ),
    ).toBe(true);
    expect(JSON.stringify(roadmap)).not.toMatch(
      /"(?:answer|explanation|scaffold_hint)":/,
    );
  });
  it("does not interpret the old version of this teaching week as a past mistake", () => {
    const first = [
      { week_id: old.week.week_id, question_id: "s1_q1", correct: 0 },
    ];
    expect(
      selectReviewItems(
        [old.week, release.week],
        release.week.week_id,
        first,
        [],
      ),
    ).toEqual([]);
  });

  it("does not duplicate carried mistakes when the class moves to a later week", () => {
    const first = [old.week, release.week].map((w) => ({
      week_id: w.week_id,
      question_id: "s1_q1",
      correct: 0,
    }));
    const weeks = [old.week, release.week, release.next];
    const items = selectReviewItems(weeks, release.next.week_id, first, []);
    expect(items).toHaveLength(1);
    expect(items[0].source_week_id).toBe(release.week.week_id);
    expect(
      selectReviewItems(weeks, release.next.week_id, first, [
        {
          week_id: "a-previous-review-week",
          source_week_id: old.week.week_id,
          question_id: "s1_q1",
          attempt_no: 1,
          correct: 1,
        },
      ]),
    ).toEqual([]);
  });
});

describe("本地默认内容的安全升级", () => {
  it("recognises only exact previous defaults, including schema-normalised frozen banks", () => {
    expect(fingerprint(old.week)).toBe(previousDefaults.week);
    expect(fingerprint(old.term)).toBe(previousDefaults.term);
    expect(fingerprint(old.next)).toBe(previousDefaults.next);
    expect(fingerprint(old.bank)).toBe(previousDefaults.bank);
  });
  it("carries unchanged answers and writing to the new week once, while preserving ladder records and idempotency", () => {
    const db = new DatabaseSync(":memory:");
    try {
      for (const name of [
        "0001_initial.sql",
        "0002_ladder.sql",
        "0003_term_review.sql",
      ])
        db.exec(readFileSync(`migrations/${name}`, "utf8"));
      db.prepare("INSERT INTO students VALUES(?,?,?,?,?)").run(
        "01",
        "测试代号",
        "test-hash",
        "test-salt",
        1,
      );
      db.prepare("INSERT INTO weeks VALUES(?,?,?)").run(
        old.week.week_id,
        JSON.stringify(old.week),
        100,
      );
      db.prepare("INSERT INTO term_plans VALUES(?,?,?,?)").run(
        old.term.term_id,
        JSON.stringify(old.term),
        100,
        100,
      );
      for (const [key, value] of Object.entries({
        active_week: old.week.week_id,
        active_term: old.term.term_id,
        planned_weeks: JSON.stringify([old.next]),
        [`demo_seeded:${old.week.week_id}`]: "1",
      }))
        db.prepare("INSERT INTO settings VALUES(?,?)").run(key, value);
      db.prepare(
        "INSERT INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) VALUES(?,?,?,?,?,?,?,?,?,?)",
      ).run(
        "01",
        old.week.week_id,
        "s1_q1",
        1,
        '"next to"',
        0,
        1300,
        1,
        100,
        200,
      );
      db.prepare(
        "INSERT INTO writings(student_id,week_id,text,feedback,mode,created_at) VALUES(?,?,?,?,?,?)",
      ).run("01", old.week.week_id, "There is a library.", "{}", "rules", 150);
      db.prepare("INSERT INTO ladder_seasons VALUES(?,?,?,?,NULL)").run(
        "season",
        0,
        9999999999999,
        JSON.stringify(old.bank),
      );
      db.prepare("INSERT INTO ladder_entries VALUES(?,?,?,?,?,?)").run(
        "entry",
        "season",
        "01",
        "demo",
        1,
        100,
      );
      const q = old.bank.questions[0];
      db.prepare(
        "INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at,submitted_at,answer,correct,score) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(
        "ticket",
        "01",
        "season",
        q.id,
        q.pool,
        "ranked",
        "day",
        JSON.stringify(q),
        100,
        1000,
        200,
        JSON.stringify(q.answer),
        1,
        10,
      );
      const snapshot = (): FoundationSnapshot => ({
        active_week: (
          db
            .prepare("SELECT value FROM settings WHERE key='active_week'")
            .get() as { value: string }
        ).value,
        week: JSON.parse(
          (
            db
              .prepare(
                "SELECT content FROM weeks WHERE id=(SELECT value FROM settings WHERE key='active_week')",
              )
              .get() as { content: string }
          ).content,
        ),
        term: JSON.parse(
          (
            db
              .prepare("SELECT content FROM term_plans WHERE id=?")
              .get(old.term.term_id) as { content: string }
          ).content,
        ),
        planned: JSON.parse(
          (
            db
              .prepare("SELECT value FROM settings WHERE key='planned_weeks'")
              .get() as { value: string }
          ).value,
        ),
        seasons: (
          db.prepare("SELECT id,bank_content FROM ladder_seasons").all() as {
            id: string;
            bank_content: string;
          }[]
        ).map((r) => ({ id: r.id, bank: JSON.parse(r.bank_content) })),
      });
      const ticketBefore = db.prepare("SELECT * FROM ladder_tickets").all();
      const previousAttempt = db.prepare("SELECT * FROM attempts").get()!;
      for (let i = 0; i < 2; i++)
        for (const sql of planFoundationRelease(snapshot(), release, 500)
          .statements)
          db.exec(sql);
      expect(snapshot().active_week).toBe(release.week.week_id);
      expect(snapshot().term).toEqual(release.term);
      expect(snapshot().planned).toEqual([release.next]);
      expect(snapshot().seasons[0].bank.questions).toHaveLength(106);
      const nextAttempt = db
        .prepare("SELECT * FROM attempts WHERE week_id=?")
        .get(release.week.week_id)!;
      expect({
        ...nextAttempt,
        id: previousAttempt.id,
        week_id: old.week.week_id,
      }).toEqual(previousAttempt);
      expect(db.prepare("SELECT count(*) AS n FROM writings").get()?.n).toBe(2);
      expect(db.prepare("SELECT count(*) AS n FROM attempts").get()?.n).toBe(2);
      expect(db.prepare("SELECT * FROM ladder_tickets").all()).toEqual(
        ticketBefore,
      );
      expect(
        db.prepare("SELECT active FROM ladder_entries").get()?.active,
      ).toBe(1);
      expect(db.prepare("SELECT count(*) AS n FROM weeks").get()?.n).toBe(9);
    } finally {
      db.close();
    }
  });
  it("leaves custom teacher content and custom frozen banks untouched", () => {
    const plan = planFoundationRelease(
      {
        active_week: "teacher-week",
        week: { ...release.week, week_id: "teacher-week" },
        term: { ...release.term, focus_summary: "教师安排" },
        planned: [release.next],
        seasons: [{ id: "custom", bank: { ...old.bank, title: "教师题库" } }],
      },
      release,
    );
    expect(plan.statements).toEqual([]);
    expect(plan.notices.join()).toContain("自定义");
  });
});
