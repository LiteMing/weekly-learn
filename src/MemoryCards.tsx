import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Layers } from "lucide-react";
import { Link } from "react-router-dom";
import type { WeekResponse } from "../shared/types";
import {
  memorySummary,
  pendingMemoryCards,
  unitLabel,
  type MemoryResponse,
  type MemoryProgress,
  type MemoryScope,
} from "../shared/memory";
import { api, message, requestId } from "./api";
import { ErrorBox, Loading } from "./components";
import WeekHeader from "./WeekHeader";
import { finished } from "./learning";
import AnswerCard from "./AnswerCard";
import { publishProgress } from "./LearningPath";
import { useAnswerSync, useAnswerSyncState } from "./AnswerSync";
import "./memory.css";

export default function MemoryCards() {
  const sync = useAnswerSync();
  const syncState = useAnswerSyncState();
  const [week, setWeek] = useState<WeekResponse | null>(null);
  const [data, setData] = useState<MemoryResponse | null>(null);
  const [scope, setScope] = useState<MemoryScope>("auto");
  const [drafts, setDrafts] = useState<
    { id: string; progress: MemoryProgress }[]
  >([]);
  const [miss, setMiss] = useState<{ en: string; zh: string } | null>(null);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const loading = useRef(false);
  const reloadAfterLoad = useRef(false);
  const cardButton = useRef<HTMLDivElement>(null);
  const requestVersion = useRef(0);
  async function load() {
    if (loading.current) {
      reloadAfterLoad.current = true;
      return;
    }
    loading.current = true;
    const version = ++requestVersion.current;
    setError("");
    try {
      const pending = sync?.entries() ?? [];
      void sync?.flush();
      const [current, memory] = await Promise.all([
        api<WeekResponse>("/week"),
        api<MemoryResponse>("/memory"),
      ]);
      if (current.week.week_id !== memory.week_id)
        throw new Error("本周内容已更新，请重试");
      if (version !== requestVersion.current) return;
      setWeek(current);
      setData((latest) => {
        if (latest?.week_id !== memory.week_id) return memory;
        const progress = new Map(
          memory.progress.map((item) => [item.card_id, item]),
        );
        for (const item of latest.progress) {
          const remote = progress.get(item.card_id);
          if (!remote || item.reviewed_at > remote.reviewed_at)
            progress.set(item.card_id, {
              ...item,
              passed_at: remote?.passed_at ?? item.passed_at,
            });
        }
        return { ...memory, progress: [...progress.values()] };
      });
      const allCards = [...memory.cards, ...(memory.review_cards ?? [])];
      const resumedDrafts = pending.flatMap((entry) => {
        if (
          entry.endpoint !== "/memory/review?incremental=1" ||
          entry.body.week_id !== memory.week_id
        )
          return [];
        const card = allCards.find((item) => item.id === entry.body.card_id);
        if (!card) return [];
        const status: MemoryProgress["status"] =
          entry.body.meaning === card.zh ? "known" : "again";
        return [
          {
            id: entry.id,
            progress: {
              card_id: card.id,
              status,
              reviewed_at: entry.created,
              passed_at: status === "known" ? entry.created : null,
            },
          },
        ];
      });
      const activeIds = new Set(sync?.entries().map((entry) => entry.id));
      setDrafts((latest) => [
        ...resumedDrafts.filter(
          (draft) =>
            activeIds.has(draft.id) &&
            !latest.some((item) => item.id === draft.id),
        ),
        ...latest,
      ]);
    } catch (e) {
      if (version === requestVersion.current) setError(message(e));
    } finally {
      loading.current = false;
      if (reloadAfterLoad.current) {
        reloadAfterLoad.current = false;
        void load();
      }
    }
  }
  useEffect(() => {
    void load();
    const recovered = (event: Event) => {
      if (
        (event as CustomEvent<Set<string>>).detail.has(
          "/memory/review?incremental=1",
        )
      )
        void load();
    };
    window.addEventListener("learning-answer-recovered", recovered);
    return () => {
      requestVersion.current++;
      window.removeEventListener("learning-answer-recovered", recovered);
    };
  }, [sync]);
  const withDrafts = useMemo(() => {
    if (!data || !drafts.length) return data;
    const progress = new Map(data.progress.map((item) => [item.card_id, item]));
    for (const { progress: item } of drafts) {
      progress.set(item.card_id, {
        ...item,
        passed_at: progress.get(item.card_id)?.passed_at ?? item.passed_at,
      });
    }
    return { ...data, progress: [...progress.values()] };
  }, [data, drafts]);
  useEffect(() => {
    if (!syncState.failed) return;
    setDrafts((items) =>
      items.filter((item) => item.id !== syncState.failed?.id),
    );
  }, [syncState.failed]);
  const allCards = useMemo(
    () => (data ? [...data.cards, ...(data.review_cards ?? [])] : []),
    [data?.cards, data?.review_cards],
  );
  const currentUnitIds = useMemo(
    () => new Set(data?.cards.map((item) => item.id) ?? []),
    [data?.cards],
  );
  const summary = withDrafts ? memorySummary(withDrafts) : null;
  const confirmed = useMemo(() => (data ? memorySummary(data) : null), [data]);
  const hasReviewCards = Boolean(data?.review_cards?.length);
  const activeScope: MemoryScope =
    summary?.unlocked && hasReviewCards ? scope : "auto";
  const card = withDrafts
    ? pendingMemoryCards(withDrafts, activeScope)[0]
    : undefined;
  const activeCardId = card?.id;
  const activeCard = useMemo(
    () =>
      activeCardId
        ? allCards.find((item) => item.id === activeCardId)
        : undefined,
    [activeCardId, allCards],
  );
  const isReviewCard = Boolean(card && !currentUnitIds.has(card.id));
  const reviewKnownCount = useMemo(() => {
    if (!withDrafts?.review_cards?.length) return 0;
    const reviewIds = new Set(withDrafts.review_cards.map((c) => c.id));
    return withDrafts.progress.filter(
      (p) => reviewIds.has(p.card_id) && p.status === "known",
    ).length;
  }, [withDrafts]);
  useEffect(() => {
    if (data && confirmed)
      publishProgress({ weekId: data.week_id, memory: confirmed });
  }, [data, confirmed]);
  useEffect(() => {
    cardButton.current?.focus({ preventScroll: true });
  }, [card?.id]);
  const meanings = useMemo(() => {
    if (!activeCard || !allCards.length) return [];
    const shuffle = (items: string[]) => {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    };
    const senses = (text: string) =>
      text.split(/[；;、，,]/).map((part) => part.trim());
    const correct = new Set(senses(activeCard.zh));
    const candidates = [...new Set(allCards.map((c) => c.zh))].filter(
      (zh) => !senses(zh).some((s) => correct.has(s)),
    );
    const distractors = shuffle(candidates).slice(0, 3);
    for (const fallback of ["铅笔", "星期一", "图书馆", "窗户", "牛奶"]) {
      if (distractors.length >= 2) break;
      if (!correct.has(fallback) && !distractors.includes(fallback))
        distractors.push(fallback);
    }
    return shuffle([activeCard.zh, ...distractors]);
  }, [activeCard?.id, allCards]);
  function review(meaning: string) {
    if (!data || !card || miss || inFlight.current || !sync) return;
    inFlight.current = true;
    setError("");
    try {
      const id = requestId();
      const status = meaning === card.zh ? "known" : "again";
      const now = Date.now();
      const draftItem = {
        id,
        progress: {
          card_id: card.id,
          status,
          reviewed_at: now,
          passed_at: status === "known" ? now : null,
        } satisfies MemoryProgress,
      };
      const base = withDrafts ?? data;
      const existing = base.progress.find((p) => p.card_id === card.id);
      const nextSummary = memorySummary({
        ...base,
        progress: [
          ...base.progress.filter((p) => p.card_id !== card.id),
          {
            ...draftItem.progress,
            passed_at: existing?.passed_at ?? draftItem.progress.passed_at,
          },
        ],
      });
      const flushNow = !confirmed?.unlocked && nextSummary.unlocked;
      const result = sync.submit<MemoryProgress>(
        "/memory/review?incremental=1",
        { week_id: data.week_id, card_id: card.id, meaning },
        !flushNow,
        id,
      );
      setDrafts((items) => [...items, draftItem]);
      if (status === "again") setMiss(card);
      void result
        .then((saved) => {
          setData((current) =>
            current?.week_id === data.week_id
              ? {
                  ...current,
                  progress: [
                    ...current.progress.filter(
                      (p) => p.card_id !== saved.card_id,
                    ),
                    saved,
                  ],
                }
              : current,
          );
        })
        .catch((e) => setError(message(e)))
        .finally(() =>
          setDrafts((items) => items.filter((item) => item.id !== id)),
        );
      requestAnimationFrame(() =>
        cardButton.current?.focus({ preventScroll: true }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
    }
  }
  if (!week || !data || !summary)
    return error ? (
      <main className="page exercise-page">
        <ErrorBox>{error}</ErrorBox>
        <button className="button secondary" onClick={() => void load()}>
          重试
        </button>
      </main>
    ) : (
      <Loading />
    );
  const unitRemaining = Math.max(0, summary.total - summary.known);
  return (
    <main className="page exercise-page memory-page">
      <WeekHeader
        data={{ ...week, memory: confirmed ?? summary }}
        stage="memory"
      />
      {error && <ErrorBox>{error}</ErrorBox>}
      {card ? (
        <section className="memory-session" aria-label="记忆卡片">
          <div className="memory-heading">
            <h1>
              <Layers size={19} aria-hidden="true" /> 记忆卡片
            </h1>
            <span aria-live="polite">
              本周已通过 <strong>{summary.passed}</strong> 张
            </span>
          </div>
          {data.requirement && (
            <p className="memory-required-label">
              <span>必做</span>
              {data.requirement.label} · {summary.required} 张
            </p>
          )}
          <div
            className="memory-progress"
            role="progressbar"
            aria-label="本周记忆目标"
            aria-valuenow={Math.min(summary.passed, summary.required)}
            aria-valuemin={0}
            aria-valuemax={summary.required}
          >
            <span
              style={{
                width: `${summary.required ? Math.min(100, (summary.passed / summary.required) * 100) : 0}%`,
              }}
            />
          </div>
          <div className="memory-target" aria-live="polite">
            <span>
              {confirmed?.unlocked ? (
                <>
                  <CheckCircle2 size={16} aria-hidden="true" /> 本周目标已完成
                </>
              ) : summary.unlocked ? (
                <>
                  {syncState.offline
                    ? "已达到目标，联网后解锁"
                    : "已达到目标，正在解锁练习…"}
                </>
              ) : (
                <>再通过 {summary.required - summary.passed} 张，解锁练习</>
              )}
            </span>
            {(confirmed?.unlocked || week.preview_access) && (
              <Link
                className="text-link"
                to={
                  week.week.stage1_base.every((q) => finished(q, week))
                    ? "/learn/2"
                    : "/learn/1"
                }
              >
                开始做题 <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
          </div>
          {summary.unlocked && hasReviewCards && (
            <div
              className="memory-scope-tabs"
              role="group"
              aria-label="刷词范围"
            >
              <button
                type="button"
                aria-pressed={activeScope !== "review"}
                onClick={() => setScope("auto")}
              >
                {unitRemaining > 0
                  ? `继续本单元（余 ${unitRemaining}）`
                  : "本单元已刷完"}
              </button>
              <button
                type="button"
                aria-pressed={activeScope === "review"}
                onClick={() => setScope("review")}
              >
                复习已学单元
                {reviewKnownCount > 0
                  ? `（本周已复习 ${reviewKnownCount}）`
                  : `（${data.review_cards?.length ?? 0} 词）`}
              </button>
            </div>
          )}
          <div
            ref={cardButton}
            tabIndex={-1}
            className="memory-card meaning-quiz"
            data-testid="memory-card"
          >
            <span className="memory-unit">
              {isReviewCard
                ? `已学复习 · ${unitLabel(card.unit)}`
                : unitLabel(card.unit)}
              <span>
                {data.requirement?.card_ids.includes(card.id) && "必做 · "}
                {card.kind === "phrase" ? "短语" : "单词"}
              </span>
            </span>
            <span className="memory-word english" lang="en">
              {card.en}
            </span>
            <div
              className="meaning-options"
              role="group"
              aria-label="选择中文释义"
            >
              {meanings.map((meaning) => (
                <button
                  key={meaning}
                  className="button secondary"
                  disabled={!!miss}
                  onClick={() => void review(meaning)}
                >
                  {meaning}
                </button>
              ))}
            </div>
          </div>
          {miss && (
            <AnswerCard
              title="记一记这个词"
              action={
                <button
                  className="button primary"
                  onClick={() => setMiss(null)}
                >
                  继续
                </button>
              }
            >
              <strong lang="en">{miss.en}</strong>
              <p>{miss.zh}</p>
            </AnswerCard>
          )}
        </section>
      ) : (
        <section className="memory-complete">
          <h1>本单元词表尚未准备好</h1>
          <p>请联系老师补充本周单元词表。</p>
        </section>
      )}
      {data.cards.length > 0 && (
        <details className="memory-wordlist">
          <summary>本单元词表（{summary.total}）</summary>
          <dl>
            {data.cards.map((c) => (
              <div key={c.id}>
                <dt className="english" lang="en">
                  {c.en}
                </dt>
                <dd>
                  {c.zh}
                  {c.note && <small>{c.note}</small>}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </main>
  );
}
