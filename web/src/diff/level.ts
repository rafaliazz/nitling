/**
 * Keeps both columns level where a comment or note takes room.
 * The diff library does this too, but it loses one side when both have a comment on the same row.
 */

const besideEachOther = new WeakMap<Element, HTMLElement[]>();
const watcher = new ResizeObserver((changes) => {
  for (const { target } of changes) giveSameHeight(besideEachOther.get(target)!);
});

/** Watches every comment, together with what is beside it. */
export function keepLevel(container: HTMLElement) {
  const rows = new Map<string, HTMLElement[]>();
  const all = container.shadowRoot?.querySelectorAll<HTMLElement>('[data-diff-type="split"] [data-line-annotation]');
  for (const one of all ?? []) {
    const row = one.dataset.lineAnnotation!;
    rows.set(row, [...(rows.get(row) ?? []), one]);
  }
  for (const pair of rows.values()) {
    for (const { firstElementChild: content } of pair) {
      if (!content) continue;
      besideEachOther.set(content, pair);
      watcher.observe(content);
    }
  }
}

/** The height of the highest one, for both. */
function giveSameHeight(pair: HTMLElement[]) {
  const heights = pair.map(({ firstElementChild: content }) => content?.getBoundingClientRect().height ?? 0);
  for (const { style } of pair) style.minHeight = `${Math.max(...heights)}px`;
}
