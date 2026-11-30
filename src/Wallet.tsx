import { Backpack, Coins, Gift, List } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { WalletBalance, WalletPage } from "../shared/wallet";
import type { Equipment } from "../shared/shop";
import { useAnswerSyncState } from "./AnswerSync";
import Dialog from "./Dialog";
import { api } from "./api";
import "./wallet.css";
import "./shop.css";

const Shop = lazy(() => import("./Shop"));

const labels: Record<string, string> = {
  ladder_correct: "天梯答对",
  ladder_first_win: "今日首次答对天梯题",
  weekly_perfect: "周练首答全对",
  weekly_corrected: "周练错题全部订正",
  ladder_rank_reward: "天梯赛季奖励",
  cosmetic_draw: "盲盒抽取",
  shop_coin_prize: "盲盒星币奖励",
  shop_buy: "商店直购",
  shop_mystery: "兑换神秘小商品",
  shop_wish: "许愿新皮肤",
  balance_cap_adjust: "星币上限校准",
  preview_credit: "本地演示星币",
};
const dates = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export default function Wallet({
  account,
  initial,
  onEquip,
}: {
  account: string;
  initial: WalletBalance;
  onEquip: (equipment: Equipment) => void;
}) {
  const { wallet } = useAnswerSyncState();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"ledger" | "shop" | "bag">("shop");
  const [shopBalance, setShopBalance] = useState<WalletBalance>();
  const [page, setPage] = useState<WalletPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [failedCursor, setFailedCursor] = useState<number>();
  const request = useRef<AbortController | null>(null);
  const latest = [wallet, page?.wallet, shopBalance].reduce<WalletBalance>(
    (current, candidate) =>
      candidate && candidate.version >= current.version ? candidate : current,
    initial,
  );

  async function load(before?: number) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort("timeout"), 8000);
    setLoading(true);
    setError(false);
    try {
      const result = await api<WalletPage>(
        before ? `/wallet?before=${before}` : "/wallet",
        {
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      setPage((previous) => ({
        ...result,
        entries:
          before && previous
            ? [...previous.entries, ...result.entries]
            : result.entries,
      }));
    } catch {
      if (controller.signal.aborted && controller.signal.reason !== "timeout")
        return;
      setFailedCursor(before);
      setError(true);
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) setLoading(false);
    }
  }

  useEffect(() => {
    if (!open || tab !== "ledger") return;
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [open, tab, wallet?.version, shopBalance?.version]);

  return (
    <>
      <button
        type="button"
        className="wallet-trigger"
        onClick={() => {
          setTab("shop");
          setOpen(true);
        }}
        aria-label={`星币余额 ${latest.balance}，打开星币商店`}
        title="打开星币商店"
      >
        <Coins size={16} aria-hidden="true" />
        <span aria-live="polite">{latest.balance.toLocaleString("zh-CN")}</span>
      </button>
      <Dialog
        open={open}
        className="wallet-dialog"
        title={
          tab === "ledger"
            ? "星币明细"
            : tab === "shop"
              ? "星币商店"
              : "我的背包"
        }
        headingAside={
          <div className="wallet-heading-tools">
            <div
              className="wallet-balance"
              aria-label={`余额 ${latest.balance} 星币`}
            >
              <Coins size={16} aria-hidden="true" />
              <strong>{latest.balance.toLocaleString("zh-CN")}</strong>
            </div>
            <button
              type="button"
              className="icon-button wallet-ledger-button"
              aria-label="星币明细"
              aria-pressed={tab === "ledger"}
              title="星币明细"
              onClick={() => setTab("ledger")}
            >
              <List size={18} />
            </button>
          </div>
        }
        onClose={() => setOpen(false)}
      >
        {open && (
          <>
            <div className="wallet-tabs" role="group" aria-label="装扮页面">
              {(
                [
                  ["shop", "商店", Gift],
                  ["bag", "背包", Backpack],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-label={id === "shop" ? "星币商店" : undefined}
                  aria-pressed={tab === id}
                  onClick={() => setTab(id)}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
            {tab === "ledger" && (
              <div className="wallet-content">
                {page?.entries.length ? (
                  <ul className="wallet-entries" aria-label="星币流水">
                    {page.entries.map((entry) => (
                      <li key={entry.id}>
                        <span>
                          {labels[entry.kind] ?? "星币变动"}
                          <time
                            dateTime={new Date(entry.created_at).toISOString()}
                          >
                            {dates.format(entry.created_at)}
                          </time>
                        </span>
                        <strong>
                          {entry.amount > 0 ? "+" : ""}
                          {entry.amount}
                        </strong>
                      </li>
                    ))}
                  </ul>
                ) : page && !loading && !error ? (
                  <p className="muted">还没有星币记录。</p>
                ) : null}
                {loading && (
                  <p className="muted" role="status">
                    正在加载明细…
                  </p>
                )}
                {error && (
                  <div className="wallet-retry">
                    <span role="alert">暂时无法加载明细。</span>
                    <button
                      className="text-button"
                      onClick={() => void load(failedCursor)}
                    >
                      重试
                    </button>
                  </div>
                )}
                {page?.next_cursor && !loading && !error && (
                  <button
                    className="button secondary wallet-more"
                    type="button"
                    onClick={() => void load(page.next_cursor!)}
                  >
                    查看更多
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {open && (
          <Suspense
            fallback={
              tab === "ledger" ? null : (
                <p className="shop-load-state" role="status">
                  正在加载…
                </p>
              )
            }
          >
            <Shop
              account={account}
              tab={tab}
              balance={latest.balance}
              onTabChange={setTab}
              onBalance={setShopBalance}
              onEquip={onEquip}
            />
          </Suspense>
        )}
      </Dialog>
    </>
  );
}
