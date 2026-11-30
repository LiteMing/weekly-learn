import HomeworkBadge from "./HomeworkBadge";
import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import type { Roadmap, RoadmapWeek } from "../shared/term";
import { api, message } from "./api";
import { ErrorBox, LearningBack, Loading } from "./components";

const STATUS: Record<RoadmapWeek["status"], string> = {
  current: "本周",
  past: "往期",
  planned: "预置",
  outline: "待老师准备",
};

function CalendarGroup({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return label ? (
    <details className="calendar-group">
      <summary>
        {label}
        <ChevronDown size={16} />
      </summary>
      {children}
    </details>
  ) : (
    <>{children}</>
  );
}

// 学期路线图：学期大纲、已发布的周和待发布的周合并成一条时间线。
export default function LearningCalendar() {
  const [data, setData] = useState<Roadmap | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<Roadmap>("/calendar")
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  if (!data && !error) return <Loading />;
  const term = data?.term;
  const nextId = data?.weeks.find((week) => week.status === "planned")?.week_id;
  const total = data?.weeks.length ?? 0;
  const position = data
    ? data.weeks.findIndex((week) => week.status === "current") + 1
    : 0;
  const past = data?.weeks.filter((week) => week.status === "past") ?? [];
  const future = data?.weeks.filter((week) => week.status === "outline") ?? [];
  const groups = [
    {
      id: "current",
      weeks:
        data?.weeks.filter(
          (week) => week.status === "current" || week.status === "planned",
        ) ?? [],
    },
    { id: "past", label: `往期学习 · ${past.length} 周`, weeks: past },
    { id: "future", label: `后续安排 · ${future.length} 周`, weeks: future },
  ].filter((group) => group.weeks.length > 0);
  return (
    <main className="page calendar-page">
      <LearningBack />
      <div className="page-heading">
        <div>
          {term && <span className="eyebrow">学习日历</span>}
          <h1>{term ? term.title : "学习日历"}</h1>
        </div>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {data && (
        <>
          {position > 0 && (
            <div
              className="term-progress"
              role="img"
              aria-label={`学期进度：第 ${position} 周，共 ${total} 周`}
            >
              <div className="term-progress-track">
                {data.weeks.map((week) => (
                  <span
                    key={week.week_id ?? `outline-${week.study_week}`}
                    className={`term-progress-${week.status}`}
                  />
                ))}
              </div>
              <span>
                第 {data.current_study_week} 学习周 · 已编排 {total} 周
              </span>
            </div>
          )}
          <p className="calendar-note">按教学进度编排，点开学习周查看任务。</p>
          <div className="calendar-groups">
            {groups.map((group) => (
              <CalendarGroup key={group.id} label={group.label}>
                <ol className="calendar-weeks">
                  {group.weeks.map((week) => {
                    const key = week.week_id ?? `outline-${week.study_week}`;
                    return (
                      <li key={key}>
                        <details
                          className={`calendar-week calendar-${week.status}`}
                          open={week.status === "current"}
                          data-testid={`calendar-${key}`}
                        >
                          <summary>
                            <div className="calendar-week-top">
                              <span className="calendar-week-number">
                                第 {week.study_week} 学习周
                              </span>
                              <span
                                className={`badge ${week.status === "current" ? "badge-green" : "badge-neutral"}`}
                              >
                                {week.status === "planned" &&
                                week.week_id === nextId
                                  ? "下周 · 预置"
                                  : STATUS[week.status]}
                              </span>
                              <ChevronDown size={16} />
                            </div>
                            <h2 className="english">{week.unit_title}</h2>
                            <p className="calendar-textbook">
                              <BookOpen size={14} />
                              {week.textbook_progress}
                            </p>
                            <div
                              className="calendar-knowledge"
                              aria-label="知识点"
                            >
                              {week.knowledge_points.map((point) => (
                                <span key={point}>{point}</span>
                              ))}
                            </div>
                          </summary>
                          <div className="calendar-week-body">
                            {week.focus && (
                              <p className="calendar-focus">{week.focus}</p>
                            )}
                            {week.note && (
                              <p className="calendar-pending">{week.note}</p>
                            )}
                            {week.tasks.length > 0 && (
                              <>
                                <h3>这一周的小任务</h3>
                                <ul className="calendar-tasks">
                                  {week.tasks.map((task) => (
                                    <li key={task.title}>
                                      <div>
                                        <strong>
                                          {task.title}
                                          {week.status === "current" &&
                                            !task.optional && <HomeworkBadge />}
                                        </strong>
                                        <span>
                                          {task.optional ? "选做 · " : ""}
                                          {task.amount}
                                        </span>
                                      </div>
                                      <p>{task.detail}</p>
                                    </li>
                                  ))}
                                </ul>
                              </>
                            )}
                            {week.targets.length > 0 && (
                              <details className="calendar-targets">
                                <summary>学习目标</summary>
                                <ul>
                                  {week.targets.map((target) => (
                                    <li key={target}>{target}</li>
                                  ))}
                                </ul>
                              </details>
                            )}
                            {week.completed !== null && week.total > 0 && (
                              <div className="calendar-week-footer">
                                <span>
                                  自检已完成 {week.completed}/{week.total}
                                </span>
                              </div>
                            )}
                            {week.status === "current" && (
                              <div className="calendar-actions">
                                <Link to="/" className="text-link">
                                  继续本周学习{" "}
                                  <ChevronDown
                                    className="calendar-continue-icon"
                                    size={15}
                                  />
                                </Link>
                              </div>
                            )}
                            {week.status === "planned" && (
                              <p className="calendar-pending">
                                发布后开放练习。
                              </p>
                            )}
                            {week.status === "past" && week.total > 0 && (
                              <Link to="/ladder" className="text-link">
                                去天梯复习 <ChevronDown size={15} />
                              </Link>
                            )}
                            {week.status === "outline" && (
                              <p className="calendar-pending">
                                这一周的练习还在准备中，老师发布后会出现在这里。
                              </p>
                            )}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ol>
              </CalendarGroup>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
