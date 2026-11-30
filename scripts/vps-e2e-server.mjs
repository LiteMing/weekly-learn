import { mkdirSync, writeFileSync } from "node:fs";
import { pbkdf2Sync } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const directory = resolve(`artifacts/vps-test-${Date.now()}`);
mkdirSync(directory, { recursive: true });
const salt = "abcdef0123456789abcdef0123456789";
writeFileSync(
  `${directory}/accounts.json`,
  JSON.stringify([
    {
      id: "999991",
      alias: "部署验证",
      salt,
      pin_hash: pbkdf2Sync("829371", salt, 100000, 32, "sha256").toString(
        "hex",
      ),
    },
    {
      id: "111111",
      alias: "演示体验",
      salt,
      pin_hash: pbkdf2Sync("111111", salt, 100000, 32, "sha256").toString(
        "hex",
      ),
    },
  ]),
);
const env = {
  ...process.env,
  DATABASE_PATH: `${directory}/test.sqlite`,
  RELEASE_ROOT: resolve("artifacts/vps-release"),
  PUBLIC_ORIGIN: "http://127.0.0.1:18089",
  PORT: "18089",
  TEACHER_PASSWORD: "Local-test-teacher-2026!",
  ACCOUNTS_IMPORT: `${directory}/accounts.json`,
};
execFileSync(process.execPath, ["artifacts/vps-release/server.mjs", "--init"], {
  env,
  stdio: "inherit",
});
// This disposable fixture alone creates a demo; production initialization never does.
const database = new DatabaseSync(env.DATABASE_PATH);
database.exec("UPDATE students SET is_demo=1 WHERE id='111111'");
if (process.env.VPS_TEST_SHOP_CREDIT === "1") {
  database
    .prepare(
      `INSERT INTO student_wallet_entries(student_id,kind,source_key,amount,created_at)
    VALUES ('111111','preview_credit','shop-test',180,?)`,
    )
    .run(Date.now());
}
// The deployed site already has published columns; reproduce that state locally.
database.exec(
  "UPDATE learning_columns SET content=json_set(content,'$.status','published'); UPDATE column_lessons SET status='published',content=json_set(content,'$.status','published')",
);
database.close();
const child = spawn(process.execPath, ["artifacts/vps-release/server.mjs"], {
  env,
  stdio: "inherit",
});
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    child.kill();
    process.exit();
  });
process.on("exit", () => child.kill());
child.on("exit", (code) => process.exit(code || 0));
