/** The diff of each file. It is made once and kept as long as the file is there. */

import { parseDiffFromFile } from "@pierre/diffs";
import type { FileDiffMetadata } from "@pierre/diffs";
import type { BranchDiff, ChangedFile } from "../shared/api.ts";
import { allLines, isChangeHidden } from "./lines.ts";
import { hasManyChanges } from "./noise.ts";
import { hidesEverything, hidesWhitespace, ignoringWhitespace, originalOf, textsToCompare } from "./whitespace.ts";

const parsedFiles = new WeakMap<ChangedFile, FileDiffMetadata | null>();

/** The diff of a file, or nothing when there is no text. */
export function parseFile(file: ChangedFile): FileDiffMetadata | null {
  if (!parsedFiles.has(file)) parsedFiles.set(file, parse(file));
  return parsedFiles.get(file)!;
}

const keys = new WeakMap<ChangedFile, number>();
let lastKey = 0;

/** A number for this version of a file. A new version gets a new card. */
export function keyOf(file: ChangedFile): number {
  if (!keys.has(file)) keys.set(file, ++lastKey);
  return keys.get(file)!;
}

/** How many lines were added and removed. */
export function countLines(file: ChangedFile) {
  const hunks = parseFile(file)?.hunks ?? [];
  return {
    added: hunks.reduce((total, hunk) => total + hunk.additionLines, 0),
    removed: hunks.reduce((total, hunk) => total + hunk.deletionLines, 0),
  };
}

const withoutWhitespace = new WeakMap<ChangedFile, ChangedFile>();

/** The diff with the whitespace changes hidden. A file where that hides nothing stays the same object. */
export function hideWhitespace(diff: BranchDiff): BranchDiff {
  const files = diff.files.map((file) => {
    if (!withoutWhitespace.has(file)) {
      const quiet = ignoringWhitespace(file);
      withoutWhitespace.set(file, hidesSomething(quiet) ? quiet : file);
    }
    return withoutWhitespace.get(file)!;
  });
  return { ...diff, files };
}

/** Says if there is a whitespace change to hide. A file with very many other changes is left as it is. */
function hidesSomething(file: ChangedFile): boolean {
  if (textsToCompare(file).includes("")) return false;
  if (hidesEverything(file)) return true;
  if (hasManyChanges(file)) return false;
  const diff = parseFile(file)!;
  return allLines(diff).some((line) => isChangeHidden(diff, line));
}

/** A file where everything is hidden is only drawn when you open it, and then you want to see it. */
function parse(file: ChangedFile): FileDiffMetadata | null {
  if (!hidesWhitespace(file)) return compare(file);
  if (hidesEverything(file)) return parseFile(originalOf(file));
  const [oldText, newText] = textsToCompare(file);
  const diff = compare({ ...file, oldText, newText })!;
  return { ...diff, deletionLines: linesOf(file.oldText!), additionLines: linesOf(file.newText!) };
}

/** The lines with their line ends, as the diff library keeps them. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** Makes the diff. The other method of the library takes many seconds on a rewritten file. */
function compare({ path, oldPath, oldText, newText }: ChangedFile): FileDiffMetadata | null {
  if (!oldText && !newText) return null;
  return parseDiffFromFile(
    oldText === null ? null : { name: oldPath ?? path, contents: oldText },
    newText === null ? null : { name: path, contents: newText },
    { preferredDiffLib: "@pierre/patches" },
  );
}
