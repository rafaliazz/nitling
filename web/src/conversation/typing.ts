/**
 * Keeps the text box you type in, also when the page draws it again.
 * The browser drops the focus with the old box, and then your letters would work as shortcuts.
 */

import { useCallback } from "react";

type Cursor = Pick<HTMLTextAreaElement, "selectionStart" | "selectionEnd" | "selectionDirection" | "scrollTop">;
type Wanted = { id: string; from: Element | null; cursor?: Cursor };

let wanted: Wanted | undefined;
let composingIn: EventTarget | null = null;
let justLeft: EventTarget | null = null;

document.addEventListener("compositionstart", ({ target }) => (composingIn = target));
document.addEventListener("compositionend", () => (composingIn = null));
document.addEventListener("focusout", ({ target }) => {
  justLeft = target;
  queueMicrotask(() => (justLeft = null));
});

/** Remembers where the cursor was when the box goes away, and gives it to the new one. */
export function useTypingBox(id: string) {
  const ref = useCallback(
    (box: HTMLTextAreaElement) => {
      queueMicrotask(continueTyping);
      return () => {
        if (document.activeElement !== box && justLeft !== box) return;
        const { selectionStart, selectionEnd, selectionDirection, scrollTop } = box;
        wanted = { id, from: box, cursor: { selectionStart, selectionEnd, selectionDirection, scrollTop } };
      };
    },
    [id],
  );
  return { ref, "data-typing": id };
}

/** Puts the cursor in this box as soon as it is there. */
export function startTyping(id: string) {
  wanted = { id, from: document.activeElement };
}

/** Says if the cursor is in this box. */
export function isTypingIn(id: string): boolean {
  return document.activeElement?.getAttribute("data-typing") === id;
}

/** Waits until a character of several keys is finished, as in Chinese or Japanese. */
export async function endOfComposing() {
  while (composingIn && composingIn === document.activeElement) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Gives the focus to the new box, but not if you went somewhere else in the meantime. */
function continueTyping() {
  if (!wanted) return;
  const { id, from, cursor } = wanted;
  const focused = document.activeElement;
  if (focused !== document.body && focused !== from) {
    wanted = undefined;
    return;
  }
  const boxes = document.querySelectorAll<HTMLTextAreaElement>(`[data-typing="${CSS.escape(id)}"]`);
  for (const box of boxes) {
    box.closest("details")?.setAttribute("open", "");
    box.focus({ preventScroll: true });
    if (document.activeElement !== box) continue;
    wanted = undefined;
    if (cursor) {
      box.setSelectionRange(cursor.selectionStart, cursor.selectionEnd, cursor.selectionDirection);
      box.scrollTop = cursor.scrollTop;
    } else {
      box.setSelectionRange(box.value.length, box.value.length);
      box.parentElement?.scrollIntoView({ block: "nearest" });
    }
    return;
  }
}
