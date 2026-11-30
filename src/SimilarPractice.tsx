import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Lightbulb,
  Sparkles,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { AnswerResult } from "../shared/types";
import type {
  SimilarPracticeQuestion,
  SimilarPracticeStatus,
} from "../shared/similar-practice";
import {
  unsealPayload,
  verifyAnswerSeal,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import { answerText, type Answer } from "../shared/answers";
import { api, message, requestId } from "./api";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";
import AnswerEffect from "./AnswerEffect";
import AnswerInput from "./AnswerInput";
import AnswerCard from "./AnswerCard";
import { Empty, ErrorBox, Loading } from "./components";
import { useAutoAdvance } from "./useAutoAdvance";
import { similarPracticeAnswerEndpoint } from "../shared/similar-practice";
import "./similar-practice.css";

type QueueResponse = {
  week_id: string;
  status: SimilarPracticeStatus;
  next: SimilarPracticeQuestion | null;
};

export default function SimilarPractice() {
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [queue, setQueue] = useState<QueueResponse | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [lastAnswer, setLastAnswer] = useState<Answer>("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now());
  const started = useRef(performance.now());
  const question = queue?.next ?? null;
  const payload =
    queue && question
      ? unsealPayload<QuestionSealPayload>(
          question.seal,
          "similar:" + queue.week_id,
          question.question.id,
        )
      : null;
  const attemptNo = Math.max(
    question?.attempt_no ?? 0,
    result?.attempt_no ?? 0,
  );

  const load = useCallback(
    async (excludeId?: string) => {
      setLoading(true);
      setError("");
      try {
        const response = await api<QueueResponse>(
          "/similar-practice/next" +
            (excludeId ? "?exclude=" + encodeURIComponent(excludeId) : ""),
        );
        let restored: { answer: Answer; result: AnswerResult } | null = null;
        if (response.next) {
          const questionPayload = unsealPayload<QuestionSealPayload>(
            response.next.seal,
            "similar:" + response.week_id,
            response.next.question.id,
          );
          let currentAttempt = response.next.attempt_no;
          if (
            currentAttempt > 0 &&
            response.next.previous_answer !== undefined
          ) {
            restored = {
              answer: response.next.previous_answer,
              result: {
                correct: false,
                finished: false,
                attempt_no: currentAttempt,
                retry_after: 0,
                hint: questionPayload.h,
              },
            };
          }
          for (const entry of sync?.entries() ?? []) {
            if (
              entry.endpoint !== similarPracticeAnswerEndpoint ||
              entry.body.question_id !== response.next.question.id ||
              currentAttempt >= 2
            )
              continue;
            const answer = entry.body.answer as Answer;
            const correct = verifyAnswerSeal(
              response.next.seal,
              "similar:" + response.week_id,
              response.next.question.id,
              answer,
            );
            currentAttempt++;
            const finished = correct || currentAttempt >= 2;
            restored = {
              answer,
              result: {
                correct,
                finished,
                attempt_no: currentAttempt,
                retry_after: 0,
                ...(response.next.question.type === "cloze" &&
                Array.isArray(answer) &&
                Array.isArray(questionPayload.a)
                  ? {
                      gap_results: questionPayload.a.map(
                        (word, index) => word === answer[index],
                      ),
                    }
                  : {}),
                ...(!finished
                  ? { hint: questionPayload.h }
                  : {
                      explanation: questionPayload.e,
                      correct_answer: questionPayload.a,
                    }),
              },
            };
          }
        }
        setQueue(response);
        setResult(restored?.result ?? null);
        setLastAnswer(restored?.answer ?? response.next?.previous_answer ?? "");
        setRevision((value) => value + 1);
        started.current = performance.now();
      } catch (e) {
        setError(message(e));
      } finally {
        setLoading(false);
      }
    },
    [sync],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (queue?.next || (!queue?.status.queued && !queue?.status.working))
      return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [queue?.status.queued, queue?.status.working, load]);
  useEffect(() => {
    const recovered = (event: Event) => {
      const endpoints = (event as CustomEvent<Set<string>>).detail;
      if (endpoints.has(similarPracticeAnswerEndpoint)) void load();
    };
    window.addEventListener("learning-answer-recovered", recovered);
    return () =>
      window.removeEventListener("learning-answer-recovered", recovered);
  }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, []);

  const cooldown = Math.max(
    0,
    Math.ceil(((result?.retry_after ?? 0) - now) / 1000),
  );

  async function answer(value: Answer) {
    if (
      !question ||
      !payload ||
      !sync ||
      result?.finished ||
      !queue
    )
      return;
    const correct = verifyAnswerSeal(
      question.seal,
      "similar:" + queue.week_id,
      question.question.id,
      value,
    );
    const nextAttempt = attemptNo + 1;
    const finished = correct || nextAttempt >= 2;
    const localResult: AnswerResult = {
      correct,
      finished,
      attempt_no: nextAttempt,
      retry_after: 0,
      ...(question.question.type === "cloze" &&
      Array.isArray(value) &&
      Array.isArray(payload.a)
        ? { gap_results: payload.a.map((word, index) => word === value[index]) }
        : {}),
      ...(!finished
        ? { hint: payload.h }
        : { explanation: payload.e, correct_answer: payload.a }),
    };
    const id = requestId();
    const operation = {
      question_id: question.question.id,
      answer: value,
      duration_ms: Math.max(0, Math.floor(performance.now() - started.current)),
    };
    try {
      sync.enqueue(similarPracticeAnswerEndpoint, operation, id);
    } catch (e) {
      setError(message(e));
      return;
    }
    setError("");
    setLastAnswer(value);
    setResult(localResult);
    setRevision((current) => current + 1);
    started.current = performance.now();
  }

  useAutoAdvance(
    Boolean(result?.correct && result.finished && !error),
    question?.question.id,
    () => void load(question?.question.id),
  );

  if (loading && !queue) return <Loading />;
  if (error && !queue)
    return (
      <main className="page exercise-page">
        <ErrorBox>{error}</ErrorBox>
        <button className="button secondary" onClick={() => void load()}>
          重试
        </button>
      </main>
    );

  return (
    <main className="page exercise-page similar-practice-page">
      <header className="similar-practice-heading">
        <Link to="/learn/2" className="icon-button" aria-label="返回本周练习">
          <ArrowLeft size={19} />
        </Link>
        <div>
          <h1>
            <Sparkles size={20} /> 错点加练
          </h1>
          <p className="small muted">
            {queue?.status.available
              ? "还有 " + queue.status.available + " 道"
              : "本周生成的同类练习"}
          </p>
        </div>
      </header>
      {error && <ErrorBox>{error}</ErrorBox>}
      {question ? (
        <section className="question-card similar-practice-question">
          <div className="exercise-topline">
            <span className="badge badge-green">{question.question.tag}</span>
            <span>
              {question.question.type === "choice"
                ? "选择题"
                : question.question.type === "cloze"
                  ? "连续填空"
                  : "词块排序"}
            </span>
          </div>
          <h2 className="question-prompt english">
            {question.question.prompt}
          </h2>
          {(result || question.attempt_no > 0) && (
            <div
              className={
                result?.correct
                  ? "answer-feedback feedback-correct"
                  : "answer-feedback feedback-hint"
              }
              role="status"
              aria-live="polite"
            >
              {result?.correct && <AnswerEffect key={question.question.id} />}
              <div className="feedback-title">
                {result?.finished && result.correct ? (
                  <CheckCircle2 size={18} />
                ) : (
                  <Lightbulb size={18} />
                )}
                {result?.finished
                  ? result.correct
                    ? "这次找对了。"
                    : "先看这一处。"
                  : "再观察一下。"}
              </div>
              <p>{result?.finished ? result.explanation : payload?.h}</p>
              {result?.finished && !result.correct && result.correct_answer && (
                <p className="english">
                  {answerText(question.question, result.correct_answer)}
                </p>
              )}
            </div>
          )}
          <AnswerInput
            key={question.question.id + ":" + revision}
            question={question.question}
            disabled={
              Boolean(result?.finished) || cooldown > 0
            }
            initialValues={
              question.question.type === "cloze" &&
              Array.isArray(question.previous_answer) &&
              Array.isArray(payload?.a)
                ? question.previous_answer.map((word, index) =>
                    word === payload.a[index] ? word : "",
                  )
                : []
            }
            onAnswer={(value) => void answer(value)}
            feedback={
              result
                ? {
                    correct: result.correct,
                    answer: lastAnswer,
                    expected: result.correct_answer,
                  }
                : undefined
            }
          />
          {syncState.offline && syncState.pending > 0 && (
            <p className="answer-saving">已暂存，网络恢复后同步</p>
          )}
          {result?.finished && !result.correct && (
            <AnswerCard
              title="看看这一处。"
              action={
                <button
                  className="button primary"
                  onClick={() => void load(question.question.id)}
                >
                  继续 <ArrowRight size={16} />
                </button>
              }
            >
              {result.explanation}
            </AnswerCard>
          )}
        </section>
      ) : queue?.status.queued || queue?.status.working ? (
        <section className="panel similar-practice-empty">
          <Sparkles size={24} />
          <h2>
            {queue.status.ai_enabled
              ? "错题练习正在准备中。"
              : "错点加练暂未启用。"}
          </h2>
          <p className="muted">
            {queue.status.ai_enabled
              ? "可以先回去复习本周练习。"
              : "本周练习仍可照常完成。"}
          </p>
        </section>
      ) : queue?.status.available && syncState.pending ? (
        <section className="panel similar-practice-empty" aria-live="polite">
          <Sparkles size={24} />
          <h2>正在同步刚完成的练习。</h2>
        </section>
      ) : queue?.status.failed ? (
        <Empty title="这次练习没有生成成功。">
          你仍可以回看本周题目的提示和解析。
        </Empty>
      ) : (
        <section className="panel similar-practice-empty">
          <CheckCircle2 size={24} />
          <h2>错点加练完成。</h2>
          <Link className="button secondary" to="/progress">
            回顾本周练习 <ArrowRight size={16} />
          </Link>
        </section>
      )}
      <Link className="similar-practice-return" to="/learn/2">
        返回本周练习
      </Link>
    </main>
  );
}
