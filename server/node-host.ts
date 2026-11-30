import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { existsSync, statSync, createReadStream } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { Readable } from "node:stream";
import { handleApi } from "./api";
import type { Env } from "./env";

export const securityHeaders: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
};
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

export function toWebRequest(
  incoming: IncomingMessage,
  publicOrigin: string,
  trustedProxy: boolean,
) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming.headers))
    if (value !== undefined)
      headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  // The listener is loopback-only. Nginx overwrites X-Real-IP; never trust a
  // browser-supplied CF-Connecting-IP or Forwarded header on a non-CF host.
  const realIp = trustedProxy
    ? incoming.headers["x-real-ip"]
    : incoming.socket.remoteAddress;
  headers.set(
    "cf-connecting-ip",
    typeof realIp === "string" ? realIp : "loopback",
  );
  headers.delete("forwarded");
  headers.delete("x-forwarded-host");
  headers.delete("x-forwarded-proto");
  const origin = new URL(publicOrigin).origin;
  headers.set("host", new URL(origin).host);
  const method = incoming.method || "GET";
  // Concatenation keeps even //paths on this origin, unlike new URL(path, base).
  return new Request(origin + (incoming.url || "/"), {
    method,
    headers,
    ...(["GET", "HEAD"].includes(method)
      ? {}
      : {
          body: Readable.toWeb(incoming) as ReadableStream<Uint8Array>,
          duplex: "half",
        }),
  } as RequestInit);
}

export function createAppServer(
  env: Env,
  options: { origin: string; webRoot: string; trustedProxy?: boolean },
) {
  const webRoot = resolve(options.webRoot);
  return createServer(
    async (incoming: IncomingMessage, outgoing: ServerResponse) => {
      for (const [key, value] of Object.entries(securityHeaders))
        outgoing.setHeader(key, value);
      outgoing.setHeader("Cache-Control", "no-store");
      try {
        const request = toWebRequest(
          incoming,
          options.origin,
          options.trustedProxy === true,
        );
        const pathname = new URL(request.url).pathname;
        if (pathname === "/__weekly_health") {
          await env.DB.prepare("SELECT 1 AS ok").first();
          outgoing.setHeader("Content-Type", "application/json");
          outgoing.end(
            JSON.stringify({ ok: true, service: "weekly-learn", ai: "rules" }),
          );
          return;
        }
        if (pathname === "/api" || pathname.startsWith("/api/")) {
          const response = await handleApi(request, env);
          outgoing.statusCode = response.status;
          response.headers.forEach((value, key) =>
            outgoing.setHeader(key, value),
          );
          outgoing.end(Buffer.from(await response.arrayBuffer()));
          return;
        }
        if (!["GET", "HEAD"].includes(request.method)) {
          outgoing.writeHead(405).end();
          return;
        }
        const relative = decodeURIComponent(pathname);
        let file = resolve(webRoot, "." + relative);
        if (!file.startsWith(webRoot + sep) && file !== webRoot) {
          outgoing.writeHead(403).end();
          return;
        }
        if (relative.split("/").some((part) => part.startsWith("."))) {
          outgoing.writeHead(404).end();
          return;
        }
        if (!existsSync(file) || !statSync(file).isFile()) {
          if (extname(relative)) {
            outgoing.writeHead(404).end();
            return;
          }
          file = resolve(webRoot, "index.html");
        }
        outgoing.setHeader(
          "Content-Type",
          mime[extname(file)] || "application/octet-stream",
        );
        outgoing.setHeader("Content-Length", statSync(file).size);
        if (file.includes(`${sep}assets${sep}`))
          outgoing.setHeader(
            "Cache-Control",
            "public, max-age=31536000, immutable",
          );
        if (request.method === "HEAD") outgoing.end();
        else createReadStream(file).pipe(outgoing);
      } catch (error) {
        if (!outgoing.headersSent)
          outgoing.writeHead(500, { "Content-Type": "application/json" });
        outgoing.end(JSON.stringify({ error: "服务暂时不可用，请稍后再试" }));
        // Error messages can contain submitted values; omit them from production logs.
        console.error(
          "request_failed",
          error instanceof Error ? error.name : "Error",
        );
      }
    },
  );
}
