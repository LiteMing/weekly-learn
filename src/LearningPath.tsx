import HomeworkBadge from "./HomeworkBadge";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Flame,
  Footprints,
  LibraryBig,
  LockKeyhole,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import type { LearningPath } from "../shared/learning-path";
import type { MemorySummary } from "../shared/memory";
import type { WeekResponse } from "../shared/types";
import { finished } from "./learning";
import { api, message } from "./api";
import { useAnswerSync } from "./AnswerSync";

type SavedProgress = {
  weekId: string;
  memory?: MemorySummary;
  weekDone?: number;
  weekTotal?: number;
};

export function publishProgress(progress: SavedProgress) {
  window.dispatchEvent(
    new CustomEvent("learning-progress-saved", { detail: progress }),
  );
}

export function publishWeekProgress(data: WeekResponse) {
  const questions = [...data.week.stage1_base, ...data.week.stage2_grammar];
  publishProgress({
    weekId: data.week.week_id,
    memory: data.memory,
    weekDone: questions.filter((q) => finished(q, data)).length,
    weekTotal: questions.length,
  });
}

const PathContext = createContext<{
  data: LearningPath | null;
  error: string;
  refresh: () => Promise<void>;
}>({ data: null, error: "", refresh: async () => {} });

export function LearningPathProvider({
  studentId,
  children,
}: {
  studentId: string | null;
  children: ReactNode;
}) {
  const sync = useAnswerSync();
  const [state, setState] = useState<{
    studentId: string | null;
    data: LearningPath | null;
    error: string;
  }>({ studentId: null, data: null, error: "" });
  const stateRef = useRef(state);
  stateRef.current = state;
  const version = useRef(0);
  const { pathname } = useLocation();
  const refresh = useCallback(async () => {
    const current = ++version.current;
    if (!studentId) return;
    const hasPendingNonLadder = sync
      ?.entries()
      .some((entry) => !entry.endpoint.startsWith("/ladder/"));
    if (
      hasPendingNonLadder &&
      !navigator.onLine &&
      stateRef.current.studentId === studentId &&
      stateRef.current.data
    )
      return;
    try {
      if (hasPendingNonLadder && sync)
        await sync.drain((endpoint) => !endpoint.startsWith("/ladder/"));
      if (current !== version.current) return;
      const stillPending = sync
        ?.entries()
        .some((entry) => !entry.endpoint.startsWith("/ladder/"));
      if (
        stillPending &&
        stateRef.current.studentId === studentId &&
        stateRef.current.data
      )
        return;
      const data = await api<LearningPath>("/learning-path");
      if (current === version.current) setState({ studentId, data, error: "" });
    } catch (e) {
      if (current === version.current)
        setState((previous) => ({
          studentId,
          data: previous.studentId === studentId ? previous.data : null,
          error: message(e),
        }));
    }
  }, [studentId, sync]);
  useEffect(() => {
    void refresh();
    return () => {
      ++version.current;
    };
  }, [refresh, pathname]);
  useEffect(() => {
    if (!studentId) return;
    const update = () => {
      void refresh();
    };
    const saved = (event: Event) => {
      const progress = (event as CustomEvent<SavedProgress>).detail;
      setState((state) => {
        const previous = state.data;
        if (
          state.studentId !== studentId ||
          previous?.week_id !== progress.weekId
        )
          return state;
        const memory = progress.memory ?? previous.memory;
        const weekDone = progress.weekDone ?? previous.week_done;
        const weekTotal = progress.weekTotal ?? previous.week_total;
        const ready =
          memory.unlocked && weekTotal > 0 && weekDone === weekTotal;
        return {
          ...state,
          data: {
            ...previous,
            memory,
            week_done: weekDone,
            week_total: weekTotal,
            ladder_unlocked: Boolean(previous.preview_access || ready),
            review_unlocked: Boolean(
              previous.preview_access || (ready && previous.ladder_done > 0),
            ),
          },
        };
      });
    };
    window.addEventListener("learning-path-changed", update);
    window.addEventListener("learning-answer-recovered", update);
    window.addEventListener("learning-progress-saved", saved);
    window.addEventListener("focus", update);
    return () => {
      window.removeEventListener("learning-path-changed", update);
      window.removeEventListener("learning-answer-recovered", update);
      window.removeEventListener("learning-progress-saved", saved);
      window.removeEventListener("focus", update);
    };
  }, [refresh, studentId]);
  const sameStudent = state.studentId === studentId;
  return (
    <PathContext.Provider
      value={{
        data: sameStudent ? state.data : null,
        error: sameStudent ? state.error : "",
        refresh,
      }}
    >
      {children}
    </PathContext.Provider>
  );
}

export const useLearningPath = () => useContext(PathContext);

export function LearningNavigation() {
  const { data } = useLearningPath();
  const { pathname } = useLocation();
  const inWeek =
    pathname === "/" ||
    pathname.startsWith("/learn/") ||
    pathname === "/memory" ||
    pathname === "/writing" ||
    pathname === "/practice/similar";
  const inReview = ["/progress", "/calendar", "/review"].includes(pathname);
  const steps = [
    {
      id: "week",
      label: "本周学习",
      to: "/",
      icon: BookOpen,
      open: true,
      done: Boolean(
        data && data.week_total > 0 && data.week_done === data.week_total,
      ),
      active: inWeek,
      hint: "",
    },
    {
      id: "ladder",
      label: "刷题天梯",
      to: "/ladder",
      icon: Flame,
      open: data?.ladder_unlocked,
      done: Boolean(data && data.ladder_done > 0),
      active: pathname === "/ladder",
      hint: "完成本周练习后解锁",
    },
    {
      id: "review",
      label: "学习回顾",
      to: "/progress",
      icon: Footprints,
      open: data?.review_unlocked,
      done: false,
      active: inReview,
      hint: data?.ladder_unlocked
        ? "完成一道天梯题后解锁"
        : "完成本周练习和一道天梯题后解锁",
    },
    {
      id: "columns",
      label: "学习专栏",
      to: "/columns",
      icon: LibraryBig,
      open: true,
      done: false,
      active: pathname === "/columns" || pathname.startsWith("/columns/"),
      hint: "",
    },
  ];
  return (
    <nav className="student-navigation" aria-label="主导航">
      {steps.map((step, index) => (
        <div className="path-node" key={step.id}>
          {index > 0 && index < 3 && (
            <span
              className={`path-arrow path-arrow-${index} ${step.open ? "ready" : ""}`}
              aria-hidden="true"
            >
              <svg width="8" height="10" viewBox="0 0 8 10">
                <path d="M0 0 8 5 0 10Z" fill="currentColor" />
              </svg>
            </span>
          )}
          {step.open ? (
            <Link
              to={step.to}
              className={`path-step ${step.active ? "active" : ""}`}
              aria-current={step.active ? "page" : undefined}
              data-testid={`learning-step-${step.id}`}
            >
              <span className="student-nav-icon">
                <step.icon size={21} aria-hidden="true" />
                {step.done && (
                  <Check className="path-state" size={10} aria-hidden="true" />
                )}
              </span>
              <span>{step.label}</span>
              {step.id === "week" && <HomeworkBadge />}
            </Link>
          ) : (
            <span
              className={`path-step locked ${step.active ? "active" : ""}`}
              aria-disabled="true"
              aria-current={step.active ? "page" : undefined}
              title={step.hint}
              data-testid={`learning-step-${step.id}`}
            >
              <span className="student-nav-icon">
                <step.icon size={21} aria-hidden="true" />
                <LockKeyhole
                  className="path-state"
                  size={10}
                  aria-hidden="true"
                />
              </span>
              <span>{step.label}</span>
              <span className="sr-only">，{step.hint}</span>
            </span>
          )}
        </div>
      ))}
    </nav>
  );
}

export function LearningGate({
  step,
  children,
}: {
  step: "ladder" | "review";
  children: ReactNode;
}) {
  const { data, error, refresh } = useLearningPath();
  if (!data)
    return (
      <main className="page path-gate" aria-live="polite">
        <p>{error || "正在读取学习进度…"}</p>
        {error && (
          <button className="button secondary" onClick={() => void refresh()}>
            重试
          </button>
        )}
      </main>
    );
  if (step === "ladder" ? data.ladder_unlocked : data.review_unlocked)
    return children;
  const needsWeek = !data.ladder_unlocked;
  const needsMemory = !data.preview_access && !data.memory.unlocked;
  return (
    <main className="page path-gate">
      <LockKeyhole size={24} aria-hidden="true" />
      <h1>
        {needsMemory
          ? "先完成记忆卡片"
          : needsWeek
            ? "先完成本周练习"
            : "去天梯练一道题"}
      </h1>
      <p>
        {needsMemory
          ? `本周已通过 ${data.memory.passed}/${data.memory.required} 张记忆卡片，达标后继续练习。`
          : needsWeek
            ? `本周已完成 ${data.week_done}/${data.week_total} 题，完成后解锁天梯。`
            : "完成一道天梯题，就可以进入学习回顾。"}
      </p>
      <Link
        className="button primary"
        to={needsMemory ? "/memory" : needsWeek ? "/" : "/ladder"}
      >
        {needsMemory ? "去记忆卡片" : needsWeek ? "继续本周学习" : "进入天梯"}
        <ArrowRight size={16} />
      </Link>
      <Link className="text-link path-calendar" to="/calendar">
        查看学习日历
      </Link>
    </main>
  );
}
