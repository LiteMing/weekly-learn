import { ChevronDown } from "lucide-react";
import type { Report } from "../shared/types";
import { formatDuration } from "../shared/timing";
import Dialog from "./Dialog";

export function QuestionTiming({ report }: { report: Report }) {
  return (
    <details className="panel question-timing-panel">
      <summary>
        <h2>逐题耗时</h2>
        <span className="muted small">
          {report.question_stats.length} 题 · 首次作答 <ChevronDown size={16} />
        </span>
      </summary>
      <div className="table-scroll">
        <table aria-label="逐题首次作答耗时">
          <thead>
            <tr>
              <th>题目</th>
              <th>平均用时</th>
              <th>中位数</th>
              <th>样本人数</th>
              <th>首次正确率</th>
              <th>答对时平均</th>
            </tr>
          </thead>
          <tbody>
            {report.question_stats.map((q, index) => (
              <tr key={q.id}>
                <td className="timing-question">
                  <strong>
                    {index + 1}. {q.prompt.split("\n")[0]}
                  </strong>
                  <small>{q.tag}</small>
                </td>
                <td>{formatDuration(q.timing.average_ms)}</td>
                <td>{formatDuration(q.timing.median_ms)}</td>
                <td>{q.total}</td>
                <td>{q.total ? `${Math.round(q.accuracy * 100)}%` : "—"}</td>
                <td>{formatDuration(q.timing.correct_average_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function StudentTimingDialog({
  report,
  studentId,
  onClose,
}: {
  report: Report | null;
  studentId: string | null;
  onClose: () => void;
}) {
  const student = report?.students.find((s) => s.id === studentId);
  const questions = [
    ...(report?.week.stage1_base || []),
    ...(report?.week.stage2_grammar || []),
  ];
  return (
    <Dialog
      open={!!student}
      title={
        student ? `${student.id}号 · ${student.alias}的答题用时` : "答题用时"
      }
      onClose={onClose}
    >
      {student && (
        <>
          <p className="timing-dialog-summary">
            首答平均 {formatDuration(student.timing.average_ms)} · 中位数{" "}
            {formatDuration(student.timing.median_ms)} · {student.timing.count}{" "}
            题
          </p>
          <div className="table-scroll">
            <table aria-label="学生逐题答题用时">
              <thead>
                <tr>
                  <th>题目</th>
                  <th>首答用时</th>
                  <th>首次作答</th>
                  <th>订正用时</th>
                </tr>
              </thead>
              <tbody>
                {student.timing_answers.map((a) => {
                  const index = questions.findIndex(
                    (q) => q.id === a.question_id,
                  );
                  return (
                    <tr key={a.question_id}>
                      <td className="timing-question">
                        <strong>
                          {index + 1}.{" "}
                          {questions[index]?.prompt.split("\n")[0] ||
                            a.question_id}
                        </strong>
                      </td>
                      <td>{formatDuration(a.duration_ms)}</td>
                      <td>{a.correct ? "答对" : "答错"}</td>
                      <td>{formatDuration(a.retry_duration_ms)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}
