/**
 * Scrolls while you drag over line numbers and the mouse is at the edge.
 * The diff library selects only when the mouse moves, so here it also hears when the lines move.
 */

type Part = { top: number; bottom: number };

const edge = 30;
const speedPerPixel = 12;
const fastest = 2000;
const smallestDrag = 4;
const longestFrame = 100;

/** Follows every drag that starts on a line number or its `+`, in Changes and in Code. */
export function scrollWhileDragging() {
  document.addEventListener(
    "pointerdown",
    (press) => {
      const path = press.composedPath().filter((part) => part instanceof Element);
      const isOnNumber = path.some((part) => part.matches("[data-interactive-line-numbers] [data-column-number]"));
      const file = path.find((part) => part.matches("diffs-container"));
      if (press.button === 0 && isOnNumber && file) follow(press, file);
    },
    { capture: true },
  );
}

/** Pixels per second, and less than zero is up. It gets faster the further you go. */
export function speedAt(y: number, { top, bottom }: Part): number {
  const reach = Math.min(edge, (bottom - top) / 4);
  const past = Math.min(0, y - top - reach) + Math.max(0, y - bottom + reach);
  return Math.max(-fastest, Math.min(fastest, past * speedPerPixel));
}

/** Scrolls and selects until the drag is over. */
function follow(press: PointerEvent, file: Element) {
  const page = document.documentElement;
  const box = file.closest(".code-view") ?? page;
  const scrolledAtPress = box.scrollTop;
  const drag = new AbortController();
  const { signal } = drag;
  let mouse = press;
  let isDragging = false;
  let last = performance.now();
  let rest = 0;
  // Pressing at an edge doesn't scroll until you go further that way, so a click stays a click.
  let pressedAt = Math.sign(speedAt(press.clientY, visiblePart(file)));

  /** Selects first, because Code draws new lines only after it has scrolled. */
  function step(now: number) {
    if (signal.aborted) return;
    if (!file.isConnected) return drag.abort();
    select();
    scroll(Math.min(now - last, longestFrame) / 1000);
    last = now;
    requestAnimationFrame(step);
  }

  /** Tells the library which line is at the mouse now. */
  function select() {
    isDragging ||= Math.hypot(mouse.clientX - press.clientX, mouse.clientY - press.clientY) >= smallestDrag;
    isDragging ||= box.scrollTop !== scrolledAtPress;
    if (!isDragging) return;
    // Skips the files you don't see. In a big diff the browser needs too long to find the line under the mouse.
    page.setAttribute("data-selecting", "");
    const place = lineAt(mouse, file);
    if (!place) return;
    const { pointerId, pointerType } = press;
    const move = { ...place, pointerId, pointerType, buttons: 1, cancelable: true };
    document.dispatchEvent(new PointerEvent("pointermove", move));
  }

  /** Keeps the part of a pixel that is left for the next time, or else slow scrolling stands still. */
  function scroll(seconds: number) {
    const speed = speedAt(mouse.clientY, visiblePart(file));
    const goesFurther = (mouse.clientY - press.clientY) * pressedAt >= smallestDrag;
    if (Math.sign(speed) !== pressedAt || goesFurther) pressedAt = 0;
    rest = speed === 0 || pressedAt !== 0 ? 0 : rest + speed * seconds;
    const whole = Math.trunc(rest);
    rest -= whole;
    if (whole !== 0) box.scrollBy({ top: insideFile(whole, file), behavior: "instant" });
  }

  const stop = () => drag.abort();
  const move = (event: PointerEvent) => {
    if (!event.isTrusted || event.pointerId !== press.pointerId) return;
    if (event.buttons === 0) stop();
    else mouse = event;
  };
  /** Selects once more before the library ends the drag, because the lines can have moved. */
  const release = (event: PointerEvent) => {
    if (event.pointerId !== press.pointerId) return;
    mouse = event;
    select();
    stop();
  };
  signal.addEventListener("abort", () => page.removeAttribute("data-selecting"));
  document.addEventListener("pointermove", move, { signal, capture: true });
  document.addEventListener("pointerup", release, { signal, capture: true });
  document.addEventListener("pointercancel", stop, { signal, capture: true });
  document.addEventListener("keydown", ({ key }) => key === "Escape" && stop(), { signal, capture: true });
  window.addEventListener("blur", stop, { signal });
  requestAnimationFrame(step);
}

/** Where you can see lines of this file: below the bars and its header, or in the box of Code. */
function visiblePart(file: Element): Part {
  const box = file.closest(".code-view");
  if (box) {
    const { top } = box.getBoundingClientRect();
    return { top, bottom: top + box.clientHeight };
  }
  const header = file.closest(".file-card")!.querySelector(".file-header")!;
  const top = Math.max(header.getBoundingClientRect().bottom, Number.parseFloat(getComputedStyle(header).top));
  return { top, bottom: document.documentElement.clientHeight };
}

/** Stops at the ends of the file, so that a drag doesn't go on through the next ones. */
function insideFile(distance: number, file: Element): number {
  if (file.closest(".code-view")) return distance;
  const seen = visiblePart(file);
  const { top, bottom } = file.getBoundingClientRect();
  return Math.max(Math.min(0, top - seen.top), Math.min(Math.max(0, bottom - seen.bottom), distance));
}

/** The line at the mouse. Past the edge or beside the code, that is the closest one you can see. */
function lineAt({ clientX, clientY }: PointerEvent, file: Element) {
  const seen = visiblePart(file);
  const box = file.getBoundingClientRect();
  const x = Math.max(box.left + 1, Math.min(box.right - 1, clientX));
  const columns = [...file.shadowRoot!.querySelectorAll("[data-code]")];
  const column = columns.find((one) => one.getBoundingClientRect().right > x) ?? columns.at(-1);
  const rows = [...(column?.querySelectorAll("[data-column-number]") ?? [])];
  const wanted = Math.max(seen.top + 1, Math.min(seen.bottom - 1, clientY));
  const row = rows[Math.max(0, countAbove(rows, wanted) - 1)];
  if (!row) return undefined;
  const { top, bottom } = row.getBoundingClientRect();
  const y = Math.max(top, Math.min(bottom - 1, wanted));
  return y >= seen.top && y < seen.bottom ? { clientX: x, clientY: y } : undefined;
}

/** How many rows start above this height. It halves the list each time, because a file can be long. */
function countAbove(rows: Element[], y: number): number {
  let [from, to] = [0, rows.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (rows[middle].getBoundingClientRect().top <= y) from = middle + 1;
    else to = middle;
  }
  return from;
}
