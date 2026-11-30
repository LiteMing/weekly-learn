import { describe, it, expect } from "vitest";
import { fixture, week } from "../helpers/consolidation-fixture";
import type { WeekResponse, Report } from "../../shared/types";
import { publicWeek, weekSchema } from "../../shared/content";
import vocabulary from "../../content/vocabulary.json";
import { buildMemoryDeck, vocabularyBankSchema } from "../../shared/memory";
import {
  applyLocalSupportAction,
  applyLocalSupportedAnswer,
  replayPendingSupportOps,
  type PracticeSupportResponse,
} from "../../shared/practice-support";
import { unsealPayload, type SupportSealPayload } from "../../shared/answer-seal";
const taskFrom = async (response: Response) =>
  ((await response.json()) as PracticeSupportResponse).task;

describe("U3 consolidation content", () => {
  it("requires 20 memory cards, 20 choices and 20 cloze tasks, with Section B only at entry level", () => {
    expect(week.memory_required_count).toBe(20);
    const qs = [...week.stage1_base, ...week.stage2_grammar];
    expect(qs.filter((q) => q.type === "choice")).toHaveLength(20);
    expect(qs.filter((q) => q.type === "cloze")).toHaveLength(20);
    expect(qs.filter((q) => q.type === "order")).toHaveLength(0);
    expect(
      qs.filter((q) => q.source_note.endsWith("Section B 入门")),
    ).toHaveLength(2);
    expect(qs.filter((q) => q.source_note.endsWith("旧知复习"))).toHaveLength(
      4,
    );
    const ids = new Set(vocabulary.cards.map((c) => c.id));
    for (const q of qs) {
      expect(q.support).toBeTruthy();
      for (const id of q.support!.word_ids) expect(ids.has(id), id).toBe(true);
      expect(q.support!.checks).toHaveLength(2);
    }
    const deck = buildMemoryDeck(week, vocabularyBankSchema.parse(vocabulary));
    expect(deck.cards).toHaveLength(44);
    expect(deck.cards.slice(0, 12).map((c) => c.id)).toEqual(
      week.memory_priority_ids,
    );
    const publicData = publicWeek(week);
    for (const q of [...publicData.stage1_base, ...publicData.stage2_grammar]) {
      expect(q).not.toHaveProperty("answer");
      expect(q).not.toHaveProperty("support");
    }
    expect(
      weekSchema.safeParse({
        ...week,
        stage1_base: [{ ...week.stage1_base[0], support: undefined }],
      }).success,
    ).toBe(false);
  });
});
describe("wrong answer reflection and durable remediation", () => {
  it("keeps the memory gate, with demo preview still allowed", async () => {
    const f = await fixture(false);
    expect((await f.answer(0)).status).toBe(403);
    expect((await f.answer(0, true, "900000")).status).toBe(200);
  });
  it("blocks immediate re-answer and other questions, without exposing the answer on reload", async () => {
    const f = await fixture();
    expect(await (await f.answer(0, false)).json()).toMatchObject({
      correct: false,
      finished: false,
    });
    expect((await f.answer(0, true)).status).toBe(409);
    expect((await f.answer(1, true)).status).toBe(409);
    const state: WeekResponse = await f.state();
    expect(state.support?.[0].phase).toBe("reason");
    expect(state.progress[0]).not.toHaveProperty("hint");
    expect(state.progress[0]).not.toHaveProperty("explanation");
    expect(
      (
        await f.act(
          state.support![0].id,
          { action: "reason", reason: "attention" },
          "900002",
        )
      ).status,
    ).toBe(404);
    expect((await f.call("/practice-support")).status).toBe(200);
    expect((await f.call("/practice-support", undefined, "")).status).toBe(401);
  });
  it("requires flipping each vocabulary card, then postpones the original by two fresh questions", async () => {
    const f = await fixture();
    await f.answer(0, false);
    let task = (await f.state()).support[0];
    let r = await f.act(task.id, { action: "reason", reason: "vocabulary" });
    expect(r.status).toBe(200);
    task = await taskFrom(r);
    expect(task.card).not.toHaveProperty("zh");
    expect(
      (await f.act(task.id, { action: "remember", card_id: task.card!.id }))
        .status,
    ).toBe(409);
    while (task.phase === "cards") {
      const flipped = await taskFrom(
        await f.act(task.id, { action: "flip", card_id: task.card!.id }),
      );
      expect(flipped.card?.zh).toBeTruthy();
      task = await taskFrom(
        await f.act(task.id, { action: "remember", card_id: task.card!.id }),
      );
    }
    expect(task.phase).toBe("queued");
    expect(task.ready).toBe(false);
    expect(
      (
        await f.act(task.id, {
          action: "retry",
          answer: week.stage1_base[0].answer,
          duration_ms: 3000,
        })
      ).status,
    ).toBe(409);
    await f.answer(1);
    expect((await f.state()).support[0].ready).toBe(false);
    await f.answer(2);
    expect((await f.state()).support[0].ready).toBe(true);
    r = await f.act(task.id, {
      action: "retry",
      answer: week.stage1_base[0].answer,
      duration_ms: 7000,
    });
    expect(await r.json()).toMatchObject({
      correct: true,
      task: { phase: "resolved" },
    });
    const attempts = f.db.native
      .prepare(
        "SELECT attempt_no,correct FROM attempts WHERE student_id=? AND question_id=? ORDER BY attempt_no",
      )
      .all("900001", task.question_id);
    expect(attempts).toEqual([
      { attempt_no: 1, correct: 0 },
      { attempt_no: 2, correct: 1 },
    ]);
    const report = (await (
      await f.call("/teacher/report?cohort=real&class_id=c1")
    ).json()) as Report;
    expect(report.first_accuracy).toBeCloseTo(2 / 3);
    expect(report.support).toMatchObject({
      tasks: 1,
      resolved: 1,
      word_reviews: 2,
      retry_answers: 1,
      reasons: { vocabulary: 1 },
    });
  });
  it("provides sentence extra practice, recollects a cause on another wrong answer, and preserves resume", async () => {
    const f = await fixture();
    await f.answer(0, false);
    let task = (await f.state()).support[0];
    task = await taskFrom(
      await f.act(task.id, { action: "reason", reason: "sentence" }),
    );
    expect(task.reading_hint).toContain("have lunch");
    expect(task.check).not.toHaveProperty("answer");
    const checks = week.stage1_base[0].support!.checks;
    expect(
      (
        await taskFrom(
          await f.act(task.id, {
            action: "bridge",
            answer: checks[0].options.find((a) => a !== checks[0].answer),
          }),
        )
      ).phase,
    ).toBe("reason");
    await f.act(task.id, { action: "reason", reason: "sentence" });
    for (const c of checks) {
      task = await taskFrom(
        await f.act(task.id, { action: "bridge", answer: c.answer }),
      );
    }
    expect(task.phase).toBe("queued");
    expect((await f.state()).support[0].phase).toBe("queued");
    await f.answer(1);
    await f.answer(2);
    task = await taskFrom(
      await f.act(task.id, {
        action: "retry",
        answer: "gym",
        duration_ms: 6000,
      }),
    );
    expect(task.phase).toBe("reason");
    expect(
      f.db.native
        .prepare("SELECT COUNT(*) n FROM attempts WHERE attempt_no=2")
        .get()?.n,
    ).toBe(0);
    await f.act(task.id, { action: "reason", reason: "attention" });
    await f.answer(3);
    await f.answer(4);
    expect(
      (
        await taskFrom(
          await f.act(task.id, {
            action: "retry",
            answer: week.stage1_base[0].answer,
            duration_ms: 8000,
          }),
        )
      ).phase,
    ).toBe("resolved");
    const report = (
      (await (await f.call("/teacher/report?cohort=real")).json()) as Report
    ).support!;
    expect(report.extra_answers).toBe(3);
    expect(report.retry_answers).toBe(2);
    expect(report.reasons).toEqual({
      vocabulary: 0,
      sentence: 2,
      attention: 1,
    });
  });
  it("does not strand the last question, and still requires feedback before retry", async () => {
    const f = await fixture();
    const last = week.stage1_base.length - 1;
    for (let i = 0; i < last; i++) await f.answer(i);
    await f.answer(last, false);
    let task = (await f.state()).support[0];
    expect((await f.answer(last + 1)).status).toBe(403);
    task = await taskFrom(
      await f.act(task.id, { action: "reason", reason: "attention" }),
    );
    expect(task.ready).toBe(true);
    await f.act(task.id, {
      action: "retry",
      answer: week.stage1_base[last].answer,
      duration_ms: 5000,
    });
    expect((await f.answer(last + 1)).status).toBe(200);
  });
  it("replays network requests once, rejects conflicting or invalid requests and scopes the teacher report", async () => {
    const f = await fixture();
    await f.answer(0, false);
    const task = (await f.state()).support[0];
    const body = {
      request_id: crypto.randomUUID(),
      action: "reason",
      reason: "attention",
    };
    const responses = await Promise.all([
      f.call("/practice-support/" + task.id, body),
      f.call("/practice-support/" + task.id, body),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(
      f.db.native
        .prepare("SELECT COUNT(*) n FROM practice_support_events")
        .get()?.n,
    ).toBe(1);
    expect(
      (
        await f.call("/practice-support/" + task.id, {
          ...body,
          reason: "sentence",
        })
      ).status,
    ).toBe(409);
    expect(
      (await f.act(task.id, { action: "reason", reason: "whatever" })).status,
    ).toBe(400);
    await f.answer(0, false, "900002");
    await f.answer(0, false, "900000");
    for (const [query, n] of [
      ["cohort=real&class_id=c1", 1],
      ["cohort=real&class_id=c2", 1],
      ["cohort=real", 2],
      ["cohort=demo", 1],
    ] as const) {
      const report = (
        (await (await f.call("/teacher/report?" + query)).json()) as Report
      ).support!;
      expect(report.tasks).toBe(n);
    }
    expect((await f.call("/teacher/week", week)).status).toBe(403);
  });

  it("supports client-supplied support_id, opaque support_seals, and deterministic local replay", async () => {
    const f = await fixture();
    const state = (await f.state()) as WeekResponse;
    const seals = state.support_seals!;
    expect(Object.keys(seals)).toHaveLength(
      week.stage1_base.length + week.stage2_grammar.length,
    );
    const wire = JSON.stringify(seals);
    expect(wire).not.toMatch(
      /"(?:answer|explanation|scaffold_hint|hint|correct_answer|zh)":/,
    );

    const supportId = crypto.randomUUID();
    const q0 = state.week.stage1_base[0];
    const wrong =
      q0.type === "choice"
        ? q0.options.find((opt) => opt !== week.stage1_base[0].answer)!
        : "";
    const payload0 = unsealPayload<SupportSealPayload>(
      seals[q0.id],
      week.week_id,
      q0.id,
    );
    const localInitial = applyLocalSupportedAnswer(
      state,
      q0,
      wrong,
      4000,
      supportId,
      payload0,
    );
    expect(localInitial.result.correct).toBe(false);
    expect(localInitial.next.support?.[0].id).toBe(supportId);
    expect(localInitial.next.support?.[0].card).toBeUndefined();

    const reasonRes = applyLocalSupportAction(
      localInitial.next,
      supportId,
      { action: "reason", reason: "vocabulary" },
      payload0,
    )!;
    expect(reasonRes.response.task.phase).toBe("cards");
    expect(reasonRes.response.task.card).not.toHaveProperty("zh");

    const flipped = applyLocalSupportAction(
      reasonRes.next,
      supportId,
      { action: "flip", card_id: reasonRes.response.task.card!.id },
      payload0,
    )!;
    expect(flipped.response.task.card?.zh).toBeTruthy();

    const op1Id = crypto.randomUUID();
    const op2Id = crypto.randomUUID();
    const op3Id = crypto.randomUUID();
    const replayed = replayPendingSupportOps(state, [
      {
        id: op1Id,
        endpoint: "/answer?incremental=1",
        body: {
          week_id: week.week_id,
          question_id: q0.id,
          answer: wrong,
          duration_ms: 4000,
          support_id: supportId,
        },
      },
      {
        id: op2Id,
        endpoint: `/practice-support/${supportId}`,
        body: { action: "reason", reason: "vocabulary" },
      },
      {
        id: op3Id,
        endpoint: `/practice-support/${supportId}`,
        body: { action: "flip", card_id: reasonRes.response.task.card!.id },
      },
    ]);
    expect(replayed.support?.[0]).toMatchObject({
      id: supportId,
      phase: "cards",
      word_index: 0,
    });
    expect(replayed.support?.[0].card?.zh).toBeTruthy();

    const serverRes = await f.call("/answer?incremental=1", {
      week_id: week.week_id,
      question_id: q0.id,
      answer: wrong,
      duration_ms: 4000,
      support_id: supportId,
      client_request_id: op1Id,
    });
    expect(serverRes.status).toBe(200);
    const serverState = (await f.state()) as WeekResponse;
    expect(serverState.support?.[0].id).toBe(supportId);
    expect(serverState.committed_requests).toContain(op1Id);
  });
});
