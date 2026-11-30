import type { WalletBalance, WalletEntry, WalletPage } from "../shared/wallet";
import type { Env } from "./env";

export function balanceQuery(env: Env, studentId: string) {
  return env.DB.prepare(
    "SELECT balance, version FROM student_wallets WHERE student_id=?",
  ).bind(studentId);
}

export async function walletBalance(
  env: Env,
  studentId: string,
): Promise<WalletBalance> {
  return (
    (await balanceQuery(env, studentId).first<WalletBalance>()) ?? {
      balance: 0,
      version: 0,
    }
  );
}

export async function walletPage(
  env: Env,
  studentId: string,
  before: number,
): Promise<WalletPage> {
  const limit = 20;
  const [balance, history] = await env.DB.batch<WalletBalance | WalletEntry>([
    balanceQuery(env, studentId),
    env.DB.prepare(
      `SELECT id, kind, amount, created_at FROM student_wallet_entries
      WHERE student_id=? AND id<? ORDER BY id DESC LIMIT ?`,
    ).bind(studentId, before, limit + 1),
  ]);
  const entries = (history.results as WalletEntry[]).slice(0, limit);
  return {
    wallet: (balance.results[0] as WalletBalance | undefined) ?? {
      balance: 0,
      version: 0,
    },
    entries,
    next_cursor: history.results.length > limit ? entries[limit - 1].id : null,
  };
}
