/** A yes or no that you choose on the page. The browser remembers it. */

import { useSyncExternalStore } from "react";

/** Every part of the page that uses it sees the same choice. Without storage it holds until you reload. */
export function keptChoice(key: string) {
  const listeners = new Set<() => void>();
  let chosen = readKept(key);

  /** Tells React when the choice changes. */
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    use: () => useSyncExternalStore(subscribe, () => chosen),
    choose(next: boolean) {
      chosen = next;
      keep(key, next);
      listeners.forEach((listener) => listener());
    },
  };
}

/** The choice from before. Nothing stored is a no. */
function readKept(key: string): boolean {
  try {
    return localStorage.getItem(key) === "yes";
  } catch {
    return false;
  }
}

/** Writes the choice down. */
function keep(key: string, chosen: boolean) {
  try {
    if (chosen) localStorage.setItem(key, "yes");
    else localStorage.removeItem(key);
  } catch {
    return;
  }
}
