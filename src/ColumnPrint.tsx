import { useEffect, useState } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { ColumnLessonResponse } from "../shared/columns";
import { columnLessonUrl } from "../shared/column-navigation";
import { api, message } from "./api";
import { Loading, ErrorBox } from "./components";
import { LetterModel } from "./ColumnArtwork";
import "./columns.css";

export default function ColumnPrint() {
  const { columnId = "", lessonId = "" } = useParams();
  const [params] = useSearchParams();
  const version = params.get("version");
  const [data, setData] = useState<ColumnLessonResponse | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    api<ColumnLessonResponse>(
      `/columns/${columnId}/lessons/${lessonId}${version ? `?version=${encodeURIComponent(version)}` : ""}`,
    )
      .then((value) => {
        if (!cancelled) setData(value);
      })
      .catch((e) => {
        if (!cancelled) setError(message(e));
      });
    return () => {
      cancelled = true;
    };
  }, [columnId, lessonId, version]);
  if (!data && !error) return <Loading />;
  const tasks = data?.lesson.steps.filter((s) => s.kind === "paper") || [];
  return (
    <main className="column-print">
      <div className="column-print-toolbar">
        <Link
          className="column-back"
          to={columnLessonUrl(columnId, lessonId, data?.lesson.version)}
        >
          <ArrowLeft size={17} />
          返回小课
        </Link>
        <button className="button primary" onClick={() => window.print()}>
          <Printer size={17} />
          打印练习纸
        </button>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {data && (
        <article className="column-print-sheet">
          <div className="print-sheet-heading">
            <span>{data.column.title} · 第一期</span>
            <span>日期：____________</span>
          </div>
          <h1>{data.lesson.title}</h1>
          <p className="print-sheet-intro">先看、再写，最后遮住范字试一次。</p>
          {tasks.map((step) => (
            <section key={step.id}>
              {step.letters?.length ? (
                <div className="print-letter-row">
                  {step.letters.map((letter) => (
                    <div key={letter}>
                      <LetterModel letter={letter} />
                    </div>
                  ))}
                </div>
              ) : null}
              {step.tasks.map((task, index) => (
                <div className="print-task" key={index}>
                  <h2>
                    {index + 1}. {task.instruction}
                  </h2>
                  {task.mode !== "dictation" && (
                    <p className="print-example" lang="en">
                      {task.sample}
                    </p>
                  )}
                  <WritingLines />
                  <WritingLines />
                </div>
              ))}
            </section>
          ))}
        </article>
      )}
    </main>
  );
}
function WritingLines() {
  return (
    <svg
      className="print-writing-lines"
      viewBox="0 0 620 57"
      aria-hidden="true"
    >
      <path
        d="M0 5H620M0 20H620M0 35H620M0 50H620"
        stroke="#adbbbc"
        strokeWidth="0.7"
      />
      <path d="M0 35H620" stroke="#728e8a" strokeWidth="1" />
    </svg>
  );
}
