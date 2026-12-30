/** The lines a comment was about, when they aren't there any more. */

import type { ReactNode } from "react";
import type { Quote } from "../diff/lines.ts";

/** Says why, and shows the old lines when you ask. */
export function OldLines({ note, quote: { view, lines } }: { note: ReactNode; quote: Quote }) {
  return (
    <div className="old-lines">
      <p>{note}</p>
      {lines.length > 0 && (
        <details>
          <summary>Show the {lines.length === 1 ? "line" : "lines"} it was about</summary>
          <pre>
            {lines.map(({ old, new: added, text }, index) => {
              if (view === "code") return <div key={index}>{text}</div>;
              if (added === null) return <div key={index} className="removed">-{text}</div>;
              if (old === null) return <div key={index} className="added">+{text}</div>;
              return <div key={index}> {text}</div>;
            })}
          </pre>
        </details>
      )}
    </div>
  );
}
