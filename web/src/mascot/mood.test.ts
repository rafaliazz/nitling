import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseMood } from "./mood.ts";

const nothing = {
  unreachable: false,
  waitingForYou: 0,
  looksGood: false,
  answeredAfterLooksGood: false,
  listening: false,
  pickedUp: false,
};

test("the most important fact decides the mood", () => {
  assert.equal(chooseMood(nothing), "asleep");
  assert.equal(chooseMood({ ...nothing, pickedUp: true }), "reading");
  assert.equal(chooseMood({ ...nothing, pickedUp: true, listening: true }), "awake");
  assert.equal(chooseMood({ ...nothing, listening: true, waitingForYou: 1 }), "waiting");
  assert.equal(chooseMood({ ...nothing, waitingForYou: 1, unreachable: true }), "worried");
});

test("looks good wins from older answers, not from newer ones", () => {
  const approved = { ...nothing, looksGood: true, waitingForYou: 2 };
  assert.equal(chooseMood(approved), "happy");
  assert.equal(chooseMood({ ...approved, answeredAfterLooksGood: true }), "waiting");
});
