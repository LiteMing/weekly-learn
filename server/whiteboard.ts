import { z } from "zod";
import { session, sha256 } from "./auth";
import { ApiError, json, readJson, type Env } from "./env";

const tokenSchema = z.string().uuid();
type Room = {
  id: string;
  owner_token_hash: string;
  created_at: number;
  expires_at: number;
};

async function owner(request: Request, env: Env) {
  const user = await session(request, env, "student");
  const demo = await env.DB.prepare("SELECT is_demo FROM students WHERE id=?")
    .bind(user.student_id)
    .first<{ is_demo: number }>();
  if (user.student_id !== "900000" || demo?.is_demo !== 1)
    throw new ApiError(403, "请使用演示入口打开多人刷题");
  return user;
}

// A stable, session-bound handle also works after the browser loses tab storage.
async function resumeToken(ownerHash: string) {
  const h = await sha256(`whiteboard-resume:${ownerHash}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

async function latestRoom(env: Env, ownerHash: string) {
  return env.DB.prepare(
    "SELECT * FROM whiteboard_rooms WHERE owner_token_hash=? AND expires_at>? ORDER BY created_at DESC,id DESC LIMIT 1",
  )
    .bind(ownerHash, Date.now())
    .first<Room>();
}

async function roomFor(request: Request, env: Env, token: string) {
  const user = await owner(request, env);
  const room =
    token === (await resumeToken(user.token_hash))
      ? await latestRoom(env, user.token_hash)
      : await env.DB.prepare(
          "SELECT * FROM whiteboard_rooms WHERE id=? AND owner_token_hash=? AND expires_at>?",
        )
          .bind(await sha256(token), user.token_hash, Date.now())
          .first<Room>();
  if (!room) throw new ApiError(410, "这次白板练习已结束，请重新打开多人刷题");
  return room;
}

// Only expired classroom data is purged; all ordinary accounts and learning rows remain intact.
export async function cleanWhiteboards(env: Env) {
  const now = Date.now();
  const expired =
    "SELECT id FROM whiteboard_rooms WHERE expires_at<=? OR NOT EXISTS(SELECT 1 FROM sessions WHERE token_hash=owner_token_hash AND expires_at>?)";
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM students WHERE id IN (SELECT student_id FROM whiteboard_panels WHERE room_id IN (${expired}))`,
    ).bind(now, now),
    env.DB.prepare(
      `DELETE FROM ladder_seasons WHERE id IN (SELECT 'whiteboard-'||id FROM whiteboard_rooms WHERE id IN (${expired}))`,
    ).bind(now, now),
    env.DB.prepare(
      `DELETE FROM whiteboard_rooms WHERE id IN (${expired})`,
    ).bind(now, now),
  ]);
}

function panelStatements(
  env: Env,
  roomId: string,
  slot: number,
  studentId: string,
) {
  return [
    env.DB.prepare(
      "INSERT OR IGNORE INTO students(id,alias,pin_hash,salt,is_demo) VALUES(?,?,?,?,1)",
    ).bind(
      studentId,
      `${slot}号同学`,
      crypto.randomUUID(),
      crypto.randomUUID(),
    ),
    env.DB.prepare(
      "INSERT OR IGNORE INTO whiteboard_panels(room_id,slot,student_id) VALUES(?,?,?)",
    ).bind(roomId, slot, studentId),
  ];
}

export async function openWhiteboard(request: Request, env: Env) {
  const user = await owner(request, env);
  const { room_token, resume } = z
    .object({ room_token: tokenSchema, resume: z.boolean().optional() })
    .strict()
    .parse(await readJson(request));
  await cleanWhiteboards(env);
  let token = room_token;
  let id = await sha256(token);
  const existing = await env.DB.prepare(
    "SELECT * FROM whiteboard_rooms WHERE id=?",
  )
    .bind(id)
    .first<Room>();
  if (existing && existing.owner_token_hash !== user.token_hash)
    throw new ApiError(409, "请重新打开多人刷题");
  if (!existing && resume) {
    token = await resumeToken(user.token_hash);
    const previous = await latestRoom(env, user.token_hash);
    if (previous)
      return json({
        ok: true,
        room_token: token,
        expires_at: previous.expires_at,
      });
    id = await sha256(token);
  }
  if (!existing) {
    const count = await env.DB.prepare(
      "SELECT COUNT(*) n FROM whiteboard_rooms WHERE owner_token_hash=?",
    )
      .bind(user.token_hash)
      .first<{ n: number }>();
    if (!resume && (count?.n || 0) >= 3)
      throw new ApiError(429, "白板已打开，请返回原来的白板页面");
    const login = await env.DB.prepare(
      "SELECT expires_at FROM sessions WHERE token_hash=?",
    )
      .bind(user.token_hash)
      .first<{ expires_at: number }>();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO whiteboard_rooms VALUES(?,?,?,?)",
      ).bind(
        id,
        user.token_hash,
        now,
        Math.min(login!.expires_at, now + 8 * 3600000),
      ),
      ...[1, 2, 3].flatMap((slot) =>
        panelStatements(env, id, slot, `whiteboard:${id}:${slot}`),
      ),
    ]);
  }
  const room = await roomFor(request, env, token);
  return json({ ok: true, room_token: token, expires_at: room.expires_at });
}

export async function resetWhiteboardPanel(request: Request, env: Env) {
  const { room_token, slot } = z
    .object({ room_token: tokenSchema, slot: z.number().int().min(1).max(3) })
    .strict()
    .parse(await readJson(request));
  const room = await roomFor(request, env, room_token);
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM students WHERE id=(SELECT student_id FROM whiteboard_panels WHERE room_id=? AND slot=?)",
    ).bind(room.id, slot),
    ...panelStatements(env, room.id, slot, `whiteboard:${crypto.randomUUID()}`),
  ]);
  return json({ ok: true });
}

export async function whiteboardEnvironment(
  request: Request,
  env: Env,
): Promise<Env> {
  const value = request.headers.get("x-whiteboard-panel");
  if (!value) return env;
  const match = /^([\da-f-]{36}):([123])$/.exec(value);
  if (!match || !tokenSchema.safeParse(match[1]).success)
    throw new ApiError(403, "白板面板无效，请重新打开");
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  if (
    !/^\/api\/(?:config|learning-path|week|calendar|memory|review|answer|answer-sync|ai-grade|ladder|columns|practice-support|similar-practice)(?:\/|$)/.test(
      path,
    ) &&
    path !== "/api/auth/me"
  )
    throw new ApiError(403, "请返回主页面进行此操作");
  const room = await roomFor(request, env, match[1]);
  const panel = await env.DB.prepare(
    "SELECT student_id FROM whiteboard_panels WHERE room_id=? AND slot=?",
  )
    .bind(room.id, Number(match[2]))
    .first<{ student_id: string }>();
  if (!panel) throw new ApiError(410, "这个学习面板已结束，请重新打开");
  return {
    ...env,
    // Whiteboard work stays in a classroom scope, including writing checks and ladder scores.
    AI_API_KEY: undefined,
    WHITEBOARD: {
      room_id: room.id,
      student_id: panel.student_id,
      created_at: room.created_at,
      expires_at: room.expires_at,
    },
  };
}
