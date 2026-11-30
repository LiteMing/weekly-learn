import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Printer,
} from "lucide-react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import type { Answer } from "../shared/answers";
import type {
  ColumnLessonResponse,
  ColumnPracticeResult,
  ColumnStepProgress,
} from "../shared/columns";
import { columnLessonUrl } from "../shared/column-navigation";
import { api, message, requestId } from "./api";
import { ErrorBox, Loading } from "./components";
import AnswerInput from "./AnswerInput";
import ColumnAudio from "./ColumnAudio";
import { LetterGuide, WordPicture } from "./ColumnArtwork";
import "./columns.css";
import RobotLab from "./RobotLab";
import ParkBuilder from "./ParkBuilder";
import { simulateRobot, type RobotCommand, type RobotRun } from "../shared/robot";
import type { SyncEndpoint } from "../shared/answer-sync";
import { whiteboardHeader } from "./whiteboard-context";
import { useAnswerSync } from "./AnswerSync";
import {
  unsealPayload,
  verifyAnswerSeal,
  type QuestionSealPayload,
} from "../shared/answer-seal";

export default function ColumnLesson({ accountId }: { accountId: string }) {
  const { columnId = "", lessonId = "" } = useParams();
  const [params] = useSearchParams();
  return (
    <LessonPlayer
      key={`${columnId}:${lessonId}:${params.get("version") || "latest"}`}
      columnId={columnId}
      lessonId={lessonId}
      accountId={accountId}
    />
  );
}

function LessonPlayer({
  columnId,
  lessonId,
  accountId,
}: {
  columnId: string;
  lessonId: string;
  accountId: string;
}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const sync = useAnswerSync();
  const version = params.get("version");
  const [data, setData] = useState<ColumnLessonResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [finished, setFinished] = useState(false);
  const [showLessonNotice, setShowLessonNotice] = useState(false);
  const [note, setNote] = useState("");
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const started = useRef(performance.now());
  const pending = useRef(new Map<string, Record<string, unknown>>());
  const heading = useRef<HTMLHeadingElement>(null);
  const lessonPath = `/columns/${columnId}/lessons/${lessonId}`;
  const lessonEndpoint = (
    action: "answers" | "complete" | "robot-run",
  ): SyncEndpoint =>
    `/columns/${columnId}/lessons/${lessonId}/${action}`;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function loadLesson() {
      try {
        const prefix = `/columns/${columnId}/`;
        if (
          sync &&
          navigator.onLine &&
          sync.entries().some((entry) => entry.endpoint.startsWith(prefix))
        ) {
          await sync.drain((endpoint) => endpoint.startsWith(prefix));
        }
        const value = await api<ColumnLessonResponse>(
          `${lessonPath}${version ? `?version=${encodeURIComponent(version)}` : ""}`,
        );
        if (cancelled) return;
        const committed = new Set(value.committed_requests ?? []);
        const pendingOps = (sync?.entries() ?? []).filter(
          (entry) =>
            entry.endpoint.startsWith(`${lessonPath}/`) &&
            Number(entry.body.version) === value.lesson.version &&
            !committed.has(entry.id),
        );
        let merged = value;
        for (const op of pendingOps) {
          const stepId = String(op.body.step_id || "");
          const targetStep = merged.lesson.steps.find((s) => s.id === stepId);
          if (!targetStep) continue;
          if (op.endpoint.endsWith("/complete")) {
            const source =
              targetStep.kind === "explain"
                ? "viewed"
                : targetStep.kind === "reflection"
                  ? "reflection"
                  : "self";
            merged = {
              ...merged,
              progress: [
                ...merged.progress.filter((p) => p.step_id !== stepId),
                {
                  step_id: stepId,
                  last_visited_at: op.created,
                  completed_at: op.created,
                  completion_source: source,
                  checked_at:
                    merged.progress.find((p) => p.step_id === stepId)
                      ?.checked_at ?? null,
                },
              ],
              ...(targetStep.kind === "reflection" &&
              typeof op.body.text === "string"
                ? {
                    responses: {
                      ...merged.responses,
                      [stepId]: { text: op.body.text },
                    },
                  }
                : {}),
            };
          } else if (
            op.endpoint.endsWith("/answers") &&
            targetStep.kind === "practice"
          ) {
            const seal = merged.seals?.[stepId];
            if (!seal) continue;
            const scope = `${columnId}:${merged.lesson.id}:${merged.lesson.version}`;
            const payload = unsealPayload<QuestionSealPayload>(
              seal,
              scope,
              stepId,
            );
            const ans = op.body.answer as Answer;
            const correct = verifyAnswerSeal(seal, scope, stepId, ans);
            const prevResp = merged.responses[stepId];
            const prevCount =
              prevResp && "attempt_count" in prevResp
                ? prevResp.attempt_count
                : 0;
            const nextResp: ColumnPracticeResult = {
              correct,
              answer: ans,
              attempt_count: prevCount + 1,
              ...(correct
                ? { explanation: payload.e, correct_answer: payload.a }
                : { hint: payload.h }),
            };
            merged = {
              ...merged,
              responses: { ...merged.responses, [stepId]: nextResp },
              progress: [
                ...merged.progress.filter((p) => p.step_id !== stepId),
                {
                  step_id: stepId,
                  last_visited_at: op.created,
                  completed_at: correct
                    ? op.created
                    : (merged.progress.find((p) => p.step_id === stepId)
                        ?.completed_at ?? null),
                  completion_source: correct
                    ? "answer"
                    : (merged.progress.find((p) => p.step_id === stepId)
                        ?.completion_source ?? null),
                  checked_at:
                    merged.progress.find((p) => p.step_id === stepId)
                      ?.checked_at ?? null,
                },
              ],
            };
          } else if (
            op.endpoint.endsWith("/robot-run") &&
            targetStep.kind === "robot" &&
            Array.isArray(op.body.program)
          ) {
            try {
              const prog = op.body.program as RobotCommand[];
              const sim = simulateRobot(targetStep.robot, prog);
              merged = {
                ...merged,
                robot_runs: {
                  ...merged.robot_runs,
                  [stepId]: { program: prog, result: sim },
                },
              };
            } catch {
              /* Ignore malformed queued program. */
            }
          }
        }
        setData(merged);
      } catch (e) {
        if (!cancelled) setError(message(e));
      }
    }
    void loadLesson();
    return () => {
      cancelled = true;
    };
  }, [columnId, lessonPath, version, sync]);
  useEffect(() => {
    if (!data) return;
    setShowLessonNotice(true);
    const timer = window.setTimeout(() => setShowLessonNotice(false), 2600);
    return () => window.clearTimeout(timer);
  }, [data?.lesson.id, data?.lesson.version]);
  const index = data
    ? Math.max(
        0,
        data.lesson.steps.findIndex(
          (s) => s.id === (params.get("step") || data.current_step_id),
        ),
      )
    : 0;
  const step = data?.lesson.steps[index];
  const saved = step && data?.responses[step.id];
  const result = saved && "correct" in saved ? saved : null;
  const completed = new Set(
    data?.progress.filter((p) => p.completed_at !== null).map((p) => p.step_id),
  );

  useEffect(() => {
    if (!data || !step || finished) return;
    started.current = performance.now();
    setError("");
    setNote(saved && "text" in saved ? saved.text : "");
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "auto" });
    void api(`${lessonPath}/visit`, {
      method: "POST",
      body: { version: data.lesson.version, step_id: step.id },
    }).catch(() => {});
  }, [step?.id, finished]);

  function finishLesson() {
    if (!data) return;
    if (data.next_lesson) {
      navigate(
        columnLessonUrl(
          columnId,
          data.next_lesson.id,
          data.next_lesson.version,
        ),
        { replace: true },
      );
    } else setFinished(true);
  }
  function go(next: number, justCompleted?: string) {
    if (!data) return;
    setAuto(false);
    setError("");
    if (next < 0 && data.previous_lesson) {
      const previous = data.previous_lesson;
      navigate(
        columnLessonUrl(
          columnId,
          previous.lesson_id,
          previous.version,
          previous.step_id,
        ),
        { replace: true },
      );
      return;
    }
    if (next >= data.lesson.steps.length) {
      const missing = data.lesson.steps.findIndex(
        (s) => s.id !== justCompleted && !completed.has(s.id),
      );
      if (missing >= 0) next = missing;
      else {
        finishLesson();
        return;
      }
    }
    setFinished(false);
    setParams(
      {
        ...(version ? { version } : {}),
        step: data.lesson.steps[Math.max(0, next)].id,
      },
      { replace: true },
    );
  }
  useEffect(() => {
    if (!auto) return;
    const timer = window.setTimeout(() => go(index + 1), 850);
    return () => window.clearTimeout(timer);
  }, [auto, index]);

  function markDone(source: ColumnStepProgress["completion_source"]) {
    if (!step) return;
    setData((old) =>
      old
        ? {
            ...old,
            progress: [
              ...old.progress.filter((p) => p.step_id !== step.id),
              {
                step_id: step.id,
                last_visited_at: Date.now(),
                completed_at: Date.now(),
                completion_source: source,
                checked_at:
                  old.progress.find((p) => p.step_id === step.id)?.checked_at ||
                  null,
              },
            ],
          }
        : old,
    );
  }
  async function write(action: string, values: Record<string, unknown>) {
    if (!data || !step) throw new Error("学习内容还没有准备好");
    const key = `${step.id}:${action}:${JSON.stringify(values.program ?? values.answer ?? values.text ?? "")}`;
    let body = pending.current.get(key);
    if (!body) {
      body = {
        version: data.lesson.version,
        step_id: step.id,
        request_id: requestId(),
        ...values,
      };
      pending.current.set(key, body);
    }
    const response = await api<ColumnPracticeResult | { ok: boolean }>(
      `${lessonPath}/${action}`,
      { method: "POST", body },
    );
    pending.current.delete(key);
    return response;
  }
  async function answer(value: Answer) {
    if (!data || !step || inFlight.current || completed.has(step.id)) return;
    const duration_ms = Math.min(
      86400000,
      Math.max(0, Math.floor(performance.now() - started.current)),
    );
    const seal = data.seals?.[step.id];
    if (seal && sync) {
      const scope = `${columnId}:${data.lesson.id}:${data.lesson.version}`;
      const payload = unsealPayload<QuestionSealPayload>(seal, scope, step.id);
      const correct = verifyAnswerSeal(seal, scope, step.id, value);
      const prevResp = data.responses[step.id];
      const prevCount =
        prevResp && "attempt_count" in prevResp ? prevResp.attempt_count : 0;
      const feedback: ColumnPracticeResult = {
        correct,
        answer: value,
        attempt_count: prevCount + 1,
        ...(correct
          ? { explanation: payload.e, correct_answer: payload.a }
          : { hint: payload.h }),
      };
      setError("");
      setData((old) =>
        old
          ? { ...old, responses: { ...old.responses, [step.id]: feedback } }
          : old,
      );
      if (correct) {
        markDone("answer");
        setAuto(true);
      }
      started.current = performance.now();
      const reqId = requestId();
      void sync
        .submit<ColumnPracticeResult>(
          lessonEndpoint("answers"),
          {
            version: data.lesson.version,
            step_id: step.id,
            request_id: reqId,
            answer: value,
            duration_ms,
          },
          false,
          reqId,
        )
        .catch((e) => {
          if (mounted.current) setError(message(e));
        });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const feedback = (await write("answers", {
        answer: value,
        duration_ms,
      })) as ColumnPracticeResult;
      setData((old) =>
        old
          ? { ...old, responses: { ...old.responses, [step.id]: feedback } }
          : old,
      );
      if (feedback.correct) {
        markDone("answer");
        setAuto(true);
      }
      started.current = performance.now();
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function next() {
    if (!data || !step || inFlight.current) return;
    if (completed.has(step.id) && step.kind !== "reflection") {
      go(index + 1);
      return;
    }
    if (step.kind === "reflection" && !note.trim()) return;
    if (sync) {
      const source =
        step.kind === "explain"
          ? "viewed"
          : step.kind === "reflection"
            ? "reflection"
            : "self";
      markDone(source);
      if (step.kind === "reflection")
        setData((old) =>
          old
            ? {
                ...old,
                responses: { ...old.responses, [step.id]: { text: note } },
              }
            : old,
        );
      const reqId = requestId();
      void sync
        .submit(
          lessonEndpoint("complete"),
          {
            version: data.lesson.version,
            step_id: step.id,
            request_id: reqId,
            ...(step.kind === "reflection" ? { text: note } : {}),
          },
          false,
          reqId,
        )
        .catch((e) => {
          if (mounted.current) setError(message(e));
        });
      go(index + 1, step.id);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await write("complete", step.kind === "reflection" ? { text: note } : {});
      markDone(
        step.kind === "explain"
          ? "viewed"
          : step.kind === "reflection"
            ? "reflection"
            : "self",
      );
      if (step.kind === "reflection")
        setData((old) =>
          old
            ? {
                ...old,
                responses: { ...old.responses, [step.id]: { text: note } },
              }
            : old,
        );
      // Include the saved step while React batches the progress update.
      go(index + 1, step.id);
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function runRobot(program: RobotCommand[]): Promise<RobotRun> {
    if (!data || !step || inFlight.current) throw new Error("请稍候");
    const duration_ms = Math.min(
      86400000,
      Math.max(0, Math.floor(performance.now() - started.current)),
    );
    if (step.kind === "robot" && sync) {
      const result = simulateRobot(step.robot, program);
      const runResult: RobotRun = { program, result };
      setError("");
      setData((old) =>
        old
          ? { ...old, robot_runs: { ...old.robot_runs, [step.id]: runResult } }
          : old,
      );
      const reqId = requestId();
      void sync
        .submit(
          lessonEndpoint("robot-run"),
          {
            version: data.lesson.version,
            step_id: step.id,
            request_id: reqId,
            program,
            duration_ms,
          },
          false,
          reqId,
        )
        .catch((e) => {
          if (mounted.current) setError(message(e));
        });
      return runResult;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = (await write("robot-run", {
        program,
        duration_ms,
      })) as unknown as RobotRun;
      setData((old) =>
        old
          ? { ...old, robot_runs: { ...old.robot_runs, [step.id]: response } }
          : old,
      );
      return response;
    } catch (e) {
      setError(message(e));
      throw e;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  if (!data || !step)
    return error ? (
      <main className="column-page">
        <Link className="column-back" to={`/columns/${columnId}`}>
          <ArrowLeft size={17} />
          返回专栏
        </Link>
        <ErrorBox>{error}</ErrorBox>
      </main>
    ) : (
      <Loading />
    );
  if (step.kind === "park" && data.park_states?.[step.id])
    return (
      <ParkBuilder
        key={`${accountId}:${whiteboardHeader}:${columnId}:${lessonId}:${data.lesson.version}:${step.id}`}
        initial={data.park_states[step.id]}
        config={step.park}
        lessonPath={lessonPath}
        version={data.lesson.version}
        stepId={step.id}
        cacheKey={`park:${accountId}:${whiteboardHeader}:${columnId}:${lessonId}:${data.lesson.version}:${step.id}`}
      />
    );
  if (finished)
    return (
      <main className="column-page column-lesson-page">
        <Link className="column-back" to={`/columns/${columnId}`}>
          <ArrowLeft size={17} />
          {data.column.title}
        </Link>
        <section className="column-finished">
          <span className="column-finished-mark">
            <Check size={34} />
          </span>
          <span className="column-eyebrow">这一段，学完了</span>
          <h1>{data.column.title}</h1>
          <p>进度已保存，下次还可以回看。</p>
          <div className="column-finished-actions">
            <Link className="button primary" to={`/columns/${columnId}`}>
              回到专栏目录
              <ArrowRight size={17} />
            </Link>
            <button className="column-text-button" onClick={() => go(0)}>
              回看这一课
            </button>
          </div>
        </section>
      </main>
    );
  return (
    <main className="column-page column-lesson-page">
      {showLessonNotice && (
        <div
          className="column-lesson-notice"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="column-lesson-notice-card">
            <span>
              第 {data.lesson_number} 小课
              <small>共 {data.lesson_count} 节</small>
            </span>
            <strong>{data.lesson.title}</strong>
          </div>
        </div>
      )}
      <div className="column-lesson-top">
        <Link
          className="column-back"
          to={`/columns/${columnId}`}
          aria-label={`查看${data.column.title}目录`}
        >
          <ArrowLeft size={17} />
          {data.column.title}
          <span>· 目录</span>
        </Link>
        <span>
          {index + 1} / {data.lesson.steps.length}
        </span>
      </div>
      <div
        className="column-progress"
        role="progressbar"
        aria-label="本课学习步骤"
        aria-valuemin={0}
        aria-valuemax={data.lesson.steps.length}
        aria-valuenow={index + 1}
      >
        <span
          style={{
            width: `${((index + 1) / data.lesson.steps.length) * 100}%`,
          }}
        />
      </div>
      <div className="column-lesson-caption">
        第 {data.lesson_number} 小课 · {data.lesson.title}
      </div>
      <section className="column-step" key={step.id} aria-busy={busy}>
        <h1 ref={heading} tabIndex={-1}>
          {step.title}
        </h1>
        <p className="column-step-instruction">{step.instruction}</p>
        {step.kind === "explain" && (
          <>
            <div className="column-explanation">
              {step.paragraphs.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
            {step.picture && <WordPicture kind={step.picture} />}
            {step.image && (
              <img
                className="column-illustration"
                src={step.image.src}
                alt={step.image.alt}
              />
            )}
            {step.example && (
              <div className="column-example">
                <strong lang="en">{step.example.en}</strong>
                <span>{step.example.zh}</span>
              </div>
            )}
            {step.letters && <LetterGuide letters={step.letters} />}
          </>
        )}
        {step.kind === "listen" && <ColumnAudio clips={step.clips} />}
        {step.kind === "paper" && (
          <>
            {step.letters?.length ? (
              <LetterGuide letters={step.letters} />
            ) : null}
            <ol className="column-paper-tasks">
              {step.tasks.map((task, i) => (
                <li key={i}>
                  <span className="paper-task-number">{i + 1}</span>
                  <div>
                    <p>{task.instruction}</p>
                    {task.mode === "copy" ? (
                      <strong className="paper-sample" lang="en">
                        {task.sample}
                      </strong>
                    ) : (
                      <details className="paper-reveal">
                        <summary>需要时看范字</summary>
                        <strong className="paper-sample" lang="en">
                          {task.sample}
                        </strong>
                      </details>
                    )}
                    {task.clip && (
                      <ColumnAudio clips={[task.clip]} concealText />
                    )}
                  </div>
                </li>
              ))}
            </ol>
            <Link
              className="column-print-link"
              to={`${columnLessonUrl(columnId, lessonId, data.lesson.version).split("?")[0]}/print?version=${data.lesson.version}`}
              target="_blank"
              rel="noreferrer"
            >
              <Printer size={16} />
              打印这一课的练习纸
            </Link>
          </>
        )}
        {step.kind === "reflection" && (
          <label className="column-reflection">
            <span>{step.prompt}</span>
            <textarea
              value={note}
              maxLength={step.max_length}
              rows={6}
              onChange={(event) => setNote(event.target.value)}
              placeholder="写下你的想法…"
            />
            <small>
              {note.length}/{step.max_length}
            </small>
          </label>
        )}
        {step.kind === "practice" && (
          <>
            {step.clips && <ColumnAudio clips={step.clips} concealText />}
            <h2 className="column-practice-prompt">{step.question.prompt}</h2>
            <AnswerInput
              key={`${step.id}:${result?.attempt_count || 0}`}
              question={step.question}
              disabled={busy || completed.has(step.id)}
              onAnswer={(value) => void answer(value)}
              feedback={
                result
                  ? {
                      correct: result.correct,
                      answer: result.answer,
                      expected: result.correct_answer,
                    }
                  : undefined
              }
            />
            {result && (
              <div
                className={`column-feedback ${result.correct ? "correct" : "hint"}`}
                role="status"
              >
                {result.correct && <CheckCircle2 size={18} />}
                <p>{result.correct ? result.explanation : result.hint}</p>
              </div>
            )}
          </>
        )}
        {step.kind === "robot" && (
          <RobotLab
            key={step.id}
            config={step.robot}
            cacheKey={`robot:${accountId}:${whiteboardHeader}:${columnId}:${lessonId}:${data.lesson.version}:${step.id}`}
            saved={data.robot_runs?.[step.id]}
            run={runRobot}
            onComplete={() => {
              markDone("answer");
              setAuto(true);
            }}
          />
        )}
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="column-step-actions">
          <button
            className="column-previous"
            onClick={() => go(index - 1)}
            disabled={busy || (index === 0 && !data.previous_lesson)}
          >
            <ArrowLeft size={17} />
            上一步
          </button>
          {((step.kind !== "practice" && step.kind !== "robot") ||
            (completed.has(step.id) && !auto)) && (
            <button
              className="button primary"
              onClick={() => void next()}
              disabled={busy || (step.kind === "reflection" && !note.trim())}
            >
              {busy
                ? "保存中…"
                : step.kind === "paper" && !completed.has(step.id)
                  ? "练好了"
                  : step.kind === "listen" && !completed.has(step.id)
                    ? "跟读过了"
                    : step.kind === "reflection"
                      ? "保存并继续"
                      : "继续"}
              <ArrowRight size={17} />
            </button>
          )}
          {auto && (
            <span className="column-auto-next" role="status">
              答对了
              <Check size={17} />
            </span>
          )}
        </div>
      </section>
    </main>
  );
}
