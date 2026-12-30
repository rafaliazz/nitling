/** The list of places, when there is more than one or when we aren't sure. */

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { FilePath } from "../diff/FileCard.tsx";
import type { Place } from "./find.ts";

type Props = {
  title: string;
  places: Place[];
  cutOff: boolean;
  at: DOMRect;
  choose: (place: Place) => void;
  close: () => void;
};

const margin = 8;
const modifiers = /^(Control|Shift|Alt|AltGraph|Meta)$/;

/** Stands next to the name, and gives the focus back when it closes. */
export function PlaceList({ title, places, cutOff, at, choose, close }: Props) {
  const listId = useId();
  const box = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<Element>(null);
  const [active, setActive] = useState(0);

  useLayoutEffect(() => {
    const element = box.current!;
    const before = document.activeElement;
    cameFrom.current = before;
    element.show();
    list.current!.focus({ preventScroll: true });
    const { width, height } = element.getBoundingClientRect();
    const fitsBelow = at.bottom + height + margin < innerHeight;
    element.style.left = `${Math.max(margin, Math.min(at.left, document.documentElement.clientWidth - width - margin))}px`;
    element.style.top = `${Math.max(margin, fitsBelow ? at.bottom + 4 : at.top - height - 4)}px`;
    return () => {
      element.close();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    document.getElementById(`${listId}${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  /**
   * Moves through the list with the keys.
   * If you were typing, any other key closes the list, so that no letter is lost.
   */
  function pressKey(event: KeyboardEvent) {
    const next = {
      ArrowDown: Math.min(active + 1, places.length - 1),
      ArrowUp: Math.max(active - 1, 0),
      Home: 0,
      End: places.length - 1,
    }[event.key];
    if (next !== undefined) setActive(next);
    else if (event.key === "Enter") choose(places[active]);
    else if (event.key === "Escape" || event.key === "Tab") close();
    else if (cameFrom.current instanceof HTMLTextAreaElement && !modifiers.test(event.key)) {
      event.stopPropagation();
      return close();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <dialog ref={box} className="place-list" aria-label={title} onKeyDown={pressKey}>
      <p className="muted">{title}{cutOff && ". Not everything was searched"}</p>
      <div
        ref={list}
        tabIndex={0}
        role="listbox"
        aria-label={title}
        aria-activedescendant={`${listId}${active}`}
      >
        {places.map((place, index) => (
          <div
            key={`${place.path}:${place.line}:${place.column}`}
            id={`${listId}${index}`}
            role="option"
            aria-selected={index === active}
            onClick={() => choose(place)}
          >
            <span className="place-where">
              <span className="place-kind">{place.kind}</span>
              <span><FilePath path={place.path} />:{place.line}</span>
            </span>
            <code>{place.text}</code>
          </div>
        ))}
      </div>
    </dialog>
  );
}
