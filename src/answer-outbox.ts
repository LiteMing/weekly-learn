import {
  syncBatchSize,
  type SyncEndpoint,
  type SyncOperation,
  type SyncReceipt,
} from "../shared/answer-sync";
import type { WalletBalance } from "../shared/wallet";
import { api, message, RequestError, requestId } from "./api";

type Entry = SyncOperation & { created: number; notBefore?: number };
type SyncFailure = { id: string; message: string };
type Snapshot = {
  pending: number;
  offline: boolean;
  delayed: boolean;
  failed: SyncFailure | null;
  wallet: WalletBalance | null;
};
type Waiter = {
  resolve: (data: unknown) => void;
  reject: (error: unknown) => void;
};

// Each key is written separately so a second tab cannot overwrite the first tab's queue.
export class AnswerOutbox {
  private readonly prefix: string;
  private readonly failures: string;
  private listeners = new Set<() => void>();
  private waiters = new Map<string, Waiter[]>();
  private timer: number | undefined;
  private running: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private receipts: BroadcastChannel | null = null;
  private active = false;
  private retries = 0;
  private writeFailed = false;
  private guarded = false;
  private sessionIds = new Set<string>();
  private wallet: WalletBalance | null = null;
  private snapshot: Snapshot = {
    pending: 0,
    offline: false,
    delayed: false,
    failed: null,
    wallet: null,
  };

  constructor(private readonly account: string) {
    this.prefix = "wl-answers:v1:" + account + ":";
    this.failures = this.prefix + "notice";
  }

  getSnapshot = () => this.snapshot;
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };

  entries(): Entry[] {
    try {
      const result: Entry[] = [];
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(this.prefix + "item:")) continue;
        const item = JSON.parse(
          localStorage.getItem(key) ?? "null",
        ) as Entry | null;
        if (item?.id) result.push(item);
      }
      return result.sort(
        (a, b) => a.created - b.created || a.id.localeCompare(b.id),
      );
    } catch {
      return [];
    }
  }

  private confirmLeave = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = true;
  };

  private update() {
    let failed: SyncFailure | null = null;
    try {
      failed = JSON.parse(localStorage.getItem(this.failures) ?? "null");
    } catch {
      /* The next attempted save will report unavailable storage. */
    }
    const entries = this.entries();
    this.snapshot = {
      pending: entries.length,
      offline: !navigator.onLine,
      delayed: this.retries > 0,
      failed,
      wallet: this.wallet,
    };
    const guard = this.active && (entries.length > 0 || this.writeFailed);
    if (guard !== this.guarded) {
      this.guarded = guard;
      if (guard) window.addEventListener("beforeunload", this.confirmLeave);
      else window.removeEventListener("beforeunload", this.confirmLeave);
    }
    for (const callback of this.listeners) callback();
  }

  private receiveWallet(wallet: WalletBalance) {
    if (this.wallet && this.wallet.version >= wallet.version) return;
    this.wallet = wallet;
    this.update();
  }

  private channel = (event: StorageEvent) => {
    if (event.key && !event.key.startsWith(this.prefix)) return;
    this.update();
    this.schedule(300);
  };
  private online = () => {
    this.retries = 0;
    this.update();
    void this.flush();
  };
  private offline = () => this.update();
  private hidden = () => {
    if (document.visibilityState === "hidden") void this.flush(true);
    else if (this.snapshot.pending) void this.flush();
  };
  private pageHide = () => {
    void this.flush(true);
  };

  start() {
    this.active = true;
    if (typeof BroadcastChannel !== "undefined") {
      this.receipts = new BroadcastChannel(this.prefix);
      this.receipts.onmessage = ({
        data,
      }: MessageEvent<SyncReceipt | { wallet: WalletBalance }>) => {
        if ("wallet" in data) {
          this.receiveWallet(data.wallet);
          return;
        }
        if (this.waiters.has(data.id)) this.accept(data);
        this.update();
      };
    }
    window.addEventListener("storage", this.channel);
    window.addEventListener("online", this.online);
    window.addEventListener("offline", this.offline);
    window.addEventListener("pagehide", this.pageHide);
    document.addEventListener("visibilitychange", this.hidden);
    this.update();
    this.schedule(0);
    return () => {
      this.active = false;
      this.controller?.abort();
      this.receipts?.close();
      this.receipts = null;
      this.clearTimer();
      window.removeEventListener("storage", this.channel);
      window.removeEventListener("online", this.online);
      window.removeEventListener("offline", this.offline);
      window.removeEventListener("pagehide", this.pageHide);
      document.removeEventListener("visibilitychange", this.hidden);
      this.update();
    };
  }

  private clearTimer() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number) {
    if (
      !this.active ||
      !this.snapshot.pending ||
      !navigator.onLine ||
      this.timer !== undefined
    )
      return;
    this.timer = window.setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, delay);
  }

  private store(
    endpoint: SyncEndpoint,
    body: Record<string, unknown>,
    id: string,
    notBefore?: number,
  ) {
    if (!this.active) throw new Error("请重新登录后作答");
    const key = this.prefix + "item:" + id;
    try {
      const existing = localStorage.getItem(key);
      if (!existing) {
        const created = Math.max(
          Date.now(),
          (this.entries().at(-1)?.created ?? 0) + 1,
        );
        localStorage.setItem(
          key,
          JSON.stringify({
            id,
            endpoint,
            body,
            created,
            notBefore,
          } satisfies Entry),
        );
      }
      this.writeFailed = false;
      this.sessionIds.add(id);
    } catch {
      this.writeFailed = true;
      this.update();
      throw new Error("本机保存失败，请检查浏览器存储后重试");
    }
  }

  enqueue(
    endpoint: SyncEndpoint,
    body: Record<string, unknown>,
    id: string,
    immediate = false,
    notBefore?: number,
  ) {
    this.store(endpoint, body, id, notBefore);
    this.update();
    if (immediate || this.snapshot.pending >= syncBatchSize) void this.flush();
    else this.schedule(3000);
  }

  submit<T>(
    endpoint: SyncEndpoint,
    body: Record<string, unknown>,
    deferred = false,
    id = requestId(),
    notBefore?: number,
  ): Promise<T> {
    this.store(endpoint, body, id, notBefore);
    const result = new Promise<T>((resolve, reject) => {
      const listeners = this.waiters.get(id) ?? [];
      listeners.push({ resolve: (data) => resolve(data as T), reject });
      this.waiters.set(id, listeners);
    });
    this.update();
    if (!deferred || this.snapshot.pending >= syncBatchSize) void this.flush();
    else this.schedule(3000);
    return result;
  }

  dismissFailure = () => {
    try {
      localStorage.removeItem(this.failures);
    } catch {
      /* Leave the notice visible. */
    }
    this.update();
  };

  private accept(receipt: SyncReceipt) {
    if (receipt.status >= 500 || [401, 429].includes(receipt.status))
      return false;
    const key = this.prefix + "item:" + receipt.id;
    const waiting = this.waiters.get(receipt.id);
    const failed = receipt.status >= 400;
    const error = new RequestError(
      receipt.status,
      (receipt.data as { error?: string } | null)?.error || "这次作答无法同步",
    );
    if (failed && !waiting?.length && localStorage.getItem(key))
      localStorage.setItem(
        this.failures,
        JSON.stringify({ id: receipt.id, message: error.message }),
      );
    localStorage.removeItem(key);
    this.waiters.delete(receipt.id);
    this.sessionIds.delete(receipt.id);
    for (const listener of waiting ?? []) {
      if (failed) listener.reject(error);
      else listener.resolve(receipt.data);
    }
    return true;
  }

  // keepalive is opportunistic. A missing response leaves every entry intact for replay.
  flush(keepalive = false): Promise<void> {
    if (this.running) return this.running;
    if (!this.active || !navigator.onLine || !this.entries().length)
      return Promise.resolve();
    this.clearTimer();
    const send = async () => {
      if (!this.active) return;
      const entries = this.entries().slice(0, syncBatchSize);
      const now = Date.now();
      const future = entries.findIndex((entry) => (entry.notBefore ?? 0) > now);
      if (future === 0) {
        this.schedule(entries[0].notBefore! - now);
        return;
      }
      if (future > 0) entries.splice(future);
      if (!entries.length) return;
      const controller = new AbortController();
      this.controller = controller;
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      try {
        const response = await api<{
          receipts: SyncReceipt[];
          wallet?: WalletBalance;
        }>("/answer-sync", {
          method: "POST",
          body: { account: this.account, operations: entries },
          keepalive,
          signal: controller.signal,
        });
        if (response.wallet && this.active) {
          this.receiveWallet(response.wallet);
          this.receipts?.postMessage({ wallet: response.wallet });
        }
        const parts = new Map(
          entries.map((entry) => [entry.id, entry.endpoint]),
        );
        const recovered = new Set<SyncEndpoint>();
        const syncedEndpoints = new Set<SyncEndpoint>();
        const syncedReceipts: SyncReceipt[] = [];
        let retry = !response.receipts.length;
        for (const receipt of response.receipts) {
          const endpoint = parts.get(receipt.id);
          if (!endpoint) continue;
          const hadWaiter = this.waiters.has(receipt.id);
          const fromPriorSession =
            !hadWaiter && !this.sessionIds.has(receipt.id);
          if (this.accept(receipt)) this.receipts?.postMessage(receipt);
          else retry = true;
          if (receipt.status < 400) {
            syncedEndpoints.add(endpoint);
            syncedReceipts.push(receipt);
            if (fromPriorSession) recovered.add(endpoint);
          }
        }
        if (syncedEndpoints.size && this.active)
          window.dispatchEvent(
            new CustomEvent("learning-answer-synced", {
              detail: { endpoints: syncedEndpoints, receipts: syncedReceipts },
            }),
          );
        if (recovered.size && this.active)
          window.dispatchEvent(
            new CustomEvent("learning-answer-recovered", { detail: recovered }),
          );
        this.retries = retry ? this.retries + 1 : 0;
      } catch (error) {
        this.retries++;
        if (error instanceof RequestError && error.status === 403) {
          try {
            localStorage.setItem(
              this.failures,
              JSON.stringify({ id: "account", message: message(error) }),
            );
          } catch {
            /* Preserve the queue for the original account. */
          }
          for (const entry of entries) {
            const waiting = this.waiters.get(entry.id);
            if (!waiting?.length) continue;
            this.waiters.delete(entry.id);
            for (const listener of waiting) listener.reject(error);
          }
        }
      } finally {
        window.clearTimeout(timeout);
        this.controller = null;
      }
    };
    // Account changes in a different tab are checked by the server on every batch.
    // A tab with an active answer must still get its receipt if another tab sent it.
    const pending = this.entries().slice(0, syncBatchSize);
    const waiting = pending.filter((entry) => this.waiters.has(entry.id));
    const run = async () => {
      if (navigator.locks && !keepalive && (this.receipts || !waiting.length)) {
        await navigator.locks.request(
          this.prefix,
          { ifAvailable: true },
          async (lock) => {
            if (lock) await send();
            else this.retries = Math.max(1, this.retries);
          },
        );
      } else await send();
    };
    this.running = run()
      .catch(() => {
        this.retries++;
      })
      .finally(() => {
        this.running = null;
        this.update();
        this.schedule(
          this.retries
            ? Math.min(16000, 600 * 2 ** Math.min(this.retries, 5))
            : 80,
        );
      });
    return this.running;
  }

  async drain(filter?: (endpoint: SyncEndpoint) => boolean): Promise<void> {
    while (this.active && navigator.onLine) {
      const pending = this.entries();
      if (!pending.some((entry) => !filter || filter(entry.endpoint))) break;
      const before = pending.length;
      await this.flush();
      const after = this.entries();
      if (this.retries > 0 || after.length >= before) break;
    }
  }
}
