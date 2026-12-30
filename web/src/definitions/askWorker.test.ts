import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer } from "./find.ts";
import type { FromWorker, ToWorker } from "./messages.ts";

class FakeWorker {
  static all: FakeWorker[] = [];
  asked: number[] = [];
  isStopped = false;
  onmessage = (_: { data: FromWorker }) => {};
  onerror = () => {};

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(message: ToWorker) {
    if ("spot" in message) this.asked.push(message.spot.line);
  }

  terminate() {
    this.isStopped = true;
  }
}

Object.assign(globalThis, { document: { querySelector: () => null }, Worker: FakeWorker });
const { findPlaces } = await import("./askWorker.ts");
const lookUp = (line: number) => findPlaces({ branch: "b", commit: "c", path: "a.ts", line, column: 0 });
const nothing: Answer = { found: "nothing" };

test("a lookup that hangs or crashes ends its worker, and the newest one gets a new worker", async ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const hangs = assert.rejects(lookUp(1), /took too long/);
  mock.timers.tick(9000);
  let whyReplaced = "";
  lookUp(2).catch((problem: Error) => (whyReplaced = problem.message));
  const newest = lookUp(3);
  mock.timers.tick(1000);
  await hangs;
  assert.match(whyReplaced, /another name/);
  const [first, second] = FakeWorker.all;
  assert.deepEqual([first.asked, first.isStopped, second.asked, second.isStopped], [[1], true, [3], false]);

  mock.timers.tick(9000);
  second.onmessage({ data: { answer: nothing } });
  assert.equal(await newest, nothing);
  mock.timers.tick(9000);
  const crashes = assert.rejects(lookUp(4), /didn't work/);
  mock.timers.tick(9000);
  assert.equal(second.isStopped, false);
  second.onerror();
  await crashes;
  assert.equal(second.isStopped, true);
  lookUp(5);
  assert.deepEqual(FakeWorker.all[2].asked, [5]);
});
