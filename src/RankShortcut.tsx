import { ArrowUpRight, Flame, Shield, Trophy } from "lucide-react";
import {
  comboMultiplierTenths,
  ladderTier,
  type LadderOverview,
  type PlayMode,
} from "../shared/ladder";

export default function RankShortcut({
  data,
  onShowBoard,
  mode = "ranked",
}: {
  data: LadderOverview;
  onShowBoard: () => void;
  mode?: PlayMode;
}) {
  const combo = data.combo[mode];
  const rating = data.me?.rating || 0;
  const tier = ladderTier(rating);
  const progress = data.rank_progress;
  const title = !data.joined
    ? "暂未参加天梯"
    : !progress?.rank
      ? "暂未上榜"
      : `${progress.tied ? "并列" : "当前"}第 ${progress.rank} 名`;
  const detail = !data.joined
    ? "自由练习不限次"
    : !progress?.rank
      ? "答对一道计分题即可上榜"
      : progress.rank === 1
        ? progress.tied
          ? "目前并列领先"
          : "当前领先"
        : `再得 ${progress.points_to_advance} 天梯分，可并列第 ${progress.target_rank} 名`;
  const improves =
    progress?.next_question_rank &&
    (!progress.rank || progress.next_question_rank < progress.rank);
  return (
    <>
      <section className="ladder-arena" aria-label="天梯概览">
        <div className="arena-heading">
          <h1>
            <Trophy size={16} />
            刷题天梯
          </h1>
          <span className="arena-season">
            {data.cohort === "demo" && !data.season.id.startsWith("whiteboard-")
              ? "演示榜 · "
              : ""}
            {data.season.id.startsWith("whiteboard-")
              ? "同屏挑战"
              : `${data.season.id} 周赛`}
          </span>
        </div>
        <div className="arena-stats">
          <div className="arena-score">
            <span className="arena-tier">
              <Shield size={13} />
              {tier.name}
            </span>
            <div className="arena-score-line">
              <strong
                key={rating}
                className="rank-score-value"
                data-testid="arena-score"
              >
                {rating}
              </strong>
              <span>天梯分</span>
            </div>
          </div>
          <div
            className={`arena-combo ${combo.current > 0 ? "combo-active" : ""}`}
            data-testid="ladder-combo"
            data-mode={mode}
          >
            <span className="arena-combo-label">
              {mode === "practice" ? "练习连击" : "连续答对"}
            </span>
            <div className="arena-combo-count" key={`${mode}-${combo.current}`}>
              <Flame size={25} />
              <strong>{combo.current}</strong>
              <span>连击</span>
            </div>
            <span className="arena-multiplier">
              {mode === "ranked"
                ? `下一击 ×${(comboMultiplierTenths(combo.current + 1) / 10).toFixed(1)}`
                : "不计分 · 放心练"}
            </span>
          </div>
        </div>
        <div className="arena-progress-copy">
          <span>
            {tier.next
              ? `再得 ${tier.next.minimum - rating} 分 · ${tier.next.name}`
              : "巅峰段位已达成"}
          </span>
          <span>最高 {combo.best} 连击</span>
        </div>
        <div
          className="arena-progress-track"
          role="meter"
          aria-label="段位进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(tier.progress * 100)}
          aria-valuetext={`${tier.name}，${rating} 天梯分`}
        >
          <span style={{ transform: `scaleX(${tier.progress})` }} />
        </div>
      </section>
      <section
        className="rank-shortcut ladder-radar"
        aria-label="排名快捷提示"
        data-testid="rank-shortcut"
      >
        <span className="rank-shortcut-icon" aria-hidden="true">
          {progress?.rank ? `#${progress.rank}` : <Trophy size={20} />}
        </span>
        <div
          className="rank-shortcut-copy"
          aria-live="polite"
          aria-atomic="true"
        >
          <strong>
            {title}
            <span>{rating} 天梯分</span>
          </strong>
          <p>{detail}</p>
          {improves ? (
            <small>
              <ArrowUpRight size={13} />
              本题答对可{progress.next_question_tied ? "并列" : "升至"}第{" "}
              {progress.next_question_rank} 名
            </small>
          ) : null}
        </div>
        <button
          className="text-button rank-shortcut-link"
          onClick={onShowBoard}
        >
          看榜单
          <ArrowUpRight size={14} />
        </button>
      </section>
    </>
  );
}
