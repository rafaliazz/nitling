/** A Markdown file in Code, shown as a page. */

import { useMemo } from "react";
import type { RefObject } from "react";
import type { ChangedFile } from "../shared/api.ts";
import { newComment } from "../conversation/feedback.ts";
import { usePlacedQuotes } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import { HiddenCharacters } from "../diff/HiddenCharacters.tsx";
import { allLines, linesOfFile, markedLines, quoteInFile } from "../diff/lines.ts";
import { parseFile } from "../diff/parsedFiles.ts";
import { LoadedPage } from "../markdown/PageOrSource.tsx";
import { findPart, lineAt } from "../markdown/readingPlace.ts";
import type { Theme } from "../app/theme.ts";
import type { Visit } from "../navigation/place.ts";
import { anchorIn } from "./CodeView.tsx";
import type { Spot } from "./CodeView.tsx";

type Props = {
  text: string;
  commit: string;
  place: Visit;
  spot: RefObject<Spot | undefined>;
  change: ChangedFile | undefined;
  discussion: Discussion;
  theme: Theme;
  whenNoPage: () => void;
};

/** Marks what the diff changed, and puts comments on the lines of the file itself. */
export function CodePage({ text, commit, place, spot, change, discussion, theme, whenNoPage }: Props) {
  const { id: branch, path } = place;
  const lines = useMemo(() => linesOfFile(text), [text]);
  const placed = usePlacedQuotes(discussion, lines, "code", () => {}, undefined, commit);
  const marked = useMemo(() => {
    const diff = change && parseFile(change);
    return diff ? markedLines(allLines(diff)) : undefined;
  }, [change]);

  /**
   * Goes to the lines you looked at before, and remembers them again when the page goes away.
   * The source uses the same place, so you can switch without losing it.
   */
  function comeBack(page: HTMLElement) {
    const box = page.parentElement!;
    const top = box.getBoundingClientRect().top;
    const last = spot.current?.place === place ? anchorIn(lines, commit, spot.current) : undefined;
    const part = last?.type === "line" && last.lineNumber > 1 ? findPart(page, last.lineNumber) : undefined;
    if (part) box.scrollTop += part.getBoundingClientRect().top - top;
    return () => {
      const start = lineAt(page, top) ?? 1;
      const lineNumber = box.scrollTop > 0 ? start : 1;
      const anchor = { type: "line" as const, id: path, lineNumber, side: undefined, viewportOffset: 0 };
      spot.current = { place, commit, anchor, line: quoteInFile(lines, { start: lineNumber, end: lineNumber }) };
    };
  }

  return (
    <div className="code-view">
      {change && <HiddenCharacters file={change} />}
      <LoadedPage
        text={text}
        branch={branch}
        commit={commit}
        path={path}
        theme={theme}
        marked={marked}
        placed={placed}
        comment={({ first, last }) => {
          const quote = quoteInFile(lines, { start: first, end: last });
          discussion.dispatch({ type: "open", comment: newComment(branch, commit, path, quote) });
        }}
        whenShown={comeBack}
        whenNoPage={whenNoPage}
      />
    </div>
  );
}
