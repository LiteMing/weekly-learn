import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
} from "lucide-react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { whiteboardSlot } from "./whiteboard-context";
import type { ColumnDetail, ColumnSummary } from "../shared/columns";
import { columnLessonUrl } from "../shared/column-navigation";
import { api, message } from "./api";
import { Empty, ErrorBox, Loading } from "./components";
import "./columns.css";

export default function Columns() {
  const { columnId } = useParams();
  return columnId ? (
    <ColumnOverview key={columnId} columnId={columnId} />
  ) : (
    <ColumnCatalog />
  );
}

function ColumnCatalog() {
  const [columns, setColumns] = useState<ColumnSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    api<{ columns: ColumnSummary[] }>("/columns")
      .then((data) => {
        if (!cancelled) setColumns(data.columns);
      })
      .catch((e) => {
        if (!cancelled) setError(message(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!columns && !error) return <Loading />;
  return (
    <main className="column-page column-catalog">
      <Link className="column-back" to="/">
        <ArrowLeft size={17} />
        返回本周
      </Link>
      <div className="column-page-title">
        <span className="column-eyebrow">给自己一点学习的空间</span>
        <h1>学习专栏</h1>
        <p>从感兴趣或需要的地方，慢慢学起。</p>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {columns?.length === 0 && <Empty title="还没有开放的专栏" />}
      <div className="column-catalog-list">
        {columns?.map((column) => (
          <Link
            className="column-catalog-item"
            key={column.id}
            to={
              column.entry
                ? columnLessonUrl(
                    column.id,
                    column.entry.lesson_id,
                    column.entry.version,
                    column.entry.step_id,
                  )
                : `/columns/${column.id}`
            }
          >
            <div className="column-cover" aria-hidden="true">
              <span className="cover-line line-1" />
              <span className="cover-line line-2" />
              <span className="cover-line line-3" />
              <span className="cover-line line-4" />
              <strong>{column.cover_text}</strong>
              <BookOpen size={20} />
            </div>
            <div className="column-catalog-copy">
              <span className="column-category">
                {column.category} · {column.lesson_count} 节小课
              </span>
              <h2>{column.title}</h2>
              <p>{column.subtitle}</p>
              <span className="column-item-action">
                {column.resume
                  ? `继续：${column.resume.title}`
                  : column.completed_lessons === column.lesson_count
                    ? "回看内容"
                    : "开始学习"}
                <ArrowRight size={17} />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}

function ColumnOverview({ columnId }: { columnId: string }) {
  const [params] = useSearchParams();
  const [data, setData] = useState<ColumnDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    api<ColumnDetail>(`/columns/${columnId}`)
      .then((value) => {
        if (!cancelled) setData(value);
      })
      .catch((e) => {
        if (!cancelled) setError(message(e));
      });
    return () => {
      cancelled = true;
    };
  }, [columnId]);
  if (!data && !error) return <Loading />;
  const first = data?.lessons.find((l) => l.unlocked);
  const target = data?.resume;
  const url = target
    ? columnLessonUrl(
        columnId,
        target.lesson_id,
        target.version,
        target.step_id,
      )
    : first
      ? columnLessonUrl(columnId, first.id, first.version)
      : "";
  const done =
    data?.lessons.filter((l) => l.completed_steps === l.total_steps).length ||
    0;
  if (whiteboardSlot && params.get("continue") === "1" && url)
    return <Navigate to={url} replace />;
  return (
    <main className="column-page">
      <Link className="column-back" to="/columns">
        <ArrowLeft size={17} />
        学习专栏
      </Link>
      {error && <ErrorBox>{error}</ErrorBox>}
      {data && (
        <>
          <div className="column-page-title">
            <span className="column-eyebrow">{data.column.edition_label}</span>
            <h1>{data.column.title}</h1>
            <p>{data.column.description}</p>
          </div>
          <section className="column-continue" aria-label="专栏学习进度">
            <div>
              <span>
                {target
                  ? "接着上次学"
                  : done === data.lessons.length
                    ? "这一期，已经走完了"
                    : "先迈出第一步"}
              </span>
              <strong>{target?.title || first?.title}</strong>
            </div>
            {url && (
              <Link className="button primary" to={url}>
                {target
                  ? "继续学习"
                  : done === data.lessons.length
                    ? "再学一次"
                    : "开始学习"}
                <ArrowRight size={17} />
              </Link>
            )}
          </section>
          <div className="column-directory-title">
            <h2>这一期学什么</h2>
            <span>
              已学 {done}/{data.lessons.length} 课
            </span>
          </div>
          <ol className="column-lesson-list">
            {data.lessons.map((lesson, index) => {
              const finished = lesson.completed_steps === lesson.total_steps;
              const contents = (
                <>
                  <span
                    className={`column-lesson-number ${finished ? "done" : ""}`}
                  >
                    {finished ? (
                      <Check size={18} />
                    ) : (
                      String(index + 1).padStart(2, "0")
                    )}
                  </span>
                  <span className="column-lesson-copy">
                    <strong>{lesson.title}</strong>
                    <span>{lesson.summary}</span>
                    {lesson.started && !finished && (
                      <small>
                        已走过 {lesson.completed_steps}/{lesson.total_steps} 步
                      </small>
                    )}
                    {finished && <small>已学过 · 可以回看</small>}
                  </span>
                  <ChevronRight size={18} />
                </>
              );
              return (
                <li key={lesson.id}>
                  {lesson.unlocked ? (
                    <Link
                      to={columnLessonUrl(columnId, lesson.id, lesson.version)}
                    >
                      {contents}
                    </Link>
                  ) : (
                    <div className="column-lesson-locked" aria-disabled="true">
                      {contents}
                      <span>先学前置小课</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </main>
  );
}
