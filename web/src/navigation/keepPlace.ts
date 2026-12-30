/** Keeps the lines where they are on the screen when something above them changes. */

import { flushSync } from "react-dom";
import { isOldLine } from "../diff/rows.ts";
import { findCard, timelineHeight } from "./jump.ts";

/** Where the part of the screen starts that you read. */
const belowTheBars = () => 104 + timelineHeight();

/**
 * Remembers what you see, and gives a function that puts it back in the same place.
 * It remembers all elements down to the first line of code, because some can be gone after the change.
 * It stops there: a line can always be found again, and in a big diff every look at the screen is slow.
 */
export function rememberPlace(): () => void {
  if (document.documentElement.classList.contains("shows-code")) return () => {};
  const focused = document.activeElement?.closest("textarea, .thread");
  if (scrollY === 0 && !focused) return () => {};

  const visible = focused && isInView(focused) ? [focused] : [];
  for (let y = belowTheBars(); y < innerHeight; y += 40) {
    const element = elementAt(y);
    if (!element || !isInView(element)) continue;
    visible.push(element);
    if (element.matches("[data-line]")) break;
  }
  const tops = visible.map((element) => ({ find: finderOf(element), top: element.getBoundingClientRect().top }));
  return () => {
    for (const { find, top } of tops) {
      const element = find();
      if (element) return scrollBy(0, element.getBoundingClientRect().top - top);
    }
  };
}

/** Puts the line you read back after the change, and once more because notes get their height a moment later. */
export function inPlace(change: () => void) {
  const goBack = rememberPlace();
  flushSync(change);
  goBack();
  requestAnimationFrame(goBack);
}

/**
 * Finds an element again later. A line of a diff can be drawn again, inline or side by side.
 * When that line is folded now, the top of the file takes its place.
 */
function finderOf(element: Element): () => Element | null | undefined {
  const root = element.getRootNode();
  const path = root instanceof ShadowRoot ? root.host.closest<HTMLElement>("[data-path]")?.dataset.path : undefined;
  const sameLine = findLineAgain(element);
  return () => {
    if (element.isConnected) return element;
    if (!path || !element.matches("[data-line]")) return undefined;
    const card = findCard(path);
    return card?.querySelector("diffs-container")?.shadowRoot?.querySelector(sameLine) ?? card;
  };
}

/** A new line has the same number in every way to show a diff. An old line can be on the row of the new one. */
function findLineAgain(line: Element): string {
  const number = line.getAttribute("data-line");
  if (!isOldLine(line)) return `[data-line="${number}"]:not([data-line-type="change-deletion"], [data-deletions] *)`;
  return `[data-line="${number}"]:is([data-line-type="change-deletion"], [data-deletions] *),
    [data-alt-line="${number}"][data-line-type^="context"]`;
}

/** What is at this height, also inside a diff. That is a shadow root, with its own elements. */
function elementAt(y: number): Element | null {
  const x = innerWidth / 2;
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inside: Element | null = element.shadowRoot.elementFromPoint(x, y);
    if (!inside || inside === element) break;
    element = inside;
  }
  return element?.closest("[data-line]") ?? element;
}

/** Says if the top of an element is on the screen. */
function isInView(element: Element): boolean {
  const { top } = element.getBoundingClientRect();
  return top >= belowTheBars() && top < innerHeight;
}
