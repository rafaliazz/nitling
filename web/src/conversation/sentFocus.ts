/** Keeps your place for the keyboard when you send a comment, because its buttons go away. */

let followed: string | undefined;

/** Remembers the comment that you send with the keyboard. With the mouse, nothing needs the focus afterwards. */
export function followFocus(id: string, button: HTMLElement) {
  followed = button.matches(":focus-visible") ? id : undefined;
}

/** Puts the focus on what became of that comment, but not if you went somewhere else in the meantime. */
export function takeFocus(id: string, element: HTMLElement | null) {
  if (followed !== id) return;
  followed = undefined;
  if (document.activeElement === document.body) element?.focus({ preventScroll: true });
}
