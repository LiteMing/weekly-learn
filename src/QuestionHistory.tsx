import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Lightbulb } from "lucide-react";
import { answerText, type Answer, type AnswerShape } from "../shared/answers";
import { whiteboardSlot } from "./whiteboard-context";
import "./question-history.css";

export type AnsweredQuestion = {
  id: string;
  question: AnswerShape & { prompt: string; tag: string; source_note: string };
  answer: Answer;
  expected: Answer;
  explanation: string;
  correct: boolean;
};

// Keep the live question mounted while its read-only history is shown. In
// particular, unsubmitted cloze gaps and ordering tokens must survive a review.
export default function QuestionHistory({
  entries,
  currentId,
  disabled = false,
  onPauseChange,
  children,
}: {
  entries: AnsweredQuestion[];
  currentId?: string;
  disabled?: boolean;
  onPauseChange: (paused: boolean) => void;
  children: ReactNode;
}) {
  const available = entries.filter((entry) => entry.id !== currentId);
  const [selected, setSelected] = useState<string | null>(null);
  const [touching, setTouching] = useState(false);
  const index = available.findIndex((entry) => entry.id === selected);
  const entry = available[index];
  const reviewing = Boolean(entry);
  const live = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const wasReviewing = useRef(false);
  const suppressClickUntil = useRef(0);
  const gesture = useRef<{
    pointer: number;
    x: number;
    y: number;
    axis: "pending" | "horizontal" | "vertical";
  } | null>(null);

  useEffect(() => {
    onPauseChange(reviewing || touching);
  }, [onPauseChange, reviewing, touching]);
  useEffect(() => {
    if (reviewing) title.current?.focus({ preventScroll: true });
    else if (wasReviewing.current)
      live.current
        ?.querySelector<HTMLElement>(".question-prompt")
        ?.focus({ preventScroll: true });
    wasReviewing.current = reviewing;
  }, [entry?.id, reviewing]);

  const previous = () => {
    if (disabled) return;
    const target = reviewing ? index - 1 : available.length - 1;
    if (target >= 0) setSelected(available[target].id);
  };
  const forward = () => {
    if (disabled || !reviewing) return;
    setSelected(available[index + 1]?.id ?? null);
  };
  const finishGesture = () => {
    gesture.current = null;
    setTouching(false);
  };
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary || whiteboardSlot !== null)
      suppressClickUntil.current = 0;
    if (!event.isPrimary && whiteboardSlot === null) {
      finishGesture();
      return;
    }
    const target = event.target as HTMLElement;
    // Draggable words own their pointer stream. Controls other than ordinary
    // choice options likewise retain their native interaction.
    if (
      disabled ||
      !available.length ||
      event.button !== 0 ||
      target.closest(
        ".word-token, .cloze-gap, input, textarea, select, a, summary, [contenteditable], button:not(.option)",
      )
    )
      return;
    gesture.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      axis: "pending",
    };
    setTouching(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (!start || start.pointer !== event.pointerId || disabled) return;
    const dx = Math.abs(event.clientX - start.x);
    const dy = Math.abs(event.clientY - start.y);
    if (start.axis === "pending" && Math.max(dx, dy) >= 12) {
      start.axis = dx > dy * 1.4 ? "horizontal" : "vertical";
      if (start.axis === "horizontal")
        event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (start.axis === "horizontal") event.preventDefault();
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (!start || start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.axis === "horizontal") {
      // Prevent the click synthesized after a drag on a choice option from
      // submitting an answer. Keyboard activation (detail === 0) stays usable.
      suppressClickUntil.current = performance.now() + 500;
      event.preventDefault();
      event.stopPropagation();
      if (
        !disabled &&
        Math.abs(dx) >= 64 &&
        Math.abs(dx) > Math.abs(dy) * 1.4
      ) {
        if (dx < 0) previous();
        else forward();
      }
    }
    finishGesture();
  };

  return (
    <div
      className="question-history"
      data-testid="question-history"
      onPointerDownCapture={press}
      onPointerMoveCapture={move}
      onPointerUpCapture={release}
      onPointerCancelCapture={finishGesture}
      onLostPointerCapture={(event) => {
        // Touch starts with implicit capture on the pressed child. Taking
        // capture on this wrapper releases that child; it does not end the swipe.
        if (event.target === event.currentTarget) finishGesture();
      }}
      onClickCapture={(event) => {
        if (
          event.detail > 0 &&
          performance.now() < suppressClickUntil.current
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && reviewing) {
          event.preventDefault();
          setSelected(null);
        }
      }}
    >
      {available.length > 0 && (
        <nav className="history-navigation" aria-label="题目回看">
          <button
            type="button"
            onClick={previous}
            disabled={disabled || (reviewing && index === 0)}
          >
            <ArrowLeft size={15} /> 上一题解析
          </button>
          {reviewing ? (
            <button type="button" onClick={() => setSelected(null)}>
              回到当前题 <ArrowRight size={15} />
            </button>
          ) : (
            <span>左滑回看</span>
          )}
        </nav>
      )}
      <div ref={live} className="question-live" hidden={reviewing}>
        {children}
      </div>
      {entry && (
        <section
          className="question-card history-question"
          aria-label="已答题目解析"
        >
          <div className="question-meta">
            <span className="badge badge-neutral">{entry.question.tag}</span>
            <span className="muted small" aria-live="polite">
              回看 {index + 1} / {available.length}
            </span>
          </div>
          <h2 ref={title} tabIndex={-1} className="question-prompt english">
            {entry.question.prompt}
          </h2>
          <div className="history-answer">
            <span>
              {entry.correct ? (
                <CheckCircle2 size={16} />
              ) : (
                <Lightbulb size={16} />
              )}{" "}
              你的作答{entry.correct ? " · 答对" : " · 待巩固"}
            </span>
            <p className="english">
              {answerText(entry.question, entry.answer)}
            </p>
          </div>
          <div className="answer-feedback feedback-correct">
            <div className="feedback-title">正确答案与解析</div>
            <p className="english">
              {answerText(entry.question, entry.expected)}
            </p>
            <p>{entry.explanation}</p>
          </div>
          <div className="history-review-footer">
            {index < available.length - 1 ? (
              <button type="button" onClick={forward} disabled={disabled}>
                下一题解析 <ArrowRight size={15} />
              </button>
            ) : (
              <span>右滑返回当前题</span>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
