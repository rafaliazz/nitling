import assert from "node:assert/strict";
import { test } from "node:test";
import type { LoadedDiff } from "../diff/useDiff.ts";
import type { Branch, Commits, ReviewMoment } from "../shared/api.ts";
import { aboutRange } from "./range.ts";
import { findGaps, rangeBetween } from "./timeline.ts";
import type { Range } from "./timeline.ts";

const commits = ["a", "b", "c"].map((hash) => ({ hash, at: 0, subject: hash, lines: null }));
const line: Commits = { tip: "c", commits, cutOff: false };
const review = (commit: string, looksGood = false): ReviewMoment => ({ commit, at: 5, looksGood, waiting: false });

function about(reviews: ReviewMoment[], range: Range = { to: "c" }, lastWroteAt = 0, commit = "c") {
  const loaded = { line, range, diff: { commit: range.to } } as LoadedDiff;
  return aboutRange({ commit } as Branch, loaded, reviews, lastWroteAt, () => {});
}

test("the places on the timeline lead back to the same commits, also from before a rebase", () => {
  for (const range of [{ to: "c" }, { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "lost", to: "b" }]) {
    assert.deepEqual(rangeBetween(line, findGaps(line, range), "lost"), { from: undefined, ...range });
  }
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
