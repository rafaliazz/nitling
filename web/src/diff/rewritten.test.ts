import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRewritten } from "./rewritten.ts";

const now = { path: "a.ts", line: 7, isRemoved: false };
const titles = new Map([["low", "Low"], ["high", "High"]]);
const text = "same";

test("only added lines are marked, under one text for lines close together, without a text for a small edit", () => {
  const added = Array.from({ length: 30 }, (_, index) => ({ old: null, new: index + 2, text }));
  const { byLine, notes } = describeRewritten(
    [{ old: 1, new: 1, text }, { old: 2, new: null, text }, ...added],
    [
      { start: 1, end: 3, by: "low", now },
      { start: 6, end: 6, by: "high", now },
      { start: 9, end: 9, by: "not on the page any more", now },
      { start: 18, end: 18, by: "high", now },
      { start: 29, end: 31, by: "high", now: { ...now, isRemoved: true } },
    ],
    titles,
  );
  assert.deepEqual([...byLine.keys()], [2, 3, 6, 18, 29, 30, 31]);
  const [first, second] = [...notes.values()];
  assert.deepEqual(first.below, { side: "deletions", lineNumber: 2 });
  assert.deepEqual(first.belowOnItsSide, { side: "additions", lineNumber: 1 });
  assert.deepEqual(first.rewriters.map(({ title, lines }) => [title, lines]), [["Low", 2], ["High", 1]]);
  assert.deepEqual([first.isRemoved, second.isRemoved, notes.size], [false, true, 2]);
});

test("the text above the first line of a new file has a place", () => {
  const block = { start: 1, end: 3, by: "low", now };
  const lines = [1, 2, 3].map((line) => ({ old: null, new: line, text }));
  const { notes } = describeRewritten(lines, [block], titles);
  assert.deepEqual([...notes.values()][0].below, { side: "additions", lineNumber: 0 });
});
