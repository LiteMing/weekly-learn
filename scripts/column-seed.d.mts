import type { LearningColumn } from "../shared/columns";
export function columnSeedStatements(
  columns: LearningColumn[],
  now?: number,
): {
  sql: string;
  values: (string | number)[];
}[];
