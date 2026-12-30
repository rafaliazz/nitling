/** Dragging on the timeline with the mouse. */

import { useRef, useState } from "react";
import type { PointerEvent } from "react";
import { beforeRebase, between, moveBoth, moveEnd, moveStart, stretch } from "./timeline.ts";
import type { Gaps } from "./timeline.ts";

type Grip = "start" | "end" | "both" | "new" | "one";
type Drag = { grip: Grip; at: number; x: number; gaps: Gaps; moved: boolean };

type Props = {
  gaps: Gaps;
  first: number;
  count: number;
  isSingle: boolean;
  choose: (gaps: Gaps) => void;
  showCommit: (number: number) => void;
  hideHint: () => void;
};

const smallestDrag = 4;
const dotReach = 6;

/**
 * You can drag a handle, the chosen part, or a new part.
 * Nothing is loaded until you let go.
 */
export function useTimelineDrag({ gaps, first, count, isSingle, choose, showCommit, hideHint }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(undefined);
  const [dragged, setDragged] = useState<Gaps>();
  const slots = count - first;
  const isEverything = gaps.from === 0 && gaps.to === count;

  const gapUnder = ({ clientX }: PointerEvent) => {
    const { left, width } = track.current!.getBoundingClientRect();
    return ((clientX - left) / width) * slots + first;
  };
  const commitUnder = (at: number) => Math.max(1, Math.min(count, Math.ceil(at)));

  /** What would be chosen if you let go here. */
  function gapsAfter({ grip, at, gaps }: Drag, now: number): Gaps {
    if (grip === "start") return moveStart(gaps, Math.round(now), first);
    if (grip === "end") return moveEnd(gaps, Math.round(now), count);
    if (grip === "both") return moveBoth(gaps, Math.round(now - at), count);
    return between(commitUnder(grip === "one" ? now : at), commitUnder(now), count);
  }

  /** A click on a handle, but not on a dot, chooses nothing. */
  function isBesideDot({ grip, at }: Drag): boolean {
    if (grip !== "start" && grip !== "end") return false;
    const slotWidth = track.current!.offsetWidth / slots;
    const fromDot = Math.abs(at - commitUnder(at) + 0.5) * slotWidth;
    return fromDot > Math.min(dotReach, slotWidth / 2);
  }

  /** Finds out what you took hold of. */
  function onPointerDown(event: PointerEvent) {
    const target = event.target as HTMLElement;
    if (event.button !== 0 || target.closest("button")) return;
    const at = gapUnder(event);
    const isInside = at > gaps.from && at < gaps.to && gaps.from !== beforeRebase && !isEverything;
    const grip = isSingle ? "one" : ((target.dataset.grip as Grip | undefined) ?? (isInside ? "both" : "new"));
    drag.current = { grip, at, x: event.clientX, gaps, moved: false };
    track.current!.setPointerCapture(event.pointerId);
  }

  /** Shows what you would choose, and the commit under the mouse. */
  function onPointerMove(event: PointerEvent) {
    const at = gapUnder(event);
    const current = drag.current;
    if (current) {
      current.moved ||= Math.abs(event.clientX - current.x) >= smallestDrag;
      if (current.moved) setDragged(gapsAfter(current, at));
    }
    if (current || !(event.target as HTMLElement).closest("button")) showCommit(commitUnder(at));
  }

  /** Chooses the part. A click chooses one commit, and Shift+click makes the part longer. */
  function onPointerUp(event: PointerEvent) {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    setDragged(undefined);
    if (current.moved) return choose(gapsAfter(current, gapUnder(event)));
    if (isBesideDot(current)) return;
    const commit = commitUnder(current.at);
    choose(event.shiftKey && !isSingle ? stretch(current.gaps, commit) : between(commit, commit, count));
  }

  /** Forgets the drag when the browser stops it. */
  function onPointerCancel() {
    drag.current = undefined;
    setDragged(undefined);
    hideHint();
  }

  /** Hides the text about the commit, but not while you drag. */
  function onPointerLeave() {
    if (!drag.current) hideHint();
  }

  return {
    track,
    dragged,
    onTrack: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave },
  };
}
