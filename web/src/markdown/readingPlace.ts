/** Which part of a page you are reading. */

/** The first line of the part at this height on the screen. */
export function lineAt(page: Element, height: number): number | undefined {
  const parts = [...page.querySelectorAll<HTMLElement>(".page-part")];
  const part = parts.find((part) => part.getBoundingClientRect().bottom > height) ?? parts.at(-1);
  return part && Number(part.dataset.first);
}

/** The part with this line, or the last one before it. */
export function findPart(page: Element, line: number): HTMLElement | undefined {
  const parts = [...page.querySelectorAll<HTMLElement>(".page-part")];
  return parts.findLast((part) => Number(part.dataset.first) <= line) ?? parts[0];
}
