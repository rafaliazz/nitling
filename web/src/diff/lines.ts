/** The lines of a diff, and the quotes that comments keep of them. */

import { DiffRowCursor } from "@pierre/diffs";
import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs";

export type QuotedLine = { old: number | null; new: number | null; text: string };

export type RowOnSide = { side: SelectionSide; lineNumber: number };

export type View = "diff" | "since";

export type Quote = {
  view: View | "code";
  lines: QuotedLine[];
  before: QuotedLine[];
  after: QuotedLine[];
};

const linesAround = 3;

/**
 * The chosen lines of a diff, with three lines before and after.
 * A line whose whitespace change is hidden still counts as new, because the agent gets the real change.
 */
export function quoteBetween(diff: FileDiffMetadata, range: SelectedLineRange): Quote | undefined {
  const lines = allLines(diff).map((line) => (isChangeHidden(diff, line) ? { ...line, old: null } : line));
  const from = findLine(lines, range.start, range.side);
  const to = findLine(lines, range.end, range.endSide ?? range.side);
  if (from === -1 || to === -1) return undefined;
  return quoteAround("diff", lines, from, to);
}

/** The same for a file in Code. */
export function quoteInFile(lines: QuotedLine[], { start, end }: SelectedLineRange): Quote {
  return quoteAround("code", lines, start - 1, end - 1);
}

/** The text without its last line end. The diff library shows an empty line after that one. */
export function withoutLastLineEnd(text: string): string {
  return text.replace(/\r?\n$/, "");
}

/** The lines of a file, numbered from 1. */
export function linesOfFile(text: string): QuotedLine[] {
  const lines = withoutLastLineEnd(text).split("\n");
  return lines.map((line, index) => ({ old: null, new: index + 1, text: line.replace(/\r$/, "") }));
}

/** Also right when you drag from the bottom to the top. */
function quoteAround(view: Quote["view"], lines: QuotedLine[], from: number, to: number): Quote {
  const start = Math.min(from, to);
  const end = Math.max(from, to) + 1;
  return {
    view,
    lines: lines.slice(start, end),
    before: lines.slice(Math.max(0, start - linesAround), start),
    after: lines.slice(end, end + linesAround),
  };
}

/** Where the diff library puts something below these lines. */
export function placeBelow(lines: QuotedLine[]): RowOnSide {
  const last = lines[lines.length - 1];
  return last.new === null
    ? { side: "deletions", lineNumber: last.old! }
    : { side: "additions", lineNumber: last.new };
}

/** How many lines a line has moved. */
export function distance(line: QuotedLine, now: QuotedLine): number {
  if (line.new === null && now.old !== null) return Math.abs(line.old! - now.old);
  return Math.abs((line.new ?? line.old!) - (now.new ?? now.old!));
}

/** Names a place in words, like "new lines 3-7" or "the whole branch". */
export function describePlace(path: string, { view, lines }: Quote): string {
  if (!path) return "the whole branch";
  if (lines.length === 0) return "the whole file";
  return view === "code" ? describeNumbers("", lines.map((line) => line.new)) : describeLines(lines);
}

/** Names the old and the new line numbers. */
function describeLines(lines: QuotedLine[]): string {
  const old = describeNumbers("old", lines.map((line) => line.old));
  const added = describeNumbers("new", lines.map((line) => line.new));
  return [old, added].filter(Boolean).join(", ");
}

/** Names the first and the last number. */
function describeNumbers(side: string, numbers: (number | null)[]): string {
  const present = numbers.filter((number) => number !== null);
  if (present.length === 0) return "";
  const first = present[0];
  const last = present[present.length - 1];
  const words = first === last ? `line ${first}` : `lines ${first}–${last}`;
  return side ? `${side} ${words}` : words;
}

/** Every line of the file, also the ones that are folded in the diff. */
export function allLines(diff: FileDiffMetadata): QuotedLine[] {
  const cursor = new DiffRowCursor({ diff, diffStyle: "unified", expandedHunks: true });
  const lines: QuotedLine[] = [];
  while (cursor.next()) {
    const text = cursor.hasAddition
      ? diff.additionLines[cursor.additionLineIndex]
      : diff.deletionLines[cursor.deletionLineIndex];
    lines.push({
      old: cursor.hasDeletion ? cursor.deletionLineNumber : null,
      new: cursor.hasAddition ? cursor.additionLineNumber : null,
      text: text.replace(/\r?\n$/, ""),
    });
  }
  return lines;
}

/** Says if this line is shown as the same, but its spaces or tabs are different. */
export function isChangeHidden(diff: FileDiffMetadata, { old, new: added }: QuotedLine): boolean {
  return old !== null && added !== null && diff.deletionLines[old - 1] !== diff.additionLines[added - 1];
}

/** The `+` beside a line. It is made as wide as the room between the number and the code. */
export const plusStyle = "[data-utility-button] { width: 2ch; margin-right: -1ch; }";

/** The style for the lines that you just chose. */
export function highlightStyle(lines: QuotedLine[]): string {
  if (lines.length === 0) return "";
  const rows = [select("data-line", lines), select("data-column-number", lines)].join(",");
  return `${rows} { background-image: linear-gradient(#1f6feb26, #1f6feb26); }`;
}

/** The style for lines you jumped to: a band beside the numbers and a short fade. */
export function jumpStyle(lines: QuotedLine[]): string {
  if (lines.length === 0) return "";
  const numbers = select("data-column-number", lines);
  return `
    ${numbers} { background-image: linear-gradient(to left, #1f6feb 4px, transparent 4px); }
    @media (prefers-reduced-motion: no-preference) {
      ${numbers}, ${select("data-line", lines)} { animation: jumped 1s ease-out; }
    }
    @keyframes jumped { from { box-shadow: inset 0 0 0 100vmax #1f6feb30; } }
  `;
}

/** Finds lines by number. Side by side, the old lines are in `data-deletions` with their own numbers. */
function select(attribute: string, lines: QuotedLine[]): string {
  const rows = lines.flatMap(({ old, new: added }) => [
    old !== null && `[data-deletions] [${attribute}="${old}"]`,
    added === null
      ? `[${attribute}="${old}"][data-line-type="change-deletion"]`
      : `[${attribute}="${added}"]:not([data-line-type="change-deletion"], [data-deletions] *)`,
  ]);
  return rows.filter(Boolean).join(",");
}

/** The lines that Code marks as changed, and the ones with something removed above them. */
export function markedLines(lines: QuotedLine[]) {
  const changed: number[] = [];
  const removedAbove: number[] = [];
  lines.forEach((line, index) => {
    if (line.new === null) return;
    if (line.old === null) changed.push(line.new);
    else if (lines[index - 1]?.new === null) removedAbove.push(line.new);
  });
  return { changed, removedAbove };
}

/** Where a line number is in the list, on the old or the new side. */
function findLine(lines: QuotedLine[], number: number, side: SelectionSide = "additions"): number {
  return lines.findIndex((line) => (side === "deletions" ? line.old : line.new) === number);
}
