import AnswerCard from "./AnswerCard";
import AnswerEffect from "./AnswerEffect";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Lightbulb,
  Sparkles,
  Timer,
} from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import type { AnswerResult, WeekResponse } from "../shared/types";
import { answerText, type Answer } from "../shared/answers";
import { api, message, RequestError, requestId } from "./api";
import { Empty, ErrorBox, Loading } from "./components";
import { applyAnswer, finished } from "./learning";
import WeekHeader from "./WeekHeader";
import AnswerInput from "./AnswerInput";
import { useAutoAdvance } from "./useAutoAdvance";
import QuestionHistory, { type AnsweredQuestion } from "./QuestionHistory";
import SupportedExercise from "./SupportedExercise";
import { publishWeekProgress } from "./LearningPath";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";
import {
  unsealPayload,
  verifyAnswerSeal,
  type QuestionSealPayload,
} from "../shared/answer-seal";
import { replayPendingSupportOps } from "../shared/practice-support";
import SimilarPracticeEntry from "./SimilarPracticeEntry";

export default function Exercise({
  weeklyEntry = false,
}: {
  weeklyEntry?: boolean;
}) {
  const { stage } = useParams();
  const navigate = useNavigate();
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [data, setData] = useState<WeekResponse | null>(null);
  const stageNo =
    stage === "2"
      ? 2
      : stage === "1"
        ? 1
        : data?.week.stage1_base.every((q) => finished(q, data))
          ? 2
          : 1;
  const [error, setError] = useState("");
  const [lastAnswer, setLastAnswer] = useState<Answer>("");
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyPaused, setHistoryPaused] = useState(false);
  const [now, setNow] = useState(Date.now());
  const started = useRef(performance.now());
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const loadVersion = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);
  const stageTransition = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function replayWeekOps(weekData: WeekResponse): WeekResponse {
    const entries = sync?.entries() ?? [];
    if (!entries.length) return weekData;
    if (weekData.week.learning_support)
      return replayPendingSupportOps(weekData, entries);
    let current = weekData;
    const committed = new Set(weekData.committed_requests ?? []);
    const all = [...weekData.week.stage1_base, ...weekData.week.stage2_grammar];
    for (const op of entries) {
      if (
        op.endpoint !== "/answer?incremental=1" ||
        op.body.week_id !== current.week.week_id ||
        committed.has(op.id)
      )
        continue;
      const qId = String(op.body.question_id);
      const question = all.find((item) => item.id === qId);
      const seal = current.seals?.[qId];
      if (!question || !seal) continue;
      const previous = current.progress.find((p) => p.question_id === qId);
      if (previous && (Boolean(previous.correct) || previous.attempt_no >= 2))
        continue;
      const ans = op.body.answer as Answer;
      const payload = unsealPayload<QuestionSealPayload>(
        seal,
        current.week.week_id,
        qId,
      );
      const correct = verifyAnswerSeal(seal, current.week.week_id, qId, ans);
      const attemptNo = (previous?.attempt_no ?? 0) + 1;
      const isDone = correct || attemptNo >= 2;
      const duration = Number(op.body.duration_ms) || 0;
      const rapid = !correct && attemptNo === 1 && duration < 2500;
      const retryAfter = rapid ? op.created + 3000 : 0;
      current = applyAnswer(current, qId, ans, {
        correct,
        finished: isDone,
        attempt_no: attemptNo,
        retry_after: retryAfter,
        ...(question.type === "cloze" &&
        Array.isArray(ans) &&
        Array.isArray(payload.a)
          ? {
              gap_results: payload.a.map((word, i) => word === ans[i]),
            }
          : {}),
        ...(!isDone
          ? { hint: payload.h }
          : { explanation: payload.e, correct_answer: payload.a }),
      });
    }
    return current;
  }
  async function load(returnWeek = false) {
    const n = ++loadVersion.current;
    setError("");
    setBusy(true);
    try {
      const hasMemoryPending = sync
        ?.entries()
        .some((entry) => entry.endpoint === "/memory/review?incremental=1");
      if (hasMemoryPending && navigator.onLine)
        await sync?.drain(
          (endpoint) => endpoint === "/memory/review?incremental=1",
        );
      else void sync?.flush();
      const fetched = await api<WeekResponse>("/week");
      if (n !== loadVersion.current || !mounted.current) return fetched;
      const replayed = replayWeekOps(fetched);
      setData(replayed);
      publishWeekProgress(replayed);
      setResult(null);
      setLastAnswer("");
      started.current = performance.now();
      return replayed;
    } catch (e) {
      if (mounted.current) setError(message(e));
      if (returnWeek) throw e;
      return undefined;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (stageTransition.current && stage === "2") {
      stageTransition.current = false;
      return;
    }
    void load();
  }, [stage]);
  useEffect(() => {
    const recovered = (event: Event) => {
      const endpoints = (event as CustomEvent<Set<string>>).detail;
      if (
        !inFlight.current &&
        [...endpoints].some((endpoint) => !endpoint.startsWith("/ladder/"))
      )
        void load();
    };
    window.addEventListener("learning-answer-recovered", recovered);
    return () =>
      window.removeEventListener("learning-answer-recovered", recovered);
  }, [sync, stage]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  const questions = data
    ? stageNo === 1
      ? data.week.stage1_base
      : data.week.stage2_grammar
    : [];
  const index = data ? questions.findIndex((q) => !finished(q, data)) : -1;
  const q = questions[index];
  const allQuestions = data
    ? [...data.week.stage1_base, ...data.week.stage2_grammar]
    : [];
  const activeIndex = q
    ? allQuestions.findIndex((item) => item.id === q.id)
    : allQuestions.length;
  const history: AnsweredQuestion[] = allQuestions
    .slice(0, activeIndex)
    .flatMap((question) => {
      const progress = data?.progress.find(
        (p) => p.question_id === question.id,
      );
      return progress?.explanation && progress.correct_answer !== undefined
        ? [
            {
              id: question.id,
              question,
              answer: progress.answer,
              expected: progress.correct_answer,
              explanation: progress.explanation,
              correct: Boolean(progress.correct),
            },
          ]
        : [];
    });
  useEffect(() => {
    if (!q) return;
    started.current = performance.now();
    title.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [q?.id]);
  const previous = data?.progress.find((p) => p.question_id === q?.id);
  const cooldown = Math.max(
    0,
    Math.ceil(
      ((result?.retry_after ?? previous?.retry_after ?? 0) - now) / 1000,
    ),
  );
  const hint = result?.hint || previous?.hint;
  function advance() {
    if (!data || !q || !result) return;
    const next = applyAnswer(data, q.id, lastAnswer, result);
    setData(next);
    publishWeekProgress(next);
    setResult(null);
    setLastAnswer("");
    if (stageNo === 1 && index === questions.length - 1) goToStageTwo();
  }
  function goToStageTwo() {
    stageTransition.current = true;
    navigate("/learn/2");
  }
  useAutoAdvance(
    Boolean(result?.correct && !busy && !error && !historyPaused),
    q?.id,
    () => void advance(),
  );
  async function submit(answer: Answer) {
    if (!q || !data || inFlight.current || cooldown || result?.finished) return;
    const duration_ms = Math.min(
      86400000,
      Math.max(0, Math.floor(performance.now() - started.current)),
    );
    const seal = data.seals?.[q.id];
    if (seal && sync) {
      const priorAttempts = Math.max(
        previous?.attempt_no ?? 0,
        result?.attempt_no ?? 0,
      );
      const attemptNo = priorAttempts + 1;
      const payload = unsealPayload<QuestionSealPayload>(
        seal,
        data.week.week_id,
        q.id,
      );
      const correct = verifyAnswerSeal(seal, data.week.week_id, q.id, answer);
      const isFinished = correct || attemptNo >= 2;
      const rapid = !correct && attemptNo === 1 && duration_ms < 2500;
      const retryAfter = rapid ? Date.now() + 3000 : 0;
      const localResult: AnswerResult = {
        correct,
        finished: isFinished,
        attempt_no: attemptNo,
        retry_after: retryAfter,
        ...(q.type === "cloze" &&
        Array.isArray(answer) &&
        Array.isArray(payload.a)
          ? {
              gap_results: payload.a.map((word, i) => word === answer[i]),
            }
          : {}),
        ...(!isFinished
          ? { hint: payload.h }
          : { explanation: payload.e, correct_answer: payload.a }),
      };
      setError("");
      setLastAnswer(answer);
      setResult(localResult);
      started.current = performance.now();
      const id = requestId();
      void sync
        .submit<AnswerResult>(
          "/answer?incremental=1",
          {
            week_id: data.week.week_id,
            question_id: q.id,
            answer,
            duration_ms,
          },
          false,
          id,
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
        await sync!.submit<AnswerResult>("/answer?incremental=1", {
          week_id: data.week.week_id,
          question_id: q.id,
          answer,
          duration_ms,
        }),
      );
      started.current = performance.now();
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) {
        await load();
        return;
      }
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <main className="exercise-page">
        <ErrorBox>{error}</ErrorBox>
        <Link to="/">回到本周</Link>
      </main>
    ) : (
      <Loading />
    );
  if (!data.memory?.unlocked && (weeklyEntry || !data.preview_access))
    return <Navigate to="/memory" replace />;
  if (data.week.learning_support)
    return (
      <SupportedExercise
        data={data}
        stage={stageNo}
        commit={setData}
        nextStage={goToStageTwo}
        reload={async () => (await load(true))!}
      />
    );
  if (
    stageNo === 2 &&
    !data.preview_access &&
    !data.week.stage1_base.every((q) => finished(q, data))
  )
    return (
      <main className="exercise-page">
        <WeekHeader data={data} stage={2} />
        <Empty title="先完成第一阶">认词块，逐空补句子。</Empty>
        <Link className="button primary" to="/learn/1">
          进入第一阶
          <ArrowRight size={18} />
        </Link>
      </main>
    );
  if (index === -1)
    return (
      <main className="exercise-page">
        <WeekHeader data={data} stage={stageNo} />
        <QuestionHistory
          key={data.week.week_id}
          entries={history}
          disabled={busy}
          onPauseChange={setHistoryPaused}
        >
          <section className="completion">
            <span className="completion-icon">
              <CheckCircle2 size={38} />
            </span>
            <h1>{stageNo === 1 ? "第一阶，完成。" : "本周基础练习完成。"}</h1>
            <p className="muted">
              {stageNo === 1
                ? "接着看看句子里的小细节。"
                : "去天梯巩固一道题，接着回顾本周练习。"}
            </p>
            <div className="button-row">
              {stageNo === 1 ? (
                <Link className="button primary" to="/learn/2">
                  去第二阶
                  <ArrowRight size={17} />
                </Link>
              ) : (
                <Link className="button primary" to="/ladder">
                  去天梯练习
                  <ArrowRight size={17} />
                </Link>
              )}
              {stageNo === 2 && (
                <Link className="button secondary" to="/writing">
                  选做微表达
                  <Sparkles size={17} />
                </Link>
              )}
            </div>
            {stageNo === 2 && (
              <SimilarPracticeEntry weekId={data.week.week_id} />
            )}
          </section>
        </QuestionHistory>
      </main>
    );
  const attempt = result
    ? result.attempt_no - (result.finished ? 1 : 0)
    : previous?.attempt_no || 0;
  const savedAnswer = Array.isArray(lastAnswer) ? lastAnswer : previous?.answer;
  const gapResults = result?.gap_results || previous?.gap_results;
  const retryValues =
    q.type === "cloze" && Array.isArray(savedAnswer)
      ? savedAnswer.map((word, i) => (gapResults?.[i] ? word : ""))
      : [];
  return (
    <main className="exercise-page">
      <WeekHeader data={data} stage={stageNo} />
      <QuestionHistory
        key={data.week.week_id}
        entries={history}
        currentId={q.id}
        disabled={busy}
        onPauseChange={setHistoryPaused}
      >
        <div className="exercise-topline">
          <span>
            <span className="question-step-number">{stageNo}</span>{" "}
            {stageNo === 1 ? "词块与填空" : "语法自检"}
          </span>
          <span>
            {index + 1} / {questions.length}
          </span>
        </div>
        <div className="exercise-progress">
          <span style={{ width: (index / questions.length) * 100 + "%" }} />
        </div>
        <section
          className="question-card"
          aria-labelledby="question-title"
          aria-busy={busy}
        >
          <div className="question-meta">
            <span className="badge badge-green">{q.tag}</span>
          </div>
          <h1
            ref={title}
            tabIndex={-1}
            id="question-title"
            className="question-prompt english"
          >
            {q.prompt}
          </h1>
          {(hint || result) &&
            !(result?.finished && (!result.correct || error)) && (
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
                {result?.correct && <AnswerEffect key={q.id} />}
                <div className="feedback-title">
                  {result?.finished ? (
                    <CheckCircle2 size={19} />
                  ) : (
                    <Lightbulb size={19} />
                  )}
                  {result?.finished
                    ? result.correct
                      ? result.attempt_no === 2
                        ? "这次找对了。"
                        : "答对了。"
                      : "看看这一处。"
                    : "再试一次"}
                </div>
                <p>{result?.finished ? result.explanation : hint}</p>
                {result?.finished &&
                  !result.correct &&
                  result.correct_answer && (
                    <p className="english">
                      {answerText(q, result.correct_answer)}
                    </p>
                  )}
                {cooldown > 0 && (
                  <span className="cooldown">
                    <Timer size={15} />
                    {cooldown} 秒后可以再试
                  </span>
                )}
              </div>
            )}
          <AnswerInput
            key={q.id + "-" + attempt}
            question={q}
            disabled={busy || Boolean(result?.finished) || cooldown > 0}
            initialValues={retryValues}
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
            <AnswerCard
              title="看看这一处。"
              action={
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => void advance()}
                >
                  {error ? "重试" : "继续"}
                  <ArrowRight size={17} />
                </button>
              }
            >
              {result.correct_answer && (
                <strong className="english">
                  {answerText(q, result.correct_answer)}
                </strong>
              )}
              <p>{result.explanation}</p>
              {error && <ErrorBox>{error}</ErrorBox>}
            </AnswerCard>
          )}
        </section>
      </QuestionHistory>
    </main>
  );
}
