/**
 * The place in the address: which branch, and in Code also which file and line.
 * So a reload, a link and the Back button all work.
 */

import { useMemo, useSyncExternalStore } from "react";

export type Place = { id: string; inCode: boolean; path: string; line: number };
export type Visit = Place & { jump: number; quote: string; commit: string };

let jumps = 0;
let quoteToFind = { address: "", id: "" };

/** Reads an address like `#branch/code/src/a.ts:12`. */
export function readPlace(hash: string): Place {
  const [, id, inCode, path, line] = /^#?([^/]*)(\/code)?(?:\/(.*?)(?::(\d+))?)?$/.exec(hash)!;
  return { id, inCode: Boolean(inCode), path: decode(path ?? ""), line: Number(line ?? 0) };
}

/** The address of a file or line in Code. */
export function codeAddress(id: string, path = "", line = 0): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `#${id}/code${path && `/${encoded}`}${line ? `:${line}` : ""}`;
}

/** Opens a place in Code. It counts the jumps, so a second jump to the same place works too. */
export function goToCode(id: string, path = "", line = 0, quote = "") {
  const address = codeAddress(id, path, line);
  jumps += 1;
  quoteToFind = { address, id: quote };
  goTo(address);
}

/** Goes to another commit in Code, and remembers both, so that Back returns to the first. */
export function goBetweenCommits(from: Place & { commit: string }, to: Place & { commit: string }) {
  if (from.inCode) history.replaceState({ commit: from.commit }, "", codeAddress(from.id, from.path, from.line));
  jumps += 1;
  location.hash = codeAddress(to.id, to.path, to.line);
  history.replaceState({ commit: to.commit }, "");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/**
 * Goes to an address. The browser tells the page later, or never when the address is the same,
 * so this tells it right away.
 */
export function goTo(address: string) {
  location.hash = address;
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Where you are now. It changes with the address. */
export function usePlace(): Visit {
  const address = useSyncExternalStore(
    (listener) => {
      window.addEventListener("hashchange", listener);
      return () => window.removeEventListener("hashchange", listener);
    },
    () => `${jumps} ${history.state?.commit ?? ""}${location.hash || "#"}`,
  );
  return useMemo(() => {
    const start = address.indexOf("#");
    const hash = address.slice(start);
    const quote = hash === quoteToFind.address ? quoteToFind.id : "";
    const [jump, commit] = address.slice(0, start).split(" ");
    return { ...readPlace(hash), jump: Number(jump), quote, commit };
  }, [address]);
}

/** Reads a path from an address. A broken one stays as it is. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
