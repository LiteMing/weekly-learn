// Browsers may suppress native clicks while several fingers touch different
// frames. Give each panel its own tap handling; mouse and keyboard stay native.
export function installWhiteboardTouch() {
  const selector = "button, a[href], summary";
  const presses = new Map<
    number,
    { element: HTMLElement; x: number; y: number; moved: boolean }
  >();
  const control = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>(selector) : null;
  const unavailable = (element: HTMLElement) =>
    !element.isConnected ||
    element.matches(":disabled, [aria-disabled='true']");
  const activated = new Set<number>();
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
    activated.delete(event.pointerId);
    const element = control(event.target);
    if (!element || unavailable(element)) return;
    presses.set(event.pointerId, {
      element,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    });
  };
  const move = (event: PointerEvent) => {
    const press = presses.get(event.pointerId);
    if (
      press &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 6
    )
      press.moved = true;
  };
  const up = (event: PointerEvent) => {
    const press = presses.get(event.pointerId);
    presses.delete(event.pointerId);
    if (!press || press.moved) return;
    // Let the existing drag/swipe handlers finish and cancel the tap if needed.
    queueMicrotask(() => {
      if (
        !event.defaultPrevented &&
        !unavailable(press.element) &&
        control(document.elementFromPoint(event.clientX, event.clientY)) ===
          press.element
      ) {
        activated.add(event.pointerId);
        press.element.click();
      }
    });
  };
  const cancel = (event: PointerEvent) => presses.delete(event.pointerId);
  const click = (event: MouseEvent) => {
    const touchClick =
      (event instanceof PointerEvent && event.pointerType === "touch") ||
      (
        event as MouseEvent & {
          sourceCapabilities?: { firesTouchEvents: boolean };
        }
      ).sourceCapabilities?.firesTouchEvents;
    const handled =
      event instanceof PointerEvent &&
      event.isTrusted &&
      activated.delete(event.pointerId);
    if (event.isTrusted && touchClick && (handled || control(event.target))) {
      // Only our pointerup activation should run, including after a drag.
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener("pointerdown", down, true);
  document.addEventListener("pointermove", move, true);
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", cancel, true);
  document.addEventListener("click", click, true);
  return () => {
    presses.clear();
    document.removeEventListener("pointerdown", down, true);
    document.removeEventListener("pointermove", move, true);
    document.removeEventListener("pointerup", up, true);
    document.removeEventListener("pointercancel", cancel, true);
    document.removeEventListener("click", click, true);
  };
}
