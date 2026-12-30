import assert from "node:assert/strict";
import { test } from "node:test";
import { newComment } from "./feedback.ts";

/** The storage of the browser, that also shows its keys as properties. */
class BrowserStorage {
  [key: string]: unknown;
  getItem(key: string) {
    return this[key] ?? null;
  }
  setItem(key: string, value: string) {
    this[key] = value;
  }
  removeItem(key: string) {
    delete this[key];
  }
}

let tellFromOtherTab = (_: { key: string; newValue: string | null }) => {};
const localStorage = new BrowserStorage();
Object.assign(globalThis, {
  document: { addEventListener() {} },
  window: { addEventListener: (_: string, listener: typeof tellFromOtherTab) => (tellFromOtherTab = listener) },
});
Object.defineProperty(globalThis, "localStorage", { value: localStorage });

let loads = 0;
const loadPage = (): Promise<typeof import("./storedFeedback.ts")> => import(`./storedFeedback.ts?${++loads}`);
const place = { view: "diff" as const, lines: [], before: [], after: [] };
const comment = (id: string) => ({ ...newComment("one", "abc", "a.ts", place), id });

test("a comment from an older version still works, and a damaged one is skipped but not deleted", async () => {
  const old = { id: "old", branch: "one", path: "a.ts", commit: "abc", text: "Why?", lines: [], created: 1 };
  localStorage.setItem("nitling comment old", JSON.stringify({ comment: old }));
  const damaged = { half: '{"comment":{"id', empty: "null", strange: '{"comment":{"id":"strange","lines":5}}' };
  for (const [id, text] of Object.entries(damaged)) localStorage.setItem(`nitling comment ${id}`, text);

  const { comments } = (await loadPage()).readFeedback();
  assert.deepEqual(comments, [{ ...old, kind: "change", view: "diff", before: [], after: [] }]);
  for (const [id, text] of Object.entries(damaged)) assert.equal(localStorage.getItem(`nitling comment ${id}`), text);
  localStorage.removeItem("nitling comment old");
});

test("what you write is there again after a reload, until you delete it", async () => {
  const { dispatch } = await loadPage();
  dispatch({ type: "open", comment: comment("a") });
  dispatch({ type: "write", id: "a", text: "Half a comm" });
  assert.equal((await loadPage()).readFeedback().drafts.a, "Half a comm");
  dispatch({ type: "add", id: "a" });
  const { comments, drafts } = (await loadPage()).readFeedback();
  assert.deepEqual([comments[0].text, drafts], ["Half a comm", {}]);
  dispatch({ type: "delete", id: "a" });
  assert.deepEqual((await loadPage()).readFeedback().comments, []);
});

test("another tab changes only its own comment", async () => {
  const { dispatch, readFeedback } = await loadPage();
  dispatch({ type: "open", comment: comment("mine") });
  dispatch({ type: "write", id: "mine", text: "Mine" });
  const key = "nitling comment theirs";
  tellFromOtherTab({ key, newValue: JSON.stringify({ comment: comment("theirs"), draft: "Theirs" }) });
  assert.deepEqual(readFeedback().drafts, { mine: "Mine", theirs: "Theirs" });
  tellFromOtherTab({ key, newValue: "{half" });
  assert.deepEqual(readFeedback().drafts, { mine: "Mine", theirs: "Theirs" });
  tellFromOtherTab({ key, newValue: null });
  assert.deepEqual(readFeedback().drafts, { mine: "Mine" });
});

test("a comment that the browser can't store stays on the page, and the page knows it", async () => {
  const { dispatch, readFeedback, isEverythingStored } = await loadPage();
  dispatch({ type: "open", comment: comment("full") });
  assert.equal(isEverythingStored(), true);
  localStorage.setItem = () => {
    throw new Error("The storage is full");
  };
  dispatch({ type: "write", id: "full", text: "Still here" });
  assert.deepEqual([readFeedback().drafts.full, isEverythingStored()], ["Still here", false]);
});
