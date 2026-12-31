/** The keys of the page, and when they should do nothing. */

import { useEffect, useEffectEvent } from "react";
import { goKeyName } from "./goKey.ts";

export const keyList: [keys: string[], action: string][] = [
  [["n", "p"], "Next and previous change, past what only moved"],
  [["]", "["], "Next and previous file"],
  [["a"], "Next thing that waits for you"],
  [["c"], "Comment on this change"],
  [["t"], "Changes or Code"],
  [["v"], "Inline or side by side"],
  [["s"], "Since your last review or everything"],
  [[",", "."], "Earlier and later commit, when you see one commit"],
  [[`${goKeyName}+click`], "Go to where a name is made, or see where it is used"],
  [["d", "F12"], "The same for the name you selected"],
  [["g", "Ctrl+K"], "Go to a branch or file"],
  [["Ctrl+Enter"], "Add the comment or send the reply"],
  [["Ctrl+Shift+Enter"], "Send all your comments"],
  [["?"], "Show these keys"],
];

const pauseAfterTyping = 1000;
let lastTyped: { box: Element; at: number } | undefined;
document.addEventListener("pointerdown", () => (lastTyped = undefined));

export type KeyActions = Record<string, () => void>;

/** Runs an action for a key. Every part of the page can add its own. */
export function useKeys(actions: KeyActions) {
  /** Runs the action, and keeps the browser from using the key too. */
  const press = useEffectEvent((event: KeyboardEvent) => {
    const action = actions[pressedKey(event)];
    if (!action) return;
    event.preventDefault();
    action();
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => press(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}

/** The name of the key for our list, or nothing when the key isn't meant for us. */
function pressedKey(event: KeyboardEvent): string {
  if (belongsToTyping(event) || event.isComposing || document.querySelector("dialog[open]")) return "";
  const { ctrlKey, shiftKey, altKey, metaKey } = event;
  const key = event.key.toLowerCase();
  if (key === "enter") return ctrlKey && shiftKey && !altKey && !event.repeat ? "send" : "";
  if (isTyping(event)) return "";
  if (key === "k" && ctrlKey && !shiftKey && !altKey && !metaKey) return "g";
  const typesSpecialSign = event.getModifierState("AltGraph");
  return (ctrlKey || altKey || metaKey) && !typesSpecialSign ? "" : key;
}

/**
 * When a text box disappears while you type, the rest of the word isn't a shortcut.
 * Those keys do nothing until you pause for a second.
 */
function belongsToTyping({ target, timeStamp, ctrlKey, metaKey }: KeyboardEvent): boolean {
  if (target instanceof HTMLTextAreaElement) {
    lastTyped = ctrlKey || metaKey ? undefined : { box: target, at: timeStamp };
    return false;
  }
  if (target !== document.body) lastTyped = undefined;
  if (!lastTyped || lastTyped.box.checkVisibility()) return false;
  if (timeStamp - lastTyped.at > pauseAfterTyping) return false;
  lastTyped.at = timeStamp;
  return true;
}

/** Says if the key goes into a text box, also one inside a diff. */
function isTyping(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0];
  return target instanceof Element && target.matches("input, textarea, select, [contenteditable]");
}
