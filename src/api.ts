import { whiteboardHeader } from "./whiteboard-context";

export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
    keepalive?: boolean;
  },
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: "same-origin",
    signal: options?.signal,
    keepalive: options?.keepalive,
    method: options?.method || "GET",
    headers: {
      ...(whiteboardHeader ? { "X-Whiteboard-Panel": whiteboardHeader } : {}),
      ...(options?.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    ...(options?.body !== undefined
      ? {
          body: JSON.stringify(options.body),
        }
      : {}),
  });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/"))
      window.dispatchEvent(new Event("session-expired"));
    throw new RequestError(
      response.status,
      data.error || "请求失败，请稍后再试",
    );
  }
  return data;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "暂时没有完成，请稍后重试";
// getRandomValues also works on a phone opening a local HTTP/LAN preview,
// where crypto.randomUUID is not exposed by the browser.
export function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function download(
  name: string,
  text: string,
  type = "application/json;charset=utf-8",
) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
