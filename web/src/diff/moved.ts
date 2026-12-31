/**
 * Finds blocks of code that only moved. When it isn't sure, it doesn't call it a move.
 * It works on `Block`s: pieces (`Run`) that are the same, with changed lines (gaps) between them.
 */

import type { FileDiffMetadata } from "@pierre/diffs";

export type FileToCompare = { path: string; diff: FileDiffMetadata };

export type Gap = { old: number; oldLines: string[]; new: number; newCount: number };

export type MovedSide = { path: string; start: number; end: number };

export type Move = {
  from: MovedSide;
  to: MovedSide;
  gaps: Gap[];
  isIndentedDifferently: boolean;
  linesChanged: number;
  linesLeftOut: number;
  isBesideRemoved: boolean;
};

type Side = {
  path: string;
  lines: string[];
  changeAt: Map<number, number>;
  taken: Set<number>;
};
type Run = { old: number; new: number; count: number };
type Block = { from: Side; to: Side; shift: string; runs: Run[] };
type Place = { side: Side; line: number };
type Step = 1 | -1;
type Count = { old: number; new: number };

const fewestLines = 4;
const fewestLetters = 40;
const widestGap = 6;
const widestGapInside = 60;
const mostPairs = 1000;
const alikeEnough = 0.6;
const onlyName = /^(type )?[\w$]+( as [\w$]+)?,?$/;
const opening = /^\s*[([{]*\s*$/;
const closing = /^\s*[)\]}]*[;,]?\s*$/;
const importLine = /^(import|use|pub use|using|from|require|#include|mod|pub mod|export \*|\} from)\b/;

/**
 * Finds the blocks and makes them as long as possible.
 * Only lines that are on one place on each side can start a block, so a brace is never a move.
 */
export function findMoves(files: FileToCompare[]): Move[] {
  const olds = files.map(({ path, diff }) => readSide(path, diff, "old"));
  const news = files.map(({ path, diff }) => readSide(path, diff, "new"));
  const oldPlaces = findOnlyPlaces(olds);
  const newPlaces = findOnlyPlaces(news);
  const weights = new Map<string, number>();
  for (const text of oldPlaces.keys()) {
    if (newPlaces.has(text)) weights.set(text, isPartOfImport(text) ? 0 : countLetters(text));
  }

  /** Says if there is enough text in it to be sure that it moved. */
  const isBigEnough = ({ from, runs }: Block) => {
    const texts = runs
      .flatMap((run) => from.lines.slice(run.old, run.old + run.count))
      .map((line) => line.trim());
    const weight = texts.reduce((sum, text) => sum + (weights.get(text) ?? 0), 0);
    return weight >= fewestLetters && texts.filter(Boolean).length >= fewestLines;
  };
  /** Starts again with which lines are used, because some blocks are gone or smaller now. */
  const claimAll = (blocks: Block[]) => {
    [...olds, ...news].forEach(({ taken }) => taken.clear());
    blocks.forEach(claim);
  };

  const runs = findRuns([...weights.keys()], oldPlaces, newPlaces);
  const joined = joinRuns(runs).filter(isBigEnough);
  claimAll(joined);
  const blocks = joined.flatMap(splitAroundOthers).filter(isBigEnough);
  claimAll(blocks);
  for (const block of blocks) [-1, 1, -1].forEach((step) => extend(block, step as Step));
  const edges = blocks.map((block) => [takeBrackets(block, -1), takeBrackets(block, 1)] as const);
  return blocks.map((block, index) => describe(block, ...edges[index]));
}

/** Imports look the same in many files, so they don't count as moved code. */
function isPartOfImport(text: string): boolean {
  return importLine.test(text) || onlyName.test(text);
}

/** The old or the new lines of a file, and which of them are changed. */
function readSide(path: string, diff: FileDiffMetadata, which: "old" | "new"): Side {
  const changeAt = new Map<number, number>();
  const contents = diff.hunks.flatMap((hunk) => hunk.hunkContent);
  contents.forEach((content, index) => {
    if (content.type !== "change") return;
    const start = which === "old" ? content.deletionLineIndex : content.additionLineIndex;
    const count = which === "old" ? content.deletions : content.additions;
    for (let line = start; line < start + count; line++) changeAt.set(line, index);
  });
  const lines = which === "old" ? diff.deletionLines : diff.additionLines;
  return { path, changeAt, taken: new Set(), lines: lines.map((line) => line.replace(/\r?\n$/, "")) };
}

/** The changed lines whose text is on one place only. */
function findOnlyPlaces(sides: Side[]): Map<string, Place> {
  const places = new Map<string, Place>();
  const repeated = new Set<string>();
  for (const side of sides) {
    for (const line of side.changeAt.keys()) {
      const text = side.lines[line].trim();
      if (places.has(text)) repeated.add(text);
      else places.set(text, { side, line });
    }
  }
  for (const text of ["", ...repeated]) places.delete(text);
  return places;
}

/** Starts at each of these lines and grows in both directions while the lines are the same. */
function findRuns(texts: string[], oldPlaces: Map<string, Place>, newPlaces: Map<string, Place>) {
  const found: Block[] = [];
  for (const text of texts) {
    const { side: from, line: old } = oldPlaces.get(text)!;
    const { side: to, line: added } = newPlaces.get(text)!;
    const shift = findShift(from.lines[old], to.lines[added]);
    const isInPlace = from.path === to.path && from.changeAt.get(old) === to.changeAt.get(added);
    if (shift === undefined || isInPlace || !isFree(from, old) || !isFree(to, added)) continue;
    const block = { from, to, shift, runs: [{ old, new: added, count: 1 }] };
    grow(block, 1);
    grow(block, -1);
    claim(block);
    found.push(block);
  }
  return found;
}

/** Puts pieces together when only a few lines between them changed. */
function joinRuns(found: Block[]): Block[] {
  const blocks: Block[] = [];
  const recent = new Map<Side, Block[]>();
  for (const block of found.toSorted((a, b) => a.runs[0].new - b.runs[0].new)) {
    const [run] = block.runs;
    const near = (recent.get(block.to) ?? []).filter(({ runs }) => run.new - after(runs).new <= widestGapInside);
    const before = near.findLast((other) => belongTogether(other, block));
    if (before) before.runs.push(...findRunsInGap(before, run), run);
    else blocks.push(block);
    recent.set(block.to, before ? near : [...near, block]);
  }
  return blocks;
}

/**
 * Pieces belong together with a small gap, or when everything between them is indented deeper.
 * So a deleted function between two moved ones isn't a part of them.
 */
function belongTogether(before: Block, block: Block): boolean {
  const { from, to, runs } = block;
  const end = after(before.runs);
  const [next] = runs;
  if (before.from !== from || before.shift !== block.shift || next.old < end.old) return false;
  const isShort = next.old - end.old <= widestGap && next.new - end.new <= widestGap;
  /** Says if all lines between the two pieces changed, and belong to the same block. */
  const isInside = (side: Side, start: number, stop: number, which: "old" | "new") => {
    const level = isShort ? -1 : Math.min(leastIndent(before, which), leastIndent(block, which));
    for (let line = start; line < stop; line++) {
      const text = side.lines[line];
      if (!side.changeAt.has(line) || (text.trim() && indent(text) <= level)) return false;
    }
    return true;
  };
  return isInside(from, end.old, next.old, "old") && isInside(to, end.new, next.new, "new");
}

/** Lines in a gap that are still the same. */
function findRunsInGap({ from, to, shift, runs }: Block, next: Run): Run[] {
  const found: Run[] = [];
  let { old, new: added } = after(runs);
  while (true) {
    const isSameAt = (x: number, y: number) =>
      from.lines[old + x].trim() !== "" && isSame(from.lines[old + x], to.lines[added + y], shift);
    const closest = findClosest(next.old - old, next.new - added, isSameAt);
    if (!closest) return found;
    old += closest.old + 1;
    added += closest.new + 1;
    found.push({ old: old - 1, new: added - 1, count: 1 });
  }
}

/** The first pair that is the same. Very large gaps are skipped, because this takes long. */
function findClosest(oldCount: number, newCount: number, isSameAt: (old: number, now: number) => boolean) {
  if (oldCount * newCount > mostPairs) return undefined;
  const pairs = numbers(0, oldCount).flatMap((old) => numbers(0, newCount).map((now) => ({ old, new: now })));
  const same = pairs.filter((pair) => isSameAt(pair.old, pair.new));
  return same.sort((a, b) => a.old + a.new - b.old - b.new)[0];
}

/** Splits a block where another block has lines in the middle of it. */
function splitAroundOthers(block: Block): Block[] {
  const parts: Block[] = [];
  block.runs.forEach((run, index) => {
    const end = after(block.runs.slice(0, index));
    const hasOther =
      numbers(end.old, run.old).some((line) => block.from.taken.has(line)) ||
      numbers(end.new, run.new).some((line) => block.to.taken.has(line));
    if (index === 0 || hasOther) parts.push({ ...block, runs: [run] });
    else parts.at(-1)!.runs.push(run);
  });
  return parts;
}

/** Makes a block longer, also over lines that changed at its edge. */
function extend(block: Block, step: Step) {
  while (true) {
    grow(block, step);
    const gap = findGap(block, step);
    if (gap) {
      const { old, new: added } = edgeOf(block, step);
      numbers(0, gap.old).forEach((away) => block.from.taken.add(old + step * away));
      numbers(0, gap.new).forEach((away) => block.to.taken.add(added + step * away));
      const run =
        step === 1
          ? { old: old + gap.old, new: added + gap.new, count: 0 }
          : { old: old - gap.old + 1, new: added - gap.new + 1, count: 0 };
      if (step === 1) block.runs.push(run);
      else block.runs.unshift(run);
    }
    claim(block);
    if (!gap) return;
  }
}

/** Adds lines at one end while they are the same on both sides. */
function grow(block: Block, step: Step) {
  const { from, to, shift, runs } = block;
  const run = runs.at(step === 1 ? -1 : 0)!;
  while (true) {
    const { old, new: added } = edgeOf(block, step);
    if (!isFree(from, old) || !isFree(to, added)) return;
    if (!isSame(from.lines[old], to.lines[added], shift)) return;
    run.count += 1;
    if (step === -1) Object.assign(run, { old, new: added });
  }
}

/** How many changed lines at the edge still belong to the block. Nothing means it ends here. */
function findGap(block: Block, step: Step): { old: number; new: number } | undefined {
  const { from, to, shift } = block;
  const edge = edgeOf(block, step);
  const oldLevel = leastIndent(block, "old");
  const newLevel = leastIndent(block, "new");
  const oldAt = (away: number) => textAt(from, edge.old + step * away);
  const newAt = (away: number) => textAt(to, edge.new + step * away);
  const isSameAt = (old: number, added: number) =>
    Boolean(oldAt(old)?.trim()) && isSame(oldAt(old)!, newAt(added), shift);

  const beside = from.lines[edge.old - step];
  const isOpen = step === 1 ? beside.trim() !== "" : countLetters(beside) > 0;
  if ((isOpen || indent(oldAt(0) ?? "") > oldLevel) && areAlike(oldAt(0), newAt(0))) return { old: 1, new: 1 };

  for (const deeper of [1, 0]) {
    const mostOld = deeper ? Infinity : widestGap;
    const mostNew = deeper ? widestGapInside : widestGap;
    const old = countInside(oldAt, oldLevel + deeper, mostOld);
    const added = countInside(newAt, newLevel + deeper, mostNew);
    if (old + added === 0 || old > mostOld) continue;
    const newCount = added > mostNew ? 0 : added;
    const ends = isSameAt(old, newCount) || areAlike(oldAt(old), newAt(newCount));
    if (!ends && !(isOpen && deeper && old > 0)) continue;
    return findClosest(old, newCount, isSameAt) ?? { old, new: newCount };
  }
  return undefined;
}

/** How many lines are indented deep enough to be inside the block. */
function countInside(textAt: (away: number) => string | undefined, level: number, most: number): number {
  let count = 0;
  for (let away = 0; count <= most; away++) {
    const text = textAt(away);
    if (text === undefined || (text.trim() && indent(text) < level)) break;
    if (text.trim()) count = away + 1;
  }
  return count;
}

/**
 * How many brackets and blank lines at an edge belong to the block, but changed on one side only.
 * The diff shows a `}` as the same line when other code took the place of the block.
 */
function takeBrackets(block: Block, step: Step): Count {
  const { from, to, shift } = block;
  const edge = edgeOf(block, step);
  const isBracket = (old: string | undefined, now: string | undefined) =>
    old !== undefined && (step === 1 ? closing : opening).test(old) && isSame(old, now, shift);
  const take = (side: Side, other: Side, line: number, otherLine: number) => {
    let away = 0;
    for (; isFree(side, line + away) && !other.changeAt.has(otherLine + away); away += step) {
      if (!isBracket(from.lines[edge.old + away], to.lines[edge.new + away])) break;
      side.taken.add(line + away);
    }
    return Math.abs(away);
  };
  return { old: take(from, to, edge.old, edge.new), new: take(to, from, edge.new, edge.old) };
}

/** What the page needs to know about a move. */
function describe({ from, to, shift, runs }: Block, above: Count, below: Count): Move {
  const last = after(runs);
  const start = { old: runs[0].old - above.old, new: runs[0].new - above.new };
  const end = { old: last.old + below.old, new: last.new + below.new };
  const gaps = runs.slice(1).flatMap((run, index) => {
    const { old, new: added } = after(runs.slice(index, index + 1));
    const gap = { old, oldLines: from.lines.slice(old, run.old), new: added, newCount: run.new - added };
    return gap.oldLines.length + gap.newCount > 0 ? [gap] : [];
  });
  const changed = gaps.map(({ oldLines, newCount }) => (newCount ? Math.max(oldLines.length, newCount) : 0));
  const leftOut = gaps.map(({ oldLines, newCount }) => (newCount ? 0 : oldLines.length));
  return {
    from: { path: from.path, start: start.old, end: end.old },
    to: { path: to.path, start: start.new, end: end.new },
    gaps,
    isIndentedDifferently: shift !== "",
    linesChanged: sum(changed),
    linesLeftOut: sum(leftOut),
    isBesideRemoved: hasRemovedBeside(from, start.old, -1) || hasRemovedBeside(from, end.old - 1, 1),
  };
}

/**
 * Says if a line right next to the block was removed.
 * That can be the `if` or the decorator that got lost in the move, so you need to see it.
 */
function hasRemovedBeside(side: Side, edge: number, step: Step): boolean {
  return Boolean(side.lines[edge].trim() && textAt(side, edge + step)?.trim());
}

/** Marks the lines as used, so that no other block takes them. */
function claim(block: Block) {
  for (const { old, new: added, count } of block.runs) {
    for (let line = 0; line < count; line++) {
      block.from.taken.add(old + line);
      block.to.taken.add(added + line);
    }
  }
}

/** The first line outside the block, on both sides. */
function edgeOf({ runs }: Block, step: Step): { old: number; new: number } {
  return step === 1 ? after(runs) : { old: runs[0].old - 1, new: runs[0].new - 1 };
}

/** The first line after these pieces. */
function after(runs: Run[]): { old: number; new: number } {
  const last = runs.at(-1);
  return last ? { old: last.old + last.count, new: last.new + last.count } : { old: 0, new: 0 };
}

/** Says if a line is changed and not in another block. */
function isFree(side: Side, line: number): boolean {
  return side.changeAt.has(line) && !side.taken.has(line);
}

/** The text of a free line. */
function textAt(side: Side, line: number): string | undefined {
  return isFree(side, line) ? side.lines[line] : undefined;
}

/** The smallest indentation in the block. */
function leastIndent({ from, to, runs }: Block, which: "old" | "new"): number {
  const { lines } = which === "old" ? from : to;
  const texts = runs.flatMap((run) => lines.slice(run[which], run[which] + run.count));
  return texts.reduce((least, text) => (text.trim() ? Math.min(least, indent(text)) : least), Infinity);
}

/** Says if a line is the same, apart from the indentation that the whole block got. */
function isSame(old: string, now: string | undefined, shift: string): boolean {
  if (now === undefined) return false;
  return old.trim() || now.trim() ? findShift(old, now) === shift : true;
}

/** How the indentation changed, or nothing when the text is different. */
function findShift(old: string, now: string): string | undefined {
  const [oldIndent, newIndent] = [indent(old), indent(now)];
  if (old.slice(oldIndent) !== now.slice(newIndent)) return undefined;
  const [before, after] = [old.slice(0, oldIndent), now.slice(0, newIndent)];
  if (before === after) return "";
  if (after.startsWith(before)) return `+${after.slice(oldIndent)}`;
  return before.startsWith(after) ? `-${before.slice(newIndent)}` : undefined;
}

/** Says if two lines share most of their words, so one is a new version of the other. */
function areAlike(old: string | undefined, now: string | undefined): boolean {
  const [before, after] = [old, now].map((text) => new Set(text?.match(/[\p{L}\p{N}_]+/gu)));
  const shared = [...before].filter((word) => after.has(word)).length;
  return shared >= 2 && (2 * shared) / (before.size + after.size) >= alikeEnough;
}

/** How many spaces and tabs a line starts with. */
function indent(text: string): number {
  return /^[ \t]*/.exec(text)![0].length;
}

/** Letters and digits say more about a line than its signs. */
function countLetters(text: string): number {
  return text.replace(/[^\p{L}\p{N}]/gu, "").length;
}

/** All numbers in a range, without the last one. */
function numbers(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, index) => from + index);
}

/** Adds numbers. */
function sum(all: number[]): number {
  return all.reduce((total, one) => total + one, 0);
}
