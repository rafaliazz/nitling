import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, Thread } from "../shared/api.ts";
import { changeFeedback, countUnsent, newComment, readyToSend } from "./feedback.ts";
import type { Feedback, FeedbackAction } from "./feedback.ts";

const place = { view: "diff" as const, lines: [], before: [], after: [] };
const nothing: Feedback = { comments: [], drafts: {} };
const after = (feedback: Feedback, ...actions: FeedbackAction[]) => actions.reduce(changeFeedback, feedback);
const idsOf = ({ comments }: Feedback) => comments.map(({ id }) => id);

const open = (id: string, path = "a.ts", branch = "one"): FeedbackAction => ({
  type: "open",
  comment: { ...newComment(branch, "abc", path, place), id },
});
const write = (id: string, text: string): FeedbackAction => ({ type: "write", id, text });
const finished = after(nothing, open("a"), write("a", "Why?"), { type: "add", id: "a" });

test("a comment only leaves the browser when the server has exactly this text from you", () => {
  const left = (author: Message["author"], text: string, id = "a", feedback = finished) => {
    const threads = [{ id, messages: [{ author, text }] }] as Thread[];
    return idsOf(after(feedback, { type: "arrived", threads }));
  };
  assert.deepEqual(left("reviewer", "Why?"), []);
  assert.deepEqual(left("reviewer", "Why? And how?"), ["a"]);
  assert.deepEqual(left("agent", "Why?"), ["a"]);
  assert.deepEqual(left("reviewer", "Why?", "another"), ["a"]);
  assert.deepEqual(left("reviewer", "Why?", "a", after(finished, { type: "edit", id: "a" })), ["a"]);
});

test("a new comment only takes the place of an empty one in the same file", () => {
  const before = after(nothing, open("half"), write("half", "Hm"), open("empty"));
  const others = after(before, open("other file", "b.ts"), open("other branch", "a.ts", "two"));
  assert.deepEqual(idsOf(after(others, open("new"))), ["half", "other file", "other branch", "new"]);
});

test("cancel gives back the text from before, and only a new comment is gone", () => {
  const changed = after(finished, { type: "edit", id: "a" }, write("a", "Never mind"), open("b"), write("b", "New"));
  const cancelled = after(changed, { type: "cancel", id: "a" }, { type: "cancel", id: "b" });
  assert.deepEqual(readyToSend(cancelled, "one").map(({ text }) => text), ["Why?"]);
  assert.deepEqual(idsOf(cancelled), ["a"]);
});

test("a comment you still write in isn't sent, but it counts as not sent", () => {
  const more = after(finished, open("half"), write("half", "Hm"), open("other", "a.ts", "two"), write("other", "Hm"));
  assert.deepEqual(readyToSend(more, "one").map(({ id }) => id), ["a"]);
  assert.equal(countUnsent(more, "one"), 2);
});

test("a comment that is on its way isn't sent again with the others", () => {
  const two = after(finished, open("b"), write("b", "And this?"), { type: "add", id: "b" });
  assert.deepEqual(readyToSend(two, "one", ["a"]).map(({ id }) => id), ["b"]);
});
