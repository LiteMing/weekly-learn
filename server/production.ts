import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { weekSchema } from "../shared/content";
import { termPlanSchema } from "../shared/term";
import { ladderBankSchema } from "../shared/ladder";
import { SqliteDatabase } from "./sqlite";
import { learningColumnSchema } from "../shared/columns";
import { columnSeedStatements } from "../scripts/column-seed.mjs";

export function migrate(db: SqliteDatabase, directory: string) {
  db.native.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL)",
  );
  for (const name of readdirSync(directory)
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort()) {
    const sql = readFileSync(join(directory, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previous = db.native
      .prepare("SELECT checksum FROM schema_migrations WHERE name=?")
      .get(name);
    if (previous) {
      if (previous.checksum !== checksum)
        throw new Error(`Applied migration changed: ${name}`);
      continue;
    }
    db.transaction(() => {
      db.native.exec(sql);
      db.native
        .prepare("INSERT INTO schema_migrations VALUES(?,?,?)")
        .run(name, checksum, Date.now());
    });
  }
}

export function seedProduction(db: SqliteDatabase, contentDirectory: string) {
  const read = (name: string) =>
    JSON.parse(readFileSync(join(contentDirectory, name), "utf8"));
  const week = weekSchema.parse(read("demo-week.json"));
  const next = weekSchema.parse(read("demo-next-week.json"));
  const past = z.array(weekSchema).parse(read("foundation-weeks.json"));
  const term = termPlanSchema.parse(read("term-plan.json"));
  const bank = ladderBankSchema.parse(read("ladder-bank.json"));
  const columns = z
    .array(learningColumnSchema)
    .parse(read("learning-columns.json"));
  const now = Date.now();
  db.transaction(() => {
    for (const { sql, values } of columnSeedStatements(columns, now))
      db.native.prepare(sql).run(...values);
    for (const item of [...past, week])
      db.native
        .prepare(
          "INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(?,?,?)",
        )
        .run(
          item.week_id,
          JSON.stringify(item),
          now -
            (item === week ? 0 : (8 - item.study_plan!.study_week) * 86400000),
        );
    db.native
      .prepare("INSERT OR IGNORE INTO term_plans VALUES(?,?,?,?)")
      .run(term.term_id, JSON.stringify(term), now, now);
    db.native
      .prepare("INSERT OR IGNORE INTO ladder_banks VALUES(?,?,?)")
      .run(bank.bank_id, JSON.stringify(bank), now);
    for (const [key, value] of Object.entries({
      active_week: week.week_id,
      active_term: term.term_id,
      planned_weeks: JSON.stringify([next]),
      next_ladder_bank: bank.bank_id,
    }))
      db.native
        .prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)")
        .run(key, value);
  });
  return { weeks: past.length + 1, ladder_questions: bank.questions.length };
}

const accountSchema = z
  .array(
    z
      .object({
        id: z.string().regex(/^\d{2,6}$/),
        alias: z.string().min(1).max(80),
        salt: z.string().regex(/^[a-f0-9]{32}$/),
        pin_hash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
  )
  .max(2000);

/** Import hashes only; never accept names or plaintext PINs in a release. */
export function importAccounts(db: SqliteDatabase, input: unknown) {
  const accounts = accountSchema.parse(input);
  if (new Set(accounts.map((account) => account.id)).size !== accounts.length)
    throw new Error("Duplicate account IDs");
  return db.transaction(() => {
    let added = 0;
    for (const account of accounts) {
      const existing = db.native
        .prepare("SELECT pin_hash,salt,is_demo FROM students WHERE id=?")
        .get(account.id);
      if (existing) {
        if (
          existing.pin_hash !== account.pin_hash ||
          existing.salt !== account.salt ||
          existing.is_demo !== 0
        )
          throw new Error(
            "Existing account does not match the import; no accounts changed",
          );
        continue;
      }
      db.native
        .prepare(
          "INSERT INTO students(id,alias,pin_hash,salt,is_demo) VALUES(?,?,?,?,0)",
        )
        .run(account.id, account.alias, account.pin_hash, account.salt);
      added++;
    }
    return { added, matched: accounts.length - added };
  });
}
