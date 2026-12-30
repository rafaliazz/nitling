/** Finds the lines of a diff on the page. Works the same inline and side by side. */

const removed = '[data-line-type="change-deletion"]';

/**
 * The line numbers of a file, in the order of the inline diff.
 * Side by side, a line that didn't change is there twice, so the old one is left out.
 */
export function numbersIn(card: Element | undefined): Element[] {
  const root = card?.querySelector("diffs-container")?.shadowRoot;
  const numbers = `[data-column-number]${removed}, [data-column-number]:not([data-deletions] *)`;
  const rows = [...(root?.querySelectorAll(numbers) ?? [])];
  if (!root?.querySelector('[data-diff-type="split"]')) return rows;
  const placed = rows.map((row) => ({ row, place: placeInDiff(row) }));
  return placed.sort((a, b) => a.place - b.place).map(({ row }) => row);
}

/** Says if the line number of this row is one of the old file. */
export function isOldLine(row: Element): boolean {
  return row.matches(`${removed}, [data-deletions] *`);
}

/** Which row of the inline diff this is. The diff library writes it on every row. */
function placeInDiff(row: Element): number {
  return Number.parseInt(row.getAttribute("data-line-index") ?? "", 10);
}
