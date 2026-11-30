import HomeworkBadge from "./HomeworkBadge";
import {
  BookOpen,
  Check,
  ChevronRight,
  Lightbulb,
  Layers,
  LockKeyhole,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { WeekResponse } from "../shared/types";
import { ArrowLink } from "./components";
import { finished } from "./learning";

export default function WeekHeader({
  data,
  stage,
}: {
  data: WeekResponse;
  stage: "memory" | 1 | 2 | 3;
}) {
  const { week } = data;
  const firstDone = week.stage1_base.every((q) => finished(q, data));
  const all = [...week.stage1_base, ...week.stage2_grammar];
  const done = all.filter((q) => finished(q, data)).length;
  const memoryOpen = Boolean(data.preview_access || data.memory?.unlocked);
  const steps = [
    {
      n: "memory",
      label: "记忆卡片",
      to: "/memory",
      open: true,
      done: Boolean(data.memory?.unlocked),
    },
    {
      n: 1,
      label: week.learning_support ? "选择巩固" : "词块与填空",
      to: "/learn/1",
      open: memoryOpen,
      done: firstDone,
    },
    {
      n: 2,
      label: week.learning_support ? "选词填空" : "语法自检",
      to: "/learn/2",
      open: (memoryOpen && firstDone) || data.preview_access,
      done: done === all.length,
    },
    {
      n: 3,
      label: "微表达",
      to: "/writing",
      open: (memoryOpen && done === all.length) || data.preview_access,
      done: false,
    },
  ];
  return (
    <>
      <section className="unit-card" aria-label="本周单元">
        <div className="unit-meta">
          <span>
            <BookOpen size={14} /> {week.week_label}
          </span>
          <span>
            练习 {done}/{all.length}
          </span>
        </div>
        <p className="unit-title english">{week.unit_title}</p>
        <nav className="unit-steps" aria-label="本周关卡">
          {steps.map((step) =>
            step.open ? (
              <Link
                key={step.n}
                to={step.to}
                aria-current={stage === step.n ? "step" : undefined}
              >
                <span className="step-number">
                  {step.done ? (
                    <Check size={13} />
                  ) : step.n === "memory" ? (
                    <Layers size={12} />
                  ) : (
                    step.n
                  )}
                </span>
                <span className="step-label">
                  {step.label}

                  {step.n === 3 ? <small>选做</small> : <HomeworkBadge />}
                </span>
              </Link>
            ) : (
              <span
                key={step.n}
                className="unit-step-locked"
                aria-disabled="true"
              >
                <LockKeyhole size={12} />
                <span className="step-label">
                  {step.label}
                  {step.n === 3 ? <small>选做</small> : <HomeworkBadge />}
                </span>
              </span>
            ),
          )}
        </nav>
      </section>
      <details className="week-knowledge">
        <summary>
          <Lightbulb size={16} /> 本周知识与目标 <ChevronRight size={15} />
        </summary>
        <div className="knowledge-body">
          <p className="knowledge-focus">{week.focus_summary}</p>
          <h2>我们要学会什么？</h2>
          <ol>
            {week.targets.map((target) => (
              <li key={target}>{target}</li>
            ))}
          </ol>
          <ArrowLink to="/calendar">查看学习日历</ArrowLink>
        </div>
      </details>
    </>
  );
}
