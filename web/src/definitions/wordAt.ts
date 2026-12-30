/** Finds the word under the mouse or in the selection. */

import { isOldLine } from "../diff/rows.ts";

export type Word = {
  text: string;
  line: number;
  column: number;
  isRemoved: boolean;
  row: Element;
  range: Range;
};

const keywords = new Set(
  `
  as async await break case catch class const continue crate def default delete do elif else enum except export extends
  false finally fn for from function if impl implements import in instanceof interface let lambda loop match mod mut new
  None null of or and not is pass pub raise readonly ref return static struct switch throw trait true True False try
  type typeof undefined unsafe use var void where while with yield
  `
    .trim()
    .split(/\s+/),
);

const longestWord = 200;

type Point = { clientX: number; clientY: number };

/** The word under the mouse, but not when the mouse is next to it. */
export function wordUnder(point: Point): Word | undefined {
  const element = elementAt(point);
  const root = element?.getRootNode();
  const row = element?.closest("[data-line]");
  if (!row || !(root instanceof ShadowRoot)) return undefined;
  const caret = document.caretPositionFromPoint(point.clientX, point.clientY, { shadowRoots: [root] });
  if (!caret || !row.contains(caret.offsetNode)) return undefined;
  const word = wordAround(row, columnOf(row, caret.offsetNode, caret.offset));
  const isUnderMouse = word && [...word.range.getClientRects()].some((box) => isInBox(box, point));
  return isUnderMouse ? word : undefined;
}

/** What is under the mouse, also inside a diff. */
function elementAt({ clientX, clientY }: Point): Element | null {
  const element = document.elementFromPoint(clientX, clientY);
  return element?.shadowRoot?.elementFromPoint(clientX, clientY) ?? element;
}

/** The word that you selected. */
export function selectedWord(): Word | undefined {
  for (const host of document.querySelectorAll("diffs-container")) {
    const root = host.shadowRoot as (ShadowRoot & { getSelection?: () => Selection | null }) | null;
    const selection = root?.getSelection?.();
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
    const start = range?.startContainer;
    const row = (start instanceof Element ? start : start?.parentElement)?.closest("[data-line]");
    if (!range || !row || !root!.contains(row) || !host.checkVisibility()) continue;
    const text = String(selection);
    const column = columnOf(row, range.startContainer, range.startOffset) + text.length - text.trimStart().length;
    const word = wordAround(row, column);
    if (word && (selection!.isCollapsed || word.text.startsWith(text.trim()))) return word;
  }
  return undefined;
}

/** The whole word around a place in the line. Numbers and keywords don't count. */
function wordAround(row: Element, column: number): Word | undefined {
  const text = row.textContent ?? "";
  const before = /[\p{L}\p{N}_$]*$/u.exec(text.slice(0, column))![0];
  const after = /^[\p{L}\p{N}_$]*/u.exec(text.slice(column))![0];
  const word = before + after;
  if (!word || word.length > longestWord || /^\d/.test(word) || keywords.has(word)) return undefined;
  const start = column - before.length;
  const line = Number(row.getAttribute("data-line"));
  const isRemoved = isOldLine(row);
  return { text: word, line, column: start, isRemoved, row, range: rangeOf(row, start, start + word.length) };
}

/** How far into the line a place is. The line has many elements, one for each color. */
function columnOf(row: Element, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(row, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** The part of the line from one column to another, to draw the line under it. */
function rangeOf(row: Element, start: number, end: number): Range {
  const range = document.createRange();
  const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let passed = 0;
  let hasStart = false;
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    if (!hasStart && start < passed + node.length) {
      range.setStart(node, start - passed);
      hasStart = true;
    }
    if (end <= passed + node.length) {
      range.setEnd(node, end - passed);
      break;
    }
    passed += node.length;
  }
  return range;
}

/** Says if the mouse is in this box. */
function isInBox(box: DOMRect, { clientX, clientY }: Point): boolean {
  return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
}
