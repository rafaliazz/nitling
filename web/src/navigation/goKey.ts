/** The key you hold to go to a definition: Cmd on a Mac, Ctrl on the rest. */

const isMac = navigator.platform.startsWith("Mac");

export const goKey = isMac ? "Meta" : "Control";
export const goKeyName = isMac ? "Cmd" : "Ctrl";

/** Says if you hold that key. Ctrl+click on a Mac is a right click, so it doesn't count. */
export function holdsGoKey({ ctrlKey, metaKey }: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return isMac ? metaKey && !ctrlKey : ctrlKey;
}
