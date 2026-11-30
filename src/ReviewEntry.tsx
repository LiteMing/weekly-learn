import { useEffect, useState } from "react";
import { ChevronRight, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import type { ReviewItem, ReviewResponse } from "../shared/review";
import { api } from "./api";

// 固定放在学习足迹中，数量只作为提示，不在刷题页额外打断。
export default function ReviewEntry() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  useEffect(() => {
    let active = true;
    api<ReviewResponse>("/review")
      .then((data) => {
        if (active) setItems(data.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const open =
    items?.filter((item) => item.status === "due" || item.status === "retry")
      .length ?? 0;
  const done = items?.filter((item) => item.status === "done").length ?? 0;
  return (
    <Link className="learning-tool" to="/review" data-testid="review-entry">
      <span className="learning-tool-icon">
        <RotateCcw size={17} />
      </span>
      <span className="learning-tool-copy">
        <strong>错点回访</strong>
        <small>
          {!items
            ? "往期错题再确认"
            : open
              ? `之前有 ${open} 个点，再确认一下`
              : items.length
                ? `本次回访已完成 ${done}/${items.length}`
                : "暂无待回访错点"}
        </small>
      </span>
      <ChevronRight size={16} />
    </Link>
  );
}
