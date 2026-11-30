import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { ReviewSummary } from "../shared/review";
import { api } from "./api";
import { Empty } from "./components";

// 教师视图：谁有待回访的错点、集中在哪些标签。只作备课线索，不是掌握度结论。
export default function TeacherReview({
  cohort,
  classId = "",
}: {
  cohort: "demo" | "real";
  classId?: string;
}) {
  const [data, setData] = useState<ReviewSummary | null>(null);
  useEffect(() => {
    let active = true;
    setData(null);
    api<ReviewSummary>(
      `/teacher/review?${new URLSearchParams({ cohort, class_id: classId })}`,
    )
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [cohort, classId]);
  return (
    <section className="panel">
      <div className="section-title">
        <h2>错点回访</h2>
        <RotateCcw size={18} />
      </div>
      <p className="section-caption">按知识点查看待回访与已确认的学生。</p>
      {!data || !data.students.length ? (
        <Empty title="暂时没有回访点">
          学生完成过一周自检后，往期错点会出现在这里。
        </Empty>
      ) : (
        <>
          {data.tags.map((tag) => (
            <div className="cluster" key={tag.tag}>
              <h3>
                {tag.tag}
                <span>{tag.students.length} 人</span>
              </h3>
              <div className="alias-list">
                {tag.students.map((student) => (
                  <span key={student}>{student}</span>
                ))}
              </div>
            </div>
          ))}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>学习代号</th>
                  <th>回访点</th>
                  <th>已确认</th>
                  <th>涉及标签</th>
                </tr>
              </thead>
              <tbody>
                {data.students.map((student) => (
                  <tr key={student.student}>
                    <td>{student.student}</td>
                    <td>{student.items}</td>
                    <td>{student.done}</td>
                    <td className="muted">{student.tags.join("、")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
