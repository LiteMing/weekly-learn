import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CalendarRange,
  Copy,
  Download,
  Lightbulb,
  ListChecks,
  RefreshCw,
  Users,
} from "lucide-react";
import type { Report } from "../shared/types";
import type { ClassList } from "../shared/classes";
import { api, download, message } from "./api";
import { Empty, ErrorBox } from "./components";
import TeacherReview from "./TeacherReview";
import SupportReportPanel from "./SupportReportPanel";
import TeacherTerm from "./TeacherTerm";
import { QuestionTiming, StudentTimingDialog } from "./TeacherTiming";
import { durationSeconds, formatDuration } from "../shared/timing";
import { useLocation, useSearchParams } from "react-router-dom";
const pct = (value: number) => `${Math.round(value * 100)}%`;
function csvCell(value: unknown) {
  const text = String(value);
  const safe = /^[=+@\-\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
export default function Teacher() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const period = params.get("period") ?? "current";
  const [tab, setTab] = useState<"report" | "term">("report");
  const [cohort, setCohort] = useState<"demo" | "real">(
    params.get("cohort") === "real" ? "real" : "demo",
  );
  const [classId, setClassId] = useState(params.get("class_id") ?? "");
  const [classData, setClassData] = useState<ClassList>({
    classes: [],
    unassigned: 0,
  });
  const [report, setReport] = useState<Report | null>(null);
  const [timingStudentId, setTimingStudentId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const requestVersion = useRef(0);
  useEffect(() => {
    api<{ local_demo: boolean }>("/config")
      .then((c) => {
        if (!c.local_demo) setCohort("real");
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    api<ClassList>(`/teacher/classes?cohort=${cohort}`)
      .then((data) => {
        if (active) setClassData(data);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [cohort]);
  async function refresh(
    scope: "demo" | "real" = cohort,
    selectedClass = classId,
  ) {
    const version = ++requestVersion.current;
    setLoading(true);
    setError("");
    try {
      const next = await api<Report>(
        `/teacher/report?${new URLSearchParams({ cohort: scope, class_id: selectedClass, ...(period !== "current" ? { period } : {}) })}`,
      );
      if (version === requestVersion.current) setReport(next);
    } catch (e) {
      if (version === requestVersion.current) {
        setReport(null);
        setError(message(e));
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [cohort, classId, period]);
  useEffect(() => {
    setTimingStudentId(null);
  }, [cohort, classId, tab]);
  const reportMatches =
    !!report &&
    report.cohort === cohort &&
    (report.class_scope?.id || "") === classId;
  useEffect(() => {
    if (
      hash === "#common-errors" &&
      reportMatches &&
      !loading &&
      tab === "report"
    )
      document
        .getElementById("common-errors")
        ?.scrollIntoView({ block: "start" });
  }, [hash, reportMatches, loading, tab]);
  const className = (id?: string | null) =>
    classData.classes.find((c) => c.id === id)?.name || "未分班";
  function exportReport() {
    if (!report || loading || !reportMatches) return;
    const rows = [
      [
        "班级",
        "学号",
        "代号",
        "完成题数",
        "总题数",
        "首次正确率",
        "订正后答对题数",
        "首答平均秒",
        "首答中位秒",
        "首答计时题数",
        "首答答对平均秒",
        ...(report.support
          ? [
              "单词不懂自报次数",
              "句子不懂自报次数",
              "粗心自报次数",
              "补练已订正",
              "补练待完成",
              "补练词卡次数",
              "句子补练次数",
              "延后重做次数",
            ]
          : []),
      ],
      ...report.students.map((s) => [
        className(s.class_id),
        s.id,
        s.alias,
        s.done,
        s.total,
        s.attempted ? pct(s.accuracy) : "—",
        s.corrected,
        durationSeconds(s.timing.average_ms),
        durationSeconds(s.timing.median_ms),
        s.timing.count,
        durationSeconds(s.timing.correct_average_ms),
        ...(report.support
          ? (() => {
              const extra = report.support.students.find((p) => p.id === s.id);
              return [
                extra?.reasons.vocabulary || 0,
                extra?.reasons.sentence || 0,
                extra?.reasons.attention || 0,
                extra?.resolved || 0,
                extra?.pending || 0,
                extra?.word_reviews || 0,
                extra?.extra_answers || 0,
                extra?.retry_answers || 0,
              ];
            })()
          : []),
      ]),
    ];
    download(
      `${report.week.week_id}-${cohort}-${classId || "all"}.csv`,
      "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"),
      "text/csv;charset=utf-8",
    );
  }
  async function copyBriefing() {
    if (!report || loading || !reportMatches) return;
    const text = [
      `周一课堂讲评 · ${report.week.unit_title}（${report.week.week_label}）`,
      `${report.class_scope?.name || "全部班级"} · ${cohort === "demo" ? "演示账号" : "正式账号"} · 参与 ${report.participants}/${report.roster_count} 人 · 完成 ${report.completed} 人`,
      `首答平均每题 ${formatDuration(report.timing.average_ms)} · 中位数 ${formatDuration(report.timing.median_ms)} · ${report.timing.count} 条计时`,
      "",
      "一、共性错题",
      ...(report.top_errors.length
        ? report.top_errors.map(
            (q, i) =>
              `${i + 1}. ${q.tag} · 首次误答 ${q.wrong}/${q.total}（${pct(q.rate)}）\n题目：${q.prompt}\n常见误选：${q.distractor}\n讲评线索：${q.explanation}`,
          )
        : ["暂无共性错题样本。"]),
      "",
      "二、可一起复习的代号",
      ...(report.clusters.length
        ? report.clusters.map((c) => `${c.tag}：${c.students.join("、")}`)
        : ["暂无错点分组。"]),
      "",
      "三、需要进一步了解的时间信号",
      ...(report.signals.length
        ? report.signals.map((s) => `${s.student}：${s.reason}`)
        : ["暂无时间信号。"]),
      "时间信号只供了解学习情况，不能作为敷衍或作弊结论。",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setNotice("讲评提纲已复制，可粘贴到自己的备课笔记。");
    } catch {
      setError("暂时无法复制，请使用导出学习记录或手动选取讲评内容。");
    }
  }
  return (
    <main className="page teacher-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">周一课堂 · 讲评准备</span>
          <h1>把反馈，带回课堂。</h1>
          <p className="muted">
            找出值得再讲的几个小地方，让下一次课堂更有方向。
          </p>
        </div>
        <button
          className="button secondary"
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? "spinning" : ""} />
          刷新反馈
        </button>
      </div>
      <div className="teacher-toolbar">
        <div className="tabs" aria-label="教师功能">
          {(
            [
              {
                id: "report",
                label: "课堂反馈",
                icon: <ListChecks size={17} />,
              },
              {
                id: "term",
                label: "学期大纲",
                icon: <CalendarRange size={17} />,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? "active" : ""}
              aria-pressed={tab === t.id}
              onClick={() => {
                setTab(t.id);
                setNotice("");
                setError("");
              }}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
        <div className="teacher-scope-filters">
          <select
            aria-label="统计数据范围"
            value={cohort}
            onChange={(e) => {
              setClassId("");
              setCohort(e.target.value as "demo" | "real");
            }}
          >
            <option value="demo">演示班级 · 虚拟账号</option>
            <option value="real">正式试用账号</option>
          </select>
          {tab === "report" && (
            <select
              aria-label="统计班级"
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">全部班级</option>
              {classData.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.students} 人
                </option>
              ))}
              {classData.unassigned > 0 && (
                <option value="unassigned">
                  未分班 · {classData.unassigned} 人
                </option>
              )}
            </select>
          )}
        </div>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && (
        <div className="success-box" role="status">
          {notice}
        </div>
      )}
      {tab === "report" && (
        <>
          {!reportMatches && !error && (
            <p role="status" className="muted">
              正在载入班级反馈…
            </p>
          )}
          {report && reportMatches && (
            <>
              <div className="report-banner">
                <div>
                  <span className="badge badge-green">
                    {report.week.week_label}
                  </span>
                  <strong>{report.week.unit_title}</strong>
                  <span className="badge badge-neutral">
                    {report.class_scope?.name || "全部班级"}
                  </span>
                </div>
                <div className="report-quick-actions">
                  <button
                    className="button secondary"
                    onClick={() => void copyBriefing()}
                    disabled={loading || !reportMatches}
                  >
                    <Copy size={16} />
                    复制讲评提纲
                  </button>
                  <button
                    className="text-button"
                    onClick={exportReport}
                    disabled={loading || !reportMatches}
                  >
                    <Download size={16} />
                    导出学习记录
                  </button>
                </div>
              </div>
              {report.support && <SupportReportPanel data={report.support} />}
              <section className="stat-grid" aria-label="本周概览">
                <div>
                  <span>参与自检</span>
                  <strong>
                    {report.participants}
                    <small> / {report.roster_count} 人</small>
                  </strong>
                </div>
                <div>
                  <span>走完前两阶</span>
                  <strong>
                    {report.completed}
                    <small> 人</small>
                  </strong>
                </div>
                <div>
                  <span>首次作答正确率</span>
                  <strong>
                    {report.first_answers ? pct(report.first_accuracy) : "—"}
                  </strong>
                </div>
                <div>
                  <span>首答平均每题</span>
                  <strong
                    className="timing-overview"
                    data-testid="first-answer-average"
                  >
                    {formatDuration(report.timing.average_ms)}
                  </strong>
                  <small className="timing-overview-note">
                    中位数 {formatDuration(report.timing.median_ms)} ·{" "}
                    {report.timing.count} 次首答
                  </small>
                </div>
              </section>
              <QuestionTiming report={report} />
              <div className="report-grid">
                <section className="panel common-errors" id="common-errors">
                  <div className="section-title">
                    <h2>这三个地方，值得再讲</h2>
                    <span className="muted small">按首次误答率排序</span>
                  </div>
                  {!report.top_errors.length ? (
                    <Empty title="暂时没有共性错题">
                      有学生参与后，这里会出现首次作答中的共性错点。
                    </Empty>
                  ) : (
                    report.top_errors.map((q, i) => (
                      <article className="error-question" key={q.id}>
                        <div className="error-rank">0{i + 1}</div>
                        <div className="error-question-main">
                          <div className="section-title">
                            <span className="badge badge-neutral">{q.tag}</span>
                            <span className="error-rate">
                              {pct(q.rate)}
                              <small>
                                误答 · {q.wrong}/{q.total} 人
                              </small>
                            </span>
                          </div>
                          <h3 className="english">{q.prompt.split("\n")[0]}</h3>
                          <p>
                            <span className="muted">最常见误选</span>
                            <code>{q.distractor}</code>
                          </p>
                          <div className="teaching-note">
                            <Lightbulb size={16} />
                            <span>{q.explanation}</span>
                          </div>
                        </div>
                      </article>
                    ))
                  )}
                  <p className="panel-footnote">
                    分母仅包含做过这道题的账号。未参与不计为错误，提示后的订正不回写首次正确率。
                  </p>
                </section>
                <div className="report-side">
                  <section className="panel">
                    <div className="section-title">
                      <h2>可以一起再练练</h2>
                      <Users size={18} />
                    </div>
                    <p className="section-caption">
                      按首次误答标签分组，供备课参考。
                    </p>
                    {report.clusters.length ? (
                      report.clusters.map((c) => (
                        <div className="cluster" key={c.tag}>
                          <h3>
                            {c.tag}
                            <span>{c.students.length} 人</span>
                          </h3>
                          <div className="alias-list">
                            {c.students.map((s) => (
                              <span key={s}>{s}</span>
                            ))}
                          </div>
                        </div>
                      ))
                    ) : (
                      <Empty title="还没有错点分组" />
                    )}
                  </section>
                  <section className="panel observation-panel">
                    <h2>值得当面问一问</h2>
                    <p className="section-caption">
                      时间信号可能受设备、网络和熟练度影响，不能用来认定敷衍或作弊。
                    </p>
                    {report.signals.length ? (
                      report.signals.map((s) => (
                        <div className="signal" key={s.student}>
                          <strong>{s.student}</strong>
                          <p>{s.reason}</p>
                          <span>
                            {s.rapid} 次快速误答 · 首答 {pct(s.accuracy)}
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="muted small">
                        暂未发现需要进一步了解的时间信号。
                      </p>
                    )}
                  </section>
                </div>
              </div>
              <TeacherReview
                key={`${cohort}:${classId}`}
                cohort={cohort}
                classId={classId}
              />
              <section className="panel roster-table-panel">
                <div className="section-title">
                  <h2>每个人的小进度</h2>
                  <span className="muted small">仅教师可见</span>
                </div>
                {report.students.length ? (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>学习代号</th>
                          <th>班级</th>
                          <th>完成练习</th>
                          <th>首次正确率</th>
                          <th>首答平均每题</th>
                          <th>订正后答对</th>
                          <th>建议</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.students.map((s) => (
                          <tr key={s.id}>
                            <td>
                              <span className="table-avatar">{s.id}</span>
                              {s.alias}
                            </td>
                            <td>{className(s.class_id)}</td>
                            <td>
                              {s.done} / {s.total}
                            </td>
                            <td>{s.attempted ? pct(s.accuracy) : "—"}</td>
                            <td className="student-timing-cell">
                              {s.timing.count ? (
                                <button
                                  className="text-button student-timing-button"
                                  onClick={() => setTimingStudentId(s.id)}
                                  aria-label={`查看${s.id}号答题用时`}
                                >
                                  {formatDuration(s.timing.average_ms)}
                                  <small>
                                    中位 {formatDuration(s.timing.median_ms)}
                                  </small>
                                </button>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td>{s.corrected}</td>
                            <td className="muted">
                              {s.attempted === 0
                                ? "留出自主参与的空间"
                                : s.accuracy < 0.5
                                  ? "可以面对面再试一题"
                                  : s.done === s.total
                                    ? "可回顾或尝试选做"
                                    : "按自己的节奏继续"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty title="当前范围还没有账号">
                    选择其他班级或数据范围查看。
                  </Empty>
                )}
              </section>
            </>
          )}
        </>
      )}
      {tab === "term" && <TeacherTerm />}
      <StudentTimingDialog
        report={reportMatches ? report : null}
        studentId={timingStudentId}
        onClose={() => setTimingStudentId(null)}
      />
    </main>
  );
}
