/** The warning about characters that you can't see. */

import type { ChangedFile } from "../shared/api.ts";

/** Writes them out, because they can make code look different from what it does. */
export function HiddenCharacters({ file: { escapedPath, hidden } }: { file: ChangedFile }) {
  if (!escapedPath && !hidden) return null;
  const more = hidden ? hidden.count - hidden.lines.length : 0;
  return (
    <div className="hidden-characters" role="note">
      <strong>Hidden characters</strong>
      <p>You can't see these, or they change the order of the text. Here they are written out.</p>
      <ul>
        {escapedPath && <li>File name <code>{escapedPath}</code></li>}
        {hidden?.lines.map(({ line, text }) => (
          <li key={line}>Line {line} <code>{text}</code></li>
        ))}
        {more > 0 && <li>And {more} more {more === 1 ? "line" : "lines"}</li>}
      </ul>
    </div>
  );
}
