export type TimingSummary = {
  count: number;
  total_ms: number;
  average_ms: number | null;
  median_ms: number | null;
  shortest_ms: number | null;
  longest_ms: number | null;
  correct_count: number;
  correct_average_ms: number | null;
};

export function validDuration(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 86400000;
}

/** Each supplied row is one first answer, not a student's mean or a retry. */
export function summarizeTiming(
  answers: { duration_ms: number; correct: number }[],
): TimingSummary {
  const valid = answers.filter((a) => validDuration(a.duration_ms));
  const times = valid.map((a) => a.duration_ms).sort((a, b) => a - b);
  const total = times.reduce((sum, value) => sum + value, 0);
  const correct = valid.filter((a) => a.correct === 1);
  const n = times.length;
  return {
    count: n,
    total_ms: total,
    average_ms: n ? total / n : null,
    median_ms: n
      ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2
      : null,
    shortest_ms: n ? times[0] : null,
    longest_ms: n ? times[n - 1] : null,
    correct_count: correct.length,
    correct_average_ms: correct.length
      ? correct.reduce((sum, a) => sum + a.duration_ms, 0) / correct.length
      : null,
  };
}

export function formatDuration(value: number | null) {
  if (value === null || !Number.isFinite(value) || value < 0) return "—";
  if (value > 0 && value < 100) return "<0.1 秒";
  if (value < 60000) return `${(value / 1000).toFixed(1)} 秒`;
  if (value < 3600000) return `${(value / 60000).toFixed(1)} 分`;
  return `${(value / 3600000).toFixed(1)} 小时`;
}

export function durationSeconds(value: number | null) {
  return value === null ? "" : (value / 1000).toFixed(3);
}
