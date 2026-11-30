import { useEffect, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import type { ClassList } from "../shared/classes";
import type { ColumnMetadata, ColumnTeacherReport } from "../shared/columns";
import { api, message } from "./api";
import { Empty, ErrorBox } from "./components";
import "./columns.css";

export default function TeacherColumns({
  embedded = false,
  classId,
  refreshKey,
  before,
  names,
}: {
  embedded?: boolean;
  classId?: string;
  refreshKey?: number;
  before?: number | null;
  names?: ReadonlyMap<string, string>;
} = {}) {
  const [scope, setScope] = useState("");
  const [cohort, setCohort] = useState<"real" | "demo">("real");
  const [columnId, setColumnId] = useState("");
  const [columns, setColumns] = useState<ColumnMetadata[]>([]);
  const [classes, setClasses] = useState<ClassList | null>(null);
  const [report, setReport] = useState<ColumnTeacherReport | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const query = new URLSearchParams({
    class_id: classId ?? scope,
    cohort,
    column_id: columnId,
    ...(before ? { before: String(before) } : {}),
  }).toString();
  useEffect(() => {
    let cancelled = false;
    api<{ columns: ColumnMetadata[] }>("/teacher/columns/catalog")
      .then((data) => {
        if (!cancelled) {
          setColumns(data.columns);
          setColumnId(data.columns[0]?.id || "");
          if (!data.columns.length) setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(message(e));
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!columnId) return;
    let cancelled = false;
    setReport(null);
    setError("");
    setLoading(true);
    Promise.all([
      embedded
        ? Promise.resolve(null)
        : api<ClassList>(`/teacher/classes?cohort=${cohort}`),
      api<ColumnTeacherReport>(`/teacher/columns?${query}`),
    ])
      .then(([groups, data]) => {
        if (!cancelled) {
          setClasses(groups);
          setReport(data);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(message(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, refresh, refreshKey, embedded]);

  const Container = embedded ? "section" : "main";
  return (
    <Container className={embedded ? "dashboard-columns" : "page teacher-page"}>
      {embedded ? (
        <h2>专栏进度</h2>
      ) : (
        <div className="page-heading">
          <div>
            <span className="eyebrow">学习专栏</span>
            <h1>看看每个人走到了哪。</h1>
          </div>
          <button
            className="button secondary"
            disabled={loading}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshCw size={16} />
            刷新
          </button>
        </div>
      )}
      <div className="column-teacher-filters">
        {!embedded && (
          <>
            <select
              aria-label="专栏统计数据范围"
              value={cohort}
              onChange={(event) => {
                setScope("");
                setCohort(event.target.value as "real" | "demo");
              }}
            >
              <option value="real">真实学生</option>
              <option value="demo">演示账号</option>
            </select>
          </>
        )}
        <select
          aria-label="专栏统计班级"
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        >
          <option value="">全部班级</option>
          {classes?.classes.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
          <option value="unassigned">未分班</option>
        </select>
        <select
          aria-label="查看的学习专栏"
          value={columnId}
          onChange={(event) => setColumnId(event.target.value)}
        >
          {columns.map((column) => (
            <option key={column.id} value={column.id}>
              {column.title}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {loading && <p role="status">正在读取学习记录…</p>}
      {report && (
        <>
          <h2>{report.column.title}</h2>
          <p className="muted">
            {report.class_scope.name} · {report.students.length} 人
          </p>
          {!report.students.length && <Empty title="当前范围没有账号" />}
          <ul className="column-report-list">
            {report.students.map((student) => (
              <li key={student.id}>
                <details>
                  <summary>
                    <strong>
                      {student.id} · {names?.get(student.id) || student.alias}
                    </strong>
                    <span>
                      已学 {student.completed_lessons}/{student.total_lessons}{" "}
                      课
                    </span>
                  </summary>
                  {student.paper.length ? (
                    student.paper.map((paper) => (
                      <div
                        className="column-paper-check"
                        key={`${paper.lesson_id}:${paper.version}:${paper.step_id}`}
                      >
                        <span>{paper.title} · 纸笔已练习</span>
                        {paper.checked_at ? (
                          <span>
                            <Check size={14} />
                            已核查
                          </span>
                        ) : (
                          <span>待核查</span>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="column-report-empty">还没有纸笔练习记录</p>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </Container>
  );
}
