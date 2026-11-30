export function columnLessonUrl(
  columnId: string,
  lessonId: string,
  version?: number,
  stepId?: string,
) {
  const query = new URLSearchParams();
  if (version) query.set("version", String(version));
  if (stepId) query.set("step", stepId);
  return `/columns/${encodeURIComponent(columnId)}/lessons/${encodeURIComponent(lessonId)}${query.size ? `?${query}` : ""}`;
}
