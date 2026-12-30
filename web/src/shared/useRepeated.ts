/** Does something again and again, to keep the page up to date. */

import { useEffect, useEffectEvent } from "react";

const updateEvery = 4000;

/** Runs every 4 seconds, and right away when you come back to the tab. */
export function useRepeated(update: () => Promise<void>) {
  const updateNow = useEffectEvent(update);

  useEffect(() => {
    let updating = false;
    /** Never runs twice at the same time, also when the server is slow. */
    async function run() {
      if (updating) return;
      updating = true;
      await updateNow();
      updating = false;
    }

    run();
    const timer = setInterval(run, updateEvery);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);
}
