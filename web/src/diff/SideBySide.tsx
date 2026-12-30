/** Chooses between the inline diff and the old and new code side by side. */

import { useEffect, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";
import { inPlace } from "../navigation/keepPlace.ts";
import { keptChoice } from "../shared/keptChoice.ts";
import { Switch } from "../shared/Switch.tsx";

const leastRoom = 900;

export const sideBySide = keptChoice("nitling side by side");
export const chooseSideBySide = (chosen: boolean) => inPlace(() => sideBySide.choose(chosen));
export const inlineOrSideBySide: [boolean, string][] = [[false, "Inline"], [true, "Side by side"]];

/** What you chose, and if there is room for it. */
export function useSideBySide(measured: RefObject<HTMLElement | null>) {
  const chosen = sideBySide.use();
  const [hasRoom, setHasRoom] = useState(true);
  const measure = () => measured.current!.getBoundingClientRect().width >= leastRoom;

  useLayoutEffect(() => setHasRoom(measure()), []);

  useEffect(() => {
    let had = measure();
    const watcher = new ResizeObserver(() => {
      if (measure() === had) return;
      had = !had;
      inPlace(() => setHasRoom(had));
    });
    watcher.observe(measured.current!);
    return () => watcher.disconnect();
  }, []);

  return { chosen, hasRoom };
}

/**
 * What this file should show now. Drawing all files again can take many seconds.
 * So the ones you see change at once, and the others when you come near them.
 */
export function useWhenNear(latest: boolean, card: RefObject<HTMLElement | null>): boolean {
  const [shown, setShown] = useState(latest);
  useLayoutEffect(() => {
    if (shown === latest) return;
    if (isOnScreen(card.current!)) return setShown(latest);
    return whenNear(card.current!, () => setShown(latest));
  }, [shown, latest]);
  return shown;
}

/** Changes a file when you come near it. Gives a function that stops waiting for that. */
export function whenNear(card: HTMLElement, change: () => void): () => void {
  const watcher = new IntersectionObserver(
    (entries) => {
      if (!entries.at(-1)!.isIntersecting) return;
      if (isOnScreen(card)) inPlace(change);
      else change();
    },
    { rootMargin: "1500px 0px" },
  );
  watcher.observe(card);
  return () => watcher.disconnect();
}

/** Says if you can see a part of the file. */
export function isOnScreen(card: HTMLElement): boolean {
  const { top, bottom } = card.getBoundingClientRect();
  return top < innerHeight && bottom > 0;
}

type Props = ReturnType<typeof useSideBySide>;

/** The two buttons. When it is too narrow, they say so. */
export function InlineOrSideBySide({ chosen, hasRoom }: Props) {
  return (
    <>
      {chosen && !hasRoom && <span className="too-narrow muted" role="status">Too narrow for side by side</span>}
      <Switch label="Show the diff" options={inlineOrSideBySide} chosen={chosen} choose={chooseSideBySide} />
    </>
  );
}
