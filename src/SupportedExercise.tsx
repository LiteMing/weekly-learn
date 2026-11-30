import AnswerCard from "./AnswerCard";
import AnswerEffect from "./AnswerEffect";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { CheckCircle2, RotateCcw } from "lucide-react";
import type { WeekResponse, AnswerResult } from "../shared/types";
import { answerSchema, type Answer } from "../shared/answers";
import {
  applyLocalSupportAction,
  applyLocalSupportedAnswer,
  difficultyReasons,
  type PracticeSupport,
  type PracticeSupportResponse,
} from "../shared/practice-support";
import {
  unsealPayload,
  type SupportSealPayload,
} from "../shared/answer-seal";
import { message, RequestError, requestId } from "./api";
import AnswerInput from "./AnswerInput";
import WeekHeader from "./WeekHeader";
import QuestionHistory, { type AnsweredQuestion } from "./QuestionHistory";
import { ErrorBox } from "./components";
import { useAutoAdvance } from "./useAutoAdvance";
import CampusScene from "./CampusScene";
import "./practice-support.css";
import { applyAnswer } from "./learning";
import { publishWeekProgress } from "./LearningPath";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";
import SimilarPracticeEntry from "./SimilarPracticeEntry";

export default function SupportedExercise({
  data,
  stage,
  commit,
  nextStage,
  reload,
}: {
  data: WeekResponse;
  stage: 1 | 2;
  commit: (week: WeekResponse) => void;
  nextStage: () => void;
  reload: () => Promise<WeekResponse>;
}) {
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [paused, setPaused] = useState(false);
  const [result, setResult] = useState<AnswerResult | null>(null),
    [answer, setAnswer] = useState<Answer>("");
  const started = useRef(performance.now()),
    flight = useRef(false),
    mounted = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ key: string; body: Record<string, unknown> } | null>(
    null,
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const qs = stage === 1 ? data.week.stage1_base : data.week.stage2_grammar;
  const tasks = data.support || [];
  const blocking = tasks.find((t) =>
    ["reason", "cards", "bridge"].includes(t.phase),
  );
  const own = tasks.filter((t) => qs.some((q) => q.id === t.question_id));
  const task = blocking || own.find((t) => t.phase === "queued" && t.ready);
  const fresh = qs.find(
    (q) => !data.progress.some((p) => p.question_id === q.id),
  );
  const q = task?.question || fresh;
  const done = qs.filter((q) =>
    data.progress.some((p) => p.question_id === q.id && p.correct),
  ).length;
  const history: AnsweredQuestion[] = [
    ...data.week.stage1_base,
    ...data.week.stage2_grammar,
  ].flatMap((question) => {
    const p = data.progress.find(
      (p) => p.question_id === question.id && p.correct,
    );
    return p?.explanation && p.correct_answer !== undefined
      ? [
          {
            id: question.id,
            question,
            answer: p.answer,
            expected: p.correct_answer,
            explanation: p.explanation,
            correct: true,
          },
        ]
      : [];
  });
  useEffect(() => {
    started.current = performance.now();
    setResult(null);
    setError("");
    window.scrollTo({ top: 0 });
  }, [q?.id, task?.phase]);
  useEffect(() => {
    if (!blocking) heading.current?.focus({ preventScroll: true });
  }, [q?.id, Boolean(blocking)]);
  function applyProgress(next: WeekResponse) {
    commit(next);
    publishWeekProgress(next);
  }
  function advance() {
    if (!q || !result) return;
    const next = applyAnswer(data, q.id, answer, result);
    applyProgress(next);
    setResult(null);
    if (
      stage === 1 &&
      next.week.stage1_base.every((item) =>
        next.progress.some((p) => p.question_id === item.id && p.correct),
      )
    )
      nextStage();
  }
  async function recover(error: unknown) {
    if (error instanceof RequestError && error.status === 409) {
      try {
        await reload();
      } catch (refreshError) {
        setError(message(refreshError));
        return;
      }
    }
    setError(message(error));
  }
  useAutoAdvance(
    Boolean(result?.correct && !busy && !error && !paused),
    q?.id,
    () => void advance(),
  );
  async function supportAction(values: Record<string, unknown>) {
    if (!task || flight.current) return;
    const seal = data.support_seals?.[task.question_id];
    if (seal && sync) {
      const payload = unsealPayload<SupportSealPayload>(
        seal,
        data.week.week_id,
        task.question_id,
      );
      const applied = applyLocalSupportAction(data, task.id, values, payload);
      if (applied) {
        const reqId = requestId();
        setError("");
        if (values.action === "retry" && applied.response.correct) {
          setResult({
            correct: true,
            finished: true,
            attempt_no: 2,
            retry_after: 0,
            explanation: applied.response.explanation,
            correct_answer: answerSchema.parse(values.answer),
            support: applied.next.support,
          });
        } else {
          commit(applied.next);
        }
        void sync
          .submit<PracticeSupportResponse>(
            `/practice-support/${task.id}`,
            { request_id: reqId, ...values },
            false,
            reqId,
          )
          .catch((e) => {
            if (mounted.current) void recover(e);
          });
        return;
      }
    }
    const { duration_ms: _duration, ...intent } = values;
    const key = task.id + ":" + JSON.stringify(intent);
    if (pending.current?.key !== key)
      pending.current = { key, body: { request_id: requestId(), ...values } };
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await sync!.submit<PracticeSupportResponse>(
        `/practice-support/${task.id}`,
        pending.current.body,
        false,
        String(pending.current.body.request_id),
      );
      pending.current = null;
      const support = tasks.map((item) =>
        item.id === response.task.id ? response.task : item,
      );
      if (values.action === "retry" && response.correct) {
        // Keep the retry on screen for its feedback, then commit its progress.
        setResult({
          correct: true,
          finished: true,
          attempt_no: 2,
          retry_after: 0,
          explanation: response.explanation,
          correct_answer: answerSchema.parse(values.answer),
          support,
        });
      } else commit({ ...data, support });
    } catch (e) {
      await recover(e);
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  async function submit(value: Answer) {
    if (!q || flight.current || result) return;
    setAnswer(value);
    const duration_ms = Math.min(
      86400000,
      Math.max(0, Math.floor(performance.now() - started.current)),
    );
    if (task?.phase === "queued") {
      await supportAction({ action: "retry", answer: value, duration_ms });
      return;
    }
    const seal = data.support_seals?.[q.id];
    if (seal && sync) {
      const payload = unsealPayload<SupportSealPayload>(
        seal,
        data.week.week_id,
        q.id,
      );
      const supportId = requestId();
      const reqId = requestId();
      const { next, result: localResult } = applyLocalSupportedAnswer(
        data,
        q,
        value,
        duration_ms,
        supportId,
        payload,
      );
      setError("");
      if (localResult.correct) setResult(localResult);
      else applyProgress(next);
      void sync
        .submit<AnswerResult>(
          "/answer?incremental=1",
          {
            week_id: data.week.week_id,
            question_id: q.id,
            answer: value,
            duration_ms,
            support_id: supportId,
          },
          false,
          reqId,
        )
        .catch((e) => {
          if (mounted.current) void recover(e);
        });
      return;
    }
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await sync!.submit<AnswerResult>(
        "/answer?incremental=1",
        {
          week_id: data.week.week_id,
          question_id: q.id,
          answer: value,
          duration_ms,
        },
      );
      if (!response.support && !response.correct) await reload();
      else if (response.correct) setResult(response);
      else applyProgress(applyAnswer(data, q.id, value, response));
    } catch (e) {
      await recover(e);
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  if (blocking && !qs.some((q) => q.id === blocking.question_id))
    return (
      <Navigate
        to={
          data.week.stage1_base.some((q) => q.id === blocking.question_id)
            ? "/learn/1"
            : "/learn/2"
        }
        replace
      />
    );
  if (
    stage === 2 &&
    !data.preview_access &&
    !data.week.stage1_base.every((q) =>
      data.progress.some((p) => p.question_id === q.id && p.correct),
    )
  )
    return <Navigate to="/learn/1" replace />;
  return (
    <main className="exercise-page">
      <WeekHeader data={data} stage={stage} />
      <QuestionHistory
        entries={history}
        currentId={q?.id}
        disabled={busy || Boolean(blocking)}
        onPauseChange={setPaused}
      >
        {!q ? (
          <section className="completion">
            <CheckCircle2 size={38} />
            <h1>{stage === 1 ? "选择巩固，完成。" : "本周基础练习完成。"}</h1>
            <Link
              className="button primary"
              to={stage === 1 ? "/learn/2" : "/ladder"}
            >
              {stage === 1 ? "继续选词填空" : "去天梯练习"}
            </Link>
            {stage === 2 && <SimilarPracticeEntry weekId={data.week.week_id} />}
          </section>
        ) : (
          <>
            <div className="exercise-topline">
              <span>
                {task?.phase === "queued" ? (
                  <>
                    <RotateCcw size={15} /> 回来再试一题
                  </>
                ) : stage === 1 ? (
                  "选择巩固"
                ) : q.type === "order" ? (
                  "最后，用短句说一说"
                ) : (
                  "逐空补句子"
                )}
              </span>
              <span>
                完成 {done}/{qs.length}
              </span>
            </div>
            <div className="exercise-progress">
              <span style={{ width: `${(done / qs.length) * 100}%` }} />
            </div>
            <section className="question-card" aria-busy={busy}>
              {q.scene === "campus" && !blocking && <CampusScene />}
              <h1
                ref={heading}
                tabIndex={-1}
                className="question-prompt english"
                id="question-title"
              >
                {q.prompt}
              </h1>
              {blocking ? (
                <AnswerCard title="再看一眼">
                  <SupportPanel
                    task={blocking}
                    busy={busy}
                    act={supportAction}
                  />
                  {busy && (
                    <p className="answer-saving" aria-live="polite">
                      作答待确认…
                    </p>
                  )}
                  {error && <ErrorBox>{error}</ErrorBox>}
                </AnswerCard>
              ) : (
                <>
                  {task?.retry_hint && (
                    <p className="support-reading">{task.retry_hint}</p>
                  )}
                  <AnswerInput
                    key={`${q.id}:${task?.id || "initial"}`}
                    question={q}
                    disabled={busy || Boolean(result)}
                    onAnswer={(v) => void submit(v)}
                    feedback={
                      result
                        ? {
                            correct: result.correct,
                            answer,
                            expected: result.correct_answer,
                          }
                        : undefined
                    }
                  />
                  {result && (
                    <div
                      className="answer-feedback feedback-correct"
                      role="status"
                    >
                      <AnswerEffect key={q.id} />
                      <strong>答对了</strong>
                      <p>{result.explanation}</p>
                    </div>
                  )}
                  {busy && (
                    <p className="answer-saving" aria-live="polite">
                      作答待确认…
                    </p>
                  )}
                  {!busy && syncState.delayed && !syncState.offline && (
                    <p className="answer-saving" aria-live="polite">
                      作答已暂存，正在重试{" "}
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => void sync?.flush()}
                      >
                        重试同步
                      </button>
                    </p>
                  )}
                  {!busy && syncState.offline && syncState.pending > 0 && (
                    <p className="answer-saving" aria-live="polite">
                      当前离线 · 已暂存 {syncState.pending} 条作答
                    </p>
                  )}
                </>
              )}
              {error && <ErrorBox>{error}</ErrorBox>}
            </section>
          </>
        )}
      </QuestionHistory>
    </main>
  );
}
function SupportPanel({
  task,
  busy,
  act,
}: {
  task: PracticeSupport;
  busy: boolean;
  act: (v: Record<string, unknown>) => Promise<void>;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>(
        task.phase === "cards" ? ".support-word" : "h2",
      )
      ?.focus({ preventScroll: true });
  }, [task.id, task.phase, task.word_index, task.bridge_index]);
  return (
    <div ref={root} className="practice-support" aria-live="polite">
      {task.phase === "reason" && (
        <>
          <h2 tabIndex={-1}>刚才卡在哪里了？</h2>
          <div className="support-reasons">
            {Object.entries(difficultyReasons).map(([reason, label]) => (
              <button
                key={reason}
                disabled={busy}
                onClick={() => void act({ action: "reason", reason })}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {task.phase === "cards" && task.card && (
        <>
          <div className="support-heading">
            <h2 tabIndex={-1}>先认一认这几个词</h2>
            <small>
              {task.word_index + 1}/{task.word_total}
            </small>
          </div>
          <button
            className="support-word"
            disabled={busy}
            onClick={() =>
              !task.card!.flipped &&
              void act({ action: "flip", card_id: task.card!.id })
            }
            aria-label={task.card.flipped ? "词义已显示" : "翻开词义"}
          >
            <strong className="english">{task.card.en}</strong>
            <span>{task.card.flipped ? task.card.zh : "点开看词义"}</span>
          </button>
          {task.card.flipped && (
            <button
              className="button primary support-remember"
              disabled={busy}
              onClick={() =>
                void act({ action: "remember", card_id: task.card!.id })
              }
            >
              记住了
            </button>
          )}
        </>
      )}
      {task.phase === "bridge" && task.check && (
        <>
          <div className="support-heading">
            <h2 tabIndex={-1}>把句子拆开读</h2>
            <small>
              {task.bridge_index + 1}/{task.bridge_total}
            </small>
          </div>
          <p className="support-reading">{task.reading_hint}</p>
          <p className="support-check">{task.check.prompt}</p>
          <div className="support-reasons">
            {task.check.options.map((value) => (
              <button
                key={value}
                disabled={busy}
                onClick={() => void act({ action: "bridge", answer: value })}
              >
                {value}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
