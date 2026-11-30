import { z } from "zod";
const pointSchema = z.object({
  x: z.number().int().min(0).max(7),
  y: z.number().int().min(0).max(7),
});
export const robotCommandSchema = z
  .object({
    direction: z.enum(["up", "down", "left", "right"]),
    repeat: z.number().int().min(1).max(6),
  })
  .strict();
export const robotProgramSchema = z
  .array(robotCommandSchema)
  .min(1)
  .max(12)
  .refine(
    (p) => p.reduce((n, c) => n + c.repeat, 0) <= 40,
    "一次最多运行 40 步",
  );
export const robotConfigSchema = z
  .object({
    width: z.number().int().min(3).max(6),
    height: z.number().int().min(3).max(6),
    start: pointSchema,
    target: pointSchema,
    target_label: z.string().min(1).max(60),
    clue: z.string().min(1).max(240),
    obstacles: z.array(pointSchema).max(25),
    landmarks: z
      .array(pointSchema.extend({ label: z.string().min(1).max(40) }))
      .max(12),
    starter_program: z.array(robotCommandSchema).max(12).default([]),
    allow_repeat: z.boolean().default(false),
    require_repeat: z.boolean().default(false),
  })
  .superRefine((c, ctx) => {
    const inside = (p: { x: number; y: number }) =>
      p.x < c.width && p.y < c.height;
    const same = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      a.x === b.x && a.y === b.y;
    if (
      [c.start, c.target, ...c.obstacles, ...c.landmarks].some(
        (p) => !inside(p),
      )
    )
      ctx.addIssue({ code: "custom", message: "校园坐标必须在网格内" });
    if (c.obstacles.some((p) => same(p, c.start) || same(p, c.target)))
      ctx.addIssue({ code: "custom", message: "起点和终点不能是障碍" });
    if (c.require_repeat && !c.allow_repeat)
      ctx.addIssue({ code: "custom", message: "重复挑战必须允许重复指令" });
  });
export type RobotConfig = z.infer<typeof robotConfigSchema>;
export type RobotCommand = z.infer<typeof robotCommandSchema>;
export type RobotResult = {
  correct: boolean;
  outcome: "goal" | "obstacle" | "edge" | "unfinished" | "repeat_needed";
  path: { x: number; y: number }[];
  steps: number;
  message: string;
};
export type RobotRun = { program: RobotCommand[]; result: RobotResult };
const delta = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
} as const;
export function simulateRobot(
  config: RobotConfig,
  input: unknown,
): RobotResult {
  const program = robotProgramSchema.parse(input);
  if (!config.allow_repeat && program.some((c) => c.repeat !== 1))
    throw new Error("本课先使用一步一格的指令");
  const path = [{ ...config.start }];
  const result = (
    outcome: RobotResult["outcome"],
    message: string,
  ): RobotResult => ({
    correct: outcome === "goal",
    outcome,
    path,
    steps: path.length - 1,
    message,
  });
  for (const command of program)
    for (let i = 0; i < command.repeat; i++) {
      const current = path[path.length - 1],
        d = delta[command.direction],
        next = { x: current.x + d[0], y: current.y + d[1] };
      if (
        next.x < 0 ||
        next.y < 0 ||
        next.x >= config.width ||
        next.y >= config.height
      )
        return result("edge", "走到地图外面了，检查这一步的方向。");
      if (config.obstacles.some((p) => p.x === next.x && p.y === next.y))
        return result("obstacle", "前面有障碍，试试绕一绕。");
      path.push(next);
    }
  const last = path[path.length - 1];
  if (last.x !== config.target.x || last.y !== config.target.y)
    return result("unfinished", "还没到目的地，调整指令再运行。");
  if (config.require_repeat && !program.some((c) => c.repeat >= 2))
    return result(
      "repeat_needed",
      "已经到达！再把相同方向的步骤合成一个重复指令。",
    );
  return result("goal", "到达目的地！");
}
