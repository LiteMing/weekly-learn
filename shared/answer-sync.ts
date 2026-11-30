export type SyncEndpoint =
  | "/answer?incremental=1"
  | "/similar-practice/answer?incremental=1"
  | "/ladder/answer?incremental=1"
  | "/ladder/board-attempt"
  | "/memory/review?incremental=1"
  | `/practice-support/${string}`
  | "/review/answer"
  | `/columns/${string}/lessons/${string}/${"answers" | "complete" | "robot-run"}`;

export type SyncOperation = {
  id: string;
  endpoint: SyncEndpoint;
  body: Record<string, unknown>;
};

export type SyncReceipt = {
  id: string;
  status: number;
  data: unknown;
};

export const syncBatchSize = 10;
