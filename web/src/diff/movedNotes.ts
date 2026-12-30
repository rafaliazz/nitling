/** Turns moved blocks into the notes and quiet lines that you see in the diff. */

import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs";
import type { RowOnSide } from "./lines.ts";
import { findMoves } from "./moved.ts";
import type { FileToCompare, Gap, Move } from "./moved.ts";

export type OtherSide = { id: string; path: string; range: SelectedLineRange };

export type MovedNote = {
  id: string;
  below: RowOnSide;
  belowOnItsSide: RowOnSide;
  label?: { words: string; title: string; otherSide: OtherSide };
  gap?: Gap;
};

export type MovedInFile = {
  notes: Map<string, MovedNote>;
  quietOld: Set<number>;
  quietNew: Set<number>;
};

export const movedStyle = `
  [data-moved] {
    --diffs-computed-diff-line-bg: color-mix(in lab, var(--diffs-bg) 95%, var(--diffs-mixer));
    --diffs-hover-mix-target: var(--diffs-mixer);
  }
  [data-column-number][data-moved] { color: var(--diffs-fg-number); }
  [data-column-number][data-moved]::before { filter: grayscale(1); opacity: 0.6; }
  [data-moved] [data-diff-span] { background: none; }
`;

/** The notes and quiet lines for each file. A line that changed in the move isn't quiet. */
export function describeMoves(files: FileToCompare[]): Map<string, MovedInFile> {
  const inFiles = new Map<string, MovedInFile>();
  const diffs = new Map(files.map(({ path, diff }) => [path, diff]));
  /** The notes of a file. It makes an empty list the first time. */
  const inFile = (path: string) => {
    const known = inFiles.get(path) ?? { notes: new Map(), quietOld: new Set(), quietNew: new Set() };
    inFiles.set(path, known);
    return known;
  };

  findMoves(files).forEach((move, index) => {
    const { from, to, gaps } = move;
    const source = inFile(from.path);
    const target = inFile(to.path);
    const newDiff = diffs.get(to.path)!;
    const oldSide: OtherSide = {
      id: `moved-${index}-from`,
      path: from.path,
      range: { start: from.start + 1, end: from.end, side: "deletions" },
    };
    const newSide: OtherSide = {
      id: `moved-${index}-to`,
      path: to.path,
      range: { start: to.start + 1, end: to.end, side: "additions" },
    };
    source.notes.set(oldSide.id, {
      id: oldSide.id,
      below: rowAbove(diffs.get(from.path)!, "deletions", from.start),
      belowOnItsSide: { side: "deletions", lineNumber: from.start },
      label: labelOf(move, "to", newSide),
    });
    target.notes.set(newSide.id, {
      id: newSide.id,
      below: rowAbove(newDiff, "additions", to.start),
      belowOnItsSide: { side: "additions", lineNumber: to.start },
      label: labelOf(move, "from", oldSide),
    });

    for (let line = from.start; line < from.end; line++) source.quietOld.add(line + 1);
    for (let line = to.start; line < to.end; line++) target.quietNew.add(line + 1);
    for (const gap of gaps) {
      gap.oldLines.forEach((_, away) => source.quietOld.delete(gap.old + away + 1));
      for (let away = 0; away < gap.newCount; away++) target.quietNew.delete(gap.new + away + 1);
      if (gap.oldLines.length === 0) continue;
      const id = `${newSide.id}-${gap.old}`;
      target.notes.set(id, {
        id,
        below: rowAbove(newDiff, "additions", gap.new),
        belowOnItsSide: { side: "additions", lineNumber: gap.new },
        gap,
      });
    }
  });
  return inFiles;
}

/**
 * The row that a note goes under in the inline diff.
 * That diff shows removed lines first, so a note about new lines can go under a removed one.
 */
export function rowAbove(diff: FileDiffMetadata, side: SelectionSide, line: number): RowOnSide {
  if (diff.additionLines.length === 0) return { side: "deletions", lineNumber: line };
  for (const change of diff.hunks.flatMap((hunk) => hunk.hunkContent)) {
    if (change.type !== "change") continue;
    const { deletionLineIndex, deletions, additionLineIndex, additions } = change;
    const start = side === "deletions" ? deletionLineIndex : additionLineIndex;
    const count = side === "deletions" ? deletions : additions;
    if (line !== start || count === 0) continue;
    return side === "additions" && deletions > 0
      ? { side: "deletions", lineNumber: deletionLineIndex + deletions }
      : { side: "additions", lineNumber: Math.max(0, additionLineIndex) };
  }
  return { side, lineNumber: line };
}

/** How many lines moved to this file, and away from it. */
export function countMoved(moved: MovedInFile | undefined): { here: number; away: number } {
  return { here: moved?.quietNew.size ?? 0, away: moved?.quietOld.size ?? 0 };
}

/** The words beside the line counts, like "3 new, 40 moved here". */
export function describeCounts(lines: { added: number; removed: number }, moved: MovedInFile): string {
  const { here, away } = countMoved(moved);
  const arrived = here > 0 ? [`${lines.added - here} new`, `${here} moved here`] : [];
  const left = away > 0 ? [`${lines.removed - away} removed`, `${away} moved away`] : [];
  return [...arrived, ...left].join(", ");
}

/** The words of a note: where it moved, and what changed on the way. */
function labelOf(move: Move, word: "from" | "to", otherSide: OtherSide): MovedNote["label"] {
  const { from, to, isIndentedDifferently, linesChanged, linesLeftOut, isBesideRemoved } = move;
  const ownPath = word === "from" ? to.path : from.path;
  const { path, range } = otherSide;
  const name = nameOf(path) === nameOf(ownPath) ? path : nameOf(path);
  const hasOtherLines = linesChanged + linesLeftOut > 0 || isBesideRemoved;
  const changes = [
    isIndentedDifferently && (hasOtherLines ? "indented differently" : "only the indentation changed"),
    linesChanged > 0 && `${countLines(linesChanged)} changed`,
    linesLeftOut > 0 && `${countLines(linesLeftOut)} left out`,
    isBesideRemoved && "a line next to it was removed",
  ].filter(Boolean);
  return {
    words: `Moved ${word} ${path === ownPath ? `line ${range.start}` : name}, ${changes.join(", ") || "nothing changed"}`,
    title: `${path}, line ${range.start}`,
    otherSide,
  };
}

/** The file name without its folder. */
function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** "1 line" or "3 lines". */
function countLines(count: number): string {
  return count === 1 ? "1 line" : `${count} lines`;
}
