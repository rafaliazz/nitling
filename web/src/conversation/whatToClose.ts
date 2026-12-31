/** What "Close all threads" closes. */

import type { Thread } from "../shared/api.ts";

/**
 * Every open thread of the branch, also the ones you don't see now.
 * One that you are writing in stays open. Waiting are the ones where the agent didn't answer yet.
 */
export function whatToClose(threads: Thread[], writingIn: string[]) {
  const open = threads.filter(({ doneBy }) => doneBy !== "reviewer");
  const closing = open.filter(({ id }) => !writingIn.includes(id));
  return {
    ids: closing.map(({ id }) => id),
    waiting: closing.filter(({ state }) => state === "sent" || state === "received").length,
    kept: open.length - closing.length,
  };
}
