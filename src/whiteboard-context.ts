// Each embedded page keeps its own router and scoped API identity. Credentials
// arrive in the fragment, so they are never included in HTTP paths or referrers.
const match = /^\/whiteboard\/panel\/([123])(?:\/|$)/.exec(location.pathname);
export const whiteboardSlot = match ? Number(match[1]) : null;
export const whiteboardBasename = match
  ? `/whiteboard/panel/${match[1]}`
  : undefined;
let panelToken = "";
if (match) {
  const key = `wl-whiteboard-panel:${match[1]}`;
  const incoming = new URLSearchParams(location.hash.slice(1)).get("room");
  try {
    if (incoming) sessionStorage.setItem(key, incoming);
    panelToken = incoming || sessionStorage.getItem(key) || "";
  } catch {
    panelToken = incoming || "";
  }
  if (incoming)
    history.replaceState(null, "", location.pathname + location.search);
  document.documentElement.classList.add("whiteboard-embedded");
}
export const whiteboardHeader = match ? `${panelToken}:${match[1]}` : "";

export function safeLearningPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 600 &&
    /^\/(?:$|(?:learn\/[12]|ladder|memory|calendar|review|progress|writing|practice\/similar|columns(?:\/[\w/-]+)?)(?:\?[^#]*)?$)/.test(
      value,
    )
  );
}
