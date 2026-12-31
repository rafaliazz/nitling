/** One file in Code, with its comments and marks on changed lines. */

import type { ScrollAnchor, SelectedLineRange } from "@pierre/diffs";
import { CodeView as LibraryCodeView } from "@pierre/diffs/react";
import type { CodeViewHandle } from "@pierre/diffs/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ChangedFile } from "../shared/api.ts";
import { newComment } from "../conversation/feedback.ts";
import { parseFile } from "../diff/parsedFiles.ts";
import { allLines, highlightStyle, linesOfFile, markedLines, plusStyle } from "../diff/lines.ts";
import { quoteInFile, withoutLastLineEnd } from "../diff/lines.ts";
import type { Quote, QuotedLine } from "../diff/lines.ts";
import type { Visit } from "../navigation/place.ts";
import { findPlacesInFile } from "../conversation/placement.ts";
import { usePlacedQuotes } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import type { Theme } from "../app/theme.ts";
import { codeThemes } from "../shared/codeThemes.ts";

const changedStyle = "{ box-shadow: inset 4px 0 light-dark(#18794e, #4cc38a); }";
const removedStyle = "{ box-shadow: inset 0 3px light-dark(#c62a2f, #ff7b80); }";
const newFileStyle = `[data-column-number] ${changedStyle}`;

export type Spot = { place: Visit; commit: string; anchor: ScrollAnchor; line: Quote | undefined };

type Props = {
  text: string;
  commit: string;
  isCurrent: boolean;
  place: Visit;
  spot: RefObject<Spot | undefined>;
  change: ChangedFile | undefined;
  discussion: Discussion;
  theme: Theme;
};

/** Keeps the lines you look at in place when you go to another commit. */
export function CodeView({ text, commit, isCurrent, place, spot, change, discussion, theme }: Props) {
  const view = useRef<CodeViewHandle<string, undefined>>(null);
  const version = useRef(0);
  const [selection, setSelection] = useState<SelectedLineRange | null>(null);
  const [highlighted, setHighlighted] = useState<QuotedLine[]>([]);
  const { id: branch, path } = place;
  const { dispatch } = discussion;
  const lines = useMemo(() => linesOfFile(text), [text]);
  const { quotes, places, show } = usePlacedQuotes(
    discussion,
    lines,
    "code",
    () => setHighlighted([]),
    undefined,
    commit,
  );
  const withoutPlace = quotes.filter(({ id }) => !places.get(id)!.below);

  const items = useMemo(() => {
    version.current += 1;
    const annotations = [...places].flatMap(([id, { below }]) =>
      below?.new ? [{ lineNumber: below.new, metadata: id }] : [],
    );
    const file = { name: path, contents: withoutLastLineEnd(text) };
    return [{ id: path, type: "file" as const, file, annotations, version: version.current }];
  }, [path, text, places]);
  const marks = useMemo(() => {
    if (change?.status === "A") return newFileStyle;
    const diff = change && parseFile(change);
    return diff ? markStyle(markedLines(allLines(diff))) : "";
  }, [change]);
  const options = useMemo(
    () => ({
      theme: codeThemes,
      themeType: theme,
      disableFileHeader: true,
      unsafeCSS: plusStyle + marks + highlightStyle(highlighted),
      enableLineSelection: true,
      enableGutterUtility: true,
      onGutterUtilityClick: () => {},
      lineHoverHighlight: "number" as const,
      // Otherwise the library sees no line under the mouse while you drag and scroll.
      pointerEventsOnScroll: true,
      onLineSelectionStart: setSelection,
      onLineSelectionChange: setSelection,
      onLineSelectionEnd: (range: SelectedLineRange | null) => {
        setSelection(null);
        if (!range) return;
        const quote = quoteInFile(lines, range);
        setHighlighted(quote.lines);
        goToEnd(range);
        const comment = newComment(branch, commit, path, quote);
        dispatch({ type: "open", comment });
      },
    }),
    [theme, marks, highlighted, branch, commit, path, lines, dispatch],
  );
  const selected = useMemo(() => selection && { id: path, range: selection }, [path, selection]);

  useLayoutEffect(() => {
    const isBack = spot.current?.place === place;
    if (!isBack && !isCurrent) return;
    const cameBackTo = isBack ? anchorIn(lines, commit, spot.current!) : undefined;
    if (cameBackTo) {
      setHighlighted([]);
      view.current!.scrollToAnchor(cameBackTo);
    } else {
      goToPlace();
    }
    return () => {
      const code = view.current?.getInstance();
      if (!code || (cameBackTo && code.isAtScrollAnchor(cameBackTo))) return;
      const anchor = code.captureScrollAnchor();
      const line =
        anchor.type === "line"
          ? quoteInFile(lines, { start: anchor.lineNumber, end: anchor.lineNumber })
          : undefined;
      spot.current = { place, commit, anchor, line };
    };
  }, [place, lines, isCurrent]);

  /** After a long drag up, the last line isn't drawn anymore. The comment needs it to show below it. */
  function goToEnd({ start, end }: SelectedLineRange) {
    const lineNumber = Math.max(start, end);
    view.current!.scrollTo({ type: "line", id: path, lineNumber, align: "nearest", behavior: "instant" });
    view.current!.getInstance()!.render(true);
  }

  /** Goes to the line in the address, or to the comment you came for. */
  function goToPlace() {
    const quote = places.get(place.quote);
    const line = Math.min(quote ? (quote.below?.new ?? 0) : place.line, lines.length);
    setHighlighted(line ? [lines[line - 1]] : []);
    if (!line) return;
    view.current!.scrollTo({ type: "line", id: path, lineNumber: line, align: "center", behavior: "instant" });
  }

  return (
    <>
      {withoutPlace.length > 0 && (
        <div className="folded-comments">{withoutPlace.map(({ id }) => show(id))}</div>
      )}
      <LibraryCodeView
        ref={view}
        className="code-view"
        items={items}
        options={options}
        selectedLines={selected}
        renderAnnotation={(...[{ metadata }]) => show(metadata)}
      />
    </>
  );
}

/** Where the line you looked at is now. In another commit it can have another number. */
export function anchorIn(lines: QuotedLine[], commit: string, { anchor, line, commit: seenAt }: Spot): ScrollAnchor {
  if (anchor.type !== "line" || !line) return anchor;
  const same = findPlacesInFile([{ ...line, id: "", commit: seenAt }], lines, commit).get("")!.below;
  return { ...anchor, lineNumber: same?.new ?? Math.min(anchor.lineNumber, lines.length) };
}

/** The style for changed lines, and for a place where lines were removed. */
function markStyle({ changed, removedAbove }: ReturnType<typeof markedLines>): string {
  const select = (lines: number[]) =>
    lines.map((line) => `[data-column-number="${line}"]`).join(",") || "[data-none]";
  return `${select(changed)} ${changedStyle} ${select(removedAbove)} ${removedStyle}`;
}
