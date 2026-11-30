import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { refreshFoundationContent } from "./foundation-release.mjs";
import { columnSeedStatements } from "./column-seed.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const cli = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);
const persist = process.env.WRANGLER_PERSIST_TO
  ? ["--persist-to", process.env.WRANGLER_PERSIST_TO]
  : [];
const run = (args) => {
  try {
    execFileSync(process.execPath, [cli, ...args, ...persist], {
      stdio: "pipe",
      cwd: root,
    });
  } catch (error) {
    process.stderr.write(error.stderr || error.stdout || error.message);
    throw new Error("本地数据库准备失败");
  }
};
if (!existsSync(".dev.vars")) {
  writeFileSync(".dev.vars", readFileSync(".dev.vars.example"));
  console.log("已生成本地 .dev.vars（仅限本机演示）。");
}
run(["d1", "migrations", "apply", "weekly-learn", "--local"]);
mkdirSync(".wrangler", { recursive: true });
refreshFoundationContent({ cli, persist, root });
const week = JSON.parse(readFileSync("content/demo-week.json", "utf8"));
const nextWeek = JSON.parse(
  readFileSync("content/demo-next-week.json", "utf8"),
);
const ladderBank = JSON.parse(readFileSync("content/ladder-bank.json", "utf8"));
const termPlan = JSON.parse(readFileSync("content/term-plan.json", "utf8"));
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const now = Date.now();
const sql = [
  ...columnSeedStatements(
    JSON.parse(readFileSync("content/learning-columns.json", "utf8")),
    now,
  )
    .map(({ sql, values }) => {
      let index = 0;
      return sql.replaceAll("?", () =>
        typeof values[index] === "number"
          ? String(values[index++])
          : quote(values[index++]),
      );
    })
    .map((statement) => statement + ";"),
  `INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(${quote(week.week_id)},${quote(JSON.stringify(week))},${now});`,
  `INSERT OR IGNORE INTO settings(key,value) VALUES('active_week',${quote(week.week_id)});`,
  // 学期大纲只在首次初始化时写入，不覆盖教师已保存的编排。
  `INSERT OR IGNORE INTO term_plans(id,content,created_at,updated_at) VALUES(${quote(termPlan.term_id)},${quote(JSON.stringify(termPlan))},${now},${now});`,
  `INSERT OR IGNORE INTO settings(key,value) VALUES('active_term',${quote(termPlan.term_id)});`,
  // Add planning metadata only; never replace questions or reset saved attempts.
  `UPDATE weeks SET content=json_insert(content,'$.study_plan',json(${quote(JSON.stringify(week.study_plan))})) WHERE id=${quote(week.week_id)} AND json_extract(content,'$.source_status')='demo';`,
  `INSERT OR IGNORE INTO settings(key,value) VALUES('planned_weeks',${quote(JSON.stringify([nextWeek]))});`,
  // Upgrade only our original demo, never overwrite a teacher-published week or its attempts.
  `UPDATE settings SET value=${quote(week.week_id)} WHERE key='active_week' AND value='demo-G7-U3-W1';`,
  // An unused default season can adopt the new demo; any started season remains immutable.
  `UPDATE ladder_seasons SET bank_content=${quote(JSON.stringify(ladderBank))} WHERE settled_at IS NULL AND ends_at>${now} AND json_extract(bank_content,'$.bank_id')='demo-ladder-v1' AND NOT EXISTS(SELECT 1 FROM ladder_tickets t WHERE t.season_id=ladder_seasons.id) AND NOT EXISTS(SELECT 1 FROM ladder_previews p WHERE p.season_id=ladder_seasons.id) AND NOT EXISTS(SELECT 1 FROM ladder_entries e WHERE e.season_id=ladder_seasons.id);`,
];
// A local preview account, matching the explicitly requested demonstration login.
{
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync("900000", salt, 100_000, 32, "sha256").toString(
    "hex",
  );
  sql.push(
    `INSERT OR IGNORE INTO students(id,alias,pin_hash,salt,is_demo) VALUES('900000','演示体验',${quote(hash)},${quote(salt)},1);`,
  );
}
const demoSeedKey = `demo_seeded:${week.week_id}`;
const aliases = [
  "卡皮巴拉",
  "小海獭",
  "赤狐",
  "雪鸮",
  "小熊猫",
  "水豚",
  "海豚",
  "白鲸",
  "松鼠",
  "树懒",
  "企鹅",
  "小鹿",
  "浣熊",
  "考拉",
  "刺猬",
];
const questions = [...week.stage1_base, ...week.stage2_grammar];
for (let i = 1; i <= 15; i++) {
  const id = String(i).padStart(2, "0");
  const pin = i === 1 ? "2468" : String(4100 + i * 37);
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(pin, salt, 100_000, 32, "sha256").toString("hex");
  sql.push(
    `INSERT OR IGNORE INTO students(id,alias,pin_hash,salt,is_demo) VALUES(${quote(id)},${quote(aliases[i - 1])},${quote(hash)},${quote(salt)},1);`,
  );
  // 01 is an empty account for trying the whole flow. Samples are created once.
  if (i === 1) continue;
  const count = i === 14 ? 4 : 8;
  for (const [n, q] of questions.slice(0, count).entries()) {
    const wrong =
      q.id === "s2_q3"
        ? i % 4 !== 0
        : q.id === "s2_q1"
          ? i % 3 !== 0
          : (i + n) % 5 === 0;
    const answer = wrong
      ? q.type === "choice"
        ? q.options.find((o) => o !== q.answer)
        : q.type === "cloze"
          ? q.options.map((options, gap) =>
              gap === 0
                ? options.find((word) => word !== q.answer[gap])
                : q.answer[gap],
            )
          : [...q.answer].reverse()
      : q.answer;
    const duration = i === 15 ? 1300 : 10000 + i * 430 + n * 1700;
    const rapid = wrong && duration < 2500 ? 1 : 0;
    sql.push(
      `INSERT OR IGNORE INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) SELECT ${quote(id)},${quote(week.week_id)},${quote(q.id)},1,${quote(JSON.stringify(answer))},${wrong ? 0 : 1},${duration},${rapid},${now - 3600000},0 WHERE NOT EXISTS(SELECT 1 FROM settings WHERE key=${quote(demoSeedKey)});`,
    );
  }
}
sql.push(
  `INSERT OR IGNORE INTO settings(key,value) VALUES(${quote(demoSeedKey)},'1');`,
);
mkdirSync(".wrangler", { recursive: true });
writeFileSync(".wrangler/seed.sql", sql.join("\n"));
run(["d1", "execute", "weekly-learn", "--local", "--file=.wrangler/seed.sql"]);
console.log(
  "\n本地演示就绪。使用初始化的合成账号登录；教师使用 .dev.vars 中配置的 TEACHER_PASSWORD。",
);
