/**
 * Keeps unsent comments in the browser, so they survive a reload.
 * Every comment has its own entry, so two tabs never overwrite each other's comments.
 */

import { useSyncExternalStore } from "react";
import { changeFeedback } from "./feedback.ts";
import type { Feedback, FeedbackAction, StoredComment } from "./feedback.ts";
import { startTyping } from "./typing.ts";

const keyStart = "nitling comment ";
const listeners = new Set<() => void>();
let feedback = loadFeedback();
let everythingStored = true;

/** The unsent comments of all branches. */
export function useFeedback(): Feedback {
  return useSyncExternalStore(subscribe, () => feedback);
}

/** The unsent comments right now, for code outside of React. */
export function readFeedback(): Feedback {
  return feedback;
}

/** False when the browser refused to store something. Then the page warns you. */
export function isEverythingStored(): boolean {
  return everythingStored;
}

/**
 * Does an action, stores the result and tells the page.
 * What comes from another tab is not stored again.
 */
export function dispatch(action: FeedbackAction) {
  const before = feedback;
  feedback = changeFeedback(before, action);
  if (feedback === before) return;
  if (action.type !== "otherTab") {
    storeSafely(() => storeChanges(before, feedback));
  }
  if (action.type === "open") startTyping(action.comment.id);
  if (action.type === "edit") startTyping(action.id);
  listeners.forEach((listener) => listener());
}

/** Stores something, and remembers when that didn't work. */
export function storeSafely(store: () => void) {
  try {
    store();
  } catch {
    everythingStored = false;
  }
}

/** Writes only the comments that changed. */
function storeChanges(before: Feedback, after: Feedback) {
  for (const { id } of before.comments) {
    if (!after.comments.some((comment) => comment.id === id)) localStorage.removeItem(keyStart + id);
  }
  for (const comment of after.comments) {
    const draft = after.drafts[comment.id];
    if (before.comments.includes(comment) && before.drafts[comment.id] === draft) continue;
    localStorage.setItem(keyStart + comment.id, JSON.stringify({ comment, draft }));
  }
}

/** Reads all comments when the page starts, with the oldest first. */
function loadFeedback(): Feedback {
  const stored = Object.keys(localStorage)
    .filter((key) => key.startsWith(keyStart))
    .map((key) => readStored(localStorage.getItem(key)!))
    .filter((entry) => entry !== undefined)
    .sort((first, second) => first.comment.created - second.comment.created);
  return stored.reduce<Feedback>(
    (loaded, { comment, draft }) =>
      changeFeedback(loaded, { type: "otherTab", id: comment.id, stored: { comment, draft } }),
    { comments: [], drafts: {} },
  );
}

/** Reads an entry. A damaged one gives nothing, so it can't break the page. */
export function parseStored(json: string): any {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

/**
 * Checks an entry and fills in what older versions didn't store.
 * One that can't be used is skipped and stays in the browser, so nothing is thrown away.
 */
function readStored(json: string): StoredComment | undefined {
  const { comment, draft } = parseStored(json);
  const texts = [comment?.id, comment?.branch, comment?.path, comment?.text, draft ?? ""];
  const lines = Array.isArray(comment?.lines) ? comment.lines : [undefined];
  if (![...texts, ...lines.map((line: any) => line?.text)].every((text) => typeof text === "string")) return undefined;
  const missing = { kind: "change", view: "diff", before: [], after: [] };
  return { comment: { ...missing, ...comment }, draft };
}

/** Tells React when a comment changes. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

window.addEventListener("storage", ({ key, newValue }) => {
  if (!key?.startsWith(keyStart)) return;
  const stored = newValue === null ? null : readStored(newValue);
  if (stored === undefined) return;
  dispatch({ type: "otherTab", id: key.slice(keyStart.length), stored });
});
