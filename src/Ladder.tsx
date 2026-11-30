import AnswerCard from "./AnswerCard";
import AnswerEffect from "./AnswerEffect";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Coins,
  RefreshCw,
  Sparkles,
  Swords,
  X,
  Zap,
} from "lucide-react";
import {
  ladderTier,
  ladderTitles,
  POOLS,
  type LadderAnswer,
  type LadderOverview,
  type LadderQuestion,
  type LadderTicket,
  type PlayMode,
  type Pool,
  type WhiteboardLadderSnapshot,
} from "../shared/ladder";
import { answerText, type Answer } from "../shared/answers";
import { api, message, RequestError } from "./api";
import { Empty, ErrorBox, Loading } from "./components";
import RankShortcut from "./RankShortcut";
import AnswerInput from "./AnswerInput";
import { useAutoAdvance } from "./useAutoAdvance";
import Dialog from "./Dialog";
import QuestionHistory, { type AnsweredQuestion } from "./QuestionHistory";
import "./ladder.css";
import "./ladder-arena.css";
import { Link } from "react-router-dom";
import { useLearningPath } from "./LearningPath";
import { whiteboardHeader, whiteboardSlot } from "./whiteboard-context";
import LadderCelebration, {
  type LadderCelebrationEvent,
} from "./LadderCelebration";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";
import {
  applyBoardAttempt,
  applyOptimisticLadderAnswer,
  boardAttemptEndpoint,
  boardQuestion,
  boardRank,
  boardTicket,
  readBoardCursor,
  saveBoardCursor,
  type BoardAttempt,
} from "./whiteboard-ladder";
import {
  unsealPayload,
  verifyAnswerSeal,
  type LadderSealPayload,
} from "../shared/answer-seal";

type Recovery =
  { status: "requested" | "checking" } | { status: "failed"; error: string };

export default function Ladder({ accountId }: { accountId: string }) {
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [data, setData] = useState<LadderOverview | null>(null);
  const [ticket, setTicket] = useState<LadderTicket | null>(null);
  const [feedback, setFeedback] = useState<LadderAnswer | null>(null);
  const [celebration, setCelebration] = useState<LadderCelebrationEvent | null>(
    null,
  );
  const [preview, setPreview] = useState<LadderQuestion | null>(null);
  const [lastAnswer, setLastAnswer] = useState<Answer>("");
  const [pool, setPool] = useState<Pool>("core");
  const [mode, setMode] = useState<PlayMode>("ranked");
  const learningPath = useLearningPath();
  const [boardOpen, setBoardOpen] = useState(false);
  const [history, setHistory] = useState<AnsweredQuestion[]>([]);
  const [historyPaused, setHistoryPaused] = useState(false);
  const historySeason = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingNext, setWaitingNext] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [inputRevision, setInputRevision] = useState(0);
  const [, checkExpiry] = useState(0);
  const version = useRef(0);
  const inFlight = useRef(false);
  const mountedRef = useRef(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const board = useRef<{
    questions: LadderQuestion[];
    seen: Set<string>;
  } | null>(null);
  const boardAnswered = useRef("");
  const answeredIdRef = useRef("");
  const pendingAnswerRef = useRef<{
    ticketId: string;
    promise: Promise<LadderAnswer>;
  } | null>(null);
  const nextTicketRef = useRef<{
    forTicketId: string;
    ticket: LadderTicket;
    receivedAt: number;
  } | null>(null);
  const waitingNextRef = useRef<string | null>(null);
  const reviewChecked = useRef(false);
  const recoveryRequest = useRef<AbortController | null>(null);
  const ticketReceivedAt = useRef(performance.now());
  const nextReceivedAt = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const ticketClock = useMemo(
    () =>
      ticket && !whiteboardSlot
        ? {
            local: ticketReceivedAt.current,
            server: ticket.server_now ?? Date.now(),
          }
        : null,
    [ticket],
  );
  const deadline =
    ticket && ticketClock
      ? ticketClock.local + ticket.expires_at - ticketClock.server
      : null;
  const expired = deadline !== null && deadline <= performance.now();

  async function refresh(resume = false, signal?: AbortSignal) {
    const n = ++version.current;
    const options = { signal: signal ?? AbortSignal.timeout(8000) };
    const saved = whiteboardSlot && resume ? readBoardCursor(accountId) : null;
    const pending = whiteboardSlot
      ? (sync
          ?.entries()
          .filter((entry) => entry.endpoint === boardAttemptEndpoint) ?? [])
      : [];
    const snapshot = whiteboardSlot
      ? await api<WhiteboardLadderSnapshot>("/ladder/board", {
          ...options,
          method: "POST",
          body: {
            pending: [
              ...pending.map((entry) => entry.id),
              ...(saved ? [saved.id] : []),
            ].slice(0, 3000),
            include_questions: !board.current,
          },
        })
      : null;
    let response =
      snapshot?.overview ?? (await api<LadderOverview>("/ladder", options));
    if (n !== version.current) return null;
    if (historySeason.current !== response.season.id) {
      historySeason.current = response.season.id;
      setHistory([]);
      setCelebration(null);
    }
    if (snapshot) {
      const questions = board.current?.questions ?? snapshot.questions;
      const seen = new Set(snapshot.seen);
      const committed = new Set(snapshot.committed);
      for (const entry of pending) {
        if (committed.has(entry.id)) continue;
        const attempt = entry.body as BoardAttempt;
        const question = questions.find((q) => q.id === attempt.question_id);
        if (question)
          response = applyBoardAttempt(
            response,
            seen,
            question,
            attempt,
            entry.id,
          ).data;
      }
      board.current = { questions, seen };
      if (resume) {
        const resumed =
          saved &&
          !committed.has(saved.id) &&
          !pending.some((entry) => entry.id === saved.id)
            ? questions.find((q) => q.id === saved.questionId)
            : null;
        const question = resumed ?? boardQuestion(questions, seen, "core");
        setQuestion(
          boardTicket(question, response, seen, resumed ? saved! : undefined),
          false,
        );
      }
    }
    setData(response);
    if (resume && !snapshot) {
      setRecovery(null);
      ticketReceivedAt.current = performance.now();
      setTicket(response.active_ticket);
      setFeedback(null);
      setLastAnswer("");
      if (response.active_ticket) {
        setPool(response.active_ticket.question.pool);
        setMode(response.active_ticket.mode);
      } else setMode(response.joined ? "ranked" : "practice");
    }
    return response;
  }
  useEffect(() => {
    const resume = () => {
      if (!inFlight.current) {
        const hasPendingAnswer =
          !whiteboardSlot &&
          sync
            ?.entries()
            .some((entry) => entry.endpoint.startsWith("/ladder/"));
        if (!hasPendingAnswer) void sync?.flush();
        void Promise.resolve(hasPendingAnswer ? sync?.flush() : undefined)
          .then(() => refresh(true))
          .catch((e) => setError(message(e)));
      }
    };
    resume();
    const recovered = (event: Event) => {
      if (
        !inFlight.current &&
        (event as CustomEvent<Set<string>>).detail.has(
          "/ladder/answer?incremental=1",
        )
      )
        void refresh().catch(() => {});
    };
    window.addEventListener("learning-answer-recovered", recovered);
    return () =>
      window.removeEventListener("learning-answer-recovered", recovered);
  }, [sync]);
  useEffect(() => {
    if (deadline === null || feedback) return;
    const delay = deadline - performance.now();
    const update = () => checkExpiry((n) => n + 1);
    const timer = delay > 0 ? window.setTimeout(update, delay + 1) : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [deadline, feedback]);
  useEffect(() => () => recoveryRequest.current?.abort(), []);
  useEffect(() => {
    if (!ticket || feedback || busy) return;
    if ((!recovery && expired) || recovery?.status === "requested")
      void recoverTicket();
  }, [ticket, feedback, busy, expired, recovery]);
  useEffect(() => {
    if (!ticket || feedback || recovery?.status !== "failed") return;
    const reconnect = () => setRecovery({ status: "requested" });
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [ticket, feedback, recovery?.status]);
  useEffect(() => {
    if (ticket) heading.current?.focus({ preventScroll: true });
  }, [ticket?.id]);
  useEffect(() => {
    if (historyPaused) setCelebration(null);
  }, [historyPaused]);
  useEffect(() => {
    if (!data?.joined) return;
    const update = () => {
      if (!inFlight.current && document.visibilityState === "visible")
        void refresh().catch(() => {});
    };
    const timer = setInterval(update, boardOpen ? 20000 : 60000);
    const onVisible = () => {
      if (document.visibilityState === "visible") update();
    };
    const channel =
      whiteboardSlot && typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(`wl-score:${whiteboardHeader.split(":")[0]}`)
        : null;
    let peerRefresh: number | undefined;
    if (channel) {
      channel.onmessage = () => {
        if (peerRefresh !== undefined) return;
        peerRefresh = window.setTimeout(() => {
          peerRefresh = undefined;
          update();
        }, 1200);
      };
    }
    const reportBatch = (event: Event) => {
      if (
        (
          event as CustomEvent<{ endpoints: Set<string> }>
        ).detail.endpoints.has(boardAttemptEndpoint)
      )
        channel?.postMessage("score");
    };
    document.addEventListener("visibilitychange", onVisible);
    if (channel)
      window.addEventListener("learning-answer-synced", reportBatch);
    return () => {
      clearInterval(timer);
      window.clearTimeout(peerRefresh);
      channel?.close();
      window.removeEventListener("learning-answer-synced", reportBatch);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [data?.joined, boardOpen]);
  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function recoverTicket() {
    if (!ticket || inFlight.current) return;
    inFlight.current = true;
    setRecovery({ status: "checking" });
    setError("");
    setBusy(true);
    const controller = new AbortController();
    recoveryRequest.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const replacement = await api<LadderTicket>(
        "/ladder/next?incremental=1",
        {
          method: "POST",
          body: { pool: ticket.question.pool },
          signal: controller.signal,
        },
      );
      if (recoveryRequest.current !== controller) return;
      if (replacement.expires_at <= (replacement.server_now ?? Date.now()))
        throw new Error("暂时没有可用题目，请重试。");
      if (replacement.id === ticket.id && lastAnswer !== "")
        setInputRevision((value) => value + 1);
      setQuestion(replacement, replacement.id !== ticket.id);
      setRecovery(null);
    } catch (e) {
      if (recoveryRequest.current !== controller) return;
      setRecovery({
        status: "failed",
        error: controller.signal.aborted
          ? "连接超时。"
          : e instanceof TypeError
            ? "暂时连不上服务器。"
            : message(e),
      });
    } finally {
      window.clearTimeout(timer);
      if (recoveryRequest.current === controller) {
        recoveryRequest.current = null;
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  function exitRecovery() {
    if (recoveryRequest.current) {
      const controller = recoveryRequest.current;
      recoveryRequest.current = null;
      controller.abort();
      ++version.current;
      inFlight.current = false;
      setBusy(false);
    }
    setTicket(null);
    setRecovery(null);
  }
  async function membership(join: boolean) {
    await run(async () => {
      if (whiteboardSlot) {
        await sync?.flush();
        if (
          sync
            ?.entries()
            .some((entry) => entry.endpoint === boardAttemptEndpoint)
        )
          throw new Error("作答同步后即可切换榜单参与状态。");
      }
      ++version.current;
      const response = await api<LadderOverview>(
        join ? "/ladder/join" : "/ladder/leave",
        {
          method: "POST",
          body: {},
        },
      );
      if (whiteboardSlot) {
        setTicket(null);
        setFeedback(null);
        saveBoardCursor(accountId, null);
        await refresh();
      } else {
        setData(response);
        setTicket(response.active_ticket);
      }
      ticketReceivedAt.current = performance.now();
      setMode(join ? "ranked" : "practice");
      if (!join) {
        setTicket(null);
        setFeedback(null);
        setCelebration(null);
      }
    });
  }
  function setQuestion(
    response: LadderTicket,
    scroll = true,
    receivedAt = performance.now(),
  ) {
    ticketReceivedAt.current = receivedAt;
    waitingNextRef.current = null;
    setWaitingNext(false);
    nextTicketRef.current = null;
    answeredIdRef.current = "";
    setTicket(response);
    setFeedback(null);
    setLastAnswer("");
    setPreview(null);
    if (whiteboardSlot)
      saveBoardCursor(accountId, {
        id: response.id,
        questionId: response.question.id,
        startedAt: response.issued_at,
      });
    setPool(response.question.pool);
    setMode(response.mode);
    ++version.current;
    if (response.rank_progress !== undefined) {
      setData(
        (current) =>
          current && {
            ...current,
            rank_progress: response.rank_progress ?? null,
          },
      );
    }
    if (!scroll) return;
    requestAnimationFrame(() =>
      whiteboardSlot
        ? window.scrollTo({ top: 0, behavior: "auto" })
        : document
            .getElementById("ladder-question")
            ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }
  async function next(nextPool: Pool, nextMode: PlayMode) {
    if (board.current && data) {
      if (Date.now() >= data.season.ends_at) {
        setError("这次白板练习已结束，请重新打开多人刷题。");
        return;
      }
      setError("");
      const { questions, seen } = board.current;
      setQuestion(
        boardTicket(boardQuestion(questions, seen, nextPool), data, seen),
      );
      return;
    }
    await run(async () => {
      const response = await api<LadderTicket>("/ladder/next?incremental=1", {
        method: "POST",
        body: { pool: nextPool, mode: nextMode },
        signal: AbortSignal.timeout(8000),
      });
      setQuestion(response);
    });
  }
  async function showPreview() {
    if (board.current) {
      const { questions, seen } = board.current;
      const question = boardQuestion(questions, seen, pool);
      const example = data && boardTicket(question, data, seen);
      if (example && recordBoardAttempt(example, "preview"))
        setPreview(question);
      return;
    }
    await run(async () => {
      setPreview(
        await api<LadderQuestion>("/ladder/preview", {
          method: "POST",
          body: { pool },
        }),
      );
      await refresh();
    });
  }
  function recordBoardAttempt(
    currentTicket: LadderTicket,
    action: BoardAttempt["action"],
    value?: Answer,
  ) {
    if (!data || !board.current) return null;
    if (Date.now() >= data.season.ends_at) {
      setError("这次白板练习已结束，请重新打开多人刷题。");
      return null;
    }
    const { questions, seen } = board.current;
    const question = questions.find((q) => q.id === currentTicket.question.id);
    if (!question) return null;
    const attempt: BoardAttempt = {
      action,
      mode: currentTicket.mode,
      question_id: question.id,
      answer: value,
      duration_ms: Math.max(
        0,
        Math.min(8 * 3600000, Date.now() - currentTicket.issued_at),
      ),
    };
    try {
      if (!sync) throw new Error("请重新登录后作答");
      sync.enqueue(boardAttemptEndpoint, attempt, currentTicket.id);
    } catch (e) {
      setError(message(e));
      return null;
    }
    ++version.current;
    setError("");
    if (action !== "preview") saveBoardCursor(accountId, null);
    const result = applyBoardAttempt(
      data,
      seen,
      question,
      attempt,
      currentTicket.id,
    );
    setData(result.data);
    return result;
  }
  async function answer(value: Answer) {
    if (!ticket || feedback || expired || recovery) return;
    if (board.current) {
      if (boardAnswered.current === ticket.id) return;
      const result = recordBoardAttempt(ticket, "answer", value);
      if (!result) return;
      boardAnswered.current = ticket.id;
      setLastAnswer(value);
      presentAnswer(
        ticket,
        value,
        result.feedback,
        result.data.rank_progress?.rank,
      );
      return;
    }
    if (ticket.seal && data && sync) {
      if (answeredIdRef.current === ticket.id) return;
      answeredIdRef.current = ticket.id;
      setError("");
      const correct = verifyAnswerSeal(
        ticket.seal,
        data.season.id,
        ticket.id,
        value,
      );
      const { a, e } = unsealPayload<LadderSealPayload>(
        ticket.seal,
        data.season.id,
        ticket.id,
      );
      const snapshotBefore = data;
      const optimistic = applyOptimisticLadderAnswer(
        data,
        ticket,
        correct,
        a,
        e,
      );
      setData({ ...optimistic.data, active_ticket: null });
      setLastAnswer(value);
      presentAnswer(
        ticket,
        value,
        optimistic.feedback,
        optimistic.data.rank_progress?.rank,
      );
      const notBefore =
        ticket.mode === "ranked" && ticketClock
          ? Date.now() +
            Math.max(
              0,
              ticket.issued_at +
                1050 -
                ticketClock.server -
                (performance.now() - ticketClock.local),
            )
          : undefined;
      const reqPromise = sync.submit<LadderAnswer>(
        "/ladder/answer?incremental=1",
        { ticket_id: ticket.id, answer: value, include_next: true },
        false,
        undefined,
        notBefore,
      );
      pendingAnswerRef.current = { ticketId: ticket.id, promise: reqPromise };
      reqPromise
        .then((response) => {
          if (!mountedRef.current) return;
          if (pendingAnswerRef.current?.ticketId === ticket.id)
            pendingAnswerRef.current = null;
          ++version.current;
          const standing = response.standing;
          if (standing)
            setData((current) =>
              current
                ? { ...current, ...standing, active_ticket: null }
                : current,
            );
          else void refresh().catch(() => {});
          if (
            !reviewChecked.current &&
            !learningPath.data?.review_unlocked &&
            !whiteboardSlot
          ) {
            reviewChecked.current = true;
            void learningPath.refresh();
          }
          if (
            response.correct !== optimistic.feedback.correct ||
            response.score !== optimistic.feedback.score ||
            response.streak !== optimistic.feedback.streak
          ) {
            presentAnswer(ticket, value, response, standing?.rank_progress?.rank);
          } else {
            setFeedback((current) =>
              current && current.ticket_id === ticket.id
                ? { ...current, ...response }
                : current,
            );
          }
          const receivedAt = performance.now();
          if (response.next_ticket) {
            nextTicketRef.current = {
              forTicketId: ticket.id,
              ticket: response.next_ticket,
              receivedAt,
            };
            if (waitingNextRef.current === ticket.id) {
              setQuestion(response.next_ticket, true, receivedAt);
            }
          } else if (waitingNextRef.current === ticket.id) {
            waitingNextRef.current = null;
            setWaitingNext(false);
            void next(
              ticket.question.pool,
              data.joined ? "ranked" : "practice",
            );
          }
        })
        .catch((err) => {
          if (!mountedRef.current) return;
          if (pendingAnswerRef.current?.ticketId === ticket.id)
            pendingAnswerRef.current = null;
          waitingNextRef.current = null;
          setWaitingNext(false);
          if (
            err instanceof RequestError &&
            [404, 409, 410].includes(err.status)
          ) {
            answeredIdRef.current = "";
            setData(snapshotBefore);
            setFeedback(null);
            setCelebration(null);
            setHistory((items) => items.filter((item) => item.id !== ticket.id));
            setRecovery({ status: "requested" });
            return;
          }
          setError(message(err));
        });
      return;
    }
    await run(async () => {
      setLastAnswer(value);
      let response: LadderAnswer;
      try {
        response = await sync!.submit<LadderAnswer>(
          "/ladder/answer?incremental=1",
          { ticket_id: ticket.id, answer: value, include_next: true },
          false,
          undefined,
          ticket.mode === "ranked" && ticketClock
            ? Date.now() +
                Math.max(
                  0,
                  ticket.issued_at +
                    1050 -
                    ticketClock.server -
                    (performance.now() - ticketClock.local),
                )
            : undefined,
        );
      } catch (e) {
        if (e instanceof RequestError && [404, 409, 410].includes(e.status)) {
          setRecovery({ status: "requested" });
          return;
        }
        throw e;
      }
      ++version.current;
      const standing = response.standing;
      if (standing)
        setData(
          (current) =>
            current && { ...current, ...standing, active_ticket: null },
        );
      else void refresh().catch(() => {});
      if (
        !reviewChecked.current &&
        !learningPath.data?.review_unlocked &&
        !whiteboardSlot
      ) {
        reviewChecked.current = true;
        void learningPath.refresh();
      }
      presentAnswer(ticket, value, response, standing?.rank_progress?.rank);
    });
  }
  function presentAnswer(
    ticket: LadderTicket,
    value: Answer,
    response: LadderAnswer,
    newRank = 0,
  ) {
    nextReceivedAt.current = performance.now();
    setFeedback(response);
    setHistory((items) =>
      [
        ...items.filter((entry) => entry.id !== ticket.id),
        {
          id: ticket.id,
          question: {
            ...ticket.question,
            tag: ticket.question.topic,
            source_note: data?.season.source_reference || "本周天梯题库",
          },
          answer: value,
          expected: response.answer,
          explanation: response.explanation,
          correct: response.correct,
        },
      ].slice(-40),
    );
    if (response.correct && !response.replayed) {
      const oldRank = data?.rank_progress?.rank || 0;
      const rankUp =
        ticket.mode === "ranked" &&
        newRank > 0 &&
        (!oldRank || newRank < oldRank);
      setCelebration({
        id: ticket.id,
        score: response.score,
        streak: response.streak,
        kind: rankUp
          ? "rank-up"
          : response.streak % 5 === 0
            ? "milestone"
            : "correct",
        rank: rankUp ? newRank : null,
      });
    }
  }
  async function changePool() {
    setCelebration(null);
    if (board.current && ticket && !feedback) {
      if (!recordBoardAttempt(ticket, "abandon")) return;
      setTicket(null);
      return;
    }
    if (!board.current && pendingAnswerRef.current?.ticketId === ticket?.id) {
      if (!navigator.onLine || syncState.delayed) {
        setError("当前作答正在等待同步，联网同步后即可换题池");
        return;
      }
      await run(async () => {
        try {
          await pendingAnswerRef.current?.promise;
        } catch {
          /* Handled by the answer listener. */
        }
      });
    }
    const openTicketId = !feedback
      ? ticket?.id
      : nextTicketRef.current?.forTicketId === ticket?.id
        ? nextTicketRef.current?.ticket.id
        : feedback.next_ticket?.id;
    if (!openTicketId) {
      setTicket(null);
      setFeedback(null);
      nextTicketRef.current = null;
      waitingNextRef.current = null;
      setWaitingNext(false);
      return;
    }
    await run(async () => {
      const res = await api<{ ok: boolean; combo?: LadderOverview["combo"] }>(
        "/ladder/abandon?incremental=1",
        {
          method: "POST",
          body: { ticket_id: openTicketId },
        },
      );
      setTicket(null);
      setFeedback(null);
      nextTicketRef.current = null;
      waitingNextRef.current = null;
      setWaitingNext(false);
      if (res.combo)
        setData((current) =>
          current
            ? { ...current, combo: res.combo!, active_ticket: null }
            : current,
        );
      else await refresh();
    });
  }
  function showBoard() {
    setCelebration(null);
    setBoardOpen(true);
    if (!inFlight.current) void refresh().catch(() => {});
  }
  function advanceFromFeedback() {
    if (!data || !ticket) return;
    if (board.current) {
      void next(ticket.question.pool, data.joined ? "ranked" : "practice");
      return;
    }
    const queued =
      nextTicketRef.current?.forTicketId === ticket.id
        ? nextTicketRef.current
        : feedback?.next_ticket
          ? { ticket: feedback.next_ticket, receivedAt: nextReceivedAt.current }
          : null;
    if (
      queued &&
      queued.ticket.expires_at >
        (queued.ticket.server_now ?? Date.now()) +
          performance.now() -
          queued.receivedAt
    ) {
      setQuestion(queued.ticket, true, queued.receivedAt);
      return;
    }
    if (pendingAnswerRef.current?.ticketId === ticket.id) {
      waitingNextRef.current = ticket.id;
      setWaitingNext(true);
      return;
    }
    void next(ticket.question.pool, data.joined ? "ranked" : "practice");
  }
  useAutoAdvance(
    Boolean(
      feedback?.correct &&
        !busy &&
        !error &&
        !boardOpen &&
        !historyPaused &&
        !waitingNext,
    ),
    ticket?.id,
    () => advanceFromFeedback(),
  );
  const checkingAnswer = busy && !recovery;
  if (!data)
    return error ? (
      <main className="page">
        <ErrorBox>{error}</ErrorBox>
        <button
          className="button secondary"
          onClick={() => {
            setError("");
            void refresh(true).catch((e) => setError(message(e)));
          }}
        >
          重试
        </button>
      </main>
    ) : (
      <Loading />
    );
  return (
    <main className={`page ladder-page ${ticket ? "ladder-playing" : ""}`}>
      <RankShortcut
        data={
          board.current
            ? {
                ...data,
                rank_progress: boardRank(
                  data,
                  feedback ? 0 : ticket?.potential_score,
                ),
              }
            : data
        }
        mode={ticket?.mode ?? mode}
        onShowBoard={showBoard}
      />
      <LadderCelebration
        key={celebration?.id}
        event={boardOpen || historyPaused ? null : celebration}
        onEnd={() => setCelebration(null)}
      />
      {learningPath.data?.review_unlocked && (
        <Link className="path-review-link" to="/progress">
          回顾本周练习 <ArrowRight size={15} />
        </Link>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}
      <QuestionHistory
        key={data.season.id}
        entries={history}
        currentId={ticket?.id}
        disabled={busy || boardOpen}
        onPauseChange={setHistoryPaused}
      >
        {ticket ? (
          <section
            className={`question-card ladder-question ${feedback?.correct ? "ladder-answer-success" : ""}`}
            id="ladder-question"
            aria-label="天梯练习题"
            aria-busy={busy}
          >
            <div className="question-meta">
              <span
                className={`ladder-pool-badge pool-${ticket.question.pool}`}
              >
                {ticket.question.pool === "core" ? (
                  <BookOpen size={14} />
                ) : ticket.question.pool === "preview" ? (
                  <Sparkles size={14} />
                ) : (
                  <Swords size={14} />
                )}
                {POOLS[ticket.question.pool].label} ·{" "}
                {ticket.mode === "ranked"
                  ? ticket.repeat_question
                    ? "复习计分"
                    : "计分"
                  : "不计分练习"}
              </span>
              {ticket.mode === "ranked" && (
                <span className="ladder-question-prize">
                  <Zap size={13} />
                  答对 +{ticket.potential_score}
                </span>
              )}
            </div>
            <p className="ladder-question-topic">{ticket.question.topic}</p>
            <h2 ref={heading} tabIndex={-1} className="question-prompt english">
              {ticket.question.prompt}
            </h2>
            <AnswerInput
              key={`${ticket.id}:${inputRevision}`}
              question={ticket.question}
              disabled={
                busy || Boolean(feedback) || expired || Boolean(recovery)
              }
              label="天梯答案选项"
              onAnswer={(value) => void answer(value)}
              feedback={
                feedback
                  ? {
                      correct: feedback.correct,
                      answer: lastAnswer,
                      expected: feedback.answer,
                    }
                  : undefined
              }
            />
            {feedback && (!feedback.correct || error) && (
              <AnswerCard
                title={error ? "请再试一次" : "看看这一处。"}
                action={
                  <button
                    className="button primary"
                    disabled={busy || waitingNext}
                    onClick={advanceFromFeedback}
                  >
                    {waitingNext
                      ? syncState.offline
                        ? "已暂存，联网后继续"
                        : "正在准备下一题…"
                      : error
                        ? "重试"
                        : "继续"}
                    <ArrowRight size={16} />
                  </button>
                }
              >
                <strong className="english">
                  {answerText(ticket.question, feedback.answer)}
                </strong>
                <p>{feedback.explanation}</p>
                {error && <ErrorBox>{error}</ErrorBox>}
              </AnswerCard>
            )}
            {feedback?.correct && !error && (
              <div
                className={
                  "answer-feedback " +
                  (feedback.correct ? "feedback-correct" : "feedback-review")
                }
                role="status"
              >
                <AnswerEffect key={ticket.id} />
                <div className="feedback-title">
                  <CheckCircle2 size={18} />
                  {feedback.correct ? "答对了。" : "看看这一处。"}
                  {feedback.score > 0 && (
                    <span className="answer-score">
                      +{feedback.score} 天梯分
                    </span>
                  )}
                </div>
                {!feedback.correct && (
                  <p className="english">
                    {answerText(ticket.question, feedback.answer)}
                  </p>
                )}
                <p>{feedback.explanation}</p>
                {feedback.bonus_score > 0 && (
                  <p className="combo-score-breakdown">
                    {feedback.repeat_question ? "复习基础" : "基础"}{" "}
                    {feedback.base_score} + 连击奖励 {feedback.bonus_score} · ×
                    {feedback.multiplier.toFixed(1)}
                  </p>
                )}
                {!feedback.correct && feedback.previous_streak > 0 && (
                  <p className="combo-reset-note">
                    连击已重置，读懂这一题再继续。
                  </p>
                )}
              </div>
            )}
            {(busy || waitingNext) && (
              <p className="answer-saving" role="status">
                {syncState.pending
                  ? syncState.offline
                    ? "答案已暂存 · 网络恢复后继续"
                    : waitingNext
                      ? "已答对 · 正在获取下一题…"
                      : "已选中 · 正在判分…"
                  : "正在获取题目…"}
              </p>
            )}
            {waitingNext && syncState.delayed && !syncState.offline && (
              <button
                className="text-button"
                type="button"
                onClick={() => void sync?.flush()}
              >
                重试同步
              </button>
            )}
            <div className="question-actions">
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void changePool()}
              >
                换题池
              </button>
            </div>
          </section>
        ) : (
          <section className="panel ladder-selector" aria-label="选择练习">
            <div className="pool-tabs" role="group" aria-label="选择题池">
              {(Object.keys(POOLS) as Pool[]).map((p) => (
                <button
                  key={p}
                  aria-pressed={pool === p}
                  onClick={() => {
                    setPool(p);
                    setPreview(null);
                  }}
                >
                  {p === "core" ? (
                    <BookOpen size={18} />
                  ) : p === "preview" ? (
                    <Sparkles size={18} />
                  ) : (
                    <Swords size={18} />
                  )}
                  {POOLS[p].label}
                </button>
              ))}
            </div>
            <p className="selector-note">
              {data.joined
                ? `${POOLS[pool].note} · 答对得分`
                : "已退出榜单 · 不计分练习"}
            </p>
            <div className="button-row">
              <button
                className="button primary"
                disabled={busy}
                onClick={() =>
                  void next(pool, data.joined ? "ranked" : "practice")
                }
              >
                {data.joined ? "开始挑战" : "开始练习"}
                <ArrowRight size={16} />
              </button>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void showPreview()}
              >
                预览例题
              </button>
            </div>
          </section>
        )}
      </QuestionHistory>
      {ticket && !boardOpen && !feedback && (expired || recovery) && (
        <AnswerCard
          title={
            recovery?.status === "failed" ? "暂时无法继续" : "正在核对题目"
          }
          action={
            recovery?.status === "failed" || checkingAnswer ? (
              <button
                className="button primary"
                type="button"
                onClick={() =>
                  recovery?.status === "failed"
                    ? void recoverTicket()
                    : void sync?.flush()
                }
              >
                <RefreshCw size={16} /> 重新连接
              </button>
            ) : undefined
          }
        >
          <p role="status">
            {recovery?.status === "failed"
              ? recovery.error
              : checkingAnswer
                ? "正在确认已提交的答案…"
                : "这道题可能已到期，正在向服务器核对。"}
          </p>
          {checkingAnswer ? (
            <Link className="text-button" to="/">
              返回首页
            </Link>
          ) : (
            <button
              className="text-button"
              type="button"
              onClick={exitRecovery}
            >
              返回题池
            </button>
          )}
        </AnswerCard>
      )}
      {preview && !ticket && (
        <section className="panel ladder-preview" aria-label="例题预览">
          <div className="section-title">
            <h2>例题 · {POOLS[preview.pool].label}</h2>
            <button
              className="icon-button"
              aria-label="关闭例题预览"
              onClick={() => setPreview(null)}
            >
              <X size={18} />
            </button>
          </div>
          <h3 className="english">{preview.prompt}</h3>
          <p className="english">{answerText(preview, preview.answer)}</p>
          <p>{preview.explanation}</p>
          <p className="small muted">这道题再练时按复习分计分。</p>
        </section>
      )}
      <Dialog
        open={boardOpen}
        title="榜单与积分"
        onClose={() => setBoardOpen(false)}
      >
        <div className="ladder-board" id="ladder-board">
          <div className="board-summary">
            <span>
              <Coins size={16} /> 本周天梯分{" "}
              <strong>{data.me?.rating || 0}</strong>
            </span>
            <span>{data.participants} 人参与</span>
          </div>
          {error && <ErrorBox>{error}</ErrorBox>}
          <div className="section-title">
            <h2>本周天梯榜</h2>
            <button
              className="icon-button"
              aria-label="刷新天梯榜"
              disabled={busy}
              onClick={() => void refresh().catch((e) => setError(message(e)))}
            >
              <RefreshCw size={17} />
            </button>
          </div>
          {!data.joined ? (
            <section className="board-join" aria-label="参加本周天梯">
              <Empty title="你已退出本周榜单">
                可以恢复参加，继续累计天梯分。
              </Empty>
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void membership(true)}
              >
                恢复参加
              </button>
            </section>
          ) : (
            <ol className="leaderboard-list" aria-label="本周天梯榜">
              {data.leaderboard.map((row) => (
                <li
                  key={row.entry_id}
                  className={row.is_me ? "my-ladder-row" : ""}
                >
                  <span
                    className={`leaderboard-place ${row.rank > 0 && row.rank <= 3 ? "podium" : ""}`}
                  >
                    {row.rank ? "#" + row.rank : "—"}
                  </span>
                  <div className="leaderboard-name">
                    <strong className="leaderboard-title-line">
                      {row.alias}
                      {row.is_me && <span className="me-tag">我</span>}
                      {row.equipped_title &&
                        row.equipped_title in ladderTitles && (
                          <span
                            className={`ladder-title-badge is-${row.equipped_title}`}
                          >
                            {ladderTitles[row.equipped_title].name}
                          </span>
                        )}
                    </strong>
                    <small>
                      {row.rating > 0 ? `${ladderTier(row.rating).name} · ` : ""}
                      {row.best_streak > 0
                        ? `最高 ${row.best_streak} 连击 · `
                        : ""}
                      {!whiteboardSlot &&
                        `预计段位奖励 ${row.projected_reward} 星币`}
                    </small>
                  </div>
                  <strong className="leaderboard-rating">
                    {row.rating}
                    <small>天梯分</small>
                  </strong>
                </li>
              ))}
            </ol>
          )}
          <p className="small muted">
            同分同名次。展示前 20 位，自己的名次以上方提示为准。
          </p>
          {!whiteboardSlot && (
            <>
              <h2>
                赛季奖励 <span data-testid="ladder-points">{data.points}</span>{" "}
                星币
              </h2>
              {data.rewards.length ? (
                data.rewards.slice(0, 12).map((reward) => (
                  <p className="reward-line" key={reward.season_id}>
                    <span>
                      {reward.season_id} · {ladderTier(reward.rating).name}（
                      {reward.rating} 分）
                    </span>
                    <strong>+{reward.points} 币</strong>
                  </p>
                ))
              ) : (
                <p className="small muted">周赛结束后按段位发放星币与头衔称号。</p>
              )}
            </>
          )}
          <details className="ladder-rules">
            <summary>计分与题库说明</summary>
            <p>
              答题计分不限次。新题基础分按同步 / 预习 / 拓展为 10 / 12 / 15，
              本周看过或练过的题再次答对，基础分为 5 / 6 / 8。连续答对从第 2
              题起，每题增加 0.2 倍，最高 2.5 倍，四舍五入计分。
              先出未见题，刷完后循环复习，不按速度加分。
            </p>
            <p>
              答错、放下或过期会中断连击。切换题池不重置，刷新或重新登录可续上，新周从零开始。
              主动退出榜单后可继续不计分练习，恢复参加后继续得分。
            </p>
            <p>
              每周一 00:00（北京时间）开始新一轮，结束后首次访问按段位结算星币与对应头衔称号：
              青铜探险家（1+ 分）20 币、白银守卫者（200+ 分）40 币、黄金领航员（500+
              分）60 币、钻石学霸（1000+ 分）80 币、巅峰传说（2000+ 分）120 币。
              零分不结算，退出期间不参与结算。
            </p>
            <p>
              本周题库共 {data.pools.reduce((n, p) => n + p.total, 0)}{" "}
              题，可循环练习。
            </p>
          </details>
          {data.joined && (
            <button
              className="text-button leave-ladder"
              disabled={busy}
              onClick={() => void membership(false)}
            >
              退出本周榜单
            </button>
          )}
        </div>
      </Dialog>
    </main>
  );
}
