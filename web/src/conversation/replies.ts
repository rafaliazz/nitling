/** Replies that you are writing. The browser keeps them until they are sent. */

import { useSyncExternalStore } from "react";
import { parseStored, storeSafely } from "./storedFeedback.ts";

export type Reply = { id: string; text: string };

const keyStart = "nitling reply ";
const listeners = new Set<() => void>();
const replies = new Map<string, Reply>(
  Object.keys(localStorage)
    .filter((key) => key.startsWith(keyStart))
    .map((key): [string, Reply] => [
      key.slice(keyStart.length),
      parseStored(localStorage.getItem(key)!),
    ])
    .filter(([, reply]) => isReply(reply)),
);

/** Says if this is a reply that we stored. Another one is skipped and not deleted. */
function isReply({ id, text }: Reply): boolean {
  return typeof id === "string" && typeof text === "string";
}

/** The reply you are writing in a thread. */
export function useReply(thread: string): Reply | undefined {
  return useSyncExternalStore(subscribe, () => replies.get(thread));
}

/** The threads with a reply that isn't sent yet. React compares them as one text. */
export function useWritingIn(): string[] {
  return useSyncExternalStore(subscribe, () => [...replies.keys()].join(" ")).split(" ");
}

/**
 * Changes the reply. Every change gets a new id,
 * so the page knows for sure when exactly this text has arrived.
 */
export function writeReply(thread: string, text: string) {
  const reply = { id: crypto.randomUUID(), text };
  if (text) replies.set(thread, reply);
  else replies.delete(thread);
  storeSafely(() => {
    if (text) localStorage.setItem(keyStart + thread, JSON.stringify(reply));
    else localStorage.removeItem(keyStart + thread);
  });
  listeners.forEach((listener) => listener());
}

/** Tells React when a reply changes, also in another tab. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

window.addEventListener("storage", ({ key, newValue }) => {
  if (!key?.startsWith(keyStart)) return;
  const thread = key.slice(keyStart.length);
  if (newValue === null) {
    replies.delete(thread);
  } else {
    const reply = parseStored(newValue);
    if (!isReply(reply)) return;
    replies.set(thread, reply);
  }
  listeners.forEach((listener) => listener());
});
