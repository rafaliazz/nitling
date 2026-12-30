/** Files that nobody writes by hand. They come last and start folded. */

import type { ChangedFile } from "../shared/api.ts";
import { hidesEverything, originalOf, textsToCompare } from "./whitespace.ts";

const manyCharactersPerLine = 500;
const manyChangedLines = 10_000;
const known = new WeakMap<ChangedFile, boolean>();

const names: [string, RegExp][] = [
  ["Plans and specs", /(^|\/)openspec\//],
  ["Lock file", /(^|\/)([^/]+\.lock|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|packages\.lock\.json|bun\.lockb|go\.sum)$/i],
  ["Snapshot", /(^|\/)__snapshots__\/|\.snap$/],
  ["Minified file", /\.min\.(js|mjs|css)$|\.(js|mjs|css)\.map$/],
  ["Generated file", /(^|\/)__generated__\/|\.generated\.[^/]+$|\.g\.(dart|cs)$|\.pb\.go$|_pb2(_grpc)?\.pyi?$/],
];

/** Why a file starts folded, or nothing when it doesn't. */
export function whyFolded(file: ChangedFile): string | undefined {
  const { path, newText, oldText } = file;
  const byName = names.find(([, pattern]) => pattern.test(path));
  if (byName) return byName[0];
  const text = newText ?? oldText ?? "";
  const start = text.slice(0, 1000).split("\n").slice(0, 5).join("\n");
  if (/@generated\b|\bgenerated\b.*\bdo not edit\b/i.test(start)) return "Generated file";
  if (/\.(js|mjs|css)$/.test(path) && text.length / text.split("\n").length > manyCharactersPerLine) {
    return "Minified file";
  }
  if (hasManyChanges(file)) return "More than 10,000 changed lines";
  return hidesEverything(file) ? "Only whitespace changed" : undefined;
}

/** Says if drawing this file would take seconds. */
export function hasManyChanges(file: ChangedFile): boolean {
  if (!known.has(file)) known.set(file, countLinesOnOneSide(file) > manyChangedLines);
  return known.get(file)!;
}

/** Counts quickly without a real diff, which would be slow for exactly these files. */
function countLinesOnOneSide(file: ChangedFile): number {
  const [old, now] = textsToCompare(file);
  if (old === now || old.length + now.length < manyChangedLines) return 0;
  const [oldLines, newLines] = [old.split("\n"), now.split("\n")];
  const notIn = (others: Set<string>) => (line: string) => !others.has(line);
  return (
    oldLines.filter(notIn(new Set(newLines))).length + newLines.filter(notIn(new Set(oldLines))).length
  );
}

/** The files you want to read first, and then the rest. Hiding whitespace doesn't move a file. */
export function noiseLast(files: ChangedFile[]): ChangedFile[] {
  const isNoise = (file: ChangedFile) => whyFolded(originalOf(file)) !== undefined;
  return [...files.filter((file) => !isNoise(file)), ...files.filter(isNoise)];
}
