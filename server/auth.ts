import { ApiError, type Env, type Session } from "./env";
const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
export async function sha256(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
export async function pinHash(pin: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: encoder.encode(salt),
        iterations: 100000,
        hash: "SHA-256",
      },
      key,
      256,
    ),
  );
}
export async function safeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
export async function session(
  request: Request,
  env: Env,
  role?: "teacher" | "student",
): Promise<Session> {
  const token = request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)wl_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) throw new ApiError(401, "请先登录");
  const row = await env.DB.prepare(
    "SELECT token_hash, role, student_id FROM sessions WHERE token_hash=? AND expires_at>?",
  )
    .bind(await sha256(token), Date.now())
    .first<Session>();
  if (!row) throw new ApiError(401, "登录已过期，请重新登录");
  if (role && role !== row.role)
    throw new ApiError(403, "此操作需要对应身份登录");
  return env.WHITEBOARD
    ? { ...row, student_id: env.WHITEBOARD.student_id }
    : row;
}

// Information pages are available to every signed-in account. Management
// routes, including all mutations and raw answer banks, retain teacher auth.
const informationReads = new Set([
  "/api/teacher/classes",
  "/api/teacher/report",
  "/api/teacher/review",
  "/api/teacher/term",
  "/api/teacher/ladder/summary",
  "/api/teacher/columns",
  "/api/teacher/columns/catalog",
]);
export async function teacherAccess(request: Request, env: Env) {
  const path = new URL(request.url).pathname.replace(/\/$/, "");
  const informationRead =
    request.method === "GET" &&
    (informationReads.has(path) || studentProfilePath.test(path));
  return session(request, env, informationRead ? undefined : "teacher");
}

export const studentProfilePath =
  /^\/api\/teacher\/student\/(\d{2,6})\/profile\/?$/;
export async function newSession(
  request: Request,
  env: Env,
  role: Session["role"],
  studentId: string | null,
) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...bytes].map((v) => v.toString(16).padStart(2, "0")).join("");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at<?").bind(Date.now()),
    env.DB.prepare(
      "INSERT INTO sessions(token_hash,role,student_id,expires_at) VALUES(?,?,?,?)",
    ).bind(await sha256(token), role, studentId, Date.now() + 8 * 3600000),
  ]);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `wl_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800${secure}`;
}
export async function limitLogin(request: Request, env: Env, identity: string) {
  const ipHash = await sha256(
    request.headers.get("cf-connecting-ip") || "local",
  );
  const window = Math.floor(Date.now() / 900000);
  const query =
    "INSERT INTO auth_limits(bucket,calls,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET calls=calls+1 RETURNING calls";
  // Shared school/household NAT must not lock a whole class out after 30 logins.
  const ipCount = await env.DB.prepare(query)
    .bind(`ip:${ipHash}:${window}`, Date.now() + 900000)
    .first<{ calls: number }>();
  const scope = await sha256(`${ipHash}:${identity}`);
  const accountCount = await env.DB.prepare(query)
    .bind(`account:${scope}:${window}`, Date.now() + 900000)
    .first<{ calls: number }>();
  await env.DB.prepare("DELETE FROM auth_limits WHERE expires_at<?")
    .bind(Date.now())
    .run();
  if ((ipCount?.calls || 0) > 200 || (accountCount?.calls || 0) > 10)
    throw new ApiError(429, "登录尝试较多，请 15 分钟后再试");
}
