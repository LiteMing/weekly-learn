import { describe, expect, it } from "vitest";
import { handleApi } from "../../server/api";
import type { Env } from "../../server/env";

const localOrigins = [
  "http://127.0.0.1:5174",
  "http://127.0.0.1:5175",
  "http://localhost:5174",
  "http://localhost:5175",
];
const apiOrigin = "http://127.0.0.1:8789";

function logout(
  origin: string,
  environment: string | undefined = "local",
  site = "same-origin",
) {
  // Logout without a cookie exercises the write guard without accessing D1.
  return handleApi(
    new Request(`${apiOrigin}/api/auth/logout`, {
      method: "POST",
      headers: { Origin: origin, "Sec-Fetch-Site": site },
    }),
    { APP_ENV: environment } as Env,
  );
}

describe("API mutation origins", () => {
  it("accepts both explicit local frontend hostnames and ports", async () => {
    for (const origin of localOrigins)
      expect((await logout(origin)).status, origin).toBe(200);
  });

  it("keeps local proxy exceptions disabled outside local mode", async () => {
    for (const environment of ["production", ""]) {
      for (const origin of localOrigins) {
        const response = await logout(origin, environment);
        expect(response.status, `${environment}: ${origin}`).toBe(403);
        expect(await response.json()).toEqual({ error: "请求来源不匹配" });
      }
    }
  });

  it("rejects other ports, protocols, unrelated and lookalike origins", async () => {
    for (const origin of [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "https://localhost:5174",
      "http://localhost.unrelated.example:5174",
      "http://sub.localhost:5174",
      "https://unrelated.example",
      "null",
    ])
      expect((await logout(origin)).status, origin).toBe(403);
  });

  it("still rejects cross-site requests from allowed local origins", async () => {
    for (const origin of localOrigins) {
      const response = await logout(origin, "local", "cross-site");
      expect(response.status, origin).toBe(403);
      expect(await response.json()).toEqual({ error: "不接受跨站请求" });
    }
  });

  it("continues accepting same-origin production requests", async () => {
    expect((await logout(apiOrigin, "production")).status).toBe(200);
  });
});
