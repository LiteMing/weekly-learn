import { useEffect, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import type { SimilarPracticeStatus } from "../shared/similar-practice";
import { api } from "./api";

export default function SimilarPracticeEntry({ weekId }: { weekId: string }) {
  const [status, setStatus] = useState<SimilarPracticeStatus | null>(null);

  useEffect(() => {
    let active = true;
    api<SimilarPracticeStatus>("/similar-practice")
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [weekId]);

  if (!status) return null;
  if (!status.available && !status.queued && !status.working && !status.failed)
    return null;
  return (
    <div className="similar-practice-entry" aria-live="polite">
      {status.available > 0 ? (
        <Link className="button secondary" to="/practice/similar">
          <Sparkles size={17} />
          错点加练 · {status.available} 题
          <ArrowRight size={16} />
        </Link>
      ) : status.queued > 0 || status.working > 0 ? (
        <p className="small muted">
          {status.ai_enabled
            ? "错点加练正在准备中。"
            : "错点加练生成暂未启用。"}
        </p>
      ) : status.failed > 0 ? (
        <p className="small muted">这次错点加练没有生成成功。</p>
      ) : null}
    </div>
  );
}
