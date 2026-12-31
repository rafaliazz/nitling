import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedDiff } from "../diff/useDiff.ts";
import type { Branch, Commits, ReviewMoment } from "../shared/api.ts";
import { aboutRange } from "./range.ts";
import { between, dragTo, findEnds, moveBoth, moveEnd, moveStart, pointAt, rangeBetween } from "./timeline.ts";
import type { Grip, Range } from "./timeline.ts";

const commits = ["a", "b", "c"].map((hash) => ({ hash, at: 0, subject: hash, lines: null }));
const line: Commits = { tip: "c", commits, cutOff: false };
const review = (commit: string, looksGood = false): ReviewMoment => ({ commit, at: 5, looksGood, waiting: false });

function about(reviews: ReviewMoment[], range: Range = { to: "c" }, lastWroteAt = 0, commit = "c") {
  const loaded = { line, range, diff: { commit: range.to } } as LoadedDiff;
  return aboutRange({ commit } as Branch, loaded, reviews, lastWroteAt, () => {});
}

test("the places on the timeline lead back to the same commits, also from before a rebase", () => {
  for (const range of [{ to: "c" }, { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "lost", to: "b" }]) {
    assert.deepEqual(rangeBetween(line, findEnds(line, range), "lost"), { from: undefined, ...range });
  }
});

test("both ends are on a commit that you see", () => {
  assert.deepEqual(findEnds(line, { to: "c" }), { first: 1, last: 3 });
  assert.deepEqual(findEnds(line, { from: "a", to: "c" }), { first: 2, last: 3 });
  assert.deepEqual(findEnds(line, { from: "a", to: "b" }), { first: 2, last: 2 });
  assert.deepEqual(findEnds(line, { from: "lost", to: "c" }), { first: 0, last: 3 });
});

/** Drags on a line of nine commits. */
function drag(grip: Grip, [first, last]: [number, number], from: number, to: number, least = 1) {
  const { ends, held } = dragTo(grip, { first, last }, from, to, least, 9);
  return [ends.first, ends.last, held];
}

test("an end goes to the nearest commit, and takes the place of the other end when it goes past it", () => {
  assert.deepEqual(drag("end", [1, 9], 9, 6.4), [1, 6, 6]);
  assert.deepEqual(drag("start", [1, 9], 1.3, 3.2), [3, 9, 3]);
  assert.deepEqual(drag("end", [3, 6], 6, 1), [1, 3, 1]);
  assert.deepEqual(drag("start", [3, 6], 3, 40), [6, 9, 9]);
  assert.deepEqual(drag("end", [3, 6], 6, 3), [3, 3, 3]);
});

test("from one commit you go both ways, with either end", () => {
  for (const grip of ["start", "end"] as const) {
    assert.deepEqual(drag(grip, [5, 5], 5, 3), [3, 5, 3]);
    assert.deepEqual(drag(grip, [5, 5], 5, 7), [5, 7, 7]);
    assert.deepEqual(drag(grip, [1, 1], 1, 2), [1, 2, 2]);
    assert.deepEqual(drag(grip, [1, 1], 1, -4), [1, 1, 1]);
    assert.deepEqual(drag(grip, [9, 9], 9, 8), [8, 9, 8]);
  }
});

test("only a review from before a rebase has a place before the first commit", () => {
  assert.deepEqual(drag("start", [2, 9], 2, -3), [1, 9, 1]);
  assert.deepEqual(drag("start", [2, 9], 2, -3, 0), [0, 9, 0]);
  assert.deepEqual(drag("end", [0, 4], 4, -3, 0), [0, 1, 1]);
  assert.deepEqual(between(0, 0), { first: 0, last: 1 });
});

test("the box names a commit that you would see, also when the mouse is beside the part", () => {
  for (const grip of ["start", "end", "both", "new"] as const) {
    for (let to = -2; to < 12; to += 0.3) {
      const [first, last, held] = drag(grip, [3, 5], 4.4, to);
      assert.ok(first <= held && held <= last && first >= 1 && last <= 9, `${grip} to ${to}`);
    }
  }
});

test("an end is its own commit, also when the mouse is beside it on a long branch", () => {
  const ends = { first: 1, last: 150 };
  assert.equal(pointAt("end", ends, 154, 1, 200), 150);
  assert.equal(pointAt("start", ends, 4, 1, 200), 1);
  assert.equal(pointAt("new", ends, 154.4, 1, 200), 154);
});

test("the keys stop at the other end and at the ends of the line", () => {
  assert.deepEqual(moveStart({ first: 3, last: 5 }, 9, 1), { first: 5, last: 5 });
  assert.deepEqual(moveEnd({ first: 3, last: 5 }, 1, 9), { first: 3, last: 3 });
  assert.deepEqual(moveEnd({ first: 0, last: 5 }, 0, 9), { first: 0, last: 1 });
  assert.deepEqual(moveBoth({ first: 3, last: 5 }, 9, 9), { first: 7, last: 9 });
});

test("looks good counts until you write something, and only for the newest commit", () => {
  const good = review("c", true);
  assert.equal(about([good]).looksGoodAt, 5);
  assert.equal(about([good], { to: "c" }, 6).looksGoodAt, undefined);
  assert.equal(about([good], { to: "c" }, 0, "d").looksGoodAt, undefined);
  assert.equal(about([review("b", true)]).looksGoodAt, undefined);
  assert.equal(about([good, review("c")]).looksGoodAt, undefined);
});

test("only everything, or everything since your last review, isn't a part", () => {
  assert.equal(about([]).isPart, false);
  assert.equal(about([review("a")], { from: "a", to: "c" }).isPart, false);
  assert.equal(about([review("a"), review("c")], { from: "a", to: "c" }).isPart, false);
  assert.equal(about([review("a"), review("b")], { from: "a", to: "c" }).isPart, true);
  assert.equal(about([], { from: "a", to: "c" }).isPart, true);
  assert.equal(about([review("a")], { from: "a", to: "b" }).isPart, true);
  assert.equal(about([], { to: "b" }).isPart, true);
});
