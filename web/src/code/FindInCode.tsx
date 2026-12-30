/** The button that shows up when you select a piece of code. */

import { useEffect, useState } from "react";

type Selected = { text: string; left: number; top: number };

/** Searches the selected text in Code. Only for one line. */
export function FindInCode({ find }: { find: (text: string) => void }) {
  const [selected, setSelected] = useState<Selected>();

  useEffect(() => {
    let startedIn: ShadowRoot | undefined;

    /** Remembers in which file the mouse went down. */
    function press(event: PointerEvent) {
      const path = event.composedPath();
      if (path.some((part) => part instanceof Element && part.matches(".find-in-code"))) return;
      setSelected(undefined);
      const line = path.find((part) => part instanceof Element && part.matches("[data-line]"));
      const root = line && (line as Element).getRootNode();
      startedIn = root instanceof ShadowRoot ? root : undefined;
    }

    /** Looks a moment later, because the browser changes the selection after this event. */
    function release({ clientX, clientY }: PointerEvent) {
      const root = startedIn;
      startedIn = undefined;
      if (!root) return;
      setTimeout(() => {
        const text = selectedText(root).trim();
        if (!text || text.includes("\n") || text.length > 200) return;
        setSelected({ text, left: Math.min(clientX, innerWidth - 130), top: Math.min(clientY + 14, innerHeight - 40) });
      });
    }

    const close = () => setSelected(undefined);
    const closeOnEscape = ({ key }: KeyboardEvent) => key === "Escape" && close();
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("scroll", close, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("scroll", close, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  if (!selected) return null;
  const { text, left, top } = selected;
  return (
    <button
      className="find-in-code"
      style={{ left, top }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        setSelected(undefined);
        find(text);
      }}
    >
      Find in code
    </button>
  );
}

/** Chrome and Edge keep a selection inside a diff to themselves, so it is asked there. */
function selectedText(root: ShadowRoot): string {
  const inChromium = root as ShadowRoot & { getSelection?: () => Selection | null };
  return String(inChromium.getSelection?.() ?? document.getSelection() ?? "");
}
