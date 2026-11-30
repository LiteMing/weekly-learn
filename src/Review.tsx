import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
} from "lucide-react";
import { Link } from "react-router-dom";
import type {
  ReviewItem,
  ReviewResponse,
  ReviewResult,
} from "../shared/review";
import { answerText, type Answer } from "../shared/answers";
import {
  unsealPayload,
  verifyAnswerSeal,
  type AnswerSeal,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import { api, message, RequestError, requestId } from "./api";
import { Empty, ErrorBox, LearningBack, Loading } from "./components";
import AnswerInput from "./AnswerInput";
import { useAutoAdvance } from "./useAutoAdvance";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";

type Result = ReviewResult & { gap_results?: boolean[] };
const isOpen = (item: ReviewItem) =>
  item.status === "due" || item.status === "retry";

// 错点回访：往期首次答错的题再确认一次。自愿、不计入首答正确率、不排名。
export default function Review() {
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [seals, setSeals] = useState<Record<string, AnswerSeal>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [lastAnswer, setLastAnswer] = useState<Answer>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function load() {
    setError("");
    try {
      void sync?.flush();
      const res = await api<ReviewResponse>("/review");
      if (!mounted.current) return;
      let loadedItems = res.items;
      const loadedSeals = res.seals ?? {};
      const pendingOps = (sync?.entries() ?? []).filter(
        (entry) => entry.endpoint === "/review/answer",
      );
      for (const op of pendingOps) {
        const key = String(op.body.key);
        const expectedAttempt = Number(op.body.expected_attempt_no) || 0;
        const seal = loadedSeals[key];
        const idx = loadedItems.findIndex((entry) => entry.key === key);
        if (idx < 0 || !seal) continue;
        const current = loadedItems[idx];
        if (current.status === "done" || current.status === "missed") continue;
        if (expectedAttempt && expectedAttempt <= current.attempt_no) continue;
        const ans = op.body.answer as Answer;
        const payload = unsealPayload<QuestionSealPayload>(
          seal,
          current.source_week_id,
          current.key,
        );
        const correct = verifyAnswerSeal(
          seal,
          current.source_week_id,
          current.key,
          ans,
        );
        const attemptNo = current.attempt_no + 1;
        const finished = correct || attemptNo === 2;
        loadedItems = loadedItems.map((entry, i) =>
          i === idx
            ? {
                ...entry,
                attempt_no: attemptNo,
                status: correct ? "done" : finished ? "missed" : "retry",
                ...(finished
                  ? { explanation: payload.e, correct_answer: payload.a }
                  : { hint: payload.h }),
              }
            : entry,
        );
      }
      setSeals(loadedSeals);
      setItems(loadedItems);
      setResult(null);
      setLastAnswer("");
    } catch (e) {
      if (mounted.current) setError(message(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  // 作答结束后仍停留在这道题上，直到自动前进或点击"继续"本地切换下一题。
  const item = items?.find(isOpen) ?? null;
  useEffect(() => {
    if (item) title.current?.focus({ preventScroll: true });
  }, [item?.key]);
  function advance() {
    if (!items || !item || !result) return;
    setItems((current) =>
      current
        ? current.map((entry) =>
            entry.key === item.key
              ? {
                  ...entry,
                  status: result.correct ? "done" : "missed",
                  attempt_no: result.attempt_no,
                  explanation: result.explanation,
                  correct_answer: result.correct_answer,
                }
              : entry,
          )
        : current,
    );
    setResult(null);
    setLastAnswer("");
  }
  useAutoAdvance(
    Boolean(result?.correct && !busy && !error),
    item?.key,
    () => advance(),
  );
  async function submit(answer: Answer) {
    if (!item || inFlight.current || result?.finished) return;
    const seal = seals[item.key];
    if (seal && sync) {
      const attemptNo = Math.max(item.attempt_no, result?.attempt_no ?? 0) + 1;
      const payload = unsealPayload<QuestionSealPayload>(
        seal,
        item.source_week_id,
        item.key,
      );
      const correct = verifyAnswerSeal(
        seal,
        item.source_week_id,
        item.key,
        answer,
      );
      const finished = correct || attemptNo === 2;
      const localResult: Result = {
        correct,
        finished,
        attempt_no: attemptNo,
        ...(item.question.type === "cloze" &&
        Array.isArray(answer) &&
        Array.isArray(payload.a)
          ? {
              gap_results: payload.a.map((word, i) => word === answer[i]),
            }
          : {}),
        ...(finished
          ? { explanation: payload.e, correct_answer: payload.a }
          : { hint: payload.h }),
      };
      setError("");
      setLastAnswer(answer);
      setResult(localResult);
      const reqId = requestId();
      void sync
        .submit<Result>(
          "/review/answer",
          {
            key: item.key,
            answer,
            expected_attempt_no: attemptNo,
          },
          false,
          reqId,
        )
        .then((serverResult) => {
          if (!mounted.current) return;
          if (
            serverResult.correct !== localResult.correct ||
            serverResult.attempt_no !== localResult.attempt_no
          )
            void load();
        })
        .catch((e) => {
          if (!mounted.current) return;
          if (e instanceof RequestError && e.status === 409) {
            void load();
            return;
          }
          setError(message(e));
        });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    setLastAnswer(answer);
    try {
      setResult(
        await api<Result>("/review/answer", {
          method: "POST",
          body: { key: item.key, answer },
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  if (!items)
    return error ? (
      <main className="exercise-page">
        <LearningBack />
        <ErrorBox>{error}</ErrorBox>
        <Link to="/">回到本周</Link>
      </main>
    ) : (
      <Loading />
    );
  const done = items.filter((i) => i.status === "done").length;
  if (!items.length)
    return (
      <main className="exercise-page review-page">
        <LearningBack />
        <Empty title="暂时没有要回访的错点">
          之前的周里第一次答错的题，会在后面的周回到这里，再确认一次。
        </Empty>
        <Link className="button primary" to="/">
          回到本周学习
          <ArrowRight size={17} />
        </Link>
      </main>
    );
  if (!item)
    return (
      <main className="exercise-page review-page">
        <LearningBack />
        <section className="completion">
          <span className="completion-icon">
            <CheckCircle2 size={38} />
          </span>
          <h1>这次回访，完成。</h1>
          <p className="muted">
            {done === items.length
              ? "这几个点都确认过了。"
              : `确认了 ${done} / ${items.length} 个点，其余的下次还会再来。`}
          </p>
          <ul className="review-summary">
            {items.map((i) => (
              <li key={i.key}>
                <span
                  className={`history-status ${i.status === "done" ? "recorded" : ""}`}
                >
                  {i.status === "done" ? <Check size={15} /> : "·"}
                </span>
                <div>
                  <strong>{i.tag}</strong>
                  {i.explanation && <p>{i.explanation}</p>}
                </div>
              </li>
            ))}
          </ul>
          <div className="button-row">
            <Link className="button primary" to="/">
              回到本周学习
              <ArrowRight size={17} />
            </Link>
          </div>
        </section>
      </main>
    );
  const position = items.findIndex((i) => i.key === item.key) + 1;
  const hint = result?.hint ?? item.hint;
  const attempt = result ? result.attempt_no : item.attempt_no;
  const retryValues =
    item.question.type === "cloze" && Array.isArray(lastAnswer)
      ? lastAnswer.map((word, i) => (result?.gap_results?.[i] ? word : ""))
      : [];
  return (
    <main className="exercise-page review-page">
      <LearningBack />
      <div className="exercise-topline">
        <span>
          <RotateCcw size={15} /> 错点回访
        </span>
        <span>
          {position} / {items.length}
        </span>
      </div>
      <div className="exercise-progress">
        <span style={{ width: ((position - 1) / items.length) * 100 + "%" }} />
      </div>
      <section
        className="question-card"
        aria-labelledby="review-title"
        aria-busy={busy}
      >
        <div className="question-meta">
          <span className="badge badge-green">{item.tag}</span>
          <span className="muted small">来自 {item.source_week_label}</span>
        </div>
        <h1
          ref={title}
          tabIndex={-1}
          id="review-title"
          className="question-prompt english"
        >
          {item.question.prompt}
        </h1>
        <AnswerInput
          key={item.key + "-" + attempt}
          question={item.question}
          disabled={busy || Boolean(result?.finished)}
          initialValues={retryValues}
          label="回访答案选项"
          onAnswer={(answer) => void submit(answer)}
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
        {(hint || result) && (
          <div
            className={
              "answer-feedback " +
              (result?.finished
                ? result.correct
                  ? "feedback-correct"
                  : "feedback-review"
                : "feedback-hint")
            }
            role="status"
            aria-live="polite"
          >
            <div className="feedback-title">
              {result?.finished ? (
                <CheckCircle2 size={19} />
              ) : (
                <Lightbulb size={19} />
              )}
              {result?.finished
                ? result.correct
                  ? "这次拿稳了。"
                  : "看看这一处。"
                : "再试一次"}
            </div>
            <p>{result?.finished ? result.explanation : hint}</p>
            {result?.finished && !result.correct && result.correct_answer && (
              <p className="english">
                {answerText(item.question, result.correct_answer)}
              </p>
            )}
          </div>
        )}
        {error && <ErrorBox>{error}</ErrorBox>}
        {busy && <p className="answer-saving">正在保存…</p>}
        {!busy && syncState.delayed && !syncState.offline && (
          <p className="answer-saving">
            作答已暂存，正在同步{" "}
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
          <p className="answer-saving">
            当前离线 · 已暂存 {syncState.pending} 条作答
          </p>
        )}
        {result?.finished && (!result.correct || error) && (
          <div className="question-actions single-action">
            <button
              className="button primary"
              onClick={() => (error ? void load() : advance())}
            >
              {error ? "重试" : "继续"}
              <ArrowRight size={17} />
            </button>
          </div>
        )}
      </section>
      <p className="review-note">
        回访是自愿的小复习，不计入本周自检，也不参与排名。
      </p>
    </main>
  );
}
