/** The edge between two panes, to make them larger or smaller. */

import { useEffect, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

type Props = {
  name: "side-width" | "branches-height" | "tree-width";
  label: string;
  least: number;
  leaves: number;
};

const step = 16;

/**
 * Works with the mouse and with the arrow keys.
 * A double click or Enter goes back to the automatic size.
 */
export function PaneEdge({ name, label, least, leaves }: Props) {
  const edge = useRef<HTMLDivElement>(null);
  const wanted = useRef<number>(undefined);
  const drag = useRef<{ from: number; size: number; moved: boolean }>(undefined);
  const isHeight = name === "branches-height";
  const pointerAt = (event: PointerEvent) => (isHeight ? event.clientY : event.clientX);
  const sizeOf = (element: Element) => element.getBoundingClientRect()[isHeight ? "height" : "width"];
  const pane = () => edge.current!.previousElementSibling!;
  const most = () => Math.max(least, sizeOf(edge.current!.parentElement!) - leaves);
  const withinLimits = (size: number) => Math.round(Math.max(least, Math.min(most(), size)));

  /** Gives the pane its size. It stays within the limits when the window gets smaller. */
  function show() {
    const { style } = edge.current!.parentElement!;
    if (wanted.current === undefined) style.removeProperty(`--${name}`);
    else style.setProperty(`--${name}`, `${withinLimits(wanted.current)}px`);
    const share = (sizeOf(pane()) - least) / Math.max(1, most() - least);
    edge.current!.ariaValueNow = String(Math.round(Math.max(0, Math.min(1, share)) * 100));
  }

  /** Takes a new size, or goes back to the automatic one. */
  function choose(size: number | undefined) {
    wanted.current = size === undefined ? undefined : withinLimits(size);
    show();
  }

  /** Remembers the size in the browser. */
  function keep() {
    try {
      if (wanted.current === undefined) localStorage.removeItem(`nitling ${name}`);
      else localStorage.setItem(`nitling ${name}`, String(wanted.current));
    } catch {
      return;
    }
  }

  useLayoutEffect(() => {
    wanted.current = readKept(name);
    show();
  }, []);

  useEffect(() => {
    const watcher = new ResizeObserver(show);
    watcher.observe(edge.current!.parentElement!);
    watcher.observe(pane());
    return () => watcher.disconnect();
  }, []);

  /** Starts to drag. The edge keeps the pointer, also when it moves off the edge. */
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    drag.current = { from: pointerAt(event), size: sizeOf(pane()), moved: false };
    edge.current!.setPointerCapture(event.pointerId);
  }

  /** Changes the size while you drag. A click that doesn't move changes nothing. */
  function onPointerMove(event: PointerEvent) {
    const current = drag.current;
    if (!current) return;
    if (!current.moved && pointerAt(event) === current.from) return;
    current.moved = true;
    document.documentElement.toggleAttribute("data-widening", !isHeight);
    choose(current.size + pointerAt(event) - current.from);
  }

  /** Ends the drag, however it ended. */
  function onLostPointerCapture() {
    if (drag.current?.moved) keep();
    drag.current = undefined;
    document.documentElement.removeAttribute("data-widening");
  }

  /** Goes back to the automatic size. */
  function reset() {
    choose(undefined);
    keep();
  }

  /** Changes the size with the arrow keys, Home and End. */
  function onKeyDown(event: KeyboardEvent) {
    const [less, more] = isHeight ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    const size = { [less]: sizeOf(pane()) - step, [more]: sizeOf(pane()) + step, Home: least, End: most() }[event.key];
    if (size === undefined && event.key !== "Enter") return;
    event.preventDefault();
    choose(size);
    keep();
  }

  return (
    <div
      ref={edge}
      className={`pane-edge ${name}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={isHeight ? "horizontal" : "vertical"}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={onLostPointerCapture}
      onMouseDown={(event) => event.preventDefault()}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
    />
  );
}

/** The size from before, if there is one. */
function readKept(name: string): number | undefined {
  try {
    return Number(localStorage.getItem(`nitling ${name}`)) || undefined;
  } catch {
    return undefined;
  }
}
