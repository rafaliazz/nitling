/** Hidden characters in a Markdown page. */

const hidden =
  /[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180e\u200b\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}]/gu;

/** Writes them as codes, so that you see them. */
export function writeOutHidden(text: string): string {
  return text.replace(hidden, (letter) => `\\u{${letter.codePointAt(0)!.toString(16)}}`);
}
