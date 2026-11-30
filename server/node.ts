import { readFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { SqliteDatabase } from "./sqlite";
import { migrate, seedProduction, importAccounts } from "./production";
import { createAppServer } from "./node-host";

const root = resolve(process.env.RELEASE_ROOT || process.cwd());
const dbPath = process.env.DATABASE_PATH;
if (!dbPath) throw new Error("DATABASE_PATH is required");
mkdirSync(dirname(dbPath), { recursive: true });
const db = new SqliteDatabase(dbPath);
if (process.argv.includes("--init")) {
  migrate(db, resolve(root, "migrations"));
  const content = seedProduction(db, resolve(root, "content"));
  const accounts = process.env.ACCOUNTS_IMPORT
    ? importAccounts(
        db,
        JSON.parse(readFileSync(process.env.ACCOUNTS_IMPORT, "utf8")),
      )
    : { added: 0, matched: 0 };
  db.close();
  console.log(JSON.stringify({ initialized: true, ...content, accounts }));
} else {
  const origin = process.env.PUBLIC_ORIGIN;
  const teacherPassword = process.env.TEACHER_PASSWORD;
  if (!origin || new URL(origin).origin !== origin)
    throw new Error(
      "PUBLIC_ORIGIN must be an explicit origin without a trailing slash",
    );
  if (
    !teacherPassword ||
    teacherPassword.length < 12 ||
    teacherPassword === "Teacher-demo-2026!"
  )
    throw new Error("A production teacher password is required");
  const port = Number(process.env.PORT || 18080);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  const server = createAppServer(
    {
      DB: db.asD1(),
      APP_ENV: "production",
      TEACHER_PASSWORD: teacherPassword,
      // AI is deliberately disabled for this initial VPS deployment.
    },
    {
      origin,
      webRoot: resolve(root, "dist"),
      trustedProxy: process.env.TRUST_PROXY === "nginx-loopback",
    },
  );
  server.listen(port, "127.0.0.1", () =>
    console.log(`weekly-learn listening on loopback:${port}`),
  );
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
