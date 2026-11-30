export type WalletBalance = { balance: number; version: number };

export type WalletEntry = {
  id: number;
  kind: string;
  amount: number;
  created_at: number;
};

export type WalletPage = {
  wallet: WalletBalance;
  entries: WalletEntry[];
  next_cursor: number | null;
};
