import { useEffect, useRef } from "react";

export function useAutoAdvance(
  enabled: boolean,
  questionId: string | undefined,
  advance: () => void,
) {
  const latest = useRef(advance);
  latest.current = advance;
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => latest.current(), 900);
    return () => window.clearTimeout(timer);
  }, [enabled, questionId]);
}
