import { mkdirSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { pbkdf2Sync } from "node:crypto";
import { SqliteDatabase } from "../server/sqlite";
import { migrate, seedProduction, importAccounts } from "../server/production";
import { createAppServer } from "../server/node-host";
import { weekSchema } from "../shared/content";
import { learningColumnSchema } from "../shared/columns";
import { columnSeedStatements } from "./column-seed.mjs";

const path = resolve(
  process.env.PREVIEW_DB || "artifacts/u3-preview/preview.sqlite",
);
mkdirSync(dirname(path), { recursive: true });
const db = new SqliteDatabase(path);
migrate(db, resolve("migrations"));
seedProduction(db, resolve("content"));
const weekFile =
  process.env.PREVIEW_WEEK_FILE || "content/u3-consolidation-week.json";
const week = weekSchema.parse(JSON.parse(readFileSync(weekFile, "utf8")));
const column = learningColumnSchema.parse(
  JSON.parse(readFileSync("content/campus-robot-column.json", "utf8")),
);
const parkColumn = learningColumnSchema.parse(
  JSON.parse(readFileSync("content/sentence-park-column.json", "utf8")),
);
db.transaction(() => {
  const existing = db.native
    .prepare("SELECT content FROM weeks WHERE id=?")
    .get(week.week_id);
  if (existing && existing.content !== JSON.stringify(week))
    throw new Error(
      "Preview content changed: use a new week ID or a fresh PREVIEW_DB.",
    );
  db.native
    .prepare("INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(?,?,?)")
    .run(week.week_id, JSON.stringify(week), Date.now());
  db.native
    .prepare("UPDATE settings SET value=? WHERE key='active_week'")
    .run(week.week_id);
  for (const { sql, values } of columnSeedStatements([column, parkColumn]))
    db.native.prepare(sql).run(...values);
  const legacy = db.native
    .prepare("SELECT content FROM learning_columns WHERE id='campus-robot'")
    .get();
  if (legacy)
    db.native
      .prepare("UPDATE learning_columns SET content=? WHERE id='campus-robot'")
      .run(JSON.stringify({ ...JSON.parse(legacy.content), hidden: true }));
});
const salt = "d83dcba6db9264bc8470b6ad47f09b85";
const accounts = ["111111", "900001", "900002"].map((id) => ({
  id,
  alias:
    id === "111111"
      ? "演示体验"
      : id === "900001"
        ? "本地体验一"
        : "本地体验二",
  salt,
  pin_hash: pbkdf2Sync("111111", salt, 100000, 32, "sha256").toString("hex"),
}));
// importAccounts deliberately accepts real accounts only. An existing demo is
// checked separately so restarting this isolated preview retains its progress.
const demo = db.native
  .prepare("SELECT salt,pin_hash FROM students WHERE id='111111'")
  .get();
if (
  demo &&
  (demo.salt !== accounts[0].salt || demo.pin_hash !== accounts[0].pin_hash)
)
  throw new Error(
    "Existing preview demo credentials differ. Choose a new PREVIEW_DB.",
  );
importAccounts(
  db,
  accounts.filter((account) => account.id !== "111111" || !demo),
);
db.native.exec("UPDATE students SET is_demo=1 WHERE id='111111'");
if (process.env.PREVIEW_SHOP_CREDIT === "1") {
  const creditAmount = Number(process.env.PREVIEW_SHOP_COINS || 180);
  db.native
    .prepare(
      `INSERT OR IGNORE INTO student_wallet_entries(student_id,kind,source_key,amount,created_at)
    VALUES ('111111','preview_credit','cosmetics-preview',?,?)`,
    )
    .run(creditAmount, Date.now());
  db.native
    .prepare(
      `INSERT OR IGNORE INTO student_wallet_entries(student_id,kind,source_key,amount,created_at)
    VALUES ('900001','preview_credit','cosmetics-preview',?,?)`,
    )
    .run(creditAmount, Date.now());
  const now = Date.now();
  db.native
    .prepare(
      `INSERT OR IGNORE INTO ladder_seasons(id,starts_at,ends_at,bank_content,settled_at)
       VALUES ('2026-11-16',?,?,'{}',?)`,
    )
    .run(now - 10 * 86400000, now - 3 * 86400000, now - 3 * 86400000);
  db.native
    .prepare(
      `INSERT OR IGNORE INTO ladder_rewards(season_id,student_id,rank,rating,points,created_at)
       VALUES ('2026-11-16','111111',2,620,60,?)`,
    )
    .run(now);
}
const port = Number(process.env.API_PORT || 18090);
// Vite is the browser-facing origin and proxies /api to this loopback listener.
const server = createAppServer(
  { DB: db.asD1(), APP_ENV: "local", TEACHER_PASSWORD: "local-preview-only" },
  {
    origin: `http://127.0.0.1:${process.env.VITE_PORT || 5176}`,
    webRoot: resolve("dist"),
  },
);
server.listen(port, "127.0.0.1", () =>
  console.log(`Local preview API: http://127.0.0.1:${port} (isolated SQLite)`),
);
function stop() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
