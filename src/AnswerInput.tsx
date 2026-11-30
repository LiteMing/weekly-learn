import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, X, XCircle } from "lucide-react";
import type { Answer, AnswerShape } from "../shared/answers";
import { whiteboardSlot } from "./whiteboard-context";
import "./drag.css";

// A press that travels less than this many pixels stays an ordinary click.
const DRAG_THRESHOLD = 6;

type DragSource =
  | { kind: "cloze"; word: string }
  | { kind: "bank"; token: number }
  | { kind: "placed"; token: number };

type Ghost = {
  source: DragSource;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: string;
  host: Element;
};

type Session = { abort: () => void; stop: () => void };

/**
 * Pointer-event dragging shared by mouse, touch and pen. Drop targets are any
 * element inside `root` carrying `data-drop="<id>"`; `accepts` decides whether
 * the dragged source may land on that id and `onDrop` applies the result.
 */
function useTokenDrag({
  disabled,
  accepts,
  onDrop,
}: {
  disabled: boolean;
  accepts: (source: DragSource, target: string) => boolean;
  onDrop: (source: DragSource, target: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ disabled, accepts, onDrop });
  latest.current = { disabled, accepts, onDrop };
  const session = useRef<Session | null>(null);
  const dragged = useRef(false);
  const timer = useRef(0);
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const targetAt = (x: number, y: number, source: DragSource) => {
    const hit = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-drop]");
    const id =
      hit && root.current?.contains(hit) ? hit.dataset.drop : undefined;
    return id && latest.current.accepts(source, id) ? id : null;
  };

  const press = (
    event: ReactPointerEvent<HTMLElement>,
    source: DragSource,
    label: string,
  ) => {
    dragged.current = false;
    if (
      latest.current.disabled ||
      session.current ||
      (!event.isPrimary && whiteboardSlot === null) ||
      event.button !== 0
    )
      return;
    const el = event.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const rect = el.getBoundingClientRect();
    const fontSize = getComputedStyle(el).fontSize;
    const host = el.closest(".app-root") ?? document.body;
    let started = false;
    let cancelled = false;
    const hide = () => {
      setGhost(null);
      setOver(null);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId || cancelled) return;
      if (!started) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD)
          return;
        started = true;
        dragged.current = true;
        try {
          // Keeps the drag alive when the pointer leaves the window.
          el.setPointerCapture(pointerId);
        } catch {
          // The pointer is already gone; pointerup/cancel will clean up.
        }
      }
      setOver(targetAt(e.clientX, e.clientY, source));
      setGhost({
        source,
        label,
        x: e.clientX - (startX - rect.left),
        y: e.clientY - (startY - rect.top),
        width: rect.width,
        height: rect.height,
        fontSize,
        host,
      });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      if (session.current === current) session.current = null;
      if (started) {
        // The browser may still fire a click on the source after the drag; it
        // is ignored until the next press, or shortly after if none arrives.
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          dragged.current = false;
        }, 400);
      }
      hide();
    };
    // Gives up the drag but keeps listening until the pointer is released, so
    // the release cannot be mistaken for a click.
    const abort = () => {
      cancelled = true;
      hide();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const target =
        started && !cancelled ? targetAt(e.clientX, e.clientY, source) : null;
      stop();
      if (target) latest.current.onDrop(source, target);
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId === pointerId) stop();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && started) abort();
    };
    const current: Session = { abort, stop };
    session.current = current;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
  };

  useEffect(() => {
    if (disabled) session.current?.abort();
  }, [disabled]);
  useEffect(
    () => () => {
      session.current?.stop();
      window.clearTimeout(timer.current);
    },
    [],
  );
  const dragging = ghost !== null;
  useEffect(() => {
    if (!dragging) return;
    const html = document.documentElement;
    html.classList.add("is-token-dragging");
    return () => html.classList.remove("is-token-dragging");
  }, [dragging]);

  return {
    root,
    over,
    source: ghost?.source ?? null,
    press,
    /** True for the click a browser fires on the source right after a drag. */
    wasDrag: (event: ReactMouseEvent) => event.detail > 0 && dragged.current,
    layer: ghost
      ? createPortal(
          <span
            className="word-token english drag-ghost"
            aria-hidden="true"
            style={{
              transform: `translate3d(${ghost.x}px, ${ghost.y}px, 0)`,
              width: ghost.width,
              height: ghost.height,
              fontSize: ghost.fontSize,
            }}
          >
            {ghost.label}
          </span>,
          ghost.host,
        )
      : null,
  };
}

export default function AnswerInput({
  question,
  disabled,
  onAnswer,
  initialValues = [],
  label = "答案选项",
  feedback,
}: {
  question: AnswerShape;
  disabled: boolean;
  onAnswer: (answer: Answer) => void;
  initialValues?: string[];
  label?: string;
  feedback?: { correct: boolean; answer: Answer; expected?: Answer };
}) {
  const [selected, setSelected] = useState("");
  const [values, setValues] = useState<string[]>(initialValues);
  const [order, setOrder] = useState<number[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  // Selector of the token that should hold focus after a keyboard edit.
  const [refocus, setRefocus] = useState<string | null>(null);
  const empty =
    question.type === "cloze"
      ? question.options.findIndex((_, i) => !values[i])
      : -1;
  const active = editing ?? empty;
  const fillGap = (word: string) => {
    if (question.type !== "cloze" || active < 0) return;
    const next = Array.from({ length: question.options.length }, (_, i) =>
      i === active ? word : values[i] || "",
    );
    setValues(next);
    setEditing(null);
    if (next.every(Boolean)) onAnswer(next);
  };
  // Submits the moment the last token goes in; removing or reordering never does.
  const placeOrder = (next: number[]) => {
    if (question.type !== "order") return;
    setOrder(next);
    if (next.length > order.length && next.length === question.tokens.length)
      onAnswer(next.map((index) => question.tokens[index]));
  };
  const drag = useTokenDrag({
    disabled,
    accepts: (source, target) => {
      if (source.kind === "cloze") return target === "gap";
      if (source.kind === "bank")
        return target === "slot" || target.startsWith("placed:");
      if (target === "bank") return true;
      const from = order.indexOf(source.token);
      if (target === "slot") return from !== order.length - 1;
      return target.startsWith("placed:") && Number(target.slice(7)) !== from;
    },
    onDrop: (source, target) => {
      if (source.kind === "cloze") return fillGap(source.word);
      const next = order.filter((token) => token !== source.token);
      if (target !== "bank")
        next.splice(
          target === "slot" ? next.length : Number(target.slice(7)),
          0,
          source.token,
        );
      placeOrder(next);
    },
  });
  useEffect(() => {
    if (!refocus) return;
    drag.root.current?.querySelector<HTMLElement>(refocus)?.focus();
    setRefocus(null);
  }, [refocus]);
  const onPlacedKey = (event: ReactKeyboardEvent, i: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const to = i + (event.key === "ArrowLeft" ? -1 : 1);
      if (to < 0 || to >= order.length) return;
      const next = [...order];
      [next[i], next[to]] = [next[to], next[i]];
      placeOrder(next);
      setRefocus(`[data-placed="${order[i]}"]`);
    } else if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      const next = order.filter((_, n) => n !== i);
      placeOrder(next);
      setRefocus(
        next.length
          ? `[data-placed="${next[Math.min(i, next.length - 1)]}"]`
          : `[data-bank="${order[i]}"]`,
      );
    }
  };
  if (question.type === "choice")
    return (
      <div className="options" role="group" aria-label={label}>
        {question.options.map((option, i) => {
          const outcome =
            feedback &&
            (option === feedback.expected ||
              (feedback.correct && option === feedback.answer))
              ? "correct"
              : feedback && !feedback.correct && option === feedback.answer
                ? "wrong"
                : "";
          return (
            <button
              key={option}
              className={`option ${selected === option ? "selected" : ""} ${outcome ? `option-${outcome}` : ""}`}
              aria-pressed={selected === option}
              disabled={disabled}
              onClick={() => {
                setSelected(option);
                onAnswer(option);
              }}
            >
              <span className="option-letter">
                {String.fromCharCode(65 + i)}
              </span>
              <span className="english">{option}</span>
              {outcome && (
                <span
                  className="option-outcome"
                  aria-label={outcome === "correct" ? "正确" : "需要订正"}
                >
                  {outcome === "correct" ? (
                    <CheckCircle2 size={19} />
                  ) : (
                    <XCircle size={19} />
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  if (question.type === "cloze") {
    return (
      <div className="cloze-question" ref={drag.root}>
        <p className="cloze-sentence english" aria-label="补全句子">
          {question.segments.map((part, i) => (
            <Fragment key={i}>
              {part}
              {i < question.options.length && (
                <button
                  className={`cloze-gap ${i === active ? "active" : ""} ${values[i] ? "filled" : ""}${i === active && drag.over === "gap" ? " drop-target" : ""}`}
                  aria-label={`第 ${i + 1} 空${values[i] ? `：${values[i]}` : "，待填写"}`}
                  aria-current={i === active ? "step" : undefined}
                  disabled={disabled || (!values[i] && i !== empty)}
                  data-drop={i === active ? "gap" : undefined}
                  onClick={() => setEditing(i)}
                >
                  {values[i] || "___"}
                </button>
              )}
            </Fragment>
          ))}
        </p>
        {active >= 0 && (
          <>
            <p className="cloze-step" aria-live="polite">
              第 {active + 1} / {question.options.length} 空
            </p>
            <div
              className="cloze-options"
              role="group"
              aria-label={`第 ${active + 1} 空选项`}
            >
              {question.options[active].map((word) => (
                <button
                  key={word}
                  className={`word-token english${drag.source?.kind === "cloze" && drag.source.word === word ? " dragging" : ""}`}
                  disabled={disabled}
                  onPointerDown={(event) =>
                    drag.press(event, { kind: "cloze", word }, word)
                  }
                  onClick={(event) => {
                    if (!drag.wasDrag(event)) fillGap(word);
                  }}
                >
                  {word}
                </button>
              ))}
            </div>
          </>
        )}
        {drag.layer}
      </div>
    );
  }
  const isSource = (kind: "bank" | "placed", token: number) =>
    drag.source?.kind === kind && drag.source.token === token;
  // Where the dragged token lands relative to the placed token under it.
  const marker = (i: number) => {
    if (drag.over !== `placed:${i}` || !drag.source) return "";
    const from =
      drag.source.kind === "placed" ? order.indexOf(drag.source.token) : -1;
    return from >= 0 && from < i ? " drop-after" : " drop-before";
  };
  return (
    <div className="order-question" ref={drag.root}>
      <div
        className={`answer-slot${drag.over === "slot" || drag.over?.startsWith("placed:") ? " drop-target" : ""}`}
        aria-label="已排列的句子"
        data-drop="slot"
      >
        {!order.length && <span className="muted">依次点词块，组成句子</span>}
        {order.map((tokenIndex, i) => (
          <button
            key={tokenIndex}
            className={`word-token placed english${isSource("placed", tokenIndex) ? " dragging" : ""}${marker(i)}`}
            disabled={disabled}
            aria-label={`移除第 ${i + 1} 个词块 ${question.tokens[tokenIndex]}`}
            aria-keyshortcuts="ArrowLeft ArrowRight Backspace Delete"
            data-drop={`placed:${i}`}
            data-placed={tokenIndex}
            onPointerDown={(event) =>
              drag.press(
                event,
                { kind: "placed", token: tokenIndex },
                question.tokens[tokenIndex],
              )
            }
            onKeyDown={(event) => onPlacedKey(event, i)}
            onClick={(event) => {
              if (!drag.wasDrag(event))
                placeOrder(order.filter((_, n) => n !== i));
            }}
          >
            {question.tokens[tokenIndex]}
            <X size={12} />
          </button>
        ))}
      </div>
      <div
        className={`token-bank${drag.over === "bank" ? " drop-target" : ""}`}
        role="group"
        aria-label="可选词块"
        data-drop="bank"
      >
        {question.tokens.map((token, i) => (
          <button
            key={i}
            className={`word-token english ${order.includes(i) ? "used" : ""}${isSource("bank", i) ? " dragging" : ""}`}
            disabled={disabled || order.includes(i)}
            data-bank={i}
            onPointerDown={(event) =>
              drag.press(event, { kind: "bank", token: i }, token)
            }
            onClick={(event) => {
              if (!drag.wasDrag(event)) placeOrder([...order, i]);
            }}
          >
            {token}
          </button>
        ))}
      </div>
      {drag.layer}
    </div>
  );
}
