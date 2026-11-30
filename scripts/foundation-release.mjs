import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
export const fingerprint = (value) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");

// Exact fingerprints of the repository's previous defaults. A teacher's edited
// content or a different active release must never be treated as a default.
export const previousDefaults = {
  week: "a9947d2971dcc12ad50b5160043685d8fbee6a2ab7b4e8e4040a65aa2e967c74",
  next: "904810c7f277fce6d2bdf8502bd49162f809ac5d17d20116d85a573a744c2df5",
  term: "cfa92e909a0b9c6a33a15aa6880ea5a49ebb212335ddd81bbd9ea8b678f53d73",
  bank: "aa33206076716db6d528db3263b514d3d5b9c0ee9774ef1887accb13a2aca310",
};
const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
const json = (value) => quote(JSON.stringify(value));

/** Plan a strictly local, idempotent update; the caller executes these statements. */
export function planFoundationRelease(snapshot, release, now = Date.now()) {
  const statements = [];
  const notices = [];
  const { week, next, term, bank, past } = release;
  const oldWeek =
    snapshot.week && fingerprint(snapshot.week) === previousDefaults.week;
  const currentDefault =
    snapshot.week && fingerprint(snapshot.week) === fingerprint(week);
  const defaultTerm =
    !snapshot.term ||
    [previousDefaults.term, fingerprint(term)].includes(
      fingerprint(snapshot.term),
    );
  const defaultContext =
    (!snapshot.active_week || oldWeek || currentDefault) && defaultTerm;

  if (defaultContext) {
    for (const item of past)
      statements.push(
        `INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(${quote(item.week_id)},${json(item)},${now - (8 - item.study_plan.study_week) * 86400000});`,
      );
    if (snapshot.term && fingerprint(snapshot.term) === previousDefaults.term)
      statements.push(
        `UPDATE term_plans SET content=${json(term)},updated_at=${now} WHERE id=${quote(snapshot.term.term_id)} AND content=${json(snapshot.term)};`,
      );
    if (snapshot.planned) {
      const updated = snapshot.planned.map((item) =>
        fingerprint(item) === previousDefaults.next ? next : item,
      );
      if (fingerprint(updated) !== fingerprint(snapshot.planned))
        statements.push(
          `UPDATE settings SET value=${json(updated)} WHERE key='planned_weeks' AND value=${json(snapshot.planned)};`,
        );
    }
    if (oldWeek) {
      const oldQuestions = [
        ...snapshot.week.stage1_base,
        ...snapshot.week.stage2_grammar,
      ];
      const unchanged = oldQuestions.filter((q) =>
        [...week.stage1_base, ...week.stage2_grammar].some(
          (n) => fingerprint(q) === fingerprint(n),
        ),
      );
      if (unchanged.length !== oldQuestions.length)
        throw Error("新版改变了原题，不能沿用历史作答");
      statements.push(
        `INSERT OR IGNORE INTO weeks(id,content,created_at) VALUES(${quote(week.week_id)},${json(week)},${now});`,
      );
      const oldId = quote(snapshot.week.week_id),
        newId = quote(week.week_id);
      statements.push(
        `INSERT OR IGNORE INTO attempts(student_id,week_id,question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after) SELECT student_id,${newId},question_id,attempt_no,answer,correct,duration_ms,rapid,created_at,retry_after FROM attempts WHERE week_id=${oldId};`,
      );
      statements.push(
        `INSERT INTO writings(student_id,week_id,text,feedback,mode,created_at) SELECT w.student_id,${newId},w.text,w.feedback,w.mode,w.created_at FROM writings w WHERE w.week_id=${oldId} AND NOT EXISTS(SELECT 1 FROM writings n WHERE n.week_id=${newId} AND n.student_id=w.student_id AND n.created_at=w.created_at AND n.text=w.text);`,
      );
      statements.push(
        `INSERT OR IGNORE INTO review_attempts(student_id,week_id,source_week_id,question_id,attempt_no,answer,correct,created_at) SELECT student_id,${newId},source_week_id,question_id,attempt_no,answer,correct,created_at FROM review_attempts WHERE week_id=${oldId};`,
      );
      // Do not manufacture a new batch of synthetic answers after carrying the
      // previous demo cohort forward; 01 and real students keep their progress.
      statements.push(
        `INSERT OR IGNORE INTO settings(key,value) SELECT ${quote(`demo_seeded:${week.week_id}`)},'1' WHERE EXISTS(SELECT 1 FROM settings WHERE key=${quote(`demo_seeded:${snapshot.week.week_id}`)});`,
      );
      statements.push(
        `UPDATE settings SET value=${newId} WHERE key='active_week' AND value=${oldId};`,
      );
      notices.push("本周沿用原 8 题作答并增加 2 道复习，旧版本保留");
    }
    notices.push("已准备 Starter 1–3、U1–2 的 7 个往期学习周");
  } else {
    notices.push(
      "检测到自定义教学内容：不替换学期、本周或预置；新增内容保留在 content/ 供导入",
    );
  }

  // Only the known demo bank is eligible for a local additive extension. Keep
  // every old question byte-for-byte in meaning, as well as tickets and scores.
  for (const season of snapshot.seasons ?? []) {
    if (fingerprint(season.bank) !== previousDefaults.bank) continue;
    const existing = new Map(bank.questions.map((q) => [q.id, q]));
    if (
      !season.bank.questions.every(
        (q) =>
          existing.has(q.id) &&
          fingerprint(q) === fingerprint(existing.get(q.id)),
      )
    )
      throw Error("天梯扩容改变了旧题，已停止更新");
    const oldIds = new Set(season.bank.questions.map((q) => q.id));
    const expanded = {
      ...bank,
      questions: [
        ...season.bank.questions,
        ...bank.questions.filter((q) => !oldIds.has(q.id)),
      ],
    };
    statements.push(
      `UPDATE ladder_seasons SET bank_content=${json(expanded)} WHERE id=${quote(season.id)} AND settled_at IS NULL AND ends_at>${now} AND bank_content=${json(season.bank)};`,
    );
    notices.push("当前默认演示天梯只追加复习题，不改旧题、票据、名次或积分");
  }
  // A teacher-published next bank is intentionally untouched.
  return { statements, notices };
}

export function refreshFoundationContent({ cli, persist, root }) {
  const execute = (args) =>
    execFileSync(process.execPath, [cli, ...args, ...persist], {
      cwd: root,
      stdio: "pipe",
      encoding: "utf8",
    });
  const result = JSON.parse(
    execute([
      "d1",
      "execute",
      "weekly-learn",
      "--local",
      "--json",
      "--command",
      "SELECT key,value FROM settings WHERE key IN ('active_week','active_term','planned_weeks'); SELECT content FROM weeks WHERE id=(SELECT value FROM settings WHERE key='active_week'); SELECT content FROM term_plans WHERE id=(SELECT value FROM settings WHERE key='active_term'); SELECT id,bank_content FROM ladder_seasons WHERE settled_at IS NULL AND ends_at>" +
        Date.now() +
        ";",
    ]),
  );
  const settings = Object.fromEntries(
    result[0].results.map((r) => [r.key, r.value]),
  );
  const read = (file) =>
    JSON.parse(
      readFileSync(new URL(`../content/${file}`, import.meta.url), "utf8"),
    );
  const planned = settings.planned_weeks
    ? JSON.parse(settings.planned_weeks)
    : null;
  const plan = planFoundationRelease(
    {
      active_week: settings.active_week,
      week: result[1].results[0]
        ? JSON.parse(result[1].results[0].content)
        : null,
      term: result[2].results[0]
        ? JSON.parse(result[2].results[0].content)
        : null,
      planned,
      seasons: result[3].results.map((row) => ({
        id: row.id,
        bank: JSON.parse(row.bank_content),
      })),
    },
    {
      week: read("demo-week.json"),
      next: read("demo-next-week.json"),
      term: read("term-plan.json"),
      bank: read("ladder-bank.json"),
      past: read("foundation-weeks.json"),
    },
  );
  if (plan.statements.length) {
    const file = new URL(
      "../.wrangler/foundation-release.sql",
      import.meta.url,
    );
    writeFileSync(file, plan.statements.join("\n"));
    execute([
      "d1",
      "execute",
      "weekly-learn",
      "--local",
      "--file=.wrangler/foundation-release.sql",
    ]);
  }
  for (const notice of plan.notices) console.log(notice);
}
