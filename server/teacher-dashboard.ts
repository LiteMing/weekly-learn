import vocabulary from "../content/vocabulary.json";
import { answerSchema, answerText } from "../shared/answers";
import { weekSchema, type Week } from "../shared/content";
import { chinaCalendar } from "../shared/ladder";
import {
  buildMemoryDeck,
  DEFAULT_MEMORY_REQUIRED,
  memoryDeckSchema,
  vocabularyBankSchema,
} from "../shared/memory";
import type {
  DashboardData,
  DashboardError,
  DashboardSeason,
  DashboardStudent,
  DashboardWeek,
  HomeworkMetrics,
  LadderMetrics,
  StudentProfile,
} from "../shared/teacher-dashboard";
import { resolveClassScope } from "./classes";
import { ApiError, type Env } from "./env";
import { validDuration } from "../shared/timing";

type TeachingWeek = DashboardWeek & { content: Week; createdAt: number };
type Person = {
  id: string;
  name: string | null;
  alias: string;
  classId: string;
  className: string;
};
type HomeworkRow = {
  student_id: string;
  week_id: string;
  choiceDone: number;
  choiceScore: number;
  clozeDone: number;
  clozeScore: number;
  firstAnswers: number;
  corrected: number;
  pending: number;
  timingCount: number;
  firstMs: number;
  totalMs: number;
  lastSubmission: number;
};
type MemoryRow = {
  student_id: string;
  week_id: string;
  passed: number;
  reviewed: number;
  goal: number;
  lastSubmission: number | null;
};
type LadderRow = {
  student_id: string;
  season_id: string;
  score: number;
  earnedScore: number;
  answered: number;
  correct: number;
  totalMs: number;
  late: number;
};
const bank = vocabularyBankSchema.parse(vocabulary);

async function settings(env: Env, url: URL) {
  const calendar = chinaCalendar(Date.now());
  const [weeks, active, seasons, classes] = await Promise.all([
    env.DB.prepare(
      "SELECT id,content,created_at FROM weeks ORDER BY created_at,id",
    ).all<{ id: string; content: string; created_at: number }>(),
    env.DB.prepare("SELECT value FROM settings WHERE key='active_week'").first<{
      value: string;
    }>(),
    env.DB.prepare(
      "SELECT id,starts_at AS start,ends_at AS end FROM ladder_seasons WHERE id NOT LIKE 'whiteboard-%' AND starts_at<=? ORDER BY starts_at",
    )
      .bind(Date.now())
      .all<DashboardSeason>(),
    env.DB.prepare("SELECT id,name FROM classes ORDER BY id").all<
      DashboardData["classes"][number]
    >(),
  ]);
  const teaching: TeachingWeek[] = weeks.results
    .map((row) => {
      const content = weekSchema.parse(JSON.parse(row.content));
      return {
        id: row.id,
        content,
        createdAt: row.created_at,
        number: content.study_plan?.study_week ?? null,
        label: content.week_label,
        seasonId: chinaCalendar(row.created_at).seasonId,
      };
    })
    .sort(
      (a, b) =>
        (a.number ?? Infinity) - (b.number ?? Infinity) ||
        a.createdAt - b.createdAt,
    );
  const timetable = seasons.results;
  if (!timetable.some((s) => s.id === calendar.seasonId))
    timetable.push({
      id: calendar.seasonId,
      start: calendar.start,
      end: calendar.end,
    });
  const selection = url.searchParams.get("period") || "current";
  let chosenWeeks: TeachingWeek[];
  let chosenSeasons: DashboardSeason[];
  let label: string;
  if (selection === "all") {
    chosenWeeks = teaching;
    chosenSeasons = timetable;
    label = "全部周次";
  } else if (selection === "current") {
    chosenWeeks = teaching.filter((w) => w.id === active?.value);
    chosenSeasons = timetable.filter((s) => s.id === calendar.seasonId);
    label = chosenWeeks[0]?.label ?? "当周";
  } else if (selection.startsWith("week:")) {
    const week = teaching.find((w) => w.id === selection.slice(5));
    if (!week) throw new ApiError(404, "没有找到这个学习周");
    chosenWeeks = [week];
    chosenSeasons = timetable.filter((s) => s.id === week.seasonId);
    label = week.label;
  } else if (selection.startsWith("season:")) {
    chosenSeasons = timetable.filter((s) => s.id === selection.slice(7));
    if (!chosenSeasons.length) throw new ApiError(404, "没有找到这个天梯赛季");
    chosenWeeks = teaching.filter((w) => w.seasonId === chosenSeasons[0].id);
    label = chosenWeeks.map((w) => w.label).join("、") || "该赛季无新发布周练";
  } else {
    throw new ApiError(400, "统计周期格式不正确");
  }
  return {
    teaching,
    timetable,
    calendar,
    activeId: active?.value,
    classes: classes.results,
    period: {
      weekIds: chosenWeeks.map((w) => w.id),
      seasonIds: chosenSeasons.map((s) => s.id),
      label,
      ladderLabel:
        selection === "all"
          ? "全部赛季"
          : (chosenSeasons[0]?.id ?? "无对应赛季"),
      end:
        selection === "current" || selection === "all"
          ? null
          : (chosenSeasons[0]?.end ??
            chinaCalendar(chosenWeeks[0].createdAt).end),
    },
  };
}

const realStudents = `s.is_demo=0 AND NOT EXISTS (SELECT 1 FROM whiteboard_panels p WHERE p.student_id=s.id)`;
function studentFilter(classId: string, studentId?: string) {
  if (studentId) return { sql: " AND s.id=?", values: [studentId] };
  if (classId === "unassigned")
    return { sql: " AND s.class_id IS NULL", values: [] };
  return classId
    ? { sql: " AND s.class_id=?", values: [classId] }
    : { sql: "", values: [] };
}

async function records(
  env: Env,
  weeks: TeachingWeek[],
  classId: string,
  includePrivate: boolean,
  studentId?: string,
) {
  const scope = studentFilter(classId, studentId);
  const questionIds = weeks.flatMap((w) => [
    ...w.content.stage1_base.map((q) => ({
      week: w.id,
      question: q.id,
      stage: 1,
      support: +Boolean(w.content.learning_support),
    })),
    ...w.content.stage2_grammar.map((q) => ({
      week: w.id,
      question: q.id,
      stage: 2,
      support: +Boolean(w.content.learning_support),
    })),
  ]);
  const weekIds = JSON.stringify(weeks.map((w) => w.id));
  const [people, answers, decks, ladder] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id,${includePrivate ? "n.name" : "NULL AS name"},s.alias,COALESCE(s.class_id,'') AS classId,
      COALESCE(c.name,'未分班') AS className FROM students s
      ${includePrivate ? "LEFT JOIN teacher_student_names n ON n.student_id=s.id" : ""}
      LEFT JOIN classes c ON c.id=s.class_id
      WHERE ${realStudents}${scope.sql} ORDER BY s.id`,
    )
      .bind(...scope.values)
      .all<Person>(),
    env.DB.prepare(
      `WITH selected AS (
      SELECT json_extract(value,'$.week') AS week_id,json_extract(value,'$.question') AS question_id,
        json_extract(value,'$.stage') AS stage,json_extract(value,'$.support') AS support FROM json_each(?)
    ), scored AS (
      SELECT a.student_id,a.week_id,q.stage,a.question_id,
        MAX(CASE WHEN a.attempt_no=1 THEN a.correct END) AS first_correct,
        MAX(a.correct) AS solved,MAX(a.correct OR (a.attempt_no>=2 AND q.support=0)) AS finished,
        MAX(CASE WHEN a.attempt_no=1 AND a.duration_ms BETWEEN 0 AND 86400000 THEN a.duration_ms END) AS first_ms,
        SUM(CASE WHEN a.duration_ms BETWEEN 0 AND 86400000 THEN a.duration_ms ELSE 0 END) AS elapsed,
        MAX(MAX(a.created_at,COALESCE(p.updated_at,0))) AS last_submission
      FROM selected q JOIN attempts a ON a.week_id=q.week_id AND a.question_id=q.question_id
      LEFT JOIN practice_support p ON p.student_id=a.student_id AND p.week_id=a.week_id AND p.question_id=a.question_id
      JOIN students s ON s.id=a.student_id WHERE ${realStudents}${scope.sql}
      GROUP BY a.student_id,a.week_id,q.stage,a.question_id
    )
    SELECT student_id,week_id,
      SUM(stage=1 AND finished) AS choiceDone,SUM(stage=1 AND first_correct=1) AS choiceScore,
      SUM(stage=2 AND finished) AS clozeDone,SUM(stage=2 AND first_correct=1) AS clozeScore,
      COUNT(first_correct) AS firstAnswers,SUM(first_correct=0 AND solved=1) AS corrected,
      SUM(first_correct=0 AND solved=0) AS pending,
      COUNT(first_ms) AS timingCount,COALESCE(SUM(first_ms),0) AS firstMs,SUM(elapsed) AS totalMs,
      MAX(last_submission) AS lastSubmission
    FROM scored GROUP BY student_id,week_id`,
    )
      .bind(JSON.stringify(questionIds), ...scope.values)
      .all<HomeworkRow>(),
    env.DB.prepare(
      "SELECT week_id,content FROM memory_decks WHERE week_id IN (SELECT value FROM json_each(?))",
    )
      .bind(weekIds)
      .all<{ week_id: string; content: string }>(),
    env.DB.prepare(
      `SELECT t.student_id,t.season_id,
      SUM(CASE WHEN t.mode='ranked' AND e.active=1 AND e.cohort='real' THEN t.score ELSE 0 END) AS score,
      SUM(CASE WHEN t.mode='ranked' AND e.cohort='real' THEN t.score ELSE 0 END) AS earnedScore,
      COUNT(*) AS answered,SUM(t.correct) AS correct,SUM(MAX(0,t.submitted_at-t.issued_at)) AS totalMs,
      ${includePrivate ? "SUM(((t.submitted_at/3600000+8)%24) IN (22,23,0,1,2,3,4,5))" : "0"} AS late
      FROM ladder_tickets t JOIN students s ON s.id=t.student_id
      LEFT JOIN ladder_entries e ON e.student_id=t.student_id AND e.season_id=t.season_id
      WHERE ${realStudents}${scope.sql} AND t.submitted_at IS NOT NULL AND t.abandoned=0
      AND t.answer IS NOT NULL AND t.season_id NOT LIKE 'whiteboard-%'
      GROUP BY t.student_id,t.season_id`,
    )
      .bind(...scope.values)
      .all<LadderRow>(),
  ]);
  const storedDecks = new Map(
    decks.results.map((row) => [
      row.week_id,
      memoryDeckSchema.parse(JSON.parse(row.content)),
    ]),
  );
  const cardSets = weeks.map((week) => {
    const deck = storedDecks.get(week.id);
    const cards = (
      deck?.deck_version === 2 &&
      deck.bank_id !== "pep-g7a-vocabulary-20261113-v1"
        ? deck
        : buildMemoryDeck(week.content, bank)
    ).cards;
    return {
      week: week.id,
      cards: cards.map((c) => c.id),
      goal: Math.min(
        cards.length,
        week.content.memory_required_count ?? DEFAULT_MEMORY_REQUIRED,
      ),
    };
  });
  const memory = await env.DB.prepare(
    `WITH selected AS (
      SELECT json_extract(value,'$.week') AS week_id,json_extract(value,'$.cards') AS cards,
        json_extract(value,'$.goal') AS base_goal FROM json_each(?)
    ), states AS (
      SELECT s.id AS student_id,w.week_id,w.cards,w.base_goal,r.card_ids FROM selected w CROSS JOIN students s
      LEFT JOIN student_memory_requirements r ON r.student_id=s.id AND r.week_id=w.week_id
      WHERE ${realStudents}${scope.sql}
    )
    SELECT m.student_id,m.week_id,
      SUM(CASE WHEN (p.passed_at IS NOT NULL OR p.status='known')
        AND (m.card_ids IS NULL OR p.card_id IN (SELECT value FROM json_each(m.card_ids))) THEN 1 ELSE 0 END) AS passed,
      COUNT(p.card_id) AS reviewed,MAX(p.reviewed_at) AS lastSubmission,
      COALESCE(json_array_length(m.card_ids),m.base_goal) AS goal
    FROM states m LEFT JOIN memory_progress p ON p.student_id=m.student_id AND p.week_id=m.week_id
      AND p.card_id IN (SELECT value FROM json_each(m.cards))
    GROUP BY m.student_id,m.week_id`,
  )
    .bind(JSON.stringify(cardSets), ...scope.values)
    .all<MemoryRow>();
  const roster = new Map(people.results.map((p) => [p.id, p]));
  const homework = new Map(
    answers.results.map((r) => [JSON.stringify([r.student_id, r.week_id]), r]),
  );
  const cards = new Map(
    memory.results.map((r) => [JSON.stringify([r.student_id, r.week_id]), r]),
  );
  const tickets = new Map<string, LadderRow[]>();
  for (const row of ladder.results) {
    const rows = tickets.get(row.student_id) ?? [];
    rows.push(row);
    tickets.set(row.student_id, rows);
  }
  return { roster, homework, cards, tickets };
}

function summarizeHomework(
  data: Awaited<ReturnType<typeof records>>,
  student: string,
  weeks: TeachingWeek[],
): HomeworkMetrics {
  const metrics: HomeworkMetrics = {
    memory: 0,
    memoryGoal: 0,
    memoryReviewed: 0,
    choiceDone: 0,
    choiceScore: 0,
    choiceTotal: 0,
    clozeDone: 0,
    clozeScore: 0,
    clozeTotal: 0,
    firstAnswers: 0,
    corrected: 0,
    pending: 0,
    averageMs: null,
    totalMs: 0,
    lastSubmissionDay: null,
    completed: weeks.length > 0,
  };
  let firstMs = 0;
  let timingCount = 0;
  for (const week of weeks) {
    const key = JSON.stringify([student, week.id]);
    const a = data.homework.get(key);
    const memory = data.cards.get(key);
    const goal = memory?.goal ?? 0;
    const passed = memory?.passed ?? 0;
    const choice = week.content.stage1_base.length;
    const cloze = week.content.stage2_grammar.length;
    metrics.memory += Math.min(passed, goal);
    metrics.memoryGoal += goal;
    metrics.memoryReviewed += memory?.reviewed ?? 0;
    metrics.choiceDone += a?.choiceDone ?? 0;
    metrics.clozeDone += a?.clozeDone ?? 0;
    metrics.choiceScore += a?.choiceScore ?? 0;
    metrics.clozeScore += a?.clozeScore ?? 0;
    metrics.choiceTotal += choice;
    metrics.clozeTotal += cloze;
    metrics.firstAnswers += a?.firstAnswers ?? 0;
    metrics.corrected += a?.corrected ?? 0;
    metrics.pending += a?.pending ?? 0;
    metrics.totalMs += a?.totalMs ?? 0;
    const lastSubmission = Math.max(
      a?.lastSubmission ?? 0,
      memory?.lastSubmission ?? 0,
    );
    if (lastSubmission > 0) {
      metrics.lastSubmissionDay = Math.max(
        metrics.lastSubmissionDay ?? 0,
        lastSubmission,
      );
    }
    firstMs += a?.firstMs ?? 0;
    timingCount += a?.timingCount ?? 0;
    metrics.completed &&=
      (goal === 0 || passed >= goal) &&
      a?.choiceDone === choice &&
      a?.clozeDone === cloze;
  }
  metrics.averageMs = timingCount ? firstMs / timingCount : null;
  if (metrics.lastSubmissionDay !== null)
    metrics.lastSubmissionDay = chinaCalendar(
      metrics.lastSubmissionDay,
    ).dayStart;
  return metrics;
}

function summarizeLadder(rows: LadderRow[]): LadderMetrics {
  let score = 0,
    answered = 0,
    correct = 0,
    elapsed = 0,
    late = 0;
  for (const row of rows) {
    score += row.score;
    answered += row.answered;
    correct += row.correct;
    elapsed += row.totalMs;
    late += row.late;
  }
  return {
    score,
    answered,
    correct,
    averageMs: answered ? elapsed / answered : null,
    late,
  };
}

export function needsRest(ladder: LadderMetrics) {
  return ladder.late >= 3 && ladder.late / ladder.answered >= 0.3;
}

function studentSummary(
  person: Person,
  data: Awaited<ReturnType<typeof records>>,
  weeks: TeachingWeek[],
  seasonIds: string[],
): DashboardStudent {
  const homework = summarizeHomework(data, person.id, weeks);
  const rows = data.tickets.get(person.id) ?? [];
  const ladder = summarizeLadder(
    rows.filter((row) => seasonIds.includes(row.season_id)),
  );
  const allTimeScore = rows.reduce((total, row) => total + row.earnedScore, 0);
  const tags: DashboardStudent["tags"] = [];
  const total = homework.choiceTotal + homework.clozeTotal;
  if (
    total > 0 &&
    homework.firstAnswers === total &&
    (homework.choiceScore + homework.clozeScore) / total >= 0.85 &&
    ladder.score >= 500
  )
    tags.push("双料拔尖");
  if (homework.corrected >= 3 && homework.pending === 0) tags.push("订正先锋");
  if (needsRest(ladder)) tags.push("关注作息");
  if (
    (weeks.length || seasonIds.length) &&
    !homework.firstAnswers &&
    !homework.memoryReviewed &&
    !ladder.answered
  )
    tags.push("暂无参与");
  return { ...person, homework, ladder, allTimeScore, rank: null, tags };
}

const weekMetadata = ({
  id,
  label,
  number,
  seasonId,
}: TeachingWeek): DashboardWeek => ({ id, label, number, seasonId });

async function commonErrors(env: Env, week: TeachingWeek, classId: string) {
  const scope = studentFilter(classId);
  const questions = new Map(
    [...week.content.stage1_base, ...week.content.stage2_grammar].map((q) => [
      q.id,
      q,
    ]),
  );
  const rows = await env.DB.prepare(
    `WITH first_answers AS (
      SELECT COALESCE(s.class_id,'unassigned') AS class_id,a.question_id,a.correct
      FROM attempts a JOIN students s ON s.id=a.student_id
      WHERE a.week_id=? AND a.attempt_no=1 AND ${realStudents}${scope.sql}
    )
    SELECT class_id,question_id,COUNT(*) AS total,SUM(correct=0) AS wrong
    FROM first_answers GROUP BY class_id,question_id`,
  )
    .bind(week.id, ...scope.values)
    .all<{
      class_id: string;
      question_id: string;
      total: number;
      wrong: number;
    }>();
  const errors = new Map<string, DashboardError[]>();
  const overall = new Map<string, DashboardError>();
  for (const row of rows.results) {
    const question = questions.get(row.question_id);
    if (!question) continue;
    const item = {
      id: question.id,
      prompt:
        question.type === "cloze"
          ? question.segments.join(" ____ ")
          : question.prompt,
      tag: question.tag,
      wrong: row.wrong,
      total: row.total,
    };
    if (item.wrong) {
      const group = errors.get(row.class_id) ?? [];
      group.push(item);
      errors.set(row.class_id, group);
    }
    const combined = overall.get(item.id);
    if (combined) {
      combined.total += item.total;
      combined.wrong += item.wrong;
    } else overall.set(item.id, { ...item });
  }
  errors.set(
    "",
    [...overall.values()].filter((item) => item.wrong),
  );
  return Object.fromEntries(
    [...errors].map(([id, items]) => [
      id,
      items
        .sort(
          (a, b) => b.wrong / b.total - a.wrong / a.total || b.total - a.total,
        )
        .slice(0, 3),
    ]),
  );
}

export async function teacherDashboard(
  env: Env,
  url: URL,
  includePrivate: boolean,
): Promise<DashboardData> {
  const [setup, scope] = await Promise.all([
    settings(env, url),
    resolveClassScope(env, url),
  ]);
  const weeks = setup.teaching.filter((w) =>
    setup.period.weekIds.includes(w.id),
  );
  const [data, errors] = await Promise.all([
    records(env, weeks, scope.id, includePrivate),
    weeks.length === 1 && url.searchParams.get("summary") === "1"
      ? commonErrors(env, weeks[0], scope.id)
      : undefined,
  ]);
  const students = [...data.roster.values()].map((p) =>
    studentSummary(p, data, weeks, setup.period.seasonIds),
  );
  // Equal scores share a place within the selected class or the full roster.
  let rank = 0;
  let lastScore = 0;
  students
    .filter((s) => s.ladder.score > 0)
    .sort((a, b) => b.ladder.score - a.ladder.score)
    .forEach((s, i) => {
      if (s.ladder.score !== lastScore) rank = i + 1;
      s.rank = rank;
      lastScore = s.ladder.score;
    });
  return {
    classes: setup.classes,
    weeks: setup.teaching.map(weekMetadata),
    seasons: setup.timetable,
    period: setup.period,
    students,
    commonErrors: errors,
  };
}

export async function teacherStudentProfile(
  env: Env,
  url: URL,
  studentId: string,
  includePrivate: boolean,
): Promise<StudentProfile> {
  const setup = await settings(env, url);
  const weeks = setup.teaching.filter((w) =>
    setup.period.weekIds.includes(w.id),
  );
  const weekIds = JSON.stringify(setup.period.weekIds);
  const seasonIds = JSON.stringify(setup.period.seasonIds);
  const [data, errors, times] = await Promise.all([
    records(env, setup.teaching, "", includePrivate, studentId),
    includePrivate
      ? env.DB.prepare(
          `SELECT a.week_id,a.question_id,a.answer,a.duration_ms,COALESCE(b.correct,0) AS corrected
      FROM attempts a LEFT JOIN attempts b ON b.student_id=a.student_id AND b.week_id=a.week_id
        AND b.question_id=a.question_id AND b.attempt_no=2
      WHERE a.student_id=? AND a.week_id IN (SELECT value FROM json_each(?))
      AND a.attempt_no=1 AND a.correct=0`,
        )
          .bind(studentId, weekIds)
          .all<{
            week_id: string;
            question_id: string;
            answer: string;
            duration_ms: number;
            corrected: number;
          }>()
      : null,
    includePrivate
      ? env.DB.prepare(
          `SELECT ((submitted_at/3600000+8)%24) AS hour,COUNT(*) AS count
      FROM ladder_tickets WHERE student_id=? AND season_id IN (SELECT value FROM json_each(?))
      AND submitted_at IS NOT NULL AND abandoned=0 AND answer IS NOT NULL GROUP BY hour`,
        )
          .bind(studentId, seasonIds)
          .all<{ hour: number; count: number }>()
      : null,
  ]);
  const person = data.roster.get(studentId);
  if (!person) throw new ApiError(404, "没有找到这个学生");
  const student = studentSummary(person, data, weeks, setup.period.seasonIds);
  const allLadder = data.tickets.get(studentId) ?? [];
  const currentScore = summarizeLadder(
    allLadder.filter((r) => r.season_id === setup.calendar.seasonId),
  ).score;
  const current = summarizeHomework(
    data,
    studentId,
    setup.teaching.filter((w) => w.id === setup.activeId),
  );
  const currentMax = current.choiceTotal + current.clozeTotal;
  const currentPoints = current.choiceScore + current.clozeScore;
  const firstAnswerHonor =
    !currentMax || current.firstAnswers !== currentMax
      ? null
      : currentPoints === currentMax
        ? "首答全对"
        : currentPoints / currentMax >= 0.85
          ? "首答优异"
          : null;
  const byQuestion = new Map(
    errors?.results.map((row) => [
      JSON.stringify([row.week_id, row.question_id]),
      row,
    ]),
  );
  const wrong = errors
    ? weeks.flatMap((week) =>
        [...week.content.stage1_base, ...week.content.stage2_grammar].flatMap(
          (q) => {
            const row = byQuestion.get(JSON.stringify([week.id, q.id]));
            if (!row) return [];
            const selected = answerSchema.safeParse(JSON.parse(row.answer));
            return [
              {
                id: week.id + "/" + q.id,
                weekLabel: week.label,
                prompt:
                  q.type === "cloze"
                    ? q.prompt + "\n" + q.segments.join(" ____ ")
                    : q.prompt,
                selected: selected.success ? answerText(q, selected.data) : "—",
                expected: answerText(q, q.answer),
                corrected: Boolean(row.corrected),
                durationMs: validDuration(row.duration_ms)
                  ? row.duration_ms
                  : null,
              },
            ];
          },
        ),
      )
    : null;
  const hours = times ? Array.from({ length: 24 }, () => 0) : null;
  if (hours && times) {
    for (const r of times.results) hours[r.hour] = r.count;
  }
  const ladderHistory = setup.timetable.map((season, index, seasons) => {
    const ladder = summarizeLadder(
      allLadder.filter((r) => r.season_id === season.id),
    );
    const previous = seasons[index - 1];
    // An interval with no season data is not reported as a week-over-week change.
    const change =
      previous?.end === season.start
        ? ladder.score -
          (allLadder.find((r) => r.season_id === previous.id)?.score ?? 0)
        : null;
    return { ...season, ladder, change };
  });
  return {
    student,
    currentScore,
    firstAnswerHonor,
    studyHistory: setup.teaching.map((w) => ({
      ...weekMetadata(w),
      homework: summarizeHomework(data, studentId, [w]),
    })),
    ladderHistory,
    wrong,
    hours,
  };
}
