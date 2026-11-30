import { describe, expect, it } from "vitest";
import { fixture } from "../helpers/consolidation-fixture";
import {
  applyParkIntent,
  isLot,
  placementOptions,
  relationMatches,
  scorePark,
  sentenceTokens,
  previewParkIntent,
  lotDistance,
  parkCorners,
  roadCornerLots,
  helpWords,
  helpChecks,
  intentDescription,
  anchorName,
  facilities,
  type Facility,
  type ParkIntent,
  type ParkResponse,
  type ParkState,
  type Placement,
} from "../../shared/park";
import { getParkState, parkRanking, submitPark } from "../../server/park";
import rawPark from "../../content/sentence-park-column.json";
import { learningColumnSchema } from "../../shared/columns";
import { handleApi } from "../../server/api";
import { newSession } from "../../server/auth";

const column = learningColumnSchema.parse(rawPark),
  lesson = column.lessons[0];
const config = { season_id: "u3-park-v1", budget: 18 };
const path = "/columns/sentence-park/lessons/build-your-park";
const build: ParkIntent = {
  action: "build",
  facility: "wheel",
  target: { x: 3, y: 4 },
  relation: "across_from",
  anchor: "fountain",
};
const cmd = (intent = build, revision = 0) => ({
  version: 1,
  step_id: "park",
  expected_revision: revision,
  request_id: crypto.randomUUID(),
  intent,
  tokens: sentenceTokens(intent),
  duration_ms: 5000,
});
async function board(f: Awaited<ReturnType<typeof fixture>>, id = "900001") {
  const data = (await (await f.call(path, undefined, id)).json()) as {
    park_states: Record<string, ParkState>;
  };
  return data.park_states.park;
}
async function execute(
  f: Awaited<ReturnType<typeof fixture>>,
  intent = build,
  id = "900001",
) {
  const state = await board(f, id),
    r = await f.call(path + "/park-command", cmd(intent, state.revision), id);
  expect(r.status).toBe(200);
  return r.json() as Promise<ParkResponse>;
}
describe("English theme park rules", () => {
  it("distinguishes inside park corners from the street corner and checks the matching place reference", () => {
    const inside: ParkIntent = {
      action: "build",
      facility: "garden",
      target: parkCorners[0],
      relation: "in_the_corner",
      anchor: "park",
    };
    const street: ParkIntent = {
      action: "build",
      facility: "cafe",
      target: roadCornerLots[0],
      relation: "at_the_corner",
      anchor: "junction",
    };
    expect(sentenceTokens(inside).join(" ")).toBe(
      "There is a garden in the corner of the park .",
    );
    expect(sentenceTokens(street).join(" ")).toBe(
      "There is a cafe at the corner of Park Avenue and Garden Road .",
    );
    expect(() => applyParkIntent([], inside, 18)).not.toThrow();
    expect(() => applyParkIntent([], street, 18)).not.toThrow();
    expect(() =>
      applyParkIntent([], { ...inside, target: roadCornerLots[0] }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...street, target: parkCorners[0] }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...inside, anchor: "fountain" }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...street, anchor: "park" }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...inside, relation: "next_to" }, 18),
    ).toThrow();
    for (const point of parkCorners)
      expect(placementOptions([], "garden")).toContainEqual({
        ...inside,
        target: point,
      });
    expect(placementOptions([], "cafe")).toContainEqual(street);
  });
  it("uses Put for natural corner relocation, with matching guidance and bilingual place names", () => {
    const move: ParkIntent = {
      action: "move",
      facility: "cafe",
      target: parkCorners[0],
      relation: "in_the_corner",
      anchor: "park",
    };
    expect(sentenceTokens(move).join(" ")).toBe(
      "Put the cafe in the corner of the park .",
    );
    expect(helpChecks(move, true)[0].answer).toBe("Put");
    expect(helpWords(move)).toContainEqual({ en: "put", zh: "放到；放置" });
    expect(intentDescription(move, true)).toContain("小吃店（cafe）");
    expect(intentDescription(move, true)).toContain("游乐场（park）");
    for (const anchor of [
      "park",
      "junction",
      "entrance",
      "fountain",
      ...Object.keys(facilities),
    ] as const) {
      const value = anchorName(anchor as Parameters<typeof anchorName>[0]);
      expect(value.en.length).toBeGreaterThan(0);
      expect(value.zh).toMatch(/[\u4e00-\u9fff]/);
    }
  });
  it("has buildable lots rather than a visible movement maze, and generates only legal spatial intents", () => {
    expect(isLot({ x: 3, y: 3 })).toBe(false);
    expect(isLot({ x: 3, y: 2 })).toBe(false);
    expect(isLot({ x: 0, y: 1 })).toBe(false);
    for (const option of placementOptions([], "wheel"))
      expect(() => applyParkIntent([], option, 18)).not.toThrow();
    expect(relationMatches({ x: 3, y: 4 }, "across_from", { x: 3, y: 2 })).toBe(
      true,
    );
    expect(relationMatches({ x: 3, y: 4 }, "next_to", { x: 3, y: 2 })).toBe(
      false,
    );
    expect(
      relationMatches(
        { x: 3, y: 1 },
        "between",
        { x: 2, y: 1 },
        { x: 4, y: 1 },
      ),
    ).toBe(true);
    expect(
      relationMatches(
        { x: 3, y: 1 },
        "between",
        { x: 3, y: 1 },
        { x: 3, y: 1 },
      ),
    ).toBe(false);
  });
  it("uses grammatical singular/plural sentences and separate move/remove commands", () => {
    expect(sentenceTokens(build).join(" ")).toBe(
      "There is a ferris wheel across from the fountain .",
    );
    expect(sentenceTokens({ ...build, facility: "trees" }).slice(0, 3)).toEqual(
      ["There", "are", "two trees"],
    );
    expect(
      sentenceTokens({ ...build, facility: "toilets" }).slice(0, 3),
    ).toEqual(["There", "are", "toilets"]);
    expect(sentenceTokens({ ...build, action: "move" }).slice(0, 3)).toEqual([
      "Move",
      "the",
      "ferris wheel",
    ]);
    expect(sentenceTokens({ ...build, action: "remove" })).toEqual([
      "Remove",
      "the",
      "ferris wheel",
      ".",
    ]);
    expect(
      sentenceTokens({
        ...build,
        relation: "between",
        anchor: "cafe",
        anchor2: "garden",
      }),
    ).toContain("and");
  });
  it("rejects occupied locations, invented geometry, duplicate builds, unknown moves, and overspending", () => {
    const placements = applyParkIntent([], build, 18);
    expect(() => applyParkIntent(placements, build, 18)).toThrow();
    expect(() =>
      applyParkIntent(placements, { ...build, facility: "coaster" }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...build, action: "move" }, 18),
    ).toThrow();
    expect(() =>
      applyParkIntent([], { ...build, target: { x: 4, y: 4 } }, 18),
    ).toThrow();
    expect(() => applyParkIntent([], build, 4)).toThrow();
  });
  it("scores current layout, supports genuine optimization, refunds removal, and cannot farm moves", () => {
    const placements: Placement[] = [
      { facility: "wheel", x: 2, y: 2 },
      { facility: "coaster", x: 2, y: 4 },
      { facility: "cafe", x: 1, y: 4 },
      { facility: "trees", x: 1, y: 2 },
    ];
    expect(scorePark(placements).bonuses).toEqual(
      expect.arrayContaining([{ label: "两岸地标呼应", points: 15 }]),
    );
    expect(scorePark(placements).effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "coaster",
          target: "cafe",
          points: -12,
        }),
        expect.objectContaining({
          source: "trees",
          target: "wheel",
          points: 5,
        }),
      ]),
    );
    const good = placements.map((p) =>
      p.facility === "cafe" ? { ...p, x: 1, y: 1 } : p,
    );
    expect(scorePark(good).total).toBeGreaterThan(scorePark(placements).total);
    expect(scorePark(placements).total).toBe(scorePark([...placements]).total);
    expect(
      applyParkIntent(placements, { ...build, action: "remove" }, 18).some(
        (p) => p.facility === "wheel",
      ),
    ).toBe(false);
  });
});
describe("facility neighbourhood strategy", () => {
  it.each([
    ["carousel", "cafe", 8],
    ["wheel", "garden", 8],
    ["coaster", "wheel", 8],
    ["cafe", "wheel", 8],
    ["garden", "wheel", 6],
    ["trees", "wheel", 5],
    ["toilets", "wheel", 6],
  ] as const)(
    "%s affects the nearby %s score by %i",
    (source, target, points) => {
      const score = scorePark([
        { facility: source, x: 2, y: 2 },
        { facility: target, x: 2, y: 1 },
      ]);
      expect(
        score.effects
          .filter((e) => e.source === source && e.target === target)
          .reduce((sum, e) => sum + e.points, 0),
      ).toBe(points);
      expect(score.buildings.find((b) => b.facility === target)?.incoming).toBe(
        points,
      );
    },
  );
  it("attenuates at two orthogonal steps, includes diagonal distance two, and stops at the boundary", () => {
    const source: Placement = { facility: "cafe", x: 2, y: 2 };
    for (const [x, y, points] of [
      [2, 1, 8],
      [4, 2, 4],
      [3, 1, 4],
      [5, 2, 0],
    ]) {
      const score = scorePark([source, { facility: "wheel", x, y }]);
      expect(
        score.buildings.find((b) => b.facility === "wheel")?.incoming,
      ).toBe(points);
    }
    expect(lotDistance({ x: 2, y: 2 }, { x: 2, y: 4 })).toBe(2);
    for (const facility of [
      "carousel",
      "wheel",
      "coaster",
      "cafe",
      "garden",
      "trees",
      "toilets",
    ] as Facility[]) {
      const solo = scorePark([{ facility, x: 2, y: 2 }]);
      expect(solo.effects).toEqual([]);
      expect(solo.neighborhood).toBe(0);
    }
  });
  it("gives every eligible neighbour its benefit exactly once without counting the source twice", () => {
    const score = scorePark([
      { facility: "cafe", x: 2, y: 2 },
      { facility: "wheel", x: 2, y: 1 },
      { facility: "carousel", x: 1, y: 2 },
      { facility: "coaster", x: 4, y: 2 },
    ]);
    expect(
      score.effects
        .filter((e) => e.source === "cafe")
        .map((e) => e.points)
        .sort(),
    ).toEqual([4, 8, 8]);
    expect(score.effects.filter((e) => e.source === e.target)).toEqual([]);
    expect(
      new Set(score.effects.map((e) => `${e.id}:${e.source}:${e.target}`)).size,
    ).toBe(score.effects.length);
    expect(score.total).toBe(
      score.buildings.reduce((sum, b) => sum + b.total, 0) +
        score.bonuses.reduce((sum, b) => sum + b.points, 0),
    );
  });
  it("makes noise and odor penalties real while adjacent trees halve noise only", () => {
    const p: Placement[] = [
      { facility: "coaster", x: 1, y: 2 },
      { facility: "cafe", x: 2, y: 2 },
    ];
    expect(
      scorePark(p).buildings.find((b) => b.facility === "cafe")?.total,
    ).toBe(6);
    const buffered = scorePark([...p, { facility: "trees", x: 2, y: 1 }]);
    expect(buffered.buildings.find((b) => b.facility === "cafe")?.total).toBe(
      17,
    );
    expect(buffered.effects.find((e) => e.id === "tree-buffer")).toMatchObject({
      source: "trees",
      target: "cafe",
      points: 6,
    });
    const odor = scorePark([
      { facility: "toilets", x: 1, y: 2 },
      { facility: "cafe", x: 2, y: 2 },
      { facility: "trees", x: 2, y: 1 },
    ]);
    expect(odor.effects.some((e) => e.id === "tree-buffer")).toBe(false);
    expect(odor.buildings.find((b) => b.facility === "cafe")?.total).toBe(15);
  });
  it("forecasts a cafe move that leaves its own score unchanged but reduces the neighbour score", () => {
    const p: Placement[] = [
      { facility: "wheel", x: 3, y: 4 },
      { facility: "cafe", x: 2, y: 4 },
    ];
    const move: ParkIntent = {
      action: "move",
      facility: "cafe",
      target: { x: 4, y: 2 },
      relation: "right_of",
      anchor: "fountain",
    };
    const forecast = previewParkIntent(p, move, 18);
    expect(forecast).toMatchObject({
      delta: -8,
      own_delta: 0,
      neighbor_delta: -8,
      park_delta: 0,
      changes: [{ facility: "wheel", points: -8 }],
    });
    expect(p[1]).toEqual({ facility: "cafe", x: 2, y: 4 });
    expect(forecast.after.total).toBe(
      scorePark(applyParkIntent(p, move, 18)).total,
    );
    expect(
      previewParkIntent(
        forecast.placements,
        {
          ...move,
          target: { x: 2, y: 4 },
          relation: "left_of",
          anchor: "wheel",
        },
        18,
      ).delta,
    ).toBe(8);
    const removed = previewParkIntent(p, { ...move, action: "remove" }, 18);
    expect(removed.delta).toBe(-26);
    expect(removed.neighbor_delta).toBe(-8);
  });
});
describe("persistent park commands", () => {
  it("saves both corner contexts server-side and rejects a valid sentence aimed at the wrong corner type", async () => {
    const f = await fixture(false);
    const inside: ParkIntent = {
      action: "build",
      facility: "garden",
      target: { x: 1, y: 1 },
      relation: "in_the_corner",
      anchor: "park",
    };
    const street: ParkIntent = {
      action: "build",
      facility: "cafe",
      target: { x: 5, y: 2 },
      relation: "at_the_corner",
      anchor: "junction",
    };
    expect((await execute(f, inside)).state.placements).toHaveLength(1);
    const saved = await execute(f, street);
    expect(saved.state.placements).toHaveLength(2);
    const wrong = {
      ...street,
      action: "move" as const,
      target: { x: 5, y: 1 },
    };
    expect(
      (await f.call(path + "/park-command", cmd(wrong, saved.state.revision)))
        .status,
    ).toBe(400);
    const relocated = await execute(f, {
      ...inside,
      action: "move",
      target: { x: 1, y: 5 },
    });
    expect(relocated.state.placements).toContainEqual({
      facility: "garden",
      x: 1,
      y: 5,
    });
  });
  it("saves only correct English, survives reload, rejects forged scores and generic completion", async () => {
    const f = await fixture(false);
    expect((await board(f)).placements).toEqual([]);
    expect(
      (await f.call(path + "/park-command", { ...cmd(), score: 9999 })).status,
    ).toBe(400);
    expect(
      (
        await f.call(path + "/complete", {
          version: 1,
          step_id: "park",
          request_id: crypto.randomUUID(),
        })
      ).status,
    ).toBe(400);
    const result = await execute(f);
    expect(result).toMatchObject({
      correct: true,
      changed: true,
      score_delta: 40,
      state: { remaining: 13, correct_commands: 1, revision: 1 },
    });
    expect(await board(f)).toEqual(result.state);
  });
  it("blocks answer swapping, persists feedback, requires flipped word cards, then retries original intent", async () => {
    const f = await fixture(false),
      body = cmd();
    body.tokens.reverse();
    const wrong = (await (
      await f.call(path + "/park-command", body)
    ).json()) as ParkResponse;
    expect(wrong).toMatchObject({
      correct: false,
      changed: false,
      state: {
        placements: [],
        remaining: 18,
        wrong_commands: 1,
        help: { phase: "reason" },
      },
    });
    expect((await f.call(path + "/park-command", cmd(build, 1))).status).toBe(
      409,
    );
    const help = async (values: Record<string, unknown>) => {
      const s = await board(f);
      return f.call(path + "/park-help", {
        version: 1,
        step_id: "park",
        request_id: crypto.randomUUID(),
        expected_revision: s.revision,
        ...values,
      });
    };
    await help({ action: "reason", reason: "vocabulary" });
    expect((await help({ action: "remember" })).status).toBe(400);
    for (let i = 0; i < 3; i++) {
      expect((await help({ action: "flip" })).status).toBe(200);
      expect((await help({ action: "remember" })).status).toBe(200);
    }
    const s = await board(f);
    expect(s.help).toBeNull();
    expect(s.retry_intent).toEqual(build);
    expect(
      (
        await f.call(
          path + "/park-command",
          cmd({ ...build, facility: "cafe" }, s.revision),
        )
      ).status,
    ).toBe(409);
    expect((await execute(f)).state.correct_commands).toBe(1);
    expect(
      f.db.native
        .prepare("SELECT COUNT(*) n FROM park_events WHERE reason='vocabulary'")
        .get()?.n,
    ).toBe(1);
  });
  it.each(["sentence", "attention"] as const)(
    "requires %s checks and keeps wrong checks inside support",
    async (reason) => {
      const f = await fixture(false),
        body = cmd();
      body.tokens.reverse();
      await f.call(path + "/park-command", body);
      const act = async (values: Record<string, unknown>) =>
        f.call(path + "/park-help", {
          version: 1,
          step_id: "park",
          request_id: crypto.randomUUID(),
          expected_revision: (await board(f)).revision,
          ...values,
        });
      await act({ action: "reason", reason });
      const failed = await act({
        action: "check",
        answer: reason === "attention" ? "There are" : "旋转木马",
      });
      expect((await failed.json()) as ParkResponse).toMatchObject({
        correct: false,
        state: { placements: [], help: { phase: "reason" } },
      });
      await act({ action: "reason", reason });
      const answers =
        reason === "attention" ? ["There is"] : ["摩天轮", "马路对面"];
      for (const answer of answers)
        expect((await act({ action: "check", answer })).status).toBe(200);
      expect((await board(f)).retry_intent).toEqual(build);
      expect((await execute(f)).correct).toBe(true);
    },
  );
  it("replays UUID exactly, rejects reused UUID and stale revisions, and serializes concurrent commands", async () => {
    const f = await fixture(false),
      body = cmd();
    const responses = await Promise.all([
      f.call(path + "/park-command", body),
      f.call(path + "/park-command", body),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await responses[0].json()).toEqual(await responses[1].json());
    expect(
      (await f.call(path + "/park-command", { ...body, duration_ms: 4000 }))
        .status,
    ).toBe(409);
    const next = placementOptions((await board(f)).placements, "cafe")[0];
    expect((await f.call(path + "/park-command", cmd(next, 0))).status).toBe(
      409,
    );
    const updates = await Promise.all([
      f.call(path + "/park-command", cmd(next, 1)),
      f.call(path + "/park-command", cmd(next, 1)),
    ]);
    expect(updates.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await board(f)).correct_commands).toBe(2);
    expect(
      f.db.native.prepare("SELECT COUNT(*) n FROM park_events").get()?.n,
    ).toBe(2);
  });
  it("marks the opening goal complete yet still allows further layout edits without accumulating points", async () => {
    const f = await fixture(false);
    await execute(f);
    for (const facility of ["carousel", "garden"] as Facility[]) {
      const s = await board(f);
      await execute(f, placementOptions(s.placements, facility)[0]);
    }
    const s = await board(f),
      move = placementOptions(s.placements, "wheel")[0];
    expect((await execute(f, move)).state.completed).toBe(true);
    const back = placementOptions((await board(f)).placements, "wheel").find(
      (o) => same(o.target, build.target),
    )!;
    const restored = await execute(f, back);
    expect(restored.state.score.total).toBe(s.score.total);
    expect(restored.state.completed).toBe(true);
    expect(
      f.db.native
        .prepare(
          "SELECT COUNT(*) n FROM column_step_progress WHERE column_id='sentence-park' AND completed_at IS NOT NULL",
        )
        .get()?.n,
    ).toBe(1);
    const remove = await execute(f, { ...build, action: "remove" });
    expect(remove.state.remaining).toBe(s.remaining + 5);
    expect(remove.state.completed).toBe(true);
  });
  it("uses real class-scoped participants with ties and points-to-next, isolates demo, and hides drafts from production", async () => {
    const f = await fixture(false);
    await execute(f);
    await execute(f, { ...build, facility: "coaster" }, "900002");
    await execute(f, { ...build, facility: "coaster" }, "111111");
    expect(
      (await parkRanking(f.env, "900001", config)).entries.map((r) => r.id),
    ).toEqual(["900001"]);
    f.db.native.exec("UPDATE students SET class_id='c1' WHERE id='900002'");
    // Rankings must use the same current scoring rules as the map, including
    // parks last saved before an influence-rule change.
    f.db.native.exec("UPDATE park_boards SET score=999999");
    expect(await parkRanking(f.env, "900001", config)).toMatchObject({
      rank: 2,
      needed: 11,
      entries: [
        { id: "900002", rank: 1 },
        { id: "900001", rank: 2 },
      ],
    });
    expect(
      (await parkRanking(f.env, "111111", config)).entries.map((r) => r.id),
    ).toEqual(["111111"]);
    await execute(
      f,
      { ...build, facility: "coaster", action: "remove" },
      "900002",
    );
    await execute(f, build, "900002");
    expect(await parkRanking(f.env, "900001", config)).toMatchObject({
      rank: 1,
      needed: null,
      entries: [{ rank: 1 }, { rank: 1 }],
    });
    const productionEnv = { ...f.env, APP_ENV: "production" };
    const cookie = (
      await newSession(
        new Request("http://localhost:18090"),
        productionEnv,
        "student",
        "900001",
      )
    ).split(";")[0];
    expect(
      (
        await handleApi(
          new Request("http://localhost:18090/api" + path, {
            headers: { cookie },
          }),
          productionEnv,
        )
      ).status,
    ).toBe(404);
  });
  it("isolates same-room whiteboard rankings, preserves main demo, and cascades panel reset", async () => {
    const f = await fixture(false),
      room = "test-park-room",
      now = Date.now();
    f.db.native
      .prepare("INSERT INTO whiteboard_rooms VALUES(?,?,?,?)")
      .run(room, "token", now, now + 99999);
    for (let i = 1; i <= 2; i++) {
      const id = "panel" + i;
      f.db.native
        .prepare(
          "INSERT INTO students(id,alias,pin_hash,salt,is_demo) VALUES(?,?,?, ?,1)",
        )
        .run(id, `${i}号同学`, "hash", "salt");
      f.db.native
        .prepare("INSERT INTO whiteboard_panels VALUES(?,?,?)")
        .run(room, i, id);
      const e = {
        ...f.env,
        WHITEBOARD: {
          room_id: room,
          student_id: id,
          created_at: now,
          expires_at: now + 99999,
        },
      };
      await getParkState(e, id, config);
      await submitPark(
        cmd(),
        "park-command",
        e,
        id,
        column.id,
        lesson,
        "park",
        config,
      );
    }
    await execute(f, build, "111111");
    const e = {
      ...f.env,
      WHITEBOARD: {
        room_id: room,
        student_id: "panel1",
        created_at: now,
        expires_at: now + 99999,
      },
    };
    expect(
      (await parkRanking(e, "panel1", config)).entries.map((r) => r.id),
    ).toEqual(["panel1", "panel2"]);
    expect(
      (await parkRanking(f.env, "111111", config)).entries.map((r) => r.id),
    ).toEqual(["111111"]);
    f.db.native.prepare("DELETE FROM students WHERE id=?").run("panel1");
    expect(
      f.db.native
        .prepare("SELECT COUNT(*) n FROM park_boards WHERE student_id='panel1'")
        .get()?.n,
    ).toBe(0);
    expect(
      f.db.native
        .prepare("SELECT COUNT(*) n FROM park_events WHERE student_id='panel1'")
        .get()?.n,
    ).toBe(0);
  });
});
function same(a: { x: number; y: number }, b: { x: number; y: number }) {
  return a.x === b.x && a.y === b.y;
}
