import {
  Award,
  Backpack,
  BookOpen,
  Check,
  CheckCircle2,
  Coins,
  Crown,
  Flame,
  Flower2,
  Gift,
  Lock,
  Orbit,
  Play,
  ShoppingBag,
  Sparkles,
  Sun,
  Sunset,
  Trees,
  Wand2,
  Waves,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  boxPrice,
  COIN_EARNING_RULES,
  cosmeticIds,
  cosmetics,
  directBuyIds,
  LADDER_TIERS,
  ladderTitles,
  MYSTERY_GIFT_PRICE,
  rarityMeta,
  SKIN_WISH_PRICE,
  tenBoxPrice,
  type CosmeticId,
  type Equipment,
  type EquipSlot,
  type Rarity,
  type ShopDraw,
  type ShopOrder,
  type ShopOrderResponse,
  type ShopState,
  type TitleId,
} from "../shared/shop";
import type { WalletBalance } from "../shared/wallet";
import AnswerEffect from "./AnswerEffect";
import { api, message, RequestError, requestId } from "./api";

type Tab = "ledger" | "shop" | "bag";
type ShopSection = "gacha" | "store";
type DrawCount = 1 | 10;
type PendingDraw = { id: string; count: DrawCount };
type StoreTarget =
  | { type: "mystery" }
  | { type: "wish" }
  | { type: "cosmetic"; id: CosmeticId };
type BagTarget =
  | { type: "cosmetic"; id: CosmeticId }
  | { type: "title"; id: TitleId };
type DrawPhase = "idle" | "charging" | "bursting" | "revealed";

const slots = { theme: "主题皮肤", effect: "答题特效" } as const;
const slotOrder = ["theme", "effect"] as const;
const rewardIcons: Record<CosmeticId, typeof Sun> = {
  "theme-sky": Sun,
  "theme-sunset": Sunset,
  "theme-forest": Trees,
  "theme-orbit": Orbit,
  "theme-sakura": Flower2,
  "theme-aurora": Crown,
  "effect-stars": Sparkles,
  "effect-bubbles": Waves,
  "effect-petals": Flower2,
  "effect-rays": Zap,
  "effect-fireworks": Flame,
  "effect-supernova": Crown,
};

const coinPrizeTiers: { rarity: Rarity; range: string }[] = [
  { rarity: "N", range: "3~8 币" },
  { rarity: "R", range: "6~14 币" },
  { rarity: "SR", range: "12~24 币" },
  { rarity: "SSR", range: "30~55 币" },
];

const BURST_SPARKS = Array.from({ length: 12 }, (_, idx) => idx);

function parsePendingDraw(raw: string | null): PendingDraw | null {
  if (!raw) return null;
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { id?: unknown; count?: unknown };
      if (
        typeof parsed.id === "string" &&
        (parsed.count === 1 || parsed.count === 10)
      ) {
        return { id: parsed.id, count: parsed.count };
      }
    } catch {
      return null;
    }
    return null;
  }
  return { id: raw, count: 1 };
}

function RarityBadge({
  rarity,
  large = false,
}: {
  rarity: Rarity;
  large?: boolean;
}) {
  const meta = rarityMeta[rarity];
  return (
    <span
      className={`rarity-badge rarity-${rarity.toLowerCase()} ${large ? "is-large" : ""}`}
    >
      {meta.short}
      {large ? ` · ${meta.label}` : ""}
    </span>
  );
}

function RewardArt({ item }: { item: CosmeticId }) {
  const cosmetic = cosmetics[item];
  const Icon = rewardIcons[item];
  return (
    <span
      className={`reward-art rarity-art-${cosmetic.rarity.toLowerCase()}`}
      data-reward={item}
      style={
        {
          "--swatch-base": cosmetic.colors[0],
          "--swatch-ink": cosmetic.colors[1],
          "--swatch-pop": cosmetic.colors[2],
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {cosmetic.slot === "theme" && <span className="reward-art-landscape" />}
      <Icon />
    </span>
  );
}

function PracticePreview({
  theme,
  effect,
  animation,
  onReplay,
}: {
  theme: CosmeticId | null;
  effect: CosmeticId | null;
  animation: number;
  onReplay: () => void;
}) {
  const label = effect
    ? `${cosmetics[effect].name}特效预览`
    : theme
      ? `${cosmetics[theme].name}主题预览`
      : "答题界面预览";
  return (
    <div
      className="shop-practice"
      data-theme={theme ?? undefined}
      aria-label={label}
    >
      <div className="shop-practice-header">
        <BookOpen size={16} /> 每周自检
        <span>Unit 4</span>
      </div>
      <div className="shop-practice-question">
        <span>biology</span>
        <div className="shop-practice-answers">
          <span>地理</span>
          <span className="shop-practice-correct">
            <Check size={16} /> 生物学
          </span>
        </div>
      </div>
      <div className="shop-practice-feedback">
        <span
          className="shop-effect-sample"
          data-answer-effect={effect ?? undefined}
        >
          <span className="cosmetic-feedback">
            <CheckCircle2 size={17} /> 答对了
            {effect && <AnswerEffect key={`${effect}:${animation}`} />}
          </span>
        </span>
        {effect && (
          <button
            type="button"
            className="shop-replay"
            aria-label="重播"
            title="重播特效"
            onClick={onReplay}
          >
            <Play size={17} />
          </button>
        )}
      </div>
    </div>
  );
}

function TitlePreview({
  titleId,
  account,
  unlocked,
}: {
  titleId: TitleId;
  account: string;
  unlocked: boolean;
}) {
  const tier = ladderTitles[titleId];
  return (
    <div
      className="shop-title-preview"
      data-title-tier={titleId}
      style={
        {
          "--title-bg": tier.colors[0],
          "--title-ink": tier.colors[1],
          "--title-border": tier.colors[2],
        } as CSSProperties
      }
      aria-label={`${tier.name}头衔预览`}
    >
      <div className="title-preview-emblem">
        <Award size={28} />
      </div>
      <div className="title-preview-plate">
        <span className="title-preview-name">{account}</span>
        <span className={`ladder-title-badge is-${titleId}`}>
          {tier.name}
        </span>
      </div>
      <p className="title-preview-meta">
        {unlocked
          ? "装备后将显示在页面顶栏与天梯排行榜中"
          : `天梯周赛达到 ${tier.minimum === 0 ? "1+" : `${tier.minimum}+`} 分并在结算后获得（同时奖励 ${tier.coins} 星币）`}
      </p>
    </div>
  );
}

function CoinPrizeReveal({
  draw,
  animation,
}: {
  draw: ShopDraw;
  animation: number;
}) {
  return (
    <div
      key={animation}
      className={`shop-coin-reveal rarity-stage-${draw.rarity.toLowerCase()}`}
      aria-label={`获得 ${draw.coins_won} 星币`}
    >
      <span className="coin-reveal-beams" aria-hidden="true" />
      <span className="coin-reveal-ring" aria-hidden="true" />
      <span className="coin-reveal-sparks" aria-hidden="true">
        {BURST_SPARKS.map((idx) => (
          <i key={idx} />
        ))}
      </span>
      <RarityBadge rarity={draw.rarity} large />
      <div className="coin-reveal-amount">
        <Coins size={28} aria-hidden="true" />
        <strong>+{draw.coins_won}</strong>
        <span>星币</span>
      </div>
      <p className="coin-reveal-sub">已存入星币余额</p>
    </div>
  );
}

function TenDrawReveal({
  draw,
  animation,
  onPreview,
}: {
  draw: ShopDraw;
  animation: number;
  onPreview: (item: CosmeticId) => void;
}) {
  return (
    <div
      key={animation}
      className="shop-ten-reveal"
      aria-label={`十连抽结果，共获得 ${draw.total_coins_won} 星币`}
    >
      <ul className="ten-reveal-grid">
        {draw.results.map((outcome, idx) => {
          const style = { "--idx": idx } as CSSProperties;
          if (outcome.reward_kind === "cosmetic" && outcome.item) {
            const info = cosmetics[outcome.item];
            const Icon = rewardIcons[outcome.item];
            return (
              <li key={idx} style={style}>
                <button
                  type="button"
                  className={`ten-card is-cosmetic rarity-card-${outcome.rarity.toLowerCase()}`}
                  onClick={() => onPreview(outcome.item!)}
                >
                  <span
                    className="ten-card-swatch"
                    style={{
                      background: info.colors[0],
                      color: info.colors[1],
                    }}
                    aria-hidden="true"
                  >
                    <Icon size={14} />
                  </span>
                  <span className="ten-card-label">{info.name}</span>
                  {outcome.is_new && (
                    <span className="ten-card-new">NEW</span>
                  )}
                  <RarityBadge rarity={outcome.rarity} />
                </button>
              </li>
            );
          }
          return (
            <li key={idx} style={style}>
              <div
                className={`ten-card is-coins rarity-card-${outcome.rarity.toLowerCase()}`}
              >
                <span className="ten-card-coin-icon" aria-hidden="true">
                  <Coins size={13} />
                </span>
                <span className="ten-card-label">
                  +{outcome.coins_won} 星币
                </span>
                <RarityBadge rarity={outcome.rarity} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export default function Shop({
  account,
  tab,
  balance,
  onTabChange,
  onBalance,
  onEquip,
}: {
  account: string;
  tab: Tab;
  balance: number;
  onTabChange: (tab: Tab) => void;
  onBalance: (wallet: WalletBalance) => void;
  onEquip: (equipment: Equipment) => void;
}) {
  const [shop, setShop] = useState<ShopState>();
  const [section, setSection] = useState<ShopSection>("gacha");
  const [storeTarget, setStoreTarget] = useState<StoreTarget>({
    type: "mystery",
  });
  const [bagTarget, setBagTarget] = useState<BagTarget | null>(null);
  const [wishText, setWishText] = useState("");
  const [latestOrder, setLatestOrder] = useState<ShopOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [phase, setPhase] = useState<DrawPhase>("idle");
  const [activeDrawCount, setActiveDrawCount] = useState<DrawCount>(1);
  const [drawResult, setDrawResult] = useState<ShopDraw | null>(null);
  const [previewPoolItem, setPreviewPoolItem] = useState<CosmeticId | null>(
    null,
  );
  const [animation, setAnimation] = useState(0);
  const [pendingDrawState, setPendingDrawState] = useState<PendingDraw | null>(
    null,
  );
  const storageKey = `wl-shop-draw:${account}`;
  const pendingDrawRef = useRef<PendingDraw | null>(null);
  const timers = useRef<number[]>([]);
  const pendingResult = useRef<ShopDraw | null>(null);

  function clearTimers() {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  }

  useEffect(() => clearTimers, []);

  async function load(signal?: AbortSignal) {
    setLoading(true);
    setError("");
    try {
      const state = await api<ShopState>("/shop", {
        signal: signal ?? AbortSignal.timeout(8000),
      });
      if (signal?.aborted) return;
      setShop(state);
      onBalance(state.wallet);
    } catch {
      if (!signal?.aborted || signal.reason === "timeout")
        setError("暂时无法加载商店");
    } finally {
      if (!signal?.aborted || signal.reason === "timeout") setLoading(false);
    }
  }

  const active = tab !== "ledger";
  useEffect(() => {
    if (!active) return;
    try {
      const stored = parsePendingDraw(sessionStorage.getItem(storageKey));
      if (stored) {
        pendingDrawRef.current = stored;
        setPendingDrawState(stored);
      }
    } catch {
      /* Keep the in-memory request ID. */
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort("timeout"), 8000);
    void load(controller.signal).finally(() => window.clearTimeout(timeout));
    return () => controller.abort();
  }, [active, storageKey]);

  function saveDraw(next: PendingDraw | null) {
    pendingDrawRef.current = next;
    setPendingDrawState(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* The same request ID can still be retried while open. */
    }
  }

  function finishReveal(result: ShopDraw) {
    clearTimers();
    pendingResult.current = null;
    setShop(result);
    onBalance(result.wallet);
    setDrawResult(result);
    if (result.item) setBagTarget({ type: "cosmetic", id: result.item });
    setPhase("revealed");
    setAnimation((n) => n + 1);
    setBusy(false);
  }

  async function draw(count: DrawCount = 1) {
    if (busy || !shop) return;
    clearTimers();
    setBusy(true);
    setError("");
    setPreviewPoolItem(null);
    setDrawResult(null);
    setActiveDrawCount(count);
    setPhase("charging");
    const startedAt = performance.now();
    const id =
      pendingDrawRef.current?.count === count
        ? pendingDrawRef.current.id
        : requestId();
    saveDraw({ id, count });
    try {
      const result = await api<ShopDraw>("/shop/draw", {
        method: "POST",
        body: count === 1 ? { request_id: id } : { request_id: id, count },
        signal: AbortSignal.timeout(8000),
      });
      saveDraw(null);
      pendingResult.current = result;
      setDrawResult(result);
      if (prefersReducedMotion()) {
        finishReveal(result);
        return;
      }
      const elapsed = performance.now() - startedAt;
      const chargeWait = Math.max(260, 860 - elapsed);
      const t1 = window.setTimeout(() => {
        setPhase("bursting");
        const t2 = window.setTimeout(() => {
          finishReveal(result);
        }, 420);
        timers.current.push(t2);
      }, chargeWait);
      timers.current.push(t1);
    } catch (e) {
      clearTimers();
      pendingResult.current = null;
      setPhase("idle");
      setBusy(false);
      if (e instanceof RequestError && e.status === 409) {
        saveDraw(null);
        await load();
        setError(e.message);
      } else {
        setError("连接中断，请重试这次抽取");
      }
    }
  }

  async function buyCosmetic(item: CosmeticId) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<ShopOrderResponse>("/shop/buy", {
        method: "POST",
        body: { request_id: requestId(), item },
        signal: AbortSignal.timeout(8000),
      });
      setShop(result);
      onBalance(result.wallet);
      setBagTarget({ type: "cosmetic", id: item });
      setLatestOrder(result.order);
      setAnimation((n) => n + 1);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function redeemMystery() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<ShopOrderResponse>("/shop/mystery", {
        method: "POST",
        body: { request_id: requestId() },
        signal: AbortSignal.timeout(8000),
      });
      setShop(result);
      onBalance(result.wallet);
      setLatestOrder(result.order);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function submitWish() {
    if (busy) return;
    const note = wishText.trim();
    if (note.length < 2) {
      setError("请写下至少 2 个字的皮肤想法");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<ShopOrderResponse>("/shop/wish", {
        method: "POST",
        body: { request_id: requestId(), note },
        signal: AbortSignal.timeout(8000),
      });
      setShop(result);
      onBalance(result.wallet);
      setWishText("");
      setLatestOrder(result.order);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function equip(slot: EquipSlot, item: CosmeticId | TitleId | null) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<ShopState>("/shop/equip", {
        method: "POST",
        body: { slot, item },
        signal: AbortSignal.timeout(8000),
      });
      setShop(result);
      onBalance(result.wallet);
      onEquip(result.equipped);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  if (!active) return null;
  if (!shop)
    return (
      <p className="shop-load-state" role="status">
        {error || "正在加载…"}
        {error && (
          <button
            type="button"
            className="text-button"
            onClick={() => void load()}
          >
            重试
          </button>
        )}
      </p>
    );

  const collected = cosmeticIds.filter((id) => shop.owned.includes(id));
  const allCollected = collected.length === cosmeticIds.length;
  const unlockedTitles = shop.titles;

  const resolvedBagTarget: BagTarget | null =
    bagTarget?.type === "title"
      ? bagTarget
      : bagTarget?.type === "cosmetic" && collected.includes(bagTarget.id)
        ? bagTarget
        : shop.equipped.theme
          ? { type: "cosmetic", id: shop.equipped.theme }
          : shop.equipped.effect
            ? { type: "cosmetic", id: shop.equipped.effect }
            : collected[0]
              ? { type: "cosmetic", id: collected[0] }
              : shop.equipped.title
                ? { type: "title", id: shop.equipped.title }
                : unlockedTitles[0]
                  ? { type: "title", id: unlockedTitles[0] }
                  : null;

  const bagCosmeticId =
    resolvedBagTarget?.type === "cosmetic" ? resolvedBagTarget.id : undefined;
  const bagCosmetic = bagCosmeticId ? cosmetics[bagCosmeticId] : null;
  const bagTitleId =
    resolvedBagTarget?.type === "title" ? resolvedBagTarget.id : undefined;
  const bagTitle = bagTitleId ? ladderTitles[bagTitleId] : null;
  const bagTitleUnlocked = Boolean(
    bagTitleId && unlockedTitles.includes(bagTitleId),
  );
  const bagTitleEquipped = Boolean(
    bagTitleId && shop.equipped.title === bagTitleId,
  );
  const equipActive = Boolean(
    bagCosmeticId &&
      bagCosmetic &&
      shop.equipped[bagCosmetic.slot] === bagCosmeticId,
  );

  const isBag = tab === "bag";
  const isStore = !isBag && section === "store";
  const isGacha = !isBag && section === "gacha";
  const animating = isGacha && (phase === "charging" || phase === "bursting");

  const isTenReveal = Boolean(
    isGacha &&
      phase === "revealed" &&
      !previewPoolItem &&
      drawResult &&
      drawResult.results.length > 1,
  );
  const tenNewCount =
    isTenReveal && drawResult
      ? drawResult.results.filter((r) => r.reward_kind === "cosmetic").length
      : 0;
  const tenHighlightItem =
    isTenReveal && drawResult
      ? (drawResult.results.find((r) => r.reward_kind === "cosmetic" && r.item)
          ?.item ?? null)
      : null;

  const revealedCosmeticId =
    isGacha &&
    phase === "revealed" &&
    !isTenReveal &&
    drawResult?.reward_kind === "cosmetic"
      ? drawResult.item
      : null;
  const revealedCoinDraw =
    isGacha &&
    phase === "revealed" &&
    !isTenReveal &&
    drawResult?.reward_kind === "coins"
      ? drawResult
      : null;

  const storeCosmeticId =
    isStore && storeTarget.type === "cosmetic" ? storeTarget.id : null;
  const storeCosmetic = storeCosmeticId ? cosmetics[storeCosmeticId] : null;
  const storeCosmeticOwned = Boolean(
    storeCosmeticId && collected.includes(storeCosmeticId),
  );
  const storeCosmeticEquipped = Boolean(
    storeCosmeticId &&
      storeCosmetic &&
      shop.equipped[storeCosmetic.slot] === storeCosmeticId,
  );

  const stageCosmeticId = isBag
    ? bagCosmeticId
    : isStore
      ? (storeCosmeticId ?? undefined)
      : (previewPoolItem ?? revealedCosmeticId ?? undefined);
  const stageCosmetic = stageCosmeticId ? cosmetics[stageCosmeticId] : null;
  const wonCosmetic = revealedCosmeticId ? cosmetics[revealedCosmeticId] : null;
  const wonEquipped =
    revealedCosmeticId &&
    wonCosmetic &&
    shop.equipped[wonCosmetic.slot] === revealedCosmeticId;

  const previewTheme =
    stageCosmeticId && cosmetics[stageCosmeticId].slot === "theme"
      ? stageCosmeticId
      : shop.equipped.theme;
  const previewEffect =
    stageCosmeticId && cosmetics[stageCosmeticId].slot === "effect"
      ? stageCosmeticId
      : null;

  const srLeft = Math.max(1, shop.pity.sr_limit - shop.pity.sr);
  const ssrLeft = Math.max(1, shop.pity.ssr_limit - shop.pity.ssr);
  const hasRetrySingle = pendingDrawState?.count === 1;
  const hasRetryTen = pendingDrawState?.count === 10;
  const singleDrawDisabled =
    busy || loading || (!hasRetrySingle && balance < boxPrice);
  const tenDrawDisabled =
    busy || loading || (!hasRetryTen && balance < tenBoxPrice);
  const singleDrawLabel =
    animating && activeDrawCount === 1
      ? "开启中…"
      : hasRetrySingle
        ? "重试抽取"
        : `单抽 ${boxPrice} 星币`;
  const tenDrawLabel =
    animating && activeDrawCount === 10
      ? "开启中…"
      : hasRetryTen
        ? "重试十连"
        : `十连 ${tenBoxPrice} 星币`;

  const boxRarity = animating && drawResult ? drawResult.rarity : null;
  const voucherOrders = shop.orders.filter(
    (o) => o.kind === "mystery_gift" || o.kind === "skin_wish",
  );
  const existingMysteryOrder =
    (latestOrder?.kind === "mystery_gift" ? latestOrder : null) ??
    shop.orders.find((o) => o.kind === "mystery_gift") ??
    null;
  const existingWishOrder =
    (latestOrder?.kind === "skin_wish" ? latestOrder : null) ??
    shop.orders.find((o) => o.kind === "skin_wish") ??
    null;

  const mysteryRemaining = Math.max(
    0,
    shop.quotas.mystery_limit - shop.quotas.mystery_used,
  );
  const wishPersonalRemaining = Math.max(
    0,
    shop.quotas.wish_limit - shop.quotas.wish_used,
  );
  const wishClassRemaining = Math.max(
    0,
    shop.quotas.wish_class_limit - shop.quotas.wish_class_used,
  );

  const weeklyPercent = Math.min(
    100,
    Math.round(
      (shop.weekly_earnings.earned / Math.max(1, shop.weekly_earnings.limit)) *
        100,
    ),
  );

  const showWonEquip = Boolean(
    !previewPoolItem && revealedCosmeticId && wonCosmetic && !wonEquipped,
  );
  const showPoolEquip = Boolean(
    previewPoolItem &&
      collected.includes(previewPoolItem) &&
      shop.equipped[cosmetics[previewPoolItem].slot] !== previewPoolItem,
  );

  return (
    <div className="shop-content">
      <section
        className={`shop-stage ${
          isGacha && phase === "revealed" && drawResult && !previewPoolItem
            ? `is-reveal-${drawResult.rarity.toLowerCase()}`
            : ""
        }`}
        aria-label={isBag ? "装扮预览" : isStore ? "商品详情" : "星光盲盒"}
      >
        <div className="shop-stage-heading" aria-live="polite">
          <div>
            <div className="shop-stage-title-row">
              <h3>
                {isBag
                  ? bagTitle
                    ? bagTitle.name
                    : (bagCosmetic?.name ?? "背包还是空的")
                  : isStore
                    ? storeTarget.type === "mystery"
                      ? "神秘小商品"
                      : storeTarget.type === "wish"
                        ? "许愿新皮肤"
                        : (storeCosmetic?.name ?? "直购商城")
                    : previewPoolItem && stageCosmetic
                      ? stageCosmetic.name
                      : animating
                        ? activeDrawCount === 10
                          ? "十连开启中…"
                          : "盲盒开启中…"
                        : isTenReveal
                          ? "十连抽结果"
                          : revealedCoinDraw
                            ? `+${revealedCoinDraw.coins_won} 星币`
                            : stageCosmetic
                              ? stageCosmetic.name
                              : "星光盲盒"}
              </h3>
              {stageCosmetic && !animating && (
                <RarityBadge rarity={stageCosmetic.rarity} />
              )}
              {isTenReveal && drawResult && !animating && (
                <RarityBadge rarity={drawResult.rarity} />
              )}
              {isGacha &&
                !previewPoolItem &&
                !isTenReveal &&
                phase === "revealed" &&
                drawResult?.is_new && (
                  <span className="shop-new-tag">NEW</span>
                )}
            </div>
            {isBag && bagTitle ? (
              <span className="shop-stage-caption">
                天梯头衔 · {bagTitleUnlocked ? "已解锁" : "未解锁"}
              </span>
            ) : isBag && bagCosmetic ? (
              <span className="shop-stage-caption">
                预览 · {slots[bagCosmetic.slot]}
              </span>
            ) : isStore ? (
              <span className="shop-stage-caption">
                {storeTarget.type === "mystery"
                  ? `${MYSTERY_GIFT_PRICE} 星币 · 个人限 1 次 · 凭码找老师领取`
                  : storeTarget.type === "wish"
                    ? `${SKIN_WISH_PRICE} 星币 · 个人限 1 次 · 本班剩余 ${wishClassRemaining}/${shop.quotas.wish_class_limit}`
                    : storeCosmetic
                      ? `${storeCosmeticOwned ? "已拥有" : `${storeCosmetic.directPrice} 星币直购`} · ${storeCosmetic.tagline}`
                      : ""}
              </span>
            ) : isTenReveal && drawResult ? (
              <span className="shop-stage-caption">
                {tenNewCount > 0 ? `${tenNewCount} 件新装扮 · ` : ""}共获 +
                {drawResult.total_coins_won} 星币
              </span>
            ) : stageCosmetic && !animating ? (
              <span className="shop-stage-caption">
                {previewPoolItem
                  ? `${collected.includes(previewPoolItem) ? "已拥有" : stageCosmetic.directPrice === null ? "盲盒限定" : "奖池预览"} · ${stageCosmetic.tagline}`
                  : `${drawResult?.pity_triggered === "ssr" ? "SSR 保底" : drawResult?.pity_triggered === "sr" ? "SR+ 保底" : "新获得"} · ${slots[stageCosmetic.slot]}`}
              </span>
            ) : isGacha && !revealedCoinDraw && !animating ? (
              <span className="shop-stage-caption">
                主题皮肤 · 答题特效 · 不等额星币
              </span>
            ) : null}
          </div>
          {(isBag
            ? bagTitle
              ? bagTitleEquipped
              : equipActive
            : isStore
              ? storeCosmeticEquipped
              : !previewPoolItem && wonEquipped) && (
            <span className="shop-equipped">
              <CheckCircle2 size={15} /> 使用中
            </span>
          )}
          {isGacha && previewPoolItem && (
            <button
              className="shop-bag-link"
              type="button"
              onClick={() => setPreviewPoolItem(null)}
            >
              返回盲盒
            </button>
          )}
          {isGacha && !previewPoolItem && (revealedCosmeticId || tenHighlightItem) && (
            <button
              className="shop-bag-link"
              type="button"
              onClick={() => {
                const targetId = revealedCosmeticId ?? tenHighlightItem;
                if (targetId) setBagTarget({ type: "cosmetic", id: targetId });
                onTabChange("bag");
              }}
            >
              <Backpack size={16} /> 去背包
            </button>
          )}
        </div>

        {isBag ? (
          bagTitleId ? (
            <TitlePreview
              titleId={bagTitleId}
              account={account}
              unlocked={bagTitleUnlocked}
            />
          ) : (
            <PracticePreview
              key={bagCosmeticId ?? "default"}
              theme={previewTheme}
              effect={previewEffect}
              animation={animation}
              onReplay={() => setAnimation((n) => n + 1)}
            />
          )
        ) : isStore ? (
          storeTarget.type === "mystery" ? (
            <div className="shop-feature-stage is-mystery">
              <div className="feature-stage-icon">
                <Gift size={34} />
              </div>
              {existingMysteryOrder ? (
                <div className="shop-voucher-card" role="status">
                  <span className="voucher-tag">已兑换（限 1 次）</span>
                  <strong className="voucher-code">
                    {existingMysteryOrder.code}
                  </strong>
                  <p>请记住或截图此兑换码，课后找老师领取神秘小商品。</p>
                </div>
              ) : (
                <>
                  <h4>线下神秘小礼物</h4>
                  <p>
                    消耗 {MYSTERY_GIFT_PRICE}{" "}
                    星币兑换一张实体礼品凭证（每人限 1 次），生成兑换码后课后找老师核销领取。
                  </p>
                </>
              )}
            </div>
          ) : storeTarget.type === "wish" ? (
            <div className="shop-feature-stage is-wish">
              <div className="feature-stage-icon">
                <Wand2 size={32} />
              </div>
              {existingWishOrder ? (
                <div className="shop-voucher-card" role="status">
                  <span className="voucher-tag">心愿已提交（限 1 次）</span>
                  <strong className="voucher-code">
                    {existingWishOrder.code}
                  </strong>
                  <p className="voucher-note">“{existingWishOrder.note}”</p>
                  <p>
                    本班已使用 {shop.quotas.wish_class_used} /{" "}
                    {shop.quotas.wish_class_limit} 个许愿名额。
                  </p>
                </div>
              ) : wishClassRemaining === 0 ? (
                <>
                  <h4>本班许愿名额已满</h4>
                  <p>
                    许愿新皮肤全班共享 {shop.quotas.wish_class_limit} 次，当前名额已全部用完。
                  </p>
                </>
              ) : (
                <div className="shop-wish-form">
                  <label htmlFor="shop-wish-input">
                    描述你想定制的新皮肤或特效（本班剩余 {wishClassRemaining}/
                    {shop.quotas.wish_class_limit}）
                  </label>
                  <textarea
                    id="shop-wish-input"
                    rows={3}
                    maxLength={80}
                    placeholder="例如：深海鲸鱼主题、像素风主题、冰雪结晶答题特效…"
                    value={wishText}
                    onChange={(e) => setWishText(e.target.value)}
                  />
                  <span className="wish-char-count">
                    {wishText.trim().length} / 80
                  </span>
                </div>
              )}
            </div>
          ) : (
            <PracticePreview
              key={storeCosmeticId ?? "store"}
              theme={previewTheme}
              effect={previewEffect}
              animation={animation}
              onReplay={() => setAnimation((n) => n + 1)}
            />
          )
        ) : previewPoolItem && stageCosmetic ? (
          <PracticePreview
            key={previewPoolItem}
            theme={previewTheme}
            effect={previewEffect}
            animation={animation}
            onReplay={() => setAnimation((n) => n + 1)}
          />
        ) : isTenReveal && drawResult ? (
          <TenDrawReveal
            draw={drawResult}
            animation={animation}
            onPreview={(item) => {
              setPreviewPoolItem(item);
              setAnimation((n) => n + 1);
            }}
          />
        ) : revealedCoinDraw ? (
          <CoinPrizeReveal draw={revealedCoinDraw} animation={animation} />
        ) : revealedCosmeticId && stageCosmetic ? (
          <div
            className={`shop-cosmetic-reveal rarity-stage-${stageCosmetic.rarity.toLowerCase()}`}
          >
            <PracticePreview
              key={`${revealedCosmeticId}:${animation}`}
              theme={previewTheme}
              effect={previewEffect}
              animation={animation}
              onReplay={() => setAnimation((n) => n + 1)}
            />
          </div>
        ) : (
          <div
            className={`shop-box-scene is-${phase} ${
              boxRarity ? `rarity-glow-${boxRarity.toLowerCase()}` : ""
            }`}
            aria-hidden={!animating}
          >
            <span className="shop-box-aura" aria-hidden="true" />
            <span className="shop-box-beams" aria-hidden="true" />
            <span className="shop-box-sparks" aria-hidden="true">
              {BURST_SPARKS.map((idx) => (
                <i key={idx} />
              ))}
            </span>
            <span className="shop-box">
              <span className="shop-box-lid" />
              <span className="shop-box-crack" />
              <span className="shop-box-stamp">
                {boxRarity === "SSR" ? (
                  <Crown size={30} />
                ) : (
                  <Sparkles size={30} />
                )}
              </span>
            </span>
            {animating && pendingResult.current && (
              <button
                type="button"
                className="shop-skip-anim"
                onClick={() => {
                  if (pendingResult.current)
                    finishReveal(pendingResult.current);
                }}
              >
                跳过
              </button>
            )}
          </div>
        )}

        {isGacha && (
          <div className="shop-pity-panel" aria-label="保底进度">
            <div className="shop-pity-row">
              <span className="shop-pity-label">
                <RarityBadge rarity="SR" />
                {srLeft === 1
                  ? "下一抽必出 SR 或以上"
                  : `SR+ 保底 · 剩余 ${srLeft} 抽`}
              </span>
              <span className="shop-pity-count">
                {shop.pity.sr} / {shop.pity.sr_limit}
              </span>
            </div>
            <div className="shop-pity-bar is-sr">
              <span
                style={{
                  width: `${Math.min(100, (shop.pity.sr / shop.pity.sr_limit) * 100)}%`,
                }}
              />
            </div>
            <div className="shop-pity-row">
              <span className="shop-pity-label">
                <RarityBadge rarity="SSR" />
                {ssrLeft === 1
                  ? "下一抽必出 SSR"
                  : `SSR 保底 · 剩余 ${ssrLeft} 抽`}
              </span>
              <span className="shop-pity-count">
                {shop.pity.ssr} / {shop.pity.ssr_limit}
              </span>
            </div>
            <div className="shop-pity-bar is-ssr">
              <span
                style={{
                  width: `${Math.min(100, (shop.pity.ssr / shop.pity.ssr_limit) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      <section
        key={`${tab}:${section}`}
        className="shop-collection"
        aria-label={isBag ? "已获得的奖励" : isStore ? "直购商品" : "本期奖池"}
      >
        {!isBag && (
          <>
            <details className="shop-earn-box">
              <summary>
                <span className="earn-summary-left">
                  <Coins size={14} />
                  本周学习获币
                  <strong>
                    {shop.weekly_earnings.earned} / {shop.weekly_earnings.limit}
                  </strong>
                </span>
                <span className="earn-bar" aria-hidden="true">
                  <i style={{ width: `${weeklyPercent}%` }} />
                </span>
                <span className="earn-toggle">获取条件</span>
              </summary>
              <div className="earn-rules-body">
                <ul>
                  {COIN_EARNING_RULES.map((rule) => (
                    <li key={rule.label}>
                      <span>{rule.label}</span>
                      <strong>{rule.reward}</strong>
                    </li>
                  ))}
                </ul>
                <p>
                  学习获取星币每周上限 {shop.weekly_earnings.limit} 币（周一 00:00 重置），盲盒开出的星币不计入上限。
                </p>
              </div>
            </details>

            <div
              className="shop-mode-switch"
              role="group"
              aria-label="商店分区"
            >
              <button
                type="button"
                aria-pressed={section === "gacha"}
                onClick={() => {
                  setSection("gacha");
                  setError("");
                }}
              >
                <Sparkles size={15} /> 星光盲盒
              </button>
              <button
                type="button"
                aria-pressed={section === "store"}
                onClick={() => {
                  setSection("store");
                  setError("");
                  setLatestOrder(null);
                }}
              >
                <ShoppingBag size={15} /> 直购商城
              </button>
            </div>
          </>
        )}

        {isStore ? (
          <>
            <section className="shop-item-group" aria-label="特色兑换">
              <h4>特色兑换</h4>
              <div className="shop-special-grid">
                <button
                  type="button"
                  className="shop-special-card is-mystery"
                  aria-pressed={storeTarget.type === "mystery"}
                  onClick={() => {
                    setStoreTarget({ type: "mystery" });
                    setLatestOrder(null);
                    setError("");
                  }}
                >
                  <span className="special-icon">
                    <Gift size={20} />
                  </span>
                  <div className="special-body">
                    <strong>神秘小商品</strong>
                    <span>每人限 1 次 · 凭码线下领取</span>
                  </div>
                  <span className="price-pill">
                    {mysteryRemaining === 0 ? (
                      "已兑换"
                    ) : (
                      <>
                        <Coins size={12} /> {MYSTERY_GIFT_PRICE}
                      </>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  className="shop-special-card is-wish"
                  aria-pressed={storeTarget.type === "wish"}
                  onClick={() => {
                    setStoreTarget({ type: "wish" });
                    setLatestOrder(null);
                    setError("");
                  }}
                >
                  <span className="special-icon">
                    <Wand2 size={20} />
                  </span>
                  <div className="special-body">
                    <strong>许愿新皮肤</strong>
                    <span>
                      每人限 1 次 · 本班剩余 {wishClassRemaining}/
                      {shop.quotas.wish_class_limit}
                    </span>
                  </div>
                  <span className="price-pill">
                    {wishPersonalRemaining === 0 ? (
                      "已许愿"
                    ) : wishClassRemaining === 0 ? (
                      "本班已满"
                    ) : (
                      <>
                        <Coins size={12} /> {SKIN_WISH_PRICE}
                      </>
                    )}
                  </span>
                </button>
              </div>
            </section>

            {slotOrder.map((slot) => {
              const items = directBuyIds.filter(
                (id) => cosmetics[id].slot === slot,
              );
              return (
                <section
                  className="shop-item-group"
                  key={slot}
                  aria-label={`直购${slots[slot]}`}
                >
                  <h4>
                    直购{slots[slot]}
                    <small>非 SSR 均支持直购</small>
                  </h4>
                  <ul className="shop-items">
                    {items.map((id) => {
                      const info = cosmetics[id];
                      const isOwned = collected.includes(id);
                      const isEquipped = shop.equipped[slot] === id;
                      const pressed =
                        storeTarget.type === "cosmetic" &&
                        storeTarget.id === id;
                      return (
                        <li key={id}>
                          <button
                            className={`shop-tile rarity-tile-${info.rarity.toLowerCase()}`}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => {
                              setStoreTarget({ type: "cosmetic", id });
                              setLatestOrder(null);
                              setError("");
                              setAnimation((n) => n + 1);
                            }}
                          >
                            <RewardArt item={id} />
                            <span className="reward-meta-row">
                              <span className="reward-name">{info.name}</span>
                              <RarityBadge rarity={info.rarity} />
                            </span>
                            <span className="tile-price-row">
                              {isOwned ? (
                                isEquipped ? (
                                  "使用中"
                                ) : (
                                  "已拥有"
                                )
                              ) : (
                                <>
                                  <Coins size={11} /> {info.directPrice}
                                </>
                              )}
                            </span>
                            {isOwned && (
                              <span className="shop-owned-mark">
                                <Check size={11} />{" "}
                                {isEquipped ? "使用中" : "已有"}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}

            {voucherOrders.length > 0 && (
              <section className="shop-orders-box" aria-label="我的兑换与心愿">
                <h4>我的兑换与心愿（{voucherOrders.length}）</h4>
                <ul>
                  {voucherOrders.map((ord) => (
                    <li key={ord.id}>
                      <div className="order-top">
                        <strong>{ord.title}</strong>
                        <span className="order-code">{ord.code}</span>
                        <span
                          className={`order-status ${ord.status === "fulfilled" ? "is-done" : ""}`}
                        >
                          {ord.status === "fulfilled" ? "已完成" : "待处理"}
                        </span>
                      </div>
                      {ord.kind === "skin_wish" && ord.note && (
                        <p className="order-note">{ord.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : (
          <>
            <div className="shop-pool-title">
              <h3>{isBag ? "我的装扮与头衔" : "本期奖池"}</h3>
              <span>
                {collected.length} / {cosmeticIds.length} 装扮
                {isBag
                  ? ` · ${unlockedTitles.length} / ${LADDER_TIERS.length} 头衔`
                  : shop.total_draws > 0
                    ? ` · 已抽 ${shop.total_draws} 次`
                    : ""}
              </span>
            </div>

            {isBag && (
              <section className="shop-item-group" aria-label="天梯头衔">
                <h4>
                  天梯头衔
                  <small>周赛段位结算获得</small>
                </h4>
                <ul className="shop-titles-grid">
                  {LADDER_TIERS.map((tier) => {
                    const owned = unlockedTitles.includes(tier.id);
                    const equipped = shop.equipped.title === tier.id;
                    const pressed =
                      resolvedBagTarget?.type === "title" &&
                      resolvedBagTarget.id === tier.id;
                    return (
                      <li key={tier.id}>
                        <button
                          type="button"
                          className={`shop-title-card ${owned ? "is-unlocked" : "is-locked"}`}
                          aria-pressed={pressed}
                          style={
                            {
                              "--title-bg": tier.colors[0],
                              "--title-ink": tier.colors[1],
                              "--title-border": tier.colors[2],
                            } as CSSProperties
                          }
                          onClick={() =>
                            setBagTarget({ type: "title", id: tier.id })
                          }
                        >
                          <span className="title-card-top">
                            <span className={`ladder-title-badge is-${tier.id}`}>
                              {tier.name}
                            </span>
                            {equipped ? (
                              <span className="title-state is-active">
                                <Check size={11} /> 使用中
                              </span>
                            ) : owned ? (
                              <span className="title-state">已获得</span>
                            ) : (
                              <span className="title-state is-locked">
                                <Lock size={11} /> {tier.minimum === 0 ? "1+" : `${tier.minimum}+`} 分
                              </span>
                            )}
                          </span>
                          <span className="title-card-sub">
                            结算奖励 {tier.coins} 星币
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {isGacha && (
              <div className="shop-coin-tiers" aria-label="星币奖池">
                {coinPrizeTiers.map((tier) => (
                  <div
                    key={tier.rarity}
                    className={`shop-coin-chip rarity-chip-${tier.rarity.toLowerCase()}`}
                  >
                    <RarityBadge rarity={tier.rarity} />
                    <strong>{tier.range}</strong>
                  </div>
                ))}
              </div>
            )}

            {isGacha && allCollected && (
              <p className="shop-all-collected-note" role="status">
                本期 {cosmeticIds.length} 件装扮已集齐，继续抽取仅获得星币
              </p>
            )}

            {slotOrder.map((slot) => {
              const items = (isBag ? collected : cosmeticIds).filter(
                (id) => cosmetics[id].slot === slot,
              );
              if (!items.length) return null;
              return (
                <section
                  className="shop-item-group"
                  key={slot}
                  aria-label={slots[slot]}
                >
                  <h4>
                    {slots[slot]}
                    {isGacha && <small>点击可预览</small>}
                  </h4>
                  <ul className="shop-items">
                    {items.map((id) => {
                      const info = cosmetics[id];
                      const isOwned = collected.includes(id);
                      const mark = isBag
                        ? shop.equipped[slot] === id
                          ? "使用中"
                          : undefined
                        : isOwned
                          ? "已有"
                          : info.directPrice === null
                            ? "限定"
                            : undefined;
                      const pressed = isBag
                        ? id === bagCosmeticId
                        : id === previewPoolItem;
                      return (
                        <li key={id}>
                          <button
                            className={`shop-tile rarity-tile-${info.rarity.toLowerCase()}`}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => {
                              if (isBag) {
                                setBagTarget({ type: "cosmetic", id });
                              } else {
                                setPreviewPoolItem(
                                  previewPoolItem === id ? null : id,
                                );
                              }
                              setAnimation((n) => n + 1);
                            }}
                          >
                            <RewardArt item={id} />
                            <span className="reward-meta-row">
                              <span className="reward-name">{info.name}</span>
                              <RarityBadge rarity={info.rarity} />
                            </span>
                            {mark && (
                              <span
                                className={`shop-owned-mark ${
                                  mark === "限定" ? "is-exclusive" : ""
                                }`}
                              >
                                {mark !== "限定" && <Check size={11} />} {mark}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}

            {isGacha && shop.recent_draws.length > 0 && (
              <details className="shop-recent">
                <summary>最近抽取记录（{shop.recent_draws.length}）</summary>
                <ul>
                  {shop.recent_draws.slice(0, 10).map((rec) => (
                    <li key={rec.id}>
                      <RarityBadge rarity={rec.rarity} />
                      <span>
                        {rec.reward_kind === "cosmetic" && rec.item
                          ? cosmetics[rec.item].name
                          : `+${rec.coins_won} 星币`}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {isGacha && (
              <p className="shop-odds">
                SSR 6% · SR 17% · R 31% · N 46% · 6 抽保底 SR+ · 18 抽保底 SSR
              </p>
            )}
          </>
        )}
      </section>

      <div className="shop-actions">
        {error && (
          <p className="shop-status" role="alert">
            {error}
          </p>
        )}
        {isBag ? (
          bagTitleId && bagTitle ? (
            bagTitleUnlocked ? (
              <button
                className={`shop-command ${bagTitleEquipped ? "secondary" : "primary"}`}
                type="button"
                disabled={busy || loading}
                onClick={() =>
                  void equip("title", bagTitleEquipped ? null : bagTitleId)
                }
              >
                {bagTitleEquipped ? "卸下头衔" : "佩戴头衔"}
              </button>
            ) : (
              <button className="shop-command secondary" type="button" disabled>
                天梯结算达到 {bagTitle.name} 后解锁
              </button>
            )
          ) : bagCosmeticId && bagCosmetic ? (
            <button
              className={`shop-command ${equipActive ? "secondary" : "primary"}`}
              type="button"
              disabled={busy || loading}
              onClick={() =>
                void equip(bagCosmetic.slot, equipActive ? null : bagCosmeticId)
              }
            >
              {equipActive ? "恢复默认" : "装备"}
            </button>
          ) : (
            <button
              className="shop-command primary"
              type="button"
              onClick={() => onTabChange("shop")}
            >
              去星币商店
            </button>
          )
        ) : isStore ? (
          storeTarget.type === "mystery" ? (
            <button
              className="shop-command primary"
              type="button"
              disabled={
                busy ||
                loading ||
                mysteryRemaining === 0 ||
                balance < MYSTERY_GIFT_PRICE
              }
              onClick={() => void redeemMystery()}
            >
              <Coins size={17} />{" "}
              {mysteryRemaining === 0
                ? "已兑换（每人限 1 次）"
                : balance < MYSTERY_GIFT_PRICE
                  ? `还差 ${MYSTERY_GIFT_PRICE - balance} 星币`
                  : `${MYSTERY_GIFT_PRICE} 星币兑换`}
            </button>
          ) : storeTarget.type === "wish" ? (
            <button
              className="shop-command primary"
              type="button"
              disabled={
                busy ||
                loading ||
                wishPersonalRemaining === 0 ||
                wishClassRemaining === 0 ||
                balance < SKIN_WISH_PRICE ||
                wishText.trim().length < 2
              }
              onClick={() => void submitWish()}
            >
              <Coins size={17} />{" "}
              {wishPersonalRemaining === 0
                ? "已提交（每人限 1 次）"
                : wishClassRemaining === 0
                  ? `本班名额已满（${shop.quotas.wish_class_limit}/${shop.quotas.wish_class_limit}）`
                  : balance < SKIN_WISH_PRICE
                    ? `还差 ${SKIN_WISH_PRICE - balance} 星币`
                    : `${SKIN_WISH_PRICE} 星币提交心愿`}
            </button>
          ) : storeCosmeticId && storeCosmetic ? (
            storeCosmeticOwned ? (
              <button
                className={`shop-command ${storeCosmeticEquipped ? "secondary" : "primary"}`}
                type="button"
                disabled={busy || loading}
                onClick={() =>
                  void equip(
                    storeCosmetic.slot,
                    storeCosmeticEquipped ? null : storeCosmeticId,
                  )
                }
              >
                {storeCosmeticEquipped ? "恢复默认" : "立即装备"}
              </button>
            ) : (
              <button
                className="shop-command primary"
                type="button"
                disabled={
                  busy ||
                  loading ||
                  storeCosmetic.directPrice === null ||
                  balance < storeCosmetic.directPrice
                }
                onClick={() => void buyCosmetic(storeCosmeticId)}
              >
                <Coins size={17} />{" "}
                {storeCosmetic.directPrice !== null &&
                balance < storeCosmetic.directPrice
                  ? `还差 ${storeCosmetic.directPrice - balance} 星币`
                  : `${storeCosmetic.directPrice} 星币直购`}
              </button>
            )
          ) : null
        ) : (
          <div className="shop-gacha-commands">
            {showWonEquip && revealedCosmeticId && wonCosmetic && (
              <button
                className="shop-command primary shop-equip-shortcut"
                type="button"
                disabled={busy || loading}
                onClick={() =>
                  void equip(wonCosmetic.slot, revealedCosmeticId)
                }
              >
                立即装备
              </button>
            )}
            {showPoolEquip && previewPoolItem && (
              <button
                className="shop-command primary shop-equip-shortcut"
                type="button"
                disabled={busy || loading}
                onClick={() =>
                  void equip(cosmetics[previewPoolItem].slot, previewPoolItem)
                }
              >
                装备
              </button>
            )}
            <div className="shop-command-row">
              <button
                className={`shop-command ${
                  showWonEquip || showPoolEquip ? "secondary" : "primary"
                }`}
                type="button"
                disabled={singleDrawDisabled}
                title={
                  !hasRetrySingle && balance < boxPrice
                    ? `还差 ${boxPrice - balance} 星币`
                    : undefined
                }
                onClick={() => void draw(1)}
              >
                <Coins size={16} /> {singleDrawLabel}
              </button>
              <button
                className="shop-command is-ten"
                type="button"
                disabled={tenDrawDisabled}
                title={
                  !hasRetryTen && balance < tenBoxPrice
                    ? `还差 ${tenBoxPrice - balance} 星币`
                    : undefined
                }
                onClick={() => void draw(10)}
              >
                <Sparkles size={16} /> {tenDrawLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
