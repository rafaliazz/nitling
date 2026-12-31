import assert from "node:assert/strict";
import { test } from "node:test";
import { FileRenderer, parseDiffFromFile } from "@pierre/diffs";
import { allLines, linesOfFile, placeBelow, quoteBetween, quoteInFile, withoutLastLineEnd } from "./lines.ts";
import type { Quote, QuotedLine } from "./lines.ts";
import { findPlaces, findPlacesInFile } from "../conversation/placement.ts";

const unchanged = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
const oldText = [...unchanged, "old a", "old b", "old c", "end"].join("\n");
const newText = [...unchanged, "new a", "end"].join("\n");
const diff = parseDiffFromFile(
  { name: "example.txt", contents: oldText },
  { name: "example.txt", contents: newText },
);

const mixedLines = [
  { old: 22, new: null, text: "old b" },
  { old: 23, new: null, text: "old c" },
  { old: null, new: 21, text: "new a" },
  { old: 24, new: 22, text: "end" },
];

test("a drag down covers removed and added lines", () => {
  const { lines } = quoteBetween(diff, { start: 22, side: "deletions", end: 22, endSide: "additions" })!;
  assert.deepEqual(lines, mixedLines);
  assert.deepEqual(placeBelow(lines), { side: "additions", lineNumber: 22 });
});

test("a drag up covers the same lines", () => {
  const { lines } = quoteBetween(diff, { start: 22, side: "additions", end: 22, endSide: "deletions" })!;
  assert.deepEqual(lines, mixedLines);
});

test("a comment that ends on a removed line sits on the old side", () => {
  const { lines } = quoteBetween(diff, { start: 21, side: "deletions", end: 22 })!;
  assert.deepEqual(placeBelow(lines), { side: "deletions", lineNumber: 22 });
});

test("unchanged lines far from a change can be selected", () => {
  const { lines } = quoteBetween(diff, { start: 3, side: "additions", end: 4 })!;
  assert.deepEqual(lines, [
    { old: 3, new: 3, text: "line 3" },
    { old: 4, new: 4, text: "line 4" },
  ]);
});

function linesAfter(changedText: string) {
  return allLines(
    parseDiffFromFile(
      { name: "example.txt", contents: oldText },
      { name: "example.txt", contents: changedText },
    ),
  );
}

function placeOf(quote: Partial<Quote>, lines: QuotedLine[]) {
  const whole: Quote = { view: "diff", lines: [], before: [], after: [], ...quote };
  return findPlaces([{ id: "a", ...whole }], lines).get("a")!;
}

test("a comment follows its lines when they move", () => {
  assert.deepEqual(placeOf({ lines: mixedLines }, linesAfter(newText)).lines, mixedLines);
  assert.deepEqual(
    placeOf({ lines: mixedLines }, linesAfter(`first\n${newText}`)).lines,
    mixedLines.map((line) => ({ ...line, new: line.new && line.new + 1 })),
  );
});

test("a comment on removed and added lines is no guess when both sides moved", () => {
  const onTop = (text: string) => ({ name: "example.txt", contents: `first\n${text}` });
  const { lines, changed } = placeOf(
    { lines: mixedLines },
    allLines(parseDiffFromFile(onTop(oldText), onTop(newText))),
  );
  const shifted = mixedLines.map((line) => ({ ...line, old: line.old && line.old + 1, new: line.new && line.new + 1 }));
  assert.deepEqual([lines, changed], [shifted, false]);
});

test("a comment without known neighbours goes to the top when its lines changed", () => {
  const top = { lines: mixedLines, below: null, changed: true };
  const changed = linesAfter(newText.replace("new a", "new b"));
  assert.deepEqual(placeOf({ lines: mixedLines }, changed), top);
  assert.deepEqual(placeOf({ lines: mixedLines }, []), top);
});

test("a comment on an added line finds it where that line counts as unchanged", () => {
  const reviewed = [...unchanged, "}", "end"];
  const fullDiff = linesAfter(reviewed.join("\n"));
  const quote = {
    lines: [fullDiff.find(({ text }) => text === "}")!],
    before: [{ old: 20, new: 20, text: "line 20" }],
    after: [{ old: 24, new: 22, text: "end" }],
  };
  const now = ["line 20", "}", ...reviewed];
  const sinceReview = allLines(
    parseDiffFromFile(
      { name: "example.txt", contents: reviewed.join("\n") },
      { name: "example.txt", contents: now.join("\n") },
    ),
  );
  const { lines, changed } = placeOf(quote, sinceReview);
  assert.deepEqual([lines, changed], [[{ old: 21, new: 23, text: "}" }], false]);
});

test("a comment goes to the nearest of two equal places", () => {
  const twice = linesAfter(["same", ...unchanged, "same", "end"].join("\n"));
  const lineOf = (line: number) =>
    placeOf({ lines: [{ old: null, new: line, text: "same" }] }, twice).below?.new;
  assert.equal(lineOf(3), 1);
  assert.equal(lineOf(19), 22);
});

test("a comment stays where the agent fixed its line", () => {
  const quote = quoteBetween(diff, { start: 21, side: "additions", end: 21 })!;
  const fixed = linesAfter(newText.replace("new a", "fixed a"));
  assert.deepEqual(placeOf(quote, fixed), {
    lines: quote.lines,
    below: { old: null, new: 21, text: "fixed a" },
    changed: true,
  });
  const copyFarAway = linesAfter(`new a\n${newText.replace("new a", "fixed a")}`);
  assert.equal(placeOf(quote, copyFarAway).below?.text, "fixed a");
});

test("a comment stays on its line when only the lines around it changed", () => {
  const added = (text: string, line: number) => ({ old: null, new: line, text });
  const quote = {
    lines: [added("same line", 5)],
    before: [added("gone", 4)],
    after: [added("return t;", 6)],
  };
  const now = Array.from({ length: 60 }, (_, index) => added(`other ${index + 1}`, index + 1));
  now[4] = added("same line", 5);
  now[49] = added("return t;", 50);
  assert.deepEqual(placeOf(quote, now), { lines: [now[4]], below: now[4], changed: false });
});

test("a note on code finds a line that the diff doesn't change", () => {
  const note = { view: "code" as const, lines: [{ old: null, new: 4, text: "line 4" }] };
  assert.deepEqual(placeOf(note, linesAfter(newText)).below, { old: 4, new: 4, text: "line 4" });
});

test("Code shows as many lines as the file has, however it ends", () => {
  const shown = (text: string) => new FileRenderer().getLineCount({ name: "a.txt", contents: withoutLastLineEnd(text) });
  const files = { "one\ntwo\n": 2, "one\ntwo": 2, "one\n": 1, "one": 1, "one\n\n\n": 3, "one\r\ntwo\r\n": 2, "\n": 1, "\r\n\r\n": 2 };
  for (const [text, count] of Object.entries(files)) {
    assert.deepEqual([shown(text), linesOfFile(text).length], [count, count], JSON.stringify(text));
  }
});

const block = ["alpha", "beta", "}", "gamma", "delta"];

function placeAtOtherCommit(line: number, before: string[], now: string[]) {
  const quote = quoteInFile(linesOfFile(before.join("\n")), { start: line, end: line });
  const placed = [{ ...quote, id: "a", commit: "then" }];
  const at = (text: string[], commit: string) =>
    findPlacesInFile(placed, linesOfFile(text.join("\n")), commit).get("a")!;
  assert.deepEqual([at(before, "then").below?.new, at(before, "then").changed], [line, false]);
  const { below, changed, isGuess } = at(now, "now");
  return { line: below?.new, changed, isGuess };
}

test("a comment on code is only on the same line of another commit when the lines around it are there too", () => {
  const sure = { changed: false, isGuess: undefined };
  assert.deepEqual(placeAtOtherCommit(3, block, ["new", ...block]), { line: 4, ...sure });
  assert.deepEqual(placeAtOtherCommit(3, block, ["other", "}", "code"]), {
    line: undefined,
    changed: true,
    isGuess: undefined,
  });
  assert.deepEqual(placeAtOtherCommit(3, block, ["alpha", "beta", "gamma"]).line, 2);
});

test("a comment on lines that are there twice says that its place is a guess", () => {
  const twins = ["start", ...block, ...unchanged, "start", ...block];
  const moved = placeAtOtherCommit(30, twins, ["new", ...twins]);
  assert.deepEqual(moved, { line: 31, changed: true, isGuess: true });
});

test("a comment on a bracket doesn't go to any other bracket", () => {
  const quote = {
    lines: [{ old: null, new: 4, text: "}" }],
    before: [{ old: null, new: 3, text: "gone" }],
  };
  assert.equal(placeOf(quote, linesAfter(["}", ...unchanged].join("\n"))).below, null);
});

test("a comment on a removed line says that it changed when that line is back", () => {
  const quote = quoteBetween(diff, { start: 22, side: "deletions", end: 22 })!;
  assert.equal(placeOf(quote, linesAfter(newText)).changed, false);
  assert.equal(placeOf(quote, linesAfter([...unchanged, "old b", "new a", "end"].join("\n"))).changed, true);
});

test("a comment from the diff is found in Code, also in a file with Windows line ends", () => {
  const contents = "one\r\ntwo\r\nthree\r\n";
  const added = parseDiffFromFile(null, { name: "example.txt", contents });
  const quote = { ...quoteBetween(added, { start: 2, end: 2 })!, id: "a", commit: "then" };
  const { below, changed } = findPlacesInFile([quote], linesOfFile(contents), "now").get("a")!;
  assert.deepEqual([below?.new, changed], [2, false]);
});
