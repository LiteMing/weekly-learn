import { useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Lightbulb,
  PencilLine,
  Send,
  Sparkles,
  Star,
} from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import type { Feedback } from "../shared/content";
import type { WeekResponse } from "../shared/types";
import { api, message } from "./api";
import { Empty, ErrorBox, Loading } from "./components";
import { finished } from "./learning";
import WeekHeader from "./WeekHeader";

export default function Writing() {
  const [data, setData] = useState<WeekResponse | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  useEffect(() => {
    api<WeekResponse>("/week")
      .then(setData)
      .catch((e) => setError(message(e)));
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setError("");
    try {
      setFeedback(
        await api<Feedback>("/ai-grade", {
          method: "POST",
          body: { week_id: data.week.week_id, text, consent },
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <main className="exercise-page">
        <ErrorBox>{error}</ErrorBox>
      </main>
    ) : (
      <Loading />
    );
  if (!data.preview_access && !data.memory?.unlocked)
    return <Navigate to="/memory" replace />;
  if (
    !data.preview_access &&
    ![...data.week.stage1_base, ...data.week.stage2_grammar].every((q) =>
      finished(q, data),
    )
  )
    return (
      <main className="exercise-page">
        <Empty title="先走完前两阶">
          完成词块和句子自检后，再来介绍你的校园。
        </Empty>
        <Link to="/" className="button primary">
          回到本周学习
        </Link>
      </main>
    );
  return (
    <main className="exercise-page writing-page">
      <WeekHeader data={data} stage={3} />
      <section className="panel">
        <span className="eyebrow">
          <Sparkles size={15} /> 第三阶 · 选做微表达
        </span>
        <h1>{data.week.stage3_challenge.title}</h1>
        <p className="writing-prompt">{data.week.stage3_challenge.prompt}</p>
        <details className="writing-help">
          <summary>词块小纸条</summary>
          <div className="word-reference">
            {data.week.stage3_challenge.required_keywords.map((word) => (
              <span className="word-chip english" key={word}>
                {word}
              </span>
            ))}
          </div>
        </details>
        <form onSubmit={submit}>
          <label htmlFor="writing">你的三句话</label>
          <textarea
            id="writing"
            className="writing-input english"
            value={text}
            onChange={(e) => setText(e.target.value)}
            minLength={10}
            maxLength={1200}
            required
            rows={7}
            placeholder={"There is ...\nIt is next to ...\nThere are ..."}
          />
          <div className="writing-meta">
            <span>写学校就好，请不要填写真实姓名、学校全称或联系方式。</span>
            <span>{text.length}/1200</span>
          </div>
          {data.ai_mode === "ai" ? (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              我同意将本次作文发送给老师配置的 AI
              服务获取建议。反馈可能有误，有疑问请问老师。
            </label>
          ) : (
            <div className="mode-note">
              <Lightbulb size={17} />
              基础检查 · 不调用 AI · 不限次数
            </div>
          )}
          {error && <ErrorBox>{error}</ErrorBox>}
          <button
            className="button primary"
            type="submit"
            disabled={
              busy ||
              text.trim().length < 10 ||
              (data.ai_mode === "ai" && !consent) ||
              (data.ai_mode === "ai" && feedback?.remaining === 0)
            }
          >
            {busy
              ? "正在检查…"
              : data.ai_mode === "ai"
                ? "获取 AI 建议"
                : "检查我的句子"}
            <Send size={16} />
          </button>
          <p className="small muted">
            {data.ai_mode === "ai"
              ? "AI 建议每天最多 3 次，反馈有疑问可以请老师看。"
              : "检查句首大写、句末标点及部分 There be 用法。"}
          </p>
        </form>
      </section>
      {feedback && (
        <section className="panel feedback-panel" aria-live="polite">
          <div className="section-title">
            <h2>{feedback.mode === "ai" ? "给你的小纸条" : "基础检查结果"}</h2>
            <span className="badge badge-green">
              {feedback.mode === "ai" ? "AI 建议 · 请核对" : "基础规则反馈"}
            </span>
          </div>
          {(feedback.mode === "ai" || feedback.remaining !== null) && (
            <div className="writing-stars">
              {feedback.mode === "ai" && (
                <>
                  {[0, 1, 2].map((n) => (
                    <Star
                      key={n}
                      size={22}
                      fill={n < feedback.score_stars ? "currentColor" : "none"}
                    />
                  ))}
                </>
              )}
              {feedback.remaining !== null && (
                <span>今天还可获取 {feedback.remaining} 次 AI 建议</span>
              )}
            </div>
          )}
          <div className="feedback-item">
            <CheckCircle2 size={19} />
            <div>
              <h3>已经迈出的一步</h3>
              <p>{feedback.praise}</p>
            </div>
          </div>
          <div className="feedback-item">
            <PencilLine size={19} />
            <div>
              <h3>再检查一个细节</h3>
              <p>{feedback.correction}</p>
            </div>
          </div>
          <div className="feedback-item">
            <Lightbulb size={19} />
            <div>
              <h3>下一小步</h3>
              <p>{feedback.upgrade_tip}</p>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
