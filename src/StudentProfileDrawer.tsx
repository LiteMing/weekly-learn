import { useEffect, useId, useRef, useState } from "react";
import { Clock3, Moon, X } from "lucide-react";
import { ladderTier } from "../shared/ladder";
import type { StudentProfile } from "../shared/teacher-dashboard";
import { formatDuration } from "../shared/timing";
import { api, message } from "./api";
import { ErrorBox } from "./components";

type TrendPoint = { label: string; value: number | null; detail: string };

function Trend({
  title,
  points,
  maximum,
}: {
  title: string;
  points: TrendPoint[];
  maximum?: number;
}) {
  const caption = useId();
  if (!points.some((p) => p.value !== null))
    return (
      <figure className="profile-trend">
        <figcaption>{title}</figcaption>
        <p>暂无作答记录</p>
      </figure>
    );
  const max = maximum ?? Math.max(1, ...points.map((p) => p.value ?? 0));
  const width = 480;
  const x = (i: number) =>
    points.length === 1
      ? width / 2
      : 36 + (i * (width - 59)) / (points.length - 1);
  const y = (v: number) => 93 - (v / max) * 74;
  return (
    <figure className="profile-trend">
      <figcaption id={caption}>{title}</figcaption>
      <svg viewBox="0 0 480 112" role="img" aria-labelledby={caption}>
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line
              className="trend-grid"
              x1="35"
              x2="458"
              y1={y(max * v)}
              y2={y(max * v)}
            />
            <text x="29" y={y(max * v) + 3} textAnchor="end">
              {new Intl.NumberFormat("zh-CN", {
                notation: "compact",
                maximumFractionDigits: 1,
              }).format(max * v)}
            </text>
          </g>
        ))}
        {points.map((point, i) => {
          const previous = points[i - 1]?.value;
          return point.value === null ? null : (
            <g key={i}>
              {previous != null && (
                <line
                  className="trend-line"
                  x1={x(i - 1)}
                  x2={x(i)}
                  y1={y(previous)}
                  y2={y(point.value)}
                />
              )}
              <circle
                className="trend-point"
                cx={x(i)}
                cy={y(point.value)}
                r="4"
              >
                <title>
                  {point.label} · {point.detail}
                </title>
              </circle>
            </g>
          );
        })}
        <text x="35" y="109">
          {points[0]?.label}
        </text>
        {points.length > 1 && (
          <text x="458" y="109" textAnchor="end">
            {points.at(-1)?.label}
          </text>
        )}
      </svg>
      <details className="trend-values">
        <summary>逐周数据</summary>
        <dl>
          {points.map((p, i) => (
            <div key={i}>
              <dt>{p.label}</dt>
              <dd>{p.detail}</dd>
            </div>
          ))}
        </dl>
      </details>
    </figure>
  );
}

function ProfileContent({
  profile,
  period,
}: {
  profile: StudentProfile;
  period: string;
}) {
  const { student, hours, wrong } = profile;
  const { homework, ladder } = student;
  const [limit, setLimit] = useState(8);
  const percent = (n: number, d: number) =>
    d ? Math.round((100 * n) / d) + "%" : "—";
  const maxHour = Math.max(1, ...(hours ?? []));
  const study = profile.studyHistory.map((w, i) => {
    const h = w.homework;
    const score = h.choiceScore + h.clozeScore;
    const max = h.choiceTotal + h.clozeTotal;
    return {
      label: "第 " + (w.number ?? i + 1) + " 周",
      value: h.firstAnswers ? Math.round((100 * score) / max) : null,
      detail: h.firstAnswers
        ? w.label +
          " · " +
          score +
          "/" +
          max +
          " 分 · 首答 " +
          h.firstAnswers +
          " 题"
        : w.label + " · 无作答",
    };
  });
  const seasons = profile.ladderHistory.map((season) => ({
    label: season.id.slice(5),
    value: season.ladder.score,
    detail:
      season.ladder.score +
      " 分" +
      (season.change === null
        ? ""
        : " · 较上周 " + (season.change > 0 ? "+" : "") + season.change),
  }));
  return (
    <>
      <p className="profile-identity">
        {student.className} · 学号 {student.id}
      </p>
      <div className="profile-honors">
        <span className="dashboard-tag tier">
          {ladderTier(profile.currentScore).name}
        </span>
        <strong>
          累计 {student.allTimeScore.toLocaleString("zh-CN")} 天梯分
        </strong>
        {profile.firstAnswerHonor && (
          <span className="dashboard-tag">{profile.firstAnswerHonor}</span>
        )}
      </div>
      <section className="profile-section">
        <h3>多周成长</h3>
        <Trend title="周练首答得分率（%）" points={study} maximum={100} />
        <Trend title="天梯分与周环比" points={seasons} />
      </section>
      <section className="profile-section">
        <h3>
          练习复盘 <small>{period}</small>
        </h3>
        <dl className="profile-metrics">
          <div>
            <dt>记忆卡</dt>
            <dd>
              {homework.memoryGoal
                ? homework.memory + "/" + homework.memoryGoal
                : "—"}
            </dd>
          </div>
          <div>
            <dt>已订正</dt>
            <dd>{homework.corrected} 题</dd>
          </div>
          <div>
            <dt>待订正</dt>
            <dd>{homework.pending} 题</dd>
          </div>
          <div>
            <dt>首答平均用时</dt>
            <dd>{formatDuration(homework.averageMs)}</dd>
          </div>
          <div>
            <dt>作答总时长</dt>
            <dd>
              {formatDuration(homework.firstAnswers ? homework.totalMs : null)}
            </dd>
          </div>
        </dl>
        {wrong &&
          (wrong.length ? (
            <ul className="profile-errors">
              {wrong.slice(0, limit).map((q) => (
                <li key={q.id}>
                  <div className="profile-error-meta">
                    <small>{q.weekLabel}</small>
                    <span
                      className={`dashboard-tag ${q.corrected ? "" : "attention"}`}
                    >
                      {q.corrected ? "已订正" : "待订正"}
                    </span>
                  </div>
                  <p className="profile-prompt">{q.prompt}</p>
                  <dl>
                    <div>
                      <dt>首答</dt>
                      <dd>{q.selected}</dd>
                    </div>
                    <div>
                      <dt>正确答案</dt>
                      <dd>{q.expected}</dd>
                    </div>
                    <div>
                      <dt>
                        <Clock3 size={14} /> 用时
                      </dt>
                      <dd>{formatDuration(q.durationMs)}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dashboard-muted">
              {homework.firstAnswers
                ? "这一范围首答全对。"
                : "这一范围暂无周练记录。"}
            </p>
          ))}
        {wrong && limit < wrong.length && (
          <button
            className="button secondary"
            onClick={() => setLimit(limit + 8)}
          >
            显示更多错题
          </button>
        )}
      </section>
      <section className="profile-section">
        <h3>天梯实战</h3>
        <dl className="profile-metrics">
          <div>
            <dt>答题</dt>
            <dd>{ladder.answered} 题</dd>
          </div>
          <div>
            <dt>正确率</dt>
            <dd>{percent(ladder.correct, ladder.answered)}</dd>
          </div>
          <div>
            <dt>平均用时</dt>
            <dd>{formatDuration(ladder.averageMs)}</dd>
          </div>
        </dl>
        {student.tags.includes("关注作息") && (
          <p className="profile-late">
            <Moon size={16} /> 22:00 至次日 06:00 有 {ladder.late}{" "}
            道作答，建议了解作息。
          </p>
        )}
        {hours && (
          <>
            <h4>
              作答时段 <small>北京时间</small>
            </h4>
            {ladder.answered ? (
              <div className="profile-hours" aria-label="24 小时作答分布">
                {hours.map((count, hour) => (
                  <div
                    key={hour}
                    aria-label={hour + " 时 " + count + " 题"}
                    title={hour + ":00 · " + count + " 题"}
                  >
                    <span
                      style={{
                        backgroundColor: count
                          ? `rgba(24,103,85,${0.18 + (0.82 * count) / maxHour})`
                          : undefined,
                      }}
                    >
                      {count || ""}
                    </span>
                    <small>{String(hour).padStart(2, "0")}</small>
                  </div>
                ))}
              </div>
            ) : (
              <p className="dashboard-muted">这一范围暂无天梯作答。</p>
            )}
          </>
        )}
      </section>
    </>
  );
}

export default function StudentProfileDrawer({
  id,
  name,
  selection,
  period,
  close,
}: {
  id: string;
  name: string;
  selection: string;
  period: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      node.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<StudentProfile>(
      `/teacher/student/${encodeURIComponent(id)}/profile?${new URLSearchParams({ period: selection })}`,
      { signal: controller.signal },
    )
      .then(setProfile)
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [id, selection, retry]);
  return (
    <dialog
      ref={dialog}
      className="student-profile"
      aria-labelledby="profile-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <article>
        <header className="profile-header">
          <div>
            <span>学生档案</span>
            <h2 id="profile-title">{name}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={close}
            title="关闭档案"
            aria-label="关闭档案"
          >
            <X size={21} />
          </button>
        </header>
        {error ? (
          <ErrorBox>
            {error}{" "}
            <button
              className="button secondary"
              onClick={() => setRetry(retry + 1)}
            >
              重试
            </button>
          </ErrorBox>
        ) : profile ? (
          <ProfileContent profile={profile} period={period} />
        ) : (
          <p role="status" className="dashboard-muted">
            正在读取档案…
          </p>
        )}
      </article>
    </dialog>
  );
}
