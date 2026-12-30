/** Notes about new lines that a branch higher in the stack rewrites. */

import type { RewrittenBlock } from "../shared/api.ts";
import { placeBelow } from "./lines.ts";
import type { QuotedLine, RowOnSide } from "./lines.ts";

export type Rewriter = Pick<RewrittenBlock, "by" | "now"> & { title: string };

export type RewrittenNote = {
  id: string;
  below: RowOnSide;
  belowOnItsSide: RowOnSide;
  isRemoved: boolean;
  rewriters: (Rewriter & { lines: number })[];
};

export type RewrittenInFile = {
  byLine: Map<number, Rewriter>;
  notes: Map<string, RewrittenNote>;
};

const linesUnderOneNote = 10;
const mostNames = 3;
const fewestLinesForNote = 3;
const fewestLinesToSay = 10;
const smallestPartToSay = 0.05;

export const rewrittenStyle = `
  [data-column-number][data-rewritten] {
    background-image: repeating-linear-gradient(
      135deg, transparent 0 4px, light-dark(#00000038, #ffffff33) 4px 5px
    );
  }
`;

/**
 * The rewritten lines of a file, and one note for lines that are close to each other.
 * Only lines that this diff adds count.
 */
export function describeRewritten(
  lines: QuotedLine[],
  blocks: RewrittenBlock[],
  titles: Map<string, string>,
): RewrittenInFile {
  const byLine = new Map<number, Rewriter>();
  const notes = new Map<string, RewrittenNote>();
  let note: RewrittenNote | undefined;
  let last = 0;
  lines.forEach(({ old, new: line }, index) => {
    if (old !== null || line === null) return;
    const block = blocks.find(({ start, end }) => start <= line && line <= end);
    const title = block && titles.get(block.by);
    if (!block || title === undefined) return;
    const rewriter = { title, by: block.by, now: block.now };
    byLine.set(line, rewriter);
    const isNamed = note?.rewriters.some(({ by }) => by === block.by);
    const isFull = !isNamed && note?.rewriters.length === mostNames;
    if (!note || isFull || line - last > linesUnderOneNote) {
      const above = lines[index - 1] ?? { old: null, new: 0, text: "" };
      note = {
        id: `rewritten-${line}`,
        below: placeBelow([above]),
        belowOnItsSide: { side: "additions", lineNumber: line - 1 },
        isRemoved: true,
        rewriters: [],
      };
      notes.set(note.id, note);
    }
    last = line;
    note.isRemoved &&= block.now.isRemoved;
    const known = note.rewriters.find(({ by }) => by === block.by);
    if (known) known.lines += 1;
    else note.rewriters.push({ ...rewriter, lines: 1 });
  });
  for (const { id, rewriters } of [...notes.values()]) {
    const count = rewriters.reduce((total, { lines }) => total + lines, 0);
    if (count < fewestLinesForNote) notes.delete(id);
  }
  return { byLine, notes };
}

/** The sentence at the top, but only when it is about enough lines. */
export function describeTotal(rewritten: number, added: number): string | undefined {
  if (rewritten < fewestLinesToSay || rewritten < added * smallestPartToSay) return undefined;
  return `${rewritten} of ${added} new lines are rewritten later in this stack`;
}
