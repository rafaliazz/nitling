/** Dragging on the timeline with the mouse or a finger. */

import { useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { Commits } from "../shared/api.ts";
import { beforeRebase, dragTo, pointAt, stretch } from "./timeline.ts";
import type { Ends, Grip } from "./timeline.ts";

type Drag = { grip: Grip; at: number; x: number; ends: Ends; line: Commits; moved: boolean };

type Props = {
  line: Commits;
  ends: Ends;
  least: number;
  isSingle: boolean;
  choose: (ends: Ends) => void;
  showCommit: (number: number) => void;
  hideHint: () => void;
};

const smallestDrag = 4;

/**
 * You can drag an end, the chosen part, or a new part.
 * Nothing is loaded until you let go. A drag stops when the commits change, because the dots move then.
 */
export function useTimelineDrag({ line, ends, least, isSingle, choose, showCommit, hideHint }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(undefined);
  const [dragged, setDragged] = useState<{ ends: Ends; line: Commits }>();
  const count = line.commits.length;
  const lowest = isSingle ? 1 : least;
  const isEverything = ends.first === 1 && ends.last === count;

  /** Where the mouse is, counted in commits. A whole number is the middle of a dot. */
  const placeUnder = ({ clientX }: PointerEvent) => {
    const { left, width } = track.current!.getBoundingClientRect();
    return ((clientX - left) / width) * (count - least + 1) + least - 0.5;
  };
  const gripUnder = ({ target }: PointerEvent) => (target as HTMLElement).dataset.grip as Grip | undefined;
  const after = ({ grip, ends, at }: Drag, now: number) => dragTo(grip, ends, at, now, lowest, count);

  /** Finds out what you took hold of. */
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const at = placeUnder(event);
    const isInside = at > ends.first && at < ends.last && ends.first !== beforeRebase && !isEverything;
    const grip = isSingle ? "one" : (gripUnder(event) ?? (isInside ? "both" : "new"));
    drag.current = { grip, at, x: event.clientX, ends, line, moved: false };
    track.current!.setPointerCapture(event.pointerId);
  }

  /** Shows what you would choose, and a commit that is in it. Without a drag, the commit under the mouse. */
  function onPointerMove(event: PointerEvent) {
    const at = placeUnder(event);
    const current = drag.current;
    if (current && current.line !== line) return onPointerCancel();
    if (current) {
      const isOnOtherDot = (current.grip === "start" || current.grip === "end") && Math.round(at - current.at) !== 0;
      current.moved ||= isOnOtherDot || Math.abs(event.clientX - current.x) >= smallestDrag;
      if (!current.moved) return;
      const { ends, held } = after(current, at);
      setDragged({ ends, line });
      showCommit(held);
    } else if (!(event.target as HTMLElement).closest("button")) {
      showCommit(pointAt(gripUnder(event), ends, at, lowest, count));
    }
  }

  /** Chooses the part. A click chooses one commit, and Shift+click makes the part longer. */
  function onPointerUp(event: PointerEvent) {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    setDragged(undefined);
    if (current.line !== line) return;
    if (current.moved) {
      const { ends, held } = after(current, placeUnder(event));
      choose(ends);
      if (current.grip === "start" || current.grip === "end") focusEnd(ends, held, current.grip);
      return;
    }
    const number = pointAt(current.grip, current.ends, current.at, lowest, count);
    if (event.shiftKey && !isSingle) choose(stretch(current.ends, number));
    else choose({ first: number, last: number === beforeRebase ? count : number });
    showCommit(number);
  }

  /** Gives the keyboard the end that you let go, also when it went past the other one. */
  function focusEnd({ first, last }: Ends, held: number, grip: Grip) {
    const now = first === last ? grip : held === first ? "start" : "end";
    track.current!.querySelector<HTMLElement>(`[data-grip=${now}]`)?.focus({ preventScroll: true });
    showCommit(held);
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
    dragged: dragged?.line === line ? dragged.ends : undefined,
    onTrack: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave },
  };
}
