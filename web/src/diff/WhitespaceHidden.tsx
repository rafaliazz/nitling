/** The choice to hide whitespace changes, and the line that says it. */

import type { ChangedFile } from "../shared/api.ts";
import { inPlace } from "../navigation/keepPlace.ts";
import { keptChoice } from "../shared/keptChoice.ts";
import type { Files } from "./useFiles.ts";
import { hidesEverything, hidesWhitespace } from "./whitespace.ts";

export const whitespaceHidden = keptChoice("nitling hide whitespace");
export const chooseWhitespaceHidden = (hidden: boolean) => inPlace(() => whitespaceHidden.choose(hidden));

/** Says in how many files something is hidden, with a button to show it. A file you opened shows everything. */
export function WhitespaceHidden({ files, whyFolded }: Files) {
  const isHidden = (file: ChangedFile) => hidesWhitespace(file) && !(hidesEverything(file) && !whyFolded(file));
  const count = files.filter(isHidden).length;
  if (count === 0) return null;
  return (
    <p className="since-notice muted" role="status">
      Whitespace changes are hidden in {count === 1 ? "1 file" : `${count} files`}.{" "}
      <button className="link" onClick={() => chooseWhitespaceHidden(false)}>Show them</button>
    </p>
  );
}
