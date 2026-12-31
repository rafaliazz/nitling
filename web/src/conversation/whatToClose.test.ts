import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thread } from "../shared/api.ts";
import { whatToClose } from "./whatToClose.ts";

const thread = (id: string, state: Thread["state"], doneBy: Thread["doneBy"] = null) => ({ id, state, doneBy }) as Thread;

test("everything open is closed, except where you are writing, and it counts who still waits", () => {
  const threads = [
    thread("sent", "sent"),
    thread("picked up", "received"),
    thread("answered", "answered"),
    thread("done by the agent", "done", "agent"),
    thread("closed", "done", "reviewer"),
    thread("half a reply", "received"),
  ];
  assert.deepEqual(whatToClose(threads, ["half a reply", "closed"]), {
    ids: ["sent", "picked up", "answered", "done by the agent"],
    waiting: 2,
    kept: 1,
  });
});
