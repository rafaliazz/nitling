/** The line about work of the agent that isn't committed yet, because you don't see it in the diff. */

import { useRef, useState } from "react";
import { inPlace } from "../navigation/keepPlace.ts";
import { countUncommitted } from "../shared/api.ts";
import type { Branch } from "../shared/api.ts";
import { useRepeated } from "../shared/useRepeated.ts";

const shortestPause = 15_000;
const pausePerLook = 20;

/**
 * Looks when you open the branch, after a commit, and now and then while you see the page.
 * In a large repo git needs long for this, so then the pause is longer too.
 */
export function Uncommitted({ branch: { id, commit } }: { branch: Branch }) {
  const [count, setCount] = useState(0);
  const last = useRef({ commit, pauseUntil: 0 });

  useRepeated(async () => {
    const start = performance.now();
    if (document.hidden || (last.current.commit === commit && start < last.current.pauseUntil)) return;
    const counted = (await countUncommitted(id).catch(() => null)) ?? 0;
    const end = performance.now();
    last.current = { commit, pauseUntil: end + Math.max(shortestPause, pausePerLook * (end - start)) };
    if (counted !== count) inPlace(() => setCount(counted));
  });

  if (count === 0) return null;
  return (
    <p className="since-notice muted" role="status">
      {count === 1 ? "1 file isn't" : `${count} files aren't`} committed yet, so you don't see{" "}
      {count === 1 ? "that change" : "those changes"} here.
    </p>
  );
}
