import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Link, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowRight,
  ArrowUp,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  LayoutDashboard,
  Lightbulb,
  RefreshCw,
  Search,
} from "lucide-react";
import { pinyin } from "pinyin-pro";
import { ladderTier } from "../shared/ladder";
import type {
  DashboardData,
  DashboardStudent,
} from "../shared/teacher-dashboard";
import { durationSeconds, formatDuration } from "../shared/timing";
import { api, download, message } from "./api";
import { ErrorBox } from "./components";
import { LocalRosterControls, useLocalRoster } from "./LocalRoster";
import StudentProfileDrawer from "./StudentProfileDrawer";
import TeacherColumns from "./TeacherColumns";
import TeacherTerm from "./TeacherTerm";
import "./teacher-dashboard.css";

type View = "overview" | "study" | "ladder";
const navigation = [
  { path: "/teacher", label: "周练概览", icon: LayoutDashboard },
  { path: "/teacher/columns", label: "学期与专栏进展", icon: BookOpen },
  { path: "/teacher/ladder", label: "天梯赛季排位", icon: Flame },
];
const navigationLabels = ["周练概览", "学期与专栏", "天梯排位"];
const stageLabels = {
  memory: "记忆卡未达标",
  choice: "选择题未完成",
  cloze: "选词填空未完成",
} as const;
type StageId = keyof typeof stageLabels;
type Filter =
  | "all"
  | "done"
  | "open"
  | "started"
  | "unstarted"
  | "wrong"
  | "active"
  | StageId;
const stages = ["memory", "choice", "cloze"] as const;
const filterLabels: Record<Filter, string> = {
  all: "全部",
  done: "已完成",
  open: "未完成",
  started: "进行中",
  unstarted: "未开始",
  wrong: "待订正",
  active: "已参与天梯",
  ...stageLabels,
};
function started(s: DashboardStudent) {
  const h = s.homework;
  return Boolean(h.firstAnswers || h.memoryReviewed || h.lastSubmissionDay);
}
function pendingStage(s: DashboardStudent): StageId | null {
  const h = s.homework;
  if (!started(s) || h.completed) return null;
  if (h.memory < h.memoryGoal) return "memory";
  if (h.choiceDone < h.choiceTotal) return "choice";
  if (h.clozeDone < h.clozeTotal) return "cloze";
  return null;
}
function matchesFilter(s: DashboardStudent, filter: Filter) {
  switch (filter) {
    case "all":
      return true;
    case "done":
      return s.homework.completed;
    case "open":
      return !s.homework.completed;
    case "started":
      return !s.homework.completed && started(s);
    case "unstarted":
      return !s.homework.completed && !started(s);
    case "wrong":
      return s.homework.pending > 0;
    case "active":
      return s.ladder.answered > 0;
    default:
      return pendingStage(s) === filter;
  }
}
const pageSize = 12;
const number = new Intl.NumberFormat("zh-CN");
const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
});
const submissionDate = (value: number | null) =>
  value == null ? "—" : date.format(value);
const seasonLabel = (start: number, end: number) =>
  date.format(start) + " 至 " + date.format(end - 1);
const nameOf = (s: DashboardStudent) => s.name || s.alias;
const firstScore = (s: DashboardStudent) =>
  s.homework.choiceScore + s.homework.clozeScore;
const goal = (s: DashboardStudent) =>
  s.homework.choiceTotal + s.homework.clozeTotal;
const rate = (s: DashboardStudent) =>
  s.ladder.answered ? s.ladder.correct / s.ladder.answered : null;
const percent = (v: number | null) =>
  v === null ? "—" : Math.round(v * 100) + "%";

const columns = {
  id: { title: "学号", value: (s: DashboardStudent) => s.id },
  name: { title: "学生", value: nameOf },
  class: { title: "班级", value: (s: DashboardStudent) => s.className },
  progress: {
    title: "练习完成度",
    value: (s: DashboardStudent) => {
      const h = s.homework;
      const total = h.memoryGoal + goal(s);
      return total ? (h.memory + h.choiceDone + h.clozeDone) / total : null;
    },
  },
  first: {
    title: "首答分",
    value: (s: DashboardStudent) =>
      s.homework.firstAnswers ? firstScore(s) : null,
  },
  corrections: {
    title: "错题订正",
    value: (s: DashboardStudent) => s.homework.pending,
  },
  points: {
    title: "赛季天梯分",
    value: (s: DashboardStudent) => s.ladder.score,
  },
  cumulative: {
    title: "累计天梯分",
    value: (s: DashboardStudent) => s.allTimeScore,
  },
  last: {
    title: "最近提交",
    value: (s: DashboardStudent) => s.homework.lastSubmissionDay ?? null,
  },
  homeworkStatus: {
    title: "周练状态",
    value: (s: DashboardStudent) =>
      s.homework.completed ? 2 : started(s) ? 1 : 0,
  },
  status: { title: "状态", value: (s: DashboardStudent) => s.tags.join("、") },
  rank: { title: "排位", value: (s: DashboardStudent) => s.rank },
  answered: {
    title: "已答题数",
    value: (s: DashboardStudent) => s.ladder.answered,
  },
  rate: { title: "正确率", value: rate },
  ladderTime: {
    title: "平均用时",
    value: (s: DashboardStudent) => s.ladder.averageMs,
  },
};
type Column = keyof typeof columns;
const overviewColumns: Column[] = [
  "id",
  "name",
  "class",
  "homeworkStatus",
  "progress",
  "first",
  "corrections",
  "last",
];
const ladderColumns: Column[] = [
  "rank",
  "id",
  "name",
  "class",
  "points",
  "cumulative",
  "answered",
  "rate",
  "ladderTime",
  "status",
];

function ClassProgress({
  name,
  students,
  activeFilter,
  weekCount,
  onChoose,
}: {
  name: string;
  students: DashboardStudent[];
  activeFilter?: Filter;
  weekCount: number;
  onChoose: (filter: Filter) => void;
}) {
  const counts = {
    done: 0,
    started: 0,
    unstarted: 0,
    memory: 0,
    choice: 0,
    cloze: 0,
  };
  for (const student of students) {
    if (student.homework.completed) counts.done++;
    else if (!started(student)) counts.unstarted++;
    else {
      counts.started++;
      const stage = pendingStage(student);
      if (stage) counts[stage]++;
    }
  }
  function countButton(
    filter: Filter,
    count: number,
    label: string = filterLabels[filter],
  ) {
    return (
      <button
        key={filter}
        type="button"
        className={`class-count count-${filter}`}
        aria-label={`${name}${label} ${count} 人`}
        aria-pressed={activeFilter === filter}
        disabled={!count}
        onClick={() => onChoose(filter)}
      >
        {label} <b>{count}</b>
      </button>
    );
  }
  const total = students.length;
  const doneRate = total ? counts.done / total : 0;
  return (
    <article className="class-progress">
      <header>
        <h3>{name}</h3>
        <div className="class-ratio">
          <span>{weekCount > 1 ? "各周均达标" : "已完成"}</span>
          <strong>
            {counts.done}
            <small> / {total} 人</small>
          </strong>
          {total > 0 && <b>{percent(doneRate)}</b>}
        </div>
      </header>
      <div className="class-meter" aria-hidden="true">
        <span style={{ flexGrow: counts.done }} />
        <span style={{ flexGrow: counts.started }} />
        <span style={{ flexGrow: counts.unstarted }} />
      </div>
      <div className="class-counts">
        {countButton("open", counts.started + counts.unstarted)}
        {countButton("started", counts.started)}
        {countButton("unstarted", counts.unstarted)}
      </div>
      {weekCount === 1 && (
        <div className="class-stages" aria-label={name + "未达标阶段"}>
          {stages.map((stage, index) =>
            countButton(
              stage,
              counts[stage],
              ["记忆卡", "选择题", "选词填空"][index],
            ),
          )}
        </div>
      )}
    </article>
  );
}

function Stage({
  label,
  count,
  total,
}: {
  label: string;
  count: number;
  total: number;
}) {
  if (!total) return null;
  return (
    <span
      className={`dash-stage ${count >= total ? "passed" : ""}`}
      aria-label={label + " " + count + "/" + total}
    >
      {label}{" "}
      <b>
        {count}/{total}
      </b>
    </span>
  );
}

function valueFor(column: Column, s: DashboardStudent, weekCount: number) {
  const h = s.homework;
  switch (column) {
    case "id":
      return <span className="dashboard-muted">{s.id}</span>;
    case "name":
      return nameOf(s);
    case "class":
      return s.className;
    case "progress":
      return weekCount ? (
        <div className="dash-stage-list">
          <Stage label="记忆" count={h.memory} total={h.memoryGoal} />
          <Stage label="选择" count={h.choiceDone} total={h.choiceTotal} />
          <Stage label="填空" count={h.clozeDone} total={h.clozeTotal} />
        </div>
      ) : (
        "—"
      );
    case "first":
      return h.firstAnswers ? (
        <>
          <strong>
            {firstScore(s)}/{goal(s)}
          </strong>
          <small>
            选 {h.choiceScore} · 填 {h.clozeScore}
          </small>
        </>
      ) : (
        "—"
      );
    case "corrections":
      return (
        <>
          <strong>{h.corrected} 已订正</strong>
          <small className={h.pending ? "dash-pending" : ""}>
            {h.pending} 待订正
          </small>
        </>
      );
    case "points":
      return (
        <>
          <strong>{number.format(s.ladder.score)}</strong>
          <small className="dash-tier" title={ladderTier(s.ladder.score).name}>
            {ladderTier(s.ladder.score).name}
          </small>
        </>
      );
    case "cumulative":
      return number.format(s.allTimeScore);
    case "last":
      return submissionDate(h.lastSubmissionDay);
    case "homeworkStatus": {
      if (!weekCount) return "—";
      const status = h.completed
        ? "done"
        : started(s)
          ? "started"
          : "unstarted";
      return (
        <span className={`dashboard-tag homework-${status}`}>
          {status === "done" && weekCount > 1
            ? "全部达标"
            : filterLabels[status]}
        </span>
      );
    }
    case "status":
      return (
        <div className="dash-status">
          {s.tags.map((tag) => (
            <span
              key={tag}
              className={`dashboard-tag ${tag === "关注作息" ? "attention" : tag === "暂无参与" ? "neutral" : ""}`}
            >
              {tag}
            </span>
          ))}
        </div>
      );
    case "rank":
      return s.rank ?? "—";
    case "answered":
      return number.format(s.ladder.answered);
    case "rate":
      return percent(rate(s));
    case "ladderTime":
      return formatDuration(s.ladder.averageMs);
  }
}

function csvCell(value: unknown) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function exportReport(
  students: DashboardStudent[],
  report: DashboardData,
  classId: string,
  ladderView: boolean,
) {
  const hasNames = students.some((student) => student.name);
  const headings = hasNames
    ? ["学号", "姓名", "代号", "班级"]
    : ["学号", "代号", "班级"];
  const name = ladderView ? "天梯赛季排位" : "综合学情";
  const common = (s: DashboardStudent) =>
    hasNames
      ? [s.id, s.name, s.alias, s.className]
      : [s.id, s.alias, s.className];
  const rows = ladderView
    ? [
        [
          ...headings,
          "赛季",
          "排位",
          "天梯分",
          "累计天梯分",
          "答题数",
          "正确率",
          "平均用时(秒)",
          "状态",
        ],
        ...students.map((s) => [
          ...common(s),
          report.period.ladderLabel,
          s.rank,
          s.ladder.score,
          s.allTimeScore,
          s.ladder.answered,
          percent(rate(s)),
          durationSeconds(s.ladder.averageMs),
          s.tags.join("、"),
        ]),
      ]
    : [
        [
          ...headings,
          "作业周期",
          "周练状态",
          "最近提交日期",
          "天梯周期",
          "记忆通过",
          "记忆目标",
          "选择完成",
          "选择题量",
          "填空完成",
          "填空题量",
          "首答总分",
          "选择首答分",
          "填空首答分",
          "已订正",
          "待订正",
          "赛季天梯分",
          "累计天梯分",
          "段位",
          "周练平均用时(秒)",
          "周练作答总时长(秒)",
          "状态",
        ],
        ...students.map((s) => {
          const h = s.homework;
          return [
            ...common(s),
            report.period.label,
            report.period.weekIds.length
              ? h.completed
                ? "已完成"
                : started(s)
                  ? "进行中"
                  : "未开始"
              : "",
            h.lastSubmissionDay == null
              ? ""
              : submissionDate(h.lastSubmissionDay),
            report.period.ladderLabel,
            h.memory,
            h.memoryGoal,
            h.choiceDone,
            h.choiceTotal,
            h.clozeDone,
            h.clozeTotal,
            h.firstAnswers ? firstScore(s) : null,
            h.firstAnswers ? h.choiceScore : null,
            h.firstAnswers ? h.clozeScore : null,
            h.corrected,
            h.pending,
            s.ladder.score,
            s.allTimeScore,
            ladderTier(s.ladder.score).name,
            durationSeconds(h.averageMs),
            durationSeconds(h.firstAnswers ? h.totalMs : null),
            s.tags.join("、"),
          ];
        }),
      ];
  download(
    `${name}-${classId || "全部班级"}-${report.period.label}.csv`,
    "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
}

function normalized(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f\s'’-]/g, "");
}

export default function TeacherDashboard({
  view,
  canReadArchivedReport = false,
}: {
  view: View;
  canReadArchivedReport?: boolean;
}) {
  const roster = useLocalRoster();
  const [params, setParams] = useSearchParams();
  const classId = params.get("class_id") || "";
  const period = params.get("period") || "current";
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<{ by: Column; descending: boolean } | null>(
    null,
  );
  const [page, setPage] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{
    key: string;
    data?: DashboardData;
    error?: string;
  }>({ key: "" });
  const searchBox = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const overview = view === "overview";
  const ladder = view === "ladder";
  const query = new URLSearchParams({
    view: "dashboard",
    class_id: overview ? "" : classId,
    period,
    ...(overview ? { summary: "1" } : {}),
  }).toString();
  const key = query + "@" + reload;
  const data = state.key === key && !state.error ? state.data : undefined;
  const catalog = data ?? state.data;
  const error = state.key === key ? state.error : undefined;
  const weekCount = data?.period.weekIds.length ?? 0;
  const validFilters: Filter[] = ladder
    ? ["all", "active"]
    : weekCount
      ? ["all", "open", "unstarted", "wrong", "done"]
      : ["all"];
  if (
    weekCount &&
    (filter === "started" || (weekCount === 1 && filter in stageLabels))
  )
    validFilters.push(filter);
  const activeFilter = validFilters.includes(filter) ? filter : "all";
  const columnIds = ladder ? ladderColumns : overviewColumns;
  const order =
    sort && columnIds.includes(sort.by)
      ? sort
      : {
          by: ladder ? ("rank" as const) : ("homeworkStatus" as const),
          descending: false,
        };

  useEffect(() => {
    const controller = new AbortController();
    api<DashboardData>(`/teacher/report?${query}`, {
      signal: controller.signal,
    })
      .then((report) => setState({ key, data: report }))
      .catch((e) => {
        if (!controller.signal.aborted)
          setState((old) => ({ ...old, key, error: message(e) }));
      });
    return () => controller.abort();
  }, [query, key]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        opened ||
        view === "study" ||
        event.key !== "/" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)))
      )
        return;
      event.preventDefault();
      searchBox.current?.focus();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [opened, view]);
  const displayStudents = useMemo(
    () => data?.students.map((s) => ({ ...s, name: roster.nameFor(s) })) ?? [],
    [data, roster.nameFor],
  );
  const searchable = useMemo(
    () =>
      displayStudents.map((student) => {
        const name = nameOf(student);
        return {
          student,
          text: [
            student.id,
            student.alias,
            name,
            pinyin(name, { toneType: "none" }),
            pinyin(name, { toneType: "none", pattern: "first" }),
          ].map(normalized),
        };
      }),
    [displayStudents],
  );
  const scoped = useMemo(
    () =>
      overview && classId
        ? searchable.filter(
            ({ student }) => (student.classId || "unassigned") === classId,
          )
        : searchable,
    [searchable, overview, classId],
  );
  const visible = useMemo(() => {
    const term = normalized(search);
    return scoped
      .filter(
        (s) =>
          s.text.some((t) => t.includes(term)) &&
          matchesFilter(s.student, activeFilter),
      )
      .map((s) => s.student)
      .sort((a, b) => {
        const select = columns[order.by].value;
        const left = select(a),
          right = select(b);
        if (left === null) return right === null ? a.id.localeCompare(b.id) : 1;
        if (right === null) return -1;
        const cmp =
          typeof left === "number" && typeof right === "number"
            ? left - right
            : String(left).localeCompare(String(right), "zh-CN", {
                numeric: true,
              });
        if (cmp) return order.descending ? -cmp : cmp;
        if (!ladder && !sort && left === 1) {
          const oldest =
            (a.homework.lastSubmissionDay ?? 0) -
            (b.homework.lastSubmissionDay ?? 0);
          if (oldest) return oldest;
        }
        return a.id.localeCompare(b.id);
      });
  }, [scoped, search, activeFilter, order.by, order.descending, ladder, sort]);

  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages - 1);
  const rows = visible.slice(current * pageSize, (current + 1) * pageSize);
  function select(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setOpened(null);
    setPage(0);
    if (name === "period") setFilter("all");
    setParams(next);
  }
  function chooseClassFilter(group: string, nextFilter: Filter) {
    setSearch("");
    setFilter(nextFilter);
    setSort(null);
    select("class_id", group);
    listHeading.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 760px)").matches)
      listHeading.current?.scrollIntoView({ block: "start" });
  }
  function sortBy(column: Column) {
    setSort({
      by: column,
      descending:
        order.by === column
          ? !order.descending
          : !["id", "name", "class", "rank", "homeworkStatus"].includes(column),
    });
    setPage(0);
  }
  function openProfile(
    student: DashboardStudent,
    button: HTMLButtonElement | null,
  ) {
    trigger.current = button;
    setOpened(student.id);
  }
  function closeProfile() {
    setOpened(null);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  const activeClasses = catalog?.classes ?? [];
  const groups = new Map<string, DashboardStudent[]>();
  if (overview) {
    for (const student of data?.students ?? []) {
      const id = student.classId || "unassigned";
      const group = groups.get(id) ?? [];
      group.push(student);
      groups.set(id, group);
    }
  }
  const classCards = groups.has("unassigned")
    ? [...activeClasses, { id: "unassigned", name: "未分班" }]
    : activeClasses;
  const classLabel =
    classCards.find((group) => group.id === classId)?.name ??
    (classId === "unassigned" ? "未分班" : "全部班级");
  const errors = data?.commonErrors?.[classId] ?? [];
  const canOpenReport =
    period === "current" ||
    (canReadArchivedReport && period.startsWith("week:"));
  const reportSearch = new URLSearchParams(params);
  reportSearch.set("cohort", "real");
  const preservedSearch = params.toString();
  const names = useMemo(
    () => new Map(displayStudents.map((s) => [s.id, nameOf(s)])),
    [displayStudents],
  );
  const displayControls = (
    <LocalRosterControls
      roster={roster}
      hasTeacherNames={Boolean(catalog?.students.some((s) => s.name))}
      onViewChange={() => {
        setSearch("");
        setPage(0);
        setOpened(null);
      }}
    />
  );
  return (
    <main className="page teacher-dashboard">
      <nav className="dashboard-tabs" aria-label="信息后台">
        {navigation.map(({ path, label, icon: Icon }, index) => (
          <NavLink
            end
            key={path}
            to={{ pathname: path, search: preservedSearch }}
            aria-label={label}
            onClick={() => {
              setSort(null);
              setFilter("all");
              setPage(0);
            }}
          >
            <Icon size={17} aria-hidden="true" /> {navigationLabels[index]}
          </NavLink>
        ))}
      </nav>
      <div className="dashboard-heading">
        <div>
          <h1>{navigation[overview ? 0 : view === "study" ? 1 : 2].label}</h1>
          {data && (
            <p className="dashboard-period">
              {ladder ? data.period.ladderLabel : data.period.label}
            </p>
          )}
        </div>
        <div className="dashboard-scope">
          <label>
            班级
            <select
              aria-label="班级"
              value={classId}
              onChange={(e) => select("class_id", e.target.value)}
            >
              <option value="">全部班级</option>
              {activeClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="unassigned">未分班</option>
            </select>
          </label>
          <label>
            周次
            <select
              aria-label="周次"
              value={period}
              onChange={(e) => select("period", e.target.value)}
            >
              <option value="current">当周</option>
              <option value="all">
                {ladder ? "全赛季汇总" : "全部学习周"}
              </option>
              <optgroup label="历史学习周">
                {catalog?.weeks
                  .slice()
                  .reverse()
                  .map((w) => (
                    <option key={w.id} value={"week:" + w.id}>
                      {w.number ? "第 " + w.number + " 周 · " : ""}
                      {w.label}
                    </option>
                  ))}
              </optgroup>
              {ladder && (
                <optgroup label="天梯赛季">
                  {catalog?.seasons
                    .slice()
                    .reverse()
                    .map((s) => (
                      <option key={s.id} value={"season:" + s.id}>
                        {seasonLabel(s.start, s.end)}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </label>
          <button
            type="button"
            className="icon-button dashboard-refresh"
            aria-label="刷新学情"
            title="刷新学情"
            onClick={() => setReload((n) => n + 1)}
          >
            <RefreshCw size={17} />
          </button>
        </div>
      </div>
      {error && (
        <ErrorBox>
          {error}{" "}
          <button
            className="button secondary"
            onClick={() => setReload((n) => n + 1)}
          >
            重试
          </button>
        </ErrorBox>
      )}
      {view === "study" ? (
        <div className="dashboard-study">
          {displayControls}
          <TeacherTerm />
          {data && (
            <>
              {data.period.end && (
                <p className="dashboard-muted">
                  专栏学习累计至 {date.format(data.period.end - 1)}
                </p>
              )}
              <TeacherColumns
                embedded
                classId={classId}
                refreshKey={reload}
                before={data.period.end}
                names={names}
              />
            </>
          )}
          {!data && !error && <p role="status">正在读取专栏进度…</p>}
        </div>
      ) : (
        <>
          {overview && data && (
            <div
              className={`dashboard-overview${weekCount === 1 && classCards.length <= 2 ? " with-review-rail" : ""}`}
            >
              {weekCount > 0 ? (
                <section
                  className="dashboard-classes"
                  aria-label={
                    weekCount === 1 ? "各班周练完成情况" : "各班多周达标情况"
                  }
                >
                  {classCards.map((group) => (
                    <ClassProgress
                      key={group.id}
                      name={group.name}
                      students={groups.get(group.id) ?? []}
                      activeFilter={
                        classId === group.id ? activeFilter : undefined
                      }
                      weekCount={weekCount}
                      onChoose={(nextFilter) =>
                        chooseClassFilter(group.id, nextFilter)
                      }
                    />
                  ))}
                  {!classCards.length && (
                    <p className="dashboard-muted">暂无正式学生。</p>
                  )}
                </section>
              ) : (
                <p className="dashboard-muted">该周期暂无周练。</p>
              )}
              {weekCount === 1 && (
                <section
                  className="dashboard-review"
                  aria-labelledby="dashboard-review-title"
                >
                  <header className="dashboard-section-heading">
                    <h2 id="dashboard-review-title">
                      <Lightbulb size={17} aria-hidden="true" /> 共性错题{" "}
                      <small>{classLabel}</small>
                    </h2>
                    {canOpenReport && (
                      <Link
                        to={{
                          pathname: "/teacher/details",
                          search: reportSearch.toString(),
                          hash: "#common-errors",
                        }}
                      >
                        周练错题与讲评{" "}
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    )}
                  </header>
                  {errors.length ? (
                    <ol className="dashboard-review-questions">
                      {errors.map((item) => (
                        <li key={item.id}>
                          <div className="dashboard-question-meta">
                            <strong>{item.tag}</strong>
                            <span
                              aria-label={`${item.total} 人作答，${item.wrong} 人首答错误`}
                            >
                              {item.wrong}/{item.total} 人误答
                            </span>
                          </div>
                          <p title={item.prompt}>{item.prompt}</p>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="dashboard-muted">该范围暂无首答错题记录。</p>
                  )}
                </section>
              )}
            </div>
          )}
          {ladder && data && (
            <p className="dashboard-ladder-participation">
              <strong>
                {data.students.filter((s) => s.ladder.answered > 0).length}
              </strong>
              / {data.students.length} 人参与天梯
            </p>
          )}
          <section
            className={`dashboard-list ${ladder ? "ladder-list" : "homework-list"}`}
            aria-label="学生列表"
            aria-busy={!error && !data}
          >
            <div className="dashboard-controls">
              <h2
                className="dashboard-list-heading"
                ref={listHeading}
                tabIndex={-1}
              >
                {ladder ? "天梯名单" : "学生名单"}
                <small aria-live="polite">
                  {classLabel}
                  {data ? ` · ${visible.length} 人` : ""}
                </small>
              </h2>
              {displayControls}
              <label className="dashboard-search">
                <Search size={17} />
                <input
                  ref={searchBox}
                  value={search}
                  aria-label="搜索学生"
                  aria-keyshortcuts="/"
                  placeholder={
                    roster.showNames ? "姓名、拼音或学号" : "代号或学号"
                  }
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </label>
              <button
                type="button"
                className="button secondary dashboard-export"
                aria-label="导出 CSV"
                title="导出 CSV"
                disabled={!data || !visible.length}
                onClick={() =>
                  data && exportReport(visible, data, classId, ladder)
                }
              >
                <Download size={16} aria-hidden="true" />
                <span>导出 CSV</span>
              </button>
            </div>
            <div className="dashboard-pills" role="group" aria-label="学情状态">
              {validFilters.map((id) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={activeFilter === id}
                  onClick={() => {
                    setFilter(id);
                    setPage(0);
                  }}
                >
                  {id === "done" && weekCount > 1
                    ? "各周均达标"
                    : filterLabels[id]}
                </button>
              ))}
              <div
                className="dashboard-mobile-sort"
                role="group"
                aria-label="排序"
              >
                <ArrowDownUp size={15} aria-hidden="true" />
                <select
                  aria-label="名单排序"
                  value={order.by}
                  onChange={(event) => sortBy(event.target.value as Column)}
                >
                  {columnIds.map((c) => (
                    <option key={c} value={c}>
                      {columns[c].title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label={order.descending ? "切换为升序" : "切换为降序"}
                  onClick={() => sortBy(order.by)}
                >
                  {order.descending ? (
                    <ArrowDown size={15} />
                  ) : (
                    <ArrowUp size={15} />
                  )}
                </button>
              </div>
            </div>
            {data ? (
              rows.length ? (
                <>
                  <div
                    className="dashboard-table-scroll"
                    role="region"
                    tabIndex={0}
                    aria-label="学生学情表"
                  >
                    <table
                      className="dashboard-table"
                      role="table"
                      aria-label={ladder ? "天梯成绩" : "周练进度"}
                    >
                      <thead role="rowgroup">
                        <tr role="row">
                          {columnIds.map((c) => (
                            <th
                              key={c}
                              role="columnheader"
                              scope="col"
                              aria-sort={
                                order.by === c
                                  ? order.descending
                                    ? "descending"
                                    : "ascending"
                                  : undefined
                              }
                              data-column={c}
                            >
                              <button type="button" onClick={() => sortBy(c)}>
                                {columns[c].title}{" "}
                                {order.by === c ? (
                                  order.descending ? (
                                    <ArrowDown size={13} />
                                  ) : (
                                    <ArrowUp size={13} />
                                  )
                                ) : (
                                  <ArrowDownUp size={12} />
                                )}
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {rows.map((student) => (
                          <tr
                            key={student.id}
                            role="row"
                            onClick={(e) => {
                              if (
                                e.target instanceof HTMLElement &&
                                e.target.closest("button")
                              )
                                return;
                              openProfile(
                                student,
                                e.currentTarget.querySelector("button"),
                              );
                            }}
                          >
                            {columnIds.map((c) => (
                              <td key={c} data-column={c} role="cell">
                                {c !== "name" &&
                                  c !== "class" &&
                                  c !== "id" && (
                                    <span className="dashboard-cell-label">
                                      {columns[c].title}
                                    </span>
                                  )}
                                {c === "name" ? (
                                  <button
                                    type="button"
                                    className="dashboard-student"
                                    onClick={(e) =>
                                      openProfile(student, e.currentTarget)
                                    }
                                  >
                                    {nameOf(student)}
                                  </button>
                                ) : (
                                  valueFor(c, student, weekCount)
                                )}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="dashboard-pager">
                    <span>
                      第 {current * pageSize + 1}–
                      {Math.min((current + 1) * pageSize, visible.length)} 人 ·
                      共 {visible.length} 人
                    </span>
                    <div>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label="上一页"
                        disabled={!current}
                        onClick={() => setPage(current - 1)}
                      >
                        <ChevronLeft size={17} />
                      </button>
                      <span>
                        {current + 1} / {pages}
                      </span>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label="下一页"
                        disabled={current + 1 >= pages}
                        onClick={() => setPage(current + 1)}
                      >
                        <ChevronRight size={17} />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <p className="dashboard-empty" role="status">
                  没有符合条件的学生。
                </p>
              )
            ) : (
              !error && (
                <p className="dashboard-empty" role="status">
                  正在读取学情…
                </p>
              )
            )}
          </section>
        </>
      )}
      {opened && data && names.has(opened) && (
        <StudentProfileDrawer
          key={opened + period}
          id={opened}
          name={names.get(opened)!}
          selection={period}
          period={data.period.label}
          close={closeProfile}
        />
      )}
    </main>
  );
}
