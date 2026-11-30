import { useEffect, type CSSProperties } from "react";
import { Flame, Sparkles, TrendingUp, Zap } from "lucide-react";

export type LadderCelebrationEvent = {
  id: string;
  score: number;
  streak: number;
  kind: "correct" | "milestone" | "rank-up";
  rank: number | null;
};

/** Decorative only: score and feedback remain readable without any animation. */
export default function LadderCelebration({
  event,
  onEnd,
}: {
  event: LadderCelebrationEvent | null;
  onEnd: () => void;
}) {
  useEffect(() => {
    if (!event) return;
    const timer = window.setTimeout(onEnd, 1200);
    return () => clearTimeout(timer);
  }, [event?.id]);
  if (!event) return null;
  const celebrate = event.kind !== "correct";
  const Icon =
    event.kind === "rank-up"
      ? TrendingUp
      : event.kind === "milestone"
        ? Flame
        : Zap;
  return (
    <div
      className={`ladder-celebration celebration-${event.kind}`}
      aria-hidden="true"
      data-testid="ladder-celebration"
      data-kind={event.kind}
    >
      <div className="celebration-anchor">
        {celebrate &&
          Array.from({ length: 24 }, (_, index) => {
            const angle = (index / 24) * Math.PI * 2;
            const radius = 66 + (index % 5) * 16;
            return (
              <i
                key={index}
                className="celebration-confetti"
                style={
                  {
                    "--burst-x": `${Math.cos(angle) * radius}px`,
                    "--burst-y": `${Math.sin(angle) * radius + 20}px`,
                    "--piece-turn": `${(index % 2 ? 1 : -1) * (90 + index * 17)}deg`,
                    "--piece-color": [
                      "#0f9d88",
                      "#eab308",
                      "#f97316",
                      "#60a5fa",
                    ][index % 4],
                  } as CSSProperties
                }
              />
            );
          })}
        <div className="celebration-pill">
          <Icon size={22} />
          <strong>
            {event.score > 0 ? `+${event.score}` : `${event.streak} 连击`}
          </strong>
          {event.kind === "rank-up" ? (
            <span>升至第 {event.rank} 名</span>
          ) : event.kind === "milestone" ? (
            <span>
              <Sparkles size={14} />
              {event.streak} 连对！
            </span>
          ) : (
            <span>{event.streak > 1 ? `${event.streak} 连对` : "答对了"}</span>
          )}
        </div>
      </div>
    </div>
  );
}
