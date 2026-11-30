import { useEffect, useState } from "react";
import { CalendarDays, Check, ChevronRight, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import type { StudySummary, WeekResponse } from "../shared/types";
import { api, message } from "./api";
import { ArrowLink, Empty, ErrorBox, Loading } from "./components";
import { finished } from "./learning";
import ReviewEntry from "./ReviewEntry";

export default function Student() {
  const [data, setData] = useState<WeekResponse | null>(null);
  const [summary, setSummary] = useState<StudySummary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([
      api<WeekResponse>("/week"),
      api<StudySummary>("/review/summary"),
    ])
      .then(([week, overview]) => {
        if (!active) return;
        setData(week);
        setSummary(overview);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  if (error)
    return (
      <main className="page">
        <ErrorBox>{error}</ErrorBox>
      </main>
    );
  if (!data || !summary) return <Loading />;
  const { week, progress } = data;
  const all = [...week.stage1_base, ...week.stage2_grammar];
  const done = all.filter((q) => finished(q, data)).length;
  const correct = progress.filter((p) => p.first_correct).length;
  const recorded = all.filter((q) =>
    progress.some((p) => p.question_id === q.id),
  );
  return (
    <main className="page history-page">
      <div className="page-heading">
        <h1>学习回顾</h1>
        <ArrowLink to="/">继续学习</ArrowLink>
      </div>
      <section className="study-overview" aria-label="学习概览">
        <dl>
          {[
            {
              id: "questions",
              label: "累计刷题",
              value: summary.questions.total,
              unit: "题",
            },
            {
              id: "ladder",
              label: "本周天梯分",
              value: summary.ladder.score,
              unit: "分",
            },
            {
              id: "words",
              label: "累计记词",
              value: summary.words,
              unit: "词",
            },
            {
              id: "columns",
              label: "未看专栏",
              value: summary.columns.unseen,
              unit: "个",
            },
          ].map((item) => (
            <div key={item.id} data-testid={`study-summary-${item.id}`}>
              <dt>{item.label}</dt>
              <dd>
                <strong>{item.value.toLocaleString("zh-CN")}</strong>
                <span>{item.unit}</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <nav className="learning-tools" aria-label="学习资料与回顾">
        <Link className="learning-tool" to="/calendar">
          <span className="learning-tool-icon">
            <CalendarDays size={17} />
          </span>
          <span className="learning-tool-copy">
            <strong>学习日历</strong>
            <small>学习周 · 课本进度 · 知识点</small>
          </span>
          <ChevronRight size={16} />
        </Link>
        <ReviewEntry />
      </nav>
      <section className="panel history-panel" aria-labelledby="history-title">
        <h2 id="history-title">本周答题记录</h2>
        <p className="history-unit english">{week.unit_title}</p>
        <div className="history-summary">
          <span>
            <strong>
              {done}/{all.length}
            </strong>
            已完成
          </span>
          <span>
            <strong>
              {progress.length ? correct + "/" + progress.length : "—"}
            </strong>
            首次答对
          </span>
          <span>
            <strong>
              {progress.filter((p) => p.attempt_no === 2 && p.correct).length}
            </strong>
            订正后答对
          </span>
        </div>
        {!recorded.length && (
          <Empty title="还没有答题记录">
            完成练习后，在这里展开题目查看解析。
          </Empty>
        )}
        <div className="record-list">
          {recorded.map((q) => {
            const p = progress.find((p) => p.question_id === q.id)!;
            return (
              <details className="record-item" key={q.id}>
                <summary>
                  <span
                    className={`history-status ${p.correct ? "recorded" : "needs-review"}`}
                  >
                    {p.correct ? <Check size={16} /> : <RotateCcw size={15} />}
                  </span>
                  <span className="record-copy">
                    <strong>{q.tag}</strong>
                    <span className="english">{q.prompt.split("\n")[0]}</span>
                  </span>
                  <span className="record-result">
                    {p.first_correct
                      ? "首次答对"
                      : p.correct
                        ? "订正后答对"
                        : p.attempt_no === 1
                          ? "等待再试"
                          : "建议复习"}
                    <ChevronRight size={14} />
                  </span>
                </summary>
                <div className="record-explanation">
                  <p>
                    {p.explanation ||
                      p.hint ||
                      "继续完成这道题后，可以查看解析。"}
                  </p>
                </div>
              </details>
            );
          })}
        </div>
      </section>
    </main>
  );
}
