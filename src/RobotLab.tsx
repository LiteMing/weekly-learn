import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Bot,
  Play,
  RotateCcw,
  X,
  Minus,
  Plus,
  Flag,
} from "lucide-react";
import type {
  RobotCommand,
  RobotConfig,
  RobotRun,
  RobotResult,
} from "../shared/robot";
import { robotProgramSchema } from "../shared/robot";
import "./robot.css";
const directions = {
  up: { label: "向上", en: "up", Icon: ArrowUp },
  down: { label: "向下", en: "down", Icon: ArrowDown },
  left: { label: "向左", en: "left", Icon: ArrowLeft },
  right: { label: "向右", en: "right", Icon: ArrowRight },
};
export default function RobotLab({
  config,
  cacheKey,
  saved,
  run,
  onComplete,
}: {
  config: RobotConfig;
  cacheKey: string;
  saved?: RobotRun;
  run: (program: RobotCommand[]) => Promise<RobotRun>;
  onComplete: () => void;
}) {
  const [program, setProgram] = useState<RobotCommand[]>(() => {
    try {
      const draft = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      if (
        Array.isArray(draft) &&
        (draft.length === 0 || robotProgramSchema.safeParse(draft).success)
      )
        return draft;
    } catch {
      /* A stale local draft is optional. */
    }
    return saved?.program || config.starter_program;
  });
  const [running, setRunning] = useState(false),
    [result, setResult] = useState<RobotResult | null>(saved?.result || null);
  const [position, setPosition] = useState(config.start),
    [trace, setTrace] = useState<{ x: number; y: number }[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(program));
    } catch {
      /* Saved server runs still resume when browser storage is unavailable. */
    }
  }, [program, cacheKey]);
  function edit(next: RobotCommand[]) {
    setProgram(next);
    setResult(null);
    setTrace([]);
    setPosition(config.start);
  }
  async function execute() {
    if (running || !program.length) return;
    setRunning(true);
    setResult(null);
    setPosition(config.start);
    setTrace([]);
    try {
      const response = await run(program);
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      for (let i = 0; i < response.result.path.length; i++) {
        if (!live.current) return;
        setPosition(response.result.path[i]);
        setTrace(response.result.path.slice(0, i + 1));
        if (!reduced) await new Promise((resolve) => setTimeout(resolve, 230));
      }
      if (!live.current) return;
      setResult(response.result);
      if (response.result.correct) onComplete();
    } catch {
      /* Parent displays the request error without losing the program. */
    } finally {
      if (live.current) setRunning(false);
    }
  }
  const steps = program.reduce((n, c) => n + c.repeat, 0);
  return (
    <div className="robot-lab">
      <p className="robot-clue english">{config.clue}</p>
      <div
        className="robot-map"
        role="img"
        aria-label={`校园网格，${config.width}列${config.height}行。目的地 ${config.target_label}。机器人起点第${config.start.x + 1}列第${config.start.y + 1}行。`}
        style={{ gridTemplateColumns: `repeat(${config.width},minmax(0,1fr))` }}
      >
        {Array.from({ length: config.width * config.height }, (_, i) => {
          const x = i % config.width,
            y = Math.floor(i / config.width),
            is = (p: { x: number; y: number }) => p.x === x && p.y === y;
          const obstacle = config.obstacles.some(is),
            landmark = config.landmarks.find(is),
            here = is(position),
            target = is(config.target);
          return (
            <div
              key={i}
              className={`robot-cell ${obstacle ? "obstacle" : ""} ${target ? "target" : ""} ${trace.some(is) ? "traced" : ""}`}
            >
              <span className="robot-coordinate">
                {x + 1},{y + 1}
              </span>
              {here ? (
                <Bot className="robot-avatar" size={26} />
              ) : target ? (
                <Flag size={18} />
              ) : null}
              {!obstacle && landmark && (
                <span className="robot-landmark">{landmark.label}</span>
              )}
              {obstacle && <span aria-hidden>▧</span>}
            </div>
          );
        })}
      </div>
      <div className="robot-destination">
        <Flag size={15} /> 目的地：<strong>{config.target_label}</strong>
      </div>
      <div className="robot-program-heading">
        <h2>我的指令</h2>
        <span>
          {program.length}/12 条 · {steps} 步
        </span>
      </div>
      <div className="robot-program" aria-label="程序指令">
        {!program.length && (
          <span className="robot-empty">点方向，排出路线</span>
        )}
        {program.map((command, index) => {
          const { Icon, label } = directions[command.direction];
          return (
            <div className="robot-command" key={index}>
              <span>{index + 1}</span>
              <Icon size={18} />
              <strong>{label}</strong>
              {config.allow_repeat && (
                <>
                  <button
                    aria-label={`第${index + 1}条减少一次`}
                    disabled={running || command.repeat <= 1}
                    onClick={() =>
                      edit(
                        program.map((c, j) =>
                          j === index ? { ...c, repeat: c.repeat - 1 } : c,
                        ),
                      )
                    }
                  >
                    <Minus size={14} />
                  </button>
                  <b>×{command.repeat}</b>
                  <button
                    aria-label={`第${index + 1}条增加一次`}
                    disabled={running || command.repeat >= 6 || steps >= 40}
                    onClick={() =>
                      edit(
                        program.map((c, j) =>
                          j === index ? { ...c, repeat: c.repeat + 1 } : c,
                        ),
                      )
                    }
                  >
                    <Plus size={14} />
                  </button>
                </>
              )}
              <button
                aria-label={`删除第${index + 1}条指令`}
                disabled={running}
                onClick={() => edit(program.filter((_, j) => j !== index))}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="robot-directions">
        {Object.entries(directions).map(([direction, { label, en, Icon }]) => (
          <button
            key={direction}
            disabled={running || program.length >= 12 || steps >= 40}
            onClick={() =>
              edit([
                ...program,
                {
                  direction: direction as RobotCommand["direction"],
                  repeat: 1,
                },
              ])
            }
          >
            <Icon size={22} />
            <span>
              {label}
              <small>{en}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="robot-run-actions">
        <button
          className="robot-reset"
          disabled={running || !program.length}
          onClick={() => edit([])}
        >
          <RotateCcw size={17} />
          清空
        </button>
        <button
          className="button primary"
          disabled={running || !program.length}
          onClick={() => void execute()}
        >
          <Play size={18} />
          {running ? "运行中…" : "运行"}
        </button>
      </div>
      {result && (
        <p
          className={`robot-result ${result.correct ? "success" : ""}`}
          role="status"
        >
          {result.message}
        </p>
      )}
    </div>
  );
}
