import assert from "node:assert/strict";
import { test } from "node:test";
import { speedAt } from "./scrollWhileDragging.ts";

const part = { top: 100, bottom: 500 };

test("it stands still in the middle, and gets faster the further you go past either edge", () => {
  assert.equal(speedAt(300, part), 0);
  const down = [480, 499, 560, 600].map((y) => speedAt(y, part));
  assert.ok(down[0] > 0 && down.every((speed, index) => index === 0 || speed > down[index - 1]));
  assert.equal(speedAt(120, part), -down[0]);
  assert.equal(speedAt(9000, part), speedAt(5000, part));
});

test("a very low window still has a middle where nothing scrolls", () => {
  assert.equal(speedAt(120, { top: 100, bottom: 140 }), 0);
});
