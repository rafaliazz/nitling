import assert from "node:assert/strict";
import { test } from "node:test";
import { giveLooks, lookOf } from "./agentLooks.ts";

const looksOf = (sessions: string[]) => sessions.map(lookOf);
const count = (values: string[]) => new Set(values).size;

test("sessions on one screen look different, and keep their look when others come and go", () => {
  const sessions = Array.from({ length: 30 }, (_, number) => `session ${number}`);
  const early = sessions.slice(25);
  giveLooks(early);
  const before = looksOf(early);
  assert.equal(count(before.map(({ color }) => color)), 5);
  assert.equal(count(before.map(({ shape }) => shape)), 5);
  giveLooks(sessions);
  assert.equal(count(looksOf(sessions).map(({ color, shape }) => color + shape)), 30);
  assert.deepEqual(looksOf(early), before);
  giveLooks(early.slice(-1));
  assert.deepEqual(looksOf(early), before);
});
