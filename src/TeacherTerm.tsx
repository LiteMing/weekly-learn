import { useEffect, useState } from "react";
import { CalendarRange } from "lucide-react";
import type { TermPlan } from "../shared/term";
import { api, message } from "./api";
import { Empty, ErrorBox } from "./components";
export default function TeacherTerm() {
  const [term, setTerm] = useState<TermPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ term: TermPlan | null }>("/teacher/term")
      .then((data) => {
        if (active) setTerm(data.term);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="panel">
      <div className="section-title">
        <div>
          <h2>学期大纲</h2>
          {term && (
            <p className="muted">
              {term.title} · {term.weeks.length} 个学习周
            </p>
          )}
        </div>
        <CalendarRange size={25} />
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {loading ? (
        <p role="status">正在读取学期安排…</p>
      ) : term ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>学习周</th>
                <th>课本进度</th>
                <th>知识点</th>
              </tr>
            </thead>
            <tbody>
              {term.weeks.map((week) => (
                <tr key={week.study_week}>
                  <th scope="row">{week.week_label}</th>
                  <td>
                    <strong>{week.unit_title}</strong>
                    <p className="muted small">{week.textbook_progress}</p>
                  </td>
                  <td>{week.knowledge_points.join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !error && <Empty title="还没有学期大纲" />
      )}
    </section>
  );
}
