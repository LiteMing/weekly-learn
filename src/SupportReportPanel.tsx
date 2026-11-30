import type { SupportReport } from "../shared/practice-support";
import { difficultyReasons } from "../shared/practice-support";
import "./practice-support.css";
const phases = {
  reason: "待反馈",
  cards: "复习词卡中",
  bridge: "句子补练中",
  queued: "待重做",
  resolved: "已订正",
};
export default function SupportReportPanel({ data }: { data: SupportReport }) {
  return (
    <section className="panel support-report" aria-label="错因与补练">
      <h2>错因与补练</h2>
      <p className="muted">
        已订正 {data.resolved} 道 · 待完成 {data.pending} 道
      </p>
      <div className="stat-grid">
        {Object.entries(difficultyReasons).map(([key, label]) => (
          <div key={key}>
            <span>{label} · 学生自报</span>
            <strong>
              {data.reasons[key as keyof typeof data.reasons]}
              <small> 次</small>
            </strong>
          </div>
        ))}
      </div>
      <p>
        复习词卡 {data.word_reviews} 次 · 句子补练 {data.extra_answers} 次 ·
        延后重做 {data.retry_answers} 次
      </p>
      <details>
        <summary>查看学生补练记录（{data.students.length} 人）</summary>
        {data.students.map((s) => (
          <div key={s.id} className="support-student">
            <strong>
              {s.id} · {s.alias}
            </strong>
            <span>
              {" "}
              · 已订正 {s.resolved} · 待完成 {s.pending}
            </span>
            <ul>
              {s.items.map((item) => (
                <li key={item.question_id}>
                  {item.tag} ·{" "}
                  {item.reason
                    ? difficultyReasons[item.reason]
                    : "尚未选择原因"}{" "}
                  · {phases[item.phase]}
                </li>
              ))}
            </ul>
            <small>
              词卡 {s.word_reviews} · 补练 {s.extra_answers} · 重做{" "}
              {s.retry_answers}
            </small>
          </div>
        ))}
      </details>
    </section>
  );
}
