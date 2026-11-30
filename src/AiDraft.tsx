import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { api, message } from "./api";
import { ErrorBox } from "./components";

// 教师端 AI 备课草稿：把当周材料变成 JSON 初稿，填入下方编辑器。
// 草稿不落库，必须由教师核对、修改后走既有发布流程。
export default function AiDraft({
  kind,
  onDraft,
}: {
  kind: "week" | "ladder";
  onDraft: (json: string) => void;
}) {
  const [mode, setMode] = useState<"ai" | "off" | null>(null);
  const [limit, setLimit] = useState(0);
  const [material, setMaterial] = useState("");
  const [note, setNote] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [remaining, setRemaining] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    api<{ mode: "ai" | "off"; daily_limit: number }>("/teacher/ai")
      .then((data) => {
        if (!active) return;
        setMode(data.mode);
        setLimit(data.daily_limit);
      })
      .catch(() => setMode("off"));
    return () => {
      active = false;
    };
  }, []);
  async function draft() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{ draft: unknown; remaining: number }>(
        "/teacher/ai/draft",
        {
          method: "POST",
          body: {
            kind,
            material,
            ...(note.trim() ? { note } : {}),
            consent: true,
          },
        },
      );
      onDraft(JSON.stringify(result.draft, null, 2));
      setRemaining(result.remaining);
      setNotice(
        "草稿已填入下方 JSON。它只是初稿：请逐题核对词汇范围、答案、提示与来源，再校验发布。",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="ai-draft">
      <summary>
        <Sparkles size={16} /> 用 AI 起草（可选）
      </summary>
      {mode === "off" ? (
        <div className="mode-note">
          <Sparkles size={18} />
          还没有配置模型服务。可以按 docs/content-authoring.md
          的提示词在别处生成，再把 JSON 粘贴到下方；配置方法见
          docs/deployment.md。
        </div>
      ) : (
        <>
          <p className="muted small">
            把当周教材切片粘贴进来，生成一份初稿填入下方编辑器。草稿必须由你核对后才能发布；今天还可生成{" "}
            {remaining ?? limit} 次。
          </p>
          <label htmlFor={`ai-material-${kind}`}>当周材料</label>
          <textarea
            id={`ai-material-${kind}`}
            className="code-input"
            rows={7}
            maxLength={20000}
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
            placeholder="粘贴本周课本的对话、课文或单词表文字（不超过 20000 字）"
          />
          <label htmlFor={`ai-note-${kind}`}>补充说明（可选）</label>
          <input
            id={`ai-note-${kind}`}
            value={note}
            maxLength={600}
            onChange={(e) => setNote(e.target.value)}
            placeholder="如：本周只教 Section A；week_label 用 U3 · 第 1 周"
          />
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            我确认这段材料有权使用，并同意把它发送给配置的模型服务生成草稿。
          </label>
          <button
            className="button secondary"
            disabled={busy || !consent || material.trim().length < 20}
            onClick={() => void draft()}
          >
            <Sparkles size={16} />
            {busy ? "正在生成…" : "生成草稿并填入下方"}
          </button>
        </>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && (
        <div className="success-box" role="status">
          {notice}
        </div>
      )}
    </details>
  );
}
