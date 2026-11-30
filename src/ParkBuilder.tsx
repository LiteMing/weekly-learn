import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Coins,
  Trophy,
  Sparkles,
  Check,
  RotateCw,
  X,
} from "lucide-react";
import {
  anchors,
  facilities,
  helpChecks,
  helpWords,
  intentDescription,
  placementOptions,
  samePoint,
  sentenceTokens,
  intentSchema,
  facilityInfluenceSummary,
  influenceRadius,
  previewParkIntent,
  scorePark,
  parkCorners,
  parkRoads,
  bilingualPlaceName,
  isCornerRelation,
  type Facility,
  type ParkConfig,
  type ParkIntent,
  type ParkRanking,
  type ParkResponse,
  type ParkState,
} from "../shared/park";
import { api, message, requestId, RequestError } from "./api";
import AnswerInput from "./AnswerInput";
import { ErrorBox } from "./components";
import ParkArtwork from "./ParkArtwork";
import "./park.css";

function shuffle<T>(source: T[], seed: string) {
  let n = Array.from(seed).reduce(
    (s, c) => (s * 31 + c.charCodeAt(0)) >>> 0,
    17,
  );
  const result = [...source];
  for (let i = result.length - 1; i > 0; i--) {
    n = (1664525 * n + 1013904223) >>> 0;
    const j = n % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
const priority = [
  "next_to",
  "across_from",
  "in_front_of",
  "between",
  "behind",
  "left_of",
  "right_of",
  "in_the_corner",
  "at_the_corner",
];
type Pending = { action: string; body: Record<string, unknown> };
const signed = (points: number) => `${points > 0 ? "+" : ""}${points}`;
const diamond = (x: number, y: number, r: number) =>
  `${x},${y - r} ${x + r},${y} ${x},${y + r} ${x - r},${y}`;
function PlaceName({ place }: { place: { zh: string; en: string } }) {
  return (
    <span className="park-dual-name">
      <span>{place.zh}</span>
      <small lang="en">{place.en}</small>
    </span>
  );
}
export default function ParkBuilder({
  initial,
  config,
  lessonPath,
  version,
  stepId,
  cacheKey,
}: {
  initial: ParkState;
  config: ParkConfig;
  lessonPath: string;
  version: number;
  stepId: string;
  cacheKey: string;
}) {
  const [state, setState] = useState(initial);
  const [selected, setSelected] = useState<Facility | null>(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      return value?.selected in facilities ? value.selected : null;
    } catch {
      return null;
    }
  });
  const [intent, setIntent] = useState<ParkIntent | null>(() => {
    try {
      return intentSchema.parse(
        JSON.parse(sessionStorage.getItem(cacheKey) || "null")?.intent,
      );
    } catch {
      return null;
    }
  });
  const [ranking, setRanking] = useState<ParkRanking | null>(null),
    [rankError, setRankError] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [stale, setStale] = useState(false),
    [notice, setNotice] = useState("");
  const [pendingRetry, setPendingRetry] = useState(false);
  const flight = useRef(false),
    pending = useRef<Pending | null>(null),
    started = useRef(performance.now()),
    mounted = useRef(true);
  const commandPanel = useRef<HTMLElement>(null);
  const parkMap = useRef<HTMLDivElement>(null);
  function reveal(element: HTMLElement | null) {
    if (window.innerWidth > 780) return;
    element?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }
  useEffect(() => {
    if (intent) reveal(commandPanel.current);
  }, [intent]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const activeIntent = state.help?.intent || state.retry_intent || intent;
  const locked = Boolean(
    state.help || state.retry_intent || busy || pendingRetry,
  );
  const chosen = activeIntent?.facility || selected;
  const options = useMemo(
    () =>
      chosen
        ? placementOptions(state.placements, chosen).sort(
            (a, b) =>
              priority.indexOf(a.relation) - priority.indexOf(b.relation),
          )
        : [],
    [state.placements, chosen],
  );
  const legalIntent =
    intent &&
    (intent.action === "remove"
      ? state.placements.some((p) => p.facility === intent.facility)
      : options.some((o) => JSON.stringify(o) === JSON.stringify(intent)));
  const puzzle = state.retry_intent || (legalIntent ? intent : null);
  const currentScore = useMemo(
    () => scorePark(state.placements),
    [state.placements],
  );
  const forecast = useMemo(() => {
    if (!puzzle) return null;
    try {
      return previewParkIntent(state.placements, puzzle, config.budget);
    } catch {
      return null;
    }
  }, [state.placements, puzzle, config.budget]);
  const displayedScore = forecast?.after || currentScore;
  const influenceOrigin = (forecast?.placements || state.placements).find(
    (p) => p.facility === chosen,
  );
  const outgoingEffects = displayedScore.effects.filter(
    (e) => e.source === chosen,
  );
  const chosenScore = displayedScore.buildings.find(
    (b) => b.facility === chosen,
  );
  const tokens = useMemo(
    () =>
      puzzle
        ? shuffle(
            sentenceTokens(puzzle),
            JSON.stringify(puzzle) + state.revision,
          )
        : [],
    [puzzle, state.revision],
  );
  useEffect(() => {
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify({ selected, intent }));
    } catch {}
  }, [cacheKey, selected, intent]);
  useEffect(() => {
    started.current = performance.now();
  }, [intent, state.revision]);
  const rankPath = `${lessonPath}/park-ranking?version=${version}&step_id=${encodeURIComponent(stepId)}`;
  async function refreshRank() {
    try {
      const r = await api<ParkRanking>(rankPath);
      if (mounted.current) {
        setRanking(r);
        setRankError("");
      }
    } catch (e) {
      if (mounted.current) setRankError(message(e));
    }
  }
  useEffect(() => {
    void refreshRank();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshRank();
    };
    const timer = window.setInterval(onVisible, 15000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [rankPath, currentScore.total]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  async function send(action: string, values: Record<string, unknown>) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    if (!pending.current)
      pending.current = {
        action,
        body: {
          version,
          step_id: stepId,
          request_id: requestId(),
          expected_revision: state.revision,
          ...values,
        },
      };
    try {
      const saved = await api<ParkResponse>(
        `${lessonPath}/${pending.current.action}`,
        { method: "POST", body: pending.current.body },
      );
      if (!mounted.current) return;
      pending.current = null;
      setPendingRetry(false);
      setStale(false);
      setState(saved.state);
      if (saved.changed) {
        setIntent(null);
        setSelected(null);
        setNotice(
          `${saved.message}${saved.score_delta ? ` ${saved.score_delta > 0 ? "+" : ""}${saved.score_delta} 分` : ""}`,
        );
        window.dispatchEvent(new Event("learning-path-changed"));
        window.requestAnimationFrame(() => reveal(parkMap.current));
      } else if (!saved.state.help) {
        setIntent(saved.state.retry_intent);
        setSelected(saved.state.retry_intent?.facility || null);
      }
    } catch (e) {
      if (mounted.current) {
        setError(message(e));
        setStale(e instanceof RequestError && e.status === 409);
        setPendingRetry(true);
      }
    } finally {
      flight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function refreshState() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      const data = await api<{ park_states?: Record<string, ParkState> }>(
        `${lessonPath}?version=${version}`,
      );
      const saved = data.park_states?.[stepId];
      if (!saved) throw new Error("没有找到游乐场");
      setState(saved);
      setIntent(null);
      setSelected(null);
      pending.current = null;
      setPendingRetry(false);
      setStale(false);
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  function choose(facility: Facility) {
    if (locked) return;
    setSelected(facility);
    setIntent(null);
    setError("");
  }
  function chooseLot(x: number, y: number) {
    if (locked || !chosen) return;
    const next = options.find((o) => samePoint(o.target, { x, y }));
    if (next) {
      setIntent(next);
      setError("");
    }
  }
  const help = state.help,
    word = help?.phase === "cards" ? helpWords(help.intent)[help.index] : null;
  const check =
    help?.phase === "check"
      ? helpChecks(help.intent, help.reason === "attention")[help.index]
      : null;
  const references = anchors(state.placements);
  const targetChoices =
    puzzle && puzzle.action !== "remove"
      ? options.filter((o) => samePoint(o.target, puzzle.target))
      : [];
  const built = state.placements.find((p) => p.facility === chosen);
  return (
    <main className="park-page">
      <Link className="column-back" to="/columns">
        <ArrowLeft size={17} />
        学习专栏
      </Link>
      <header className="park-heading">
        <div>
          <span className="park-kicker">ENGLISH × PLAY</span>
          <h1>
            我的游乐场<span>开园计划</span>
          </h1>
        </div>
        <div className="park-totals">
          <div className="park-score" aria-label="游乐场评分">
            <Trophy size={18} />
            <strong data-testid="park-score">{currentScore.total}</strong>
            <span>分</span>
          </div>
          <div className="park-budget">
            <Coins size={16} />
            <strong>{state.remaining}</strong>
            <span>/{config.budget}</span>
          </div>
        </div>
      </header>
      <div className="park-layout">
        <section className="park-canvas-wrap" aria-label="游乐场设计图">
          <div className="park-map-label">
            <span>
              {chosen
                ? `${facilities[chosen].zh} · ${influenceRadius(chosen) === 1 ? "近邻" : "近邻 + 外圈"}影响范围`
                : state.placements.length
                  ? "每一处，都是你用英语建起来的"
                  : "这里，等你开园"}
            </span>
            <small>↑ 图上方为前方</small>
          </div>
          <div
            className={`park-map${chosen && !locked ? " is-placing" : ""}`}
            ref={parkMap}
          >
            <svg
              className="park-landscape"
              viewBox="0 0 700 700"
              aria-hidden="true"
            >
              <rect
                x="8"
                y="8"
                width="684"
                height="684"
                rx="52"
                fill="#dbeac9"
              />
              <path
                d="M35 39h630v620H35z"
                fill="none"
                stroke="#b4c99c"
                strokeWidth="3"
                strokeDasharray="7 11"
              />
              <path d="M10 324h680v52H10z" fill="#f2dcb3" />
              <path
                d="M12 350h676"
                stroke="#fff7de"
                strokeWidth="3"
                strokeDasharray="12 14"
              />
              <path
                d="M350 376v275M350 250v74"
                stroke="#f1dfb7"
                strokeWidth="30"
              />
              <path
                d="M610 45V310Q610 350 650 350"
                stroke="#f2dcb3"
                strokeWidth="40"
                fill="none"
              />
              <path
                d="M610 45V310Q610 350 650 350"
                stroke="#fff7de"
                strokeWidth="3"
                strokeDasharray="12 14"
                fill="none"
              />
              {parkCorners.map((p) => {
                const x = (p.x + 0.5) * 100,
                  y = (p.y + 0.5) * 100,
                  sx = p.x === 1 ? -1 : 1,
                  sy = p.y === 1 ? -1 : 1;
                return (
                  <path
                    key={`${p.x}:${p.y}`}
                    d={`M${x + sx * 34} ${y + sy * 10}V${y + sy * 34}H${x + sx * 10}`}
                    fill="none"
                    stroke="#779b66"
                    strokeWidth="4"
                    strokeLinecap="round"
                  />
                );
              })}
              <path
                d="M574 286V309H551"
                fill="none"
                stroke="#c38c43"
                strokeWidth="5"
                strokeLinecap="round"
              />
              {[
                { x: 65, y: 90 },
                { x: 662, y: 105 },
                { x: 610, y: 560 },
                { x: 80, y: 580 },
                { x: 155, y: 630 },
                { x: 560, y: 55 },
                { x: 80, y: 250 },
                { x: 628, y: 440 },
              ].map((p, i) => (
                <g key={i}>
                  <ellipse
                    cx={p.x}
                    cy={p.y + 14}
                    rx="17"
                    ry="9"
                    fill="#adc891"
                  />
                  <path
                    d={`M${p.x} ${p.y}v19`}
                    stroke="#a28a61"
                    strokeWidth="5"
                  />
                  <circle
                    cx={p.x}
                    cy={p.y - 5}
                    r="17"
                    fill={i % 2 ? "#91b980" : "#a3c38b"}
                  />
                </g>
              ))}
              <text
                x="96"
                y="343"
                fill="#a48c63"
                fontSize="13"
                letterSpacing="2"
              >
                {parkRoads.avenue.en}
              </text>
              <text
                x="610"
                y="83"
                transform="rotate(90 610 83)"
                fill="#a48c63"
                fontSize="12"
                letterSpacing="1"
              >
                {parkRoads.garden.en}
              </text>
            </svg>
            {chosen && influenceOrigin && (
              <svg
                className="park-influence-layer"
                viewBox="0 0 700 700"
                aria-hidden="true"
              >
                {influenceRadius(chosen) === 2 && (
                  <polygon
                    className="park-influence-outer"
                    points={diamond(
                      (influenceOrigin.x + 0.5) * 100,
                      (influenceOrigin.y + 0.5) * 100,
                      235,
                    )}
                  />
                )}
                <polygon
                  className="park-influence-inner"
                  points={diamond(
                    (influenceOrigin.x + 0.5) * 100,
                    (influenceOrigin.y + 0.5) * 100,
                    135,
                  )}
                />
                {displayedScore.buildings
                  .filter((b) => b.facility !== chosen)
                  .map((b) => {
                    const points = outgoingEffects
                      .filter((e) => e.target === b.facility)
                      .reduce((sum, e) => sum + e.points, 0);
                    const target = (
                      forecast?.placements || state.placements
                    ).find((p) => p.facility === b.facility)!;
                    return points ? (
                      <line
                        key={b.facility}
                        className={points < 0 ? "negative" : "positive"}
                        x1={(influenceOrigin.x + 0.5) * 100}
                        y1={(influenceOrigin.y + 0.5) * 100}
                        x2={(target.x + 0.5) * 100}
                        y2={(target.y + 0.5) * 100}
                      />
                    ) : null;
                  })}
              </svg>
            )}
            {Array.from(
              new Map(
                options.map((o) => [`${o.target.x}:${o.target.y}`, o]),
              ).values(),
            ).map((o) => (
              <button
                key={`${o.target.x}:${o.target.y}`}
                className={`park-lot${puzzle && samePoint(puzzle.target, o.target) ? " selected" : ""}`}
                style={{
                  left: `${((o.target.x + 0.5) / 7) * 100}%`,
                  top: `${((o.target.y + 0.5) / 7) * 100}%`,
                }}
                aria-label={`选择位置 ${o.target.x},${o.target.y}`}
                disabled={
                  locked ||
                  (!built &&
                    chosen !== null &&
                    facilities[chosen].cost > state.remaining)
                }
                onClick={() => chooseLot(o.target.x, o.target.y)}
              >
                <span>+</span>
              </button>
            ))}
            {references.map((p) => {
              const score = currentScore.buildings.find(
                (b) => b.facility === p.id,
              );
              const outgoing = outgoingEffects
                .filter((e) => e.target === p.id)
                .reduce((sum, e) => sum + e.points, 0);
              return (
                <button
                  key={p.id}
                  className={`park-building${p.id === chosen ? " selected" : ""}${activeIntent && (p.id === activeIntent.anchor || p.id === activeIntent.anchor2) ? " anchor" : ""}`}
                  style={{
                    left: `${((p.x + 0.5) / 7) * 100}%`,
                    top: `${((p.y + 0.5) / 7) * 100}%`,
                  }}
                  onClick={() => p.id in facilities && choose(p.id as Facility)}
                  disabled={locked || !(p.id in facilities)}
                  aria-label={`${p.zh}${p.id in facilities ? "，点击调整位置" : ""}`}
                  aria-description={p.en}
                  title={bilingualPlaceName(p)}
                >
                  <ParkArtwork kind={p.id} />
                  <span className="park-building-label">
                    {p.zh}
                    {score && <b>{score.total}分</b>}
                    <em lang="en" className="park-map-en-full">
                      {p.en}
                    </em>
                    <em lang="en" className="park-map-en-short">
                      {p.id === "wheel"
                        ? "wheel"
                        : p.id === "coaster"
                          ? "coaster"
                          : p.en}
                    </em>
                  </span>
                  {outgoing !== 0 && (
                    <b
                      className={`park-effect-badge${outgoing < 0 ? " negative" : ""}`}
                      aria-label={`${p.zh}${forecast ? "预计" : ""}受${chosen ? facilities[chosen].zh : ""}影响 ${signed(outgoing)}分`}
                    >
                      {signed(outgoing)}
                    </b>
                  )}
                </button>
              );
            })}
            {puzzle && puzzle.action !== "remove" && (
              <div
                className="park-ghost"
                style={{
                  left: `${((puzzle.target.x + 0.5) / 7) * 100}%`,
                  top: `${((puzzle.target.y + 0.5) / 7) * 100}%`,
                }}
                aria-hidden="true"
              >
                <ParkArtwork kind={puzzle.facility} />
              </div>
            )}
            {notice && (
              <div className="park-toast" role="status">
                <Check size={18} />
                {notice}
              </div>
            )}
          </div>
          <div className="park-place-key" aria-label="地图地点名称">
            <span>{bilingualPlaceName(parkRoads.avenue)}</span>
            <span>{bilingualPlaceName(parkRoads.garden)}</span>
            <span className="park-corner-key">
              ⌜ 园区内角 / Park corner · ⌞ 道路转角 / Street corner
            </span>
          </div>
          <div className="park-palette" aria-label="选择设施">
            {(Object.keys(facilities) as Facility[]).map((id) => {
              const f = facilities[id],
                exists = state.placements.some((p) => p.facility === id);
              return (
                <button
                  key={id}
                  aria-label={`选择${f.zh}`}
                  aria-description={f.en}
                  title={bilingualPlaceName(f)}
                  aria-pressed={chosen === id}
                  className={`park-facility${chosen === id ? " selected" : ""}`}
                  disabled={locked || (!exists && f.cost > state.remaining)}
                  onClick={() => choose(id)}
                >
                  <ParkArtwork kind={id} />
                  <strong>{f.zh}</strong>
                  <span className="park-facility-en" lang="en">
                    {f.en}
                  </span>
                  <small>
                    {exists ? "已建 · 可移动" : `${f.cost} 币 · ${f.points} 分`}
                  </small>
                </button>
              );
            })}
          </div>
          {chosen && (
            <section
              className="park-influence-info"
              aria-label="设施影响与得分"
            >
              <div>
                <strong>
                  <PlaceName place={facilities[chosen]} />
                </strong>
                <span>
                  {influenceRadius(chosen) === 1 ? "近邻圈" : "近邻圈 + 外圈"}
                </span>
                {chosenScore && (
                  <b>
                    {forecast ? "执行后 " : ""}
                    {chosenScore.total}分
                  </b>
                )}
              </div>
              <p>{facilityInfluenceSummary[chosen]}</p>
              {influenceOrigin && (
                <small>
                  地图连线：绿色加分 · 橙色扣分
                  {forecast ? " · 当前为布局预览" : ""}
                </small>
              )}
              {chosenScore && (
                <details>
                  <summary>
                    自身 {chosenScore.base} + 周边影响{" "}
                    {signed(chosenScore.incoming)} = {chosenScore.total} 分
                  </summary>
                  {chosenScore.received.length ? (
                    chosenScore.received.map((effect, i) => (
                      <p key={i}>
                        <span>
                          {bilingualPlaceName(facilities[effect.source])} ·{" "}
                          {effect.label}
                        </span>
                        <b className={effect.points < 0 ? "negative" : ""}>
                          {signed(effect.points)}
                        </b>
                      </p>
                    ))
                  ) : (
                    <p>还没有受到周围设施的影响。</p>
                  )}
                </details>
              )}
            </section>
          )}
        </section>
        <aside className="park-workbench">
          <section
            className="park-command"
            aria-label="英语建造指令"
            ref={commandPanel}
          >
            <div className="park-command-heading">
              <span className="park-step-number">
                {help ? "补给站" : puzzle ? "02" : "01"}
              </span>
              <span>
                {help
                  ? "弄懂了，再来一次"
                  : puzzle
                    ? "用英语，让想法落地"
                    : "先想好，你要怎么建"}
              </span>
              {intent && !locked && (
                <button
                  aria-label="取消这条指令"
                  onClick={() => setIntent(null)}
                >
                  <X size={17} />
                </button>
              )}
            </div>
            {help?.phase === "reason" ? (
              <div className="park-support">
                <h2>刚才卡在哪里了？</h2>
                <p>找到卡住的地方，再把这句话拼好。</p>
                <div className="park-help-choices">
                  {(
                    [
                      ["vocabulary", "单词不懂"],
                      ["sentence", "连起来看不懂句子"],
                      ["attention", "粗心没看清"],
                    ] as const
                  ).map(([reason, label]) => (
                    <button
                      key={reason}
                      disabled={busy || pendingRetry}
                      onClick={() =>
                        void send("park-help", { action: "reason", reason })
                      }
                    >
                      {label}
                      <span>→</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : word ? (
              <div className="park-support">
                <h2>先认一认这几个词</h2>
                <button
                  className="park-word-card"
                  disabled={busy || pendingRetry}
                  onClick={() =>
                    void send("park-help", {
                      action: help?.flipped ? "remember" : "flip",
                    })
                  }
                >
                  <strong lang="en">{word.en}</strong>
                  {help?.flipped ? (
                    <>
                      <span>{word.zh}</span>
                      <small>记住了，点一下</small>
                    </>
                  ) : (
                    <small>点一下，看词义</small>
                  )}
                </button>
                <p className="park-support-count">
                  {(help?.index || 0) + 1} / {helpWords(help!.intent).length}
                </p>
              </div>
            ) : check ? (
              <div className="park-support">
                <h2>
                  {help?.reason === "attention"
                    ? "先看清指令的开头"
                    : "把句子拆开看"}
                </h2>
                {help?.reason === "sentence" && (
                  <div className="park-reading">
                    {sentenceTokens(help.intent)
                      .filter((t) => t !== ".")
                      .map((t, i) => (
                        <span key={i} lang="en">
                          {t}
                        </span>
                      ))}
                  </div>
                )}
                <p>{check.prompt}</p>
                <div className="park-help-choices">
                  {shuffle(check.options, JSON.stringify(help)).map(
                    (option) => (
                      <button
                        key={option}
                        disabled={busy || pendingRetry}
                        onClick={() =>
                          void send("park-help", {
                            action: "check",
                            answer: option,
                          })
                        }
                      >
                        {option}
                      </button>
                    ),
                  )}
                </div>
              </div>
            ) : puzzle ? (
              <div className="park-puzzle">
                <span className="park-intent-tag">
                  {puzzle.action === "build"
                    ? "建造"
                    : puzzle.action === "move"
                      ? "移动"
                      : "拆除"}{" "}
                  · {facilities[puzzle.facility].en}
                </span>
                <h2>{intentDescription(puzzle, true)}</h2>
                {isCornerRelation(puzzle.relation) && (
                  <p className="park-corner-tip">
                    <strong lang="en">
                      {puzzle.relation === "in_the_corner"
                        ? "in the corner"
                        : "at the corner"}
                    </strong>
                    {puzzle.relation === "in_the_corner"
                      ? "看围栏内侧的角落，这是游乐场内部的一块地方。"
                      : "看两条道路交会的转角，这是道路旁的一个位置。"}
                  </p>
                )}
                {forecast && (
                  <details className="park-forecast" aria-label="布局评分预览">
                    <summary>
                      <span>
                        执行后 {forecast.after.total} 分
                        <small>
                          周围设施 {signed(forecast.neighbor_delta)} 分
                        </small>
                      </span>
                      <strong className={forecast.delta < 0 ? "negative" : ""}>
                        {signed(forecast.delta)}
                        <small> 分</small>
                      </strong>
                    </summary>
                    <p>
                      本设施 {signed(forecast.own_delta)} · 周围设施{" "}
                      {signed(forecast.neighbor_delta)}
                      {forecast.park_delta !== 0
                        ? ` · 公园搭配 ${signed(forecast.park_delta)}`
                        : ""}
                    </p>
                    {forecast.changes.map((change) => (
                      <div key={change.facility}>
                        <span>
                          <PlaceName place={facilities[change.facility]} />
                          {change.facility === puzzle.facility
                            ? "（本设施）"
                            : ""}
                        </span>
                        <b className={change.points < 0 ? "negative" : ""}>
                          {signed(change.points)}
                        </b>
                      </div>
                    ))}
                  </details>
                )}
                {targetChoices.length > 1 && !state.retry_intent && (
                  <label className="park-relation-picker">
                    <span>也可以这样描述</span>
                    <select
                      aria-label="选择位置描述"
                      value={JSON.stringify(puzzle)}
                      disabled={locked}
                      onChange={(e) =>
                        setIntent(
                          intentSchema.parse(JSON.parse(e.target.value)),
                        )
                      }
                    >
                      {targetChoices.map((o, i) => (
                        <option key={i} value={JSON.stringify(o)}>
                          {intentDescription(o, true)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <p className="park-hint">依次点词块，最后一块放好就执行。</p>
                <AnswerInput
                  key={`${state.revision}:${JSON.stringify(puzzle)}`}
                  question={{ type: "order", tokens }}
                  disabled={busy || pendingRetry}
                  onAnswer={(answer) =>
                    void send("park-command", {
                      intent: puzzle,
                      tokens: answer,
                      duration_ms: Math.min(
                        86400000,
                        Math.max(
                          0,
                          Math.floor(performance.now() - started.current),
                        ),
                      ),
                    })
                  }
                />
                <details className="park-language-guide">
                  <summary>词句小帮手</summary>
                  <div>
                    {helpWords(puzzle).map((w, i) => (
                      <p key={i}>
                        <strong lang="en">{w.en}</strong>
                        <span>{w.zh}</span>
                      </p>
                    ))}
                    <p lang="en">
                      {puzzle.action === "build"
                        ? "There is / are + 设施 + 方位 + the + 参照物."
                        : puzzle.action === "move" &&
                            isCornerRelation(puzzle.relation)
                          ? "Put = 放到；Put the + 设施 + in / at the corner of…"
                          : "Move / Remove + the + 设施…"}
                    </p>
                  </div>
                </details>
              </div>
            ) : (
              <div className="park-plan">
                <div className="park-plan-art">
                  <ParkArtwork kind={chosen || "wheel"} />
                  <Sparkles size={22} />
                </div>
                <h2>
                  {chosen
                    ? `把${bilingualPlaceName(facilities[chosen])}${built ? "搬到" : "建在"}哪里？`
                    : "你的游乐场，你来设计"}
                </h2>
                <p>
                  {chosen
                    ? "点地图上的空位，再用一句英语完成它。"
                    : "选一种设施，再点地图上的空位。"}
                </p>
                {chosen && (
                  <div className="park-vocabulary">
                    <strong lang="en">{facilities[chosen].en}</strong>
                    <span>{facilities[chosen].zh}</span>
                  </div>
                )}
                {chosen && built && (
                  <button
                    className="park-remove"
                    onClick={() =>
                      setIntent({
                        action: "remove",
                        facility: chosen,
                        target: { x: built.x, y: built.y },
                        relation: "next_to",
                        anchor: "entrance",
                      })
                    }
                  >
                    用英语拆除这处设施
                  </button>
                )}
              </div>
            )}
            {error && (
              <div className="park-error">
                <ErrorBox>{error}</ErrorBox>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    stale
                      ? void refreshState()
                      : pending.current
                        ? void send(pending.current.action, {})
                        : void refreshState()
                  }
                >
                  <RotateCw size={15} />
                  {stale ? "刷新布局" : "重试这次操作"}
                </button>
              </div>
            )}
            {busy && (
              <span className="park-saving" role="status">
                正在执行…
              </span>
            )}
          </section>
          <section className="park-goal">
            <Sparkles size={17} />
            <div>
              <strong>
                {state.completed ? "开园目标达成，继续冲高分！" : "开园小目标"}
              </strong>
              <p>
                {state.completed
                  ? `已完成 ${state.correct_commands} 条英语指令`
                  : `建好 3 处设施 ${Math.min(3, state.placements.length)}/3 · 移动一次 ${Math.min(1, state.moves)}/1`}
              </p>
            </div>
            {state.completed && <Check size={19} />}
          </section>
          <details className="park-ranking" open>
            <summary>
              <span>
                <Trophy size={16} />
                {ranking?.scope || "游乐场榜"}
              </span>
              <strong>
                {ranking?.rank ? `第 ${ranking.rank} 名` : "等待开园"}
              </strong>
            </summary>
            {ranking?.needed !== null && ranking?.needed !== undefined && (
              <p className="park-rank-gap">
                再得 <strong>{ranking.needed}</strong> 分，上升排名
              </p>
            )}
            {ranking && ranking.rank === 1 && (
              <p className="park-rank-gap">你在榜首，看看还能怎样优化布局。</p>
            )}
            {!ranking?.entries.length ? (
              <p className="park-rank-empty">建好第一处设施，就能上榜。</p>
            ) : (
              <ol>
                {ranking.entries.map((entry) => (
                  <li key={entry.id} className={entry.self ? "self" : ""}>
                    <span>{entry.rank}</span>
                    <strong>{entry.self ? "我的游乐场" : entry.alias}</strong>
                    <b>
                      {entry.score}
                      <small> 分</small>
                    </b>
                  </li>
                ))}
              </ol>
            )}
            {rankError && (
              <button onClick={() => void refreshRank()}>
                榜单刷新失败，点击重试
              </button>
            )}
          </details>
          <details className="park-scoring">
            <summary>怎样让游乐场得分更高？</summary>
            <p>
              每处设施得分 = 自身基础分 +
              周围设施带来的影响。全园总分再加公园搭配；拆除返还建造币，所有影响一起重算。
            </p>
            <ul>
              {(Object.keys(facilities) as Facility[]).map((id) => (
                <li key={id}>
                  <strong>{bilingualPlaceName(facilities[id])}：</strong>
                  {facilityInfluenceSummary[id]}
                </li>
              ))}
              <li>摩天轮与过山车隔路相望：+15</li>
              <li>入口正前方有游乐设施：+8</li>
              <li>集齐三种游乐设施：+12</li>
            </ul>
            <small>
              近邻圈是上下左右一步，外圈是两步（含斜向），道路计入距离；每种设施可建一处。同一来源对同一设施只按对应距离计算一次。
            </small>
          </details>
        </aside>
      </div>
    </main>
  );
}
