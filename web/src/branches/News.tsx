/**
 * Tells you about new branches, new commits and new answers.
 * The page never goes there by itself, because you may be typing.
 */

import { useEffect, useRef, useState } from "react";
import type { Branch } from "../shared/api.ts";

type Seen = Record<string, { commit: string; answers: number }>;

const storageKey = "nitling seen";

/** Compares the list with what you saw before. */
export function useNews(branches: Branch[] | undefined, chosenId: string) {
  const [seen, setSeen] = useState(loadSeen);
  const [arrivedIds, setArrivedIds] = useState<string[]>([]);
  const knownIds = useRef<string[]>(null);

  useEffect(() => {
    if (!branches) return;
    const known = knownIds.current;
    const ids = branches.map(({ id }) => id);
    knownIds.current = ids;
    const added = known ? ids.filter((id) => !known.includes(id)) : [];
    setArrivedIds((arrived) => [
      ...arrived.filter((id) => id !== chosenId && ids.includes(id)),
      ...added.filter((id) => id !== chosenId),
    ]);
  }, [branches, chosenId]);

  /** Remembers the commit and the number of answers that you saw. */
  function markSeen({ id, waitingForYou }: Branch, commit: string) {
    const last = lastSeen(seen, id);
    if (last?.commit === commit && last.answers === waitingForYou) return;
    const changed = { ...seen, [id]: { commit, answers: waitingForYou } };
    setSeen(changed);
    try {
      localStorage.setItem(storageKey, JSON.stringify(changed));
    } catch {
      return;
    }
  }

  return {
    arrived: (branches ?? []).filter(({ id }) => arrivedIds.includes(id)),
    dismiss: (id: string) => setArrivedIds((arrived) => arrived.filter((other) => other !== id)),
    newCount: (branches ?? []).filter((branch) => hasNews(branch, seen)).length,
    markSeen,
  };
}

/** Says if a branch has a commit or an answer that you didn't see. */
function hasNews({ id, commit, waitingForYou }: Branch, seen: Seen): boolean {
  const last = lastSeen(seen, id);
  return commit !== null && (last?.commit !== commit || waitingForYou > last.answers);
}

/** What you saw last of a branch. */
function lastSeen(seen: Seen, id: string) {
  return Object.hasOwn(seen, id) ? seen[id] : undefined;
}

/** What the browser remembers from before. */
function loadSeen(): Seen {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? "{}");
  } catch {
    return {};
  }
}

type ArrivalsProps = { branches: Branch[]; dismiss: (id: string) => void };

/** Messages about branches that just arrived. */
export function Arrivals({ branches, dismiss }: ArrivalsProps) {
  return (
    <div className="arrivals" role="status">
      {branches.map(({ id, title }) => (
        <div className="arrival" key={id}>
          <a href={`#${id}`}>Ready for review: {title}</a>
          <button onClick={() => dismiss(id)} aria-label={`Close the message about ${title}`}>
            Later
          </button>
        </div>
      ))}
    </div>
  );
}
