import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Check, CloudOff, CloudUpload, X } from "lucide-react";
import { AnswerOutbox } from "./answer-outbox";
import "./answer-sync.css";

const OutboxContext = createContext<AnswerOutbox | null>(null);
const idle = {
  pending: 0,
  offline: false,
  delayed: false,
  failed: null,
  wallet: null,
};
const idleSnapshot = () => idle;
const noSubscribe = () => () => {};

export function AnswerSyncProvider({
  account,
  children,
}: {
  account: string | null;
  children: ReactNode;
}) {
  const outbox = useMemo(
    () => (account ? new AnswerOutbox(account) : null),
    [account],
  );
  useEffect(() => outbox?.start(), [outbox]);
  return (
    <OutboxContext.Provider value={outbox}>{children}</OutboxContext.Provider>
  );
}

export const useAnswerSync = () => useContext(OutboxContext);

export function useAnswerSyncState() {
  const outbox = useAnswerSync();
  return useSyncExternalStore(
    outbox?.subscribe ?? noSubscribe,
    outbox?.getSnapshot ?? idleSnapshot,
  );
}

export function AnswerSyncStatus() {
  const outbox = useAnswerSync();
  const state = useAnswerSyncState();
  if (!outbox) return null;
  const label = state.pending
    ? state.offline
      ? "离线暂存"
      : state.delayed
        ? "等待重试"
        : "待同步"
    : "进度已同步";
  const Icon =
    state.offline && state.pending
      ? CloudOff
      : state.pending
        ? CloudUpload
        : Check;
  return (
    <aside className="answer-sync-status" aria-label="作答同步">
      <div className="answer-sync-counter" aria-live="polite" title={label}>
        <Icon size={15} aria-hidden="true" />
        <span className={state.pending ? "" : "sr-only"}>
          {state.pending ? label + " " + state.pending : label}
        </span>
      </div>
      {state.failed && (
        <div className="answer-sync-notice" role="alert">
          <span>有一条作答未同步。{state.failed.message}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭同步提示"
            onClick={outbox.dismissFailure}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {state.pending > 0 && state.delayed && !state.offline && (
        <button
          className="text-button"
          type="button"
          onClick={() => void outbox.flush()}
        >
          重试同步
        </button>
      )}
    </aside>
  );
}
