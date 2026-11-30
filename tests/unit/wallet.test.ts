import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SqliteDatabase } from "../../server/sqlite";
import { walletPage } from "../../server/wallet";

it("migrates historical season rewards and grants one first win for each Beijing date", async () => {
  const db = new SqliteDatabase(":memory:");
  const migration = "0016_student_wallet.sql";
  try {
    for (const file of readdirSync("migrations").sort()) {
      if (file < migration)
        db.native.exec(readFileSync(join("migrations", file), "utf8"));
    }
    const beforeMidnight = Date.parse("2026-11-23T23:59:58+08:00");
    db.native
      .exec(`INSERT INTO students(id,alias,pin_hash,salt) VALUES ('01','测试','hash','salt');
      INSERT INTO ladder_seasons VALUES ('test',0,9999999999999,'{}',NULL);
      INSERT INTO ladder_rewards VALUES ('test','01',1,10,100,${beforeMidnight - 1000});`);
    db.native.exec(readFileSync(join("migrations", migration), "utf8"));
    const env = { DB: db.asD1() };
    async function ledger(before = Number.MAX_SAFE_INTEGER) {
      return walletPage(env, "01", before);
    }
    expect(await ledger()).toMatchObject({
      wallet: { balance: 100 },
      entries: [{ kind: "ladder_rank_reward", amount: 100 }],
    });
    const issue = db.native
      .prepare(`INSERT INTO ladder_tickets(id,student_id,season_id,question_id,pool,mode,day,question_content,issued_at,expires_at)
      VALUES (?,'01','test','test','core','ranked','test','{}',0,9999999999999)`);
    const finish = db.native.prepare(
      "UPDATE ladder_tickets SET submitted_at=?, correct=1 WHERE id=?",
    );
    for (let index = 0; index < 21; index++) {
      const id = String(index);
      issue.run(id);
      finish.run(index < 2 ? beforeMidnight : beforeMidnight + 2000, id);
    }
    finish.run(beforeMidnight + 2000, "20");
    const first = await ledger();
    const rest = await ledger(first.next_cursor!);
    expect(first.wallet.balance).toBe(161);
    expect(first.entries).toHaveLength(20);
    expect(rest.next_cursor).toBeNull();
    const entries = [...first.entries, ...rest.entries];
    expect(
      entries.filter((entry) => entry.kind === "ladder_correct"),
    ).toHaveLength(21);
    expect(
      entries.filter((entry) => entry.kind === "ladder_first_win"),
    ).toHaveLength(2);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(24);
  } finally {
    db.close();
  }
});
