import { describe, it, expect } from "vitest";
import { fixture, column } from "../helpers/consolidation-fixture";
import {
  simulateRobot,
  robotConfigSchema,
  robotProgramSchema,
  type RobotCommand,
} from "../../shared/robot";
import type { RobotRun } from "../../shared/robot";
import type { ColumnLessonResponse, ColumnSummary } from "../../shared/columns";
const configs = column.lessons.map((l) => {
  const step = l.steps[0];
  if (step.kind !== "robot") throw new Error("Missing lab");
  return step.robot;
});
const dir = (
  direction: RobotCommand["direction"],
  repeat = 1,
): RobotCommand => ({ direction, repeat });
const solutions = [
  [dir("right"), dir("right")],
  [dir("right"), dir("right"), dir("up"), dir("up"), dir("up")],
  [dir("right"), dir("right"), dir("right")],
  [dir("right", 4), dir("up", 3)],
];
describe("campus robot deterministic lessons", () => {
  it("has four solvable lessons, with genuine obstacle, order, debug and repeat outcomes", () => {
    for (let i = 0; i < 4; i++)
      expect(simulateRobot(configs[i], solutions[i])).toMatchObject({
        correct: true,
        outcome: "goal",
      });
    expect(simulateRobot(configs[1], [dir("up")]).outcome).toBe("obstacle");
    expect(simulateRobot(configs[0], [dir("left")]).outcome).toBe("edge");
    expect(simulateRobot(configs[0], [dir("right")]).outcome).toBe(
      "unfinished",
    );
    expect(simulateRobot(configs[2], configs[2].starter_program).outcome).toBe(
      "obstacle",
    );
    expect(
      simulateRobot(configs[3], [
        ...Array.from({ length: 4 }, () => dir("right")),
        ...Array.from({ length: 3 }, () => dir("up")),
      ]).outcome,
    ).toBe("repeat_needed");
  });
  it("bounds programs and validates every coordinate and repeat setting", () => {
    expect(robotProgramSchema.safeParse([]).success).toBe(false);
    expect(robotProgramSchema.safeParse([dir("right", 0)]).success).toBe(false);
    expect(
      robotProgramSchema.safeParse(Array.from({ length: 13 }, () => dir("up")))
        .success,
    ).toBe(false);
    expect(
      robotProgramSchema.safeParse(
        Array.from({ length: 12 }, () => dir("up", 6)),
      ).success,
    ).toBe(false);
    expect(
      robotConfigSchema.safeParse({ ...configs[0], target: { x: 7, y: 0 } })
        .success,
    ).toBe(false);
    expect(() => simulateRobot(configs[0], [dir("right", 2)])).toThrow();
  });
  it("checks runs server-side, preserves progress, enforces prerequisites and rejects forged completion", async () => {
    const f = await fixture();
    const base = "/columns/campus-robot/lessons/";
    expect((await f.call(base + "order-matters")).status).toBe(403);
    expect(
      (
        await f.call(base + "find-library/complete", {
          version: 1,
          step_id: "mission",
          request_id: crypto.randomUUID(),
        })
      ).status,
    ).toBe(400);
    const body = {
      version: 1,
      step_id: "mission",
      request_id: crypto.randomUUID(),
      program: [dir("right")],
      duration_ms: 4000,
    };
    expect(
      (
        (await (
          await f.call(base + "find-library/robot-run", body)
        ).json()) as RobotRun
      ).result.correct,
    ).toBe(false);
    expect(
      f.db.native
        .prepare(
          "SELECT COUNT(*) n FROM column_step_progress WHERE completed_at IS NOT NULL",
        )
        .get()?.n,
    ).toBe(0);
    expect(
      (
        await f.call(base + "find-library/robot-run", {
          ...body,
          correct: true,
        })
      ).status,
    ).toBe(400);
    for (let i = 0; i < 4; i++) {
      const path = base + column.lessons[i].id;
      const b = {
        ...body,
        request_id: crypto.randomUUID(),
        program: solutions[i],
      };
      const responses = await Promise.all([
        f.call(path + "/robot-run", b),
        f.call(path + "/robot-run", b),
      ]);
      for (const response of responses) {
        expect(response.status).toBe(200);
        expect(((await response.json()) as RobotRun).result.correct).toBe(true);
      }
      const loaded = (await (
        await f.call(path)
      ).json()) as ColumnLessonResponse;
      expect(loaded.robot_runs?.mission.program).toEqual(solutions[i]);
      expect(loaded.progress[0].completed_at).not.toBeNull();
      expect(
        (await f.call(path + "/robot-run", { ...b, duration_ms: 5000 })).status,
      ).toBe(409);
    }
    expect(
      f.db.native.prepare("SELECT COUNT(*) n FROM robot_runs").get()?.n,
    ).toBe(5);
    expect(
      f.db.native.prepare("SELECT COUNT(*) n FROM attempts").get()?.n,
    ).toBe(0);
    expect(
      (
        (await (await f.call("/columns")).json()) as {
          columns: ColumnSummary[];
        }
      ).columns.find((c) => c.id === "campus-robot")?.completed_lessons,
    ).toBe(4);
  });
});
