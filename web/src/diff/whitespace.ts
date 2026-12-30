/** Files without their whitespace changes: a line where only spaces or tabs changed counts as the same. */

import type { ChangedFile } from "../shared/api.ts";

const originals = new WeakMap<ChangedFile, ChangedFile>();
const fullyHidden = new WeakSet<ChangedFile>();

/** The same file, to be compared without spaces, tabs and Windows line ends. */
export function ignoringWhitespace(file: ChangedFile): ChangedFile {
  const quiet = { ...file };
  originals.set(quiet, file);
  const [old, now] = textsToCompare(quiet);
  if (old === now) fullyHidden.add(quiet);
  return quiet;
}

/** The file with all its changes. */
export function originalOf(file: ChangedFile): ChangedFile {
  return originals.get(file) ?? file;
}

/** Says if some whitespace changes of this file are hidden. */
export function hidesWhitespace(file: ChangedFile): boolean {
  return originals.has(file);
}

/** Says if everything that changed is hidden. */
export function hidesEverything(file: ChangedFile): boolean {
  return fullyHidden.has(file);
}

/** The old and the new text to look for changes in. Other signs that look like a space stay in it. */
export function textsToCompare(file: ChangedFile): [old: string, now: string] {
  const { oldText, newText } = file;
  const compared = (text: string | null) => (hidesWhitespace(file) ? text?.replace(/[ \t\r]+/g, "") : text) ?? "";
  return [compared(oldText), compared(newText)];
}
