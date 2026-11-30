export interface Env {
  DB: D1Database;
  APP_ENV?: string;
  TEACHER_PASSWORD?: string;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  scheduleBackground?: (task: Promise<unknown>) => void;
  WHITEBOARD?: {
    room_id: string;
    student_id: string;
    created_at: number;
    expires_at: number;
  };
}
export type Session = {
  role: "student" | "teacher";
  student_id: string | null;
  token_hash: string;
};
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function json(value: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}
export async function readJson(request: Request) {
  if (!(request.headers.get("content-type") || "").includes("application/json"))
    throw new ApiError(415, "请提交 JSON 格式的数据");
  if (Number(request.headers.get("content-length")) > 150000)
    throw new ApiError(413, "内容过大，请限制在 150 KB 内");
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "请求内容为空");
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 150000) {
      await reader.cancel();
      throw new ApiError(413, "内容过大，请限制在 150 KB 内");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ApiError(400, "JSON 格式有误，请检查逗号、引号和括号");
  }
}
