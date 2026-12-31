/** One file in Changes. */

import type { SelectedLineRange } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import type { FileDiffOptions } from "@pierre/diffs/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ChangedFile } from "../shared/api.ts";
import { newComment } from "../conversation/feedback.ts";
import { HiddenCharacters } from "./HiddenCharacters.tsx";
import { keepLevel } from "./level.ts";
import { allLines, highlightStyle, jumpStyle, markedLines, placeBelow, plusStyle, quoteBetween } from "./lines.ts";
import type { QuotedLine, View } from "./lines.ts";
import { MovedLines, markMoved } from "./MovedLines.tsx";
import { describeCounts, movedStyle } from "./movedNotes.ts";
import type { MovedInFile, OtherSide } from "./movedNotes.ts";
import { commentHint, markRewritten, RewrittenLines } from "./RewrittenLines.tsx";
import { rewrittenStyle } from "./rewritten.ts";
import type { RewrittenInFile } from "./rewritten.ts";
import { ChangedPicture } from "./ChangedPicture.tsx";
import { countLines, parseFile } from "./parsedFiles.ts";
import { isOldLine, numbersIn } from "./rows.ts";
import { useWhenNear } from "./SideBySide.tsx";
import { hidesEverything, hidesWhitespace, originalOf } from "./whitespace.ts";
import { usePlacedQuotes } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import { canBePage, chooseAsPage, LoadedPage, loadPage, PageOrSource, useAsPage } from "../markdown/PageOrSource.tsx";
import { findPart, lineAt } from "../markdown/readingPlace.ts";
import type { Theme } from "../app/theme.ts";
import { codeThemes } from "../shared/codeThemes.ts";

type Props = Discussion & {
  file: ChangedFile;
  branch: string;
  commit: string;
  oldCommit: string | null;
  view: View;
  theme: Theme;
  isSideBySide: boolean;
  jumpedTo: SelectedLineRange | undefined;
  moved: MovedInFile | undefined;
  goToMoved: (otherSide: OtherSide) => void;
  rewritten: RewrittenInFile | undefined;
  openInCode: (path: string, line: number) => void;
};

/**
 * The diff with its comments and marks.
 * A comment whose lines are folded or gone is shown above the diff, so it is never hidden.
 * Its lines are looked up with all changes, also when whitespace is hidden.
 */
export function FileCard({
  file,
  branch,
  commit,
  oldCommit,
  view,
  comments,
  drafts,
  threads,
  changeThread,
  dispatch,
  isNewest,
  listening,
  theme,
  isSideBySide: isSideBySideNow,
  jumpedTo,
  moved: latestMoved,
  goToMoved,
  rewritten: latestRewritten,
  openInCode,
}: Props) {
  const moved = useSame(latestMoved);
  const rewritten = useSame(latestRewritten);
  const shownAs = useRef({ commit, view });
  shownAs.current = { commit, view };
  const card = useRef<HTMLElement>(null);
  const isSideBySide = useWhenNear(isSideBySideNow, card);
  const [timesFolded, setTimesFolded] = useState(0);
  const [selection, setSelection] = useState<SelectedLineRange | null>(null);
  const [highlighted, setHighlighted] = useState<QuotedLine[]>([]);
  const [foldedIds, setFoldedIds] = useState("");
  const [isUnfolded, setIsUnfolded] = useState(false);
  const fewestRows = useRef(Infinity);

  const diff = useMemo(() => parseFile(file), [file]);
  const hasQuotes = comments.length + threads.length > 0;
  const lines = useMemo(() => {
    const everything = hasQuotes && parseFile(originalOf(file));
    return everything ? allLines(everything) : [];
  }, [file, hasQuotes]);
  const placed = usePlacedQuotes(
    { comments, drafts, threads, changeThread, dispatch, isNewest, listening },
    lines,
    view,
    () => setHighlighted([]),
    (lines) => commentHint(rewritten, lines),
  );
  const { quotes, places, show } = placed;

  const pageKey = pageKeyOf(branch, file.path);
  const canSwitch = canBePage(file.path, file.newText);
  const asPage = useAsPage(pageKey) === true && canSwitch;
  const marked = useMemo(() => (diff && asPage ? markedLines(allLines(diff)) : undefined), [diff, asPage]);

  /** Changes between the diff and the page, and keeps the lines you read in place. */
  async function switchTo(asPage: boolean) {
    if (asPage) await loadPage().catch(() => {});
    const { top, height } = card.current!.querySelector(".file-header")!.getBoundingClientRect();
    const isReading = card.current!.getBoundingClientRect().top < top - height;
    const line = lineOnScreen(card.current!, top + height);
    flushSync(() => chooseAsPage(pageKey, asPage));
    const row = isReading ? findLine(card.current!, line) : undefined;
    if (row) scrollBy({ top: row.getBoundingClientRect().top - top - height, behavior: "instant" });
  }

  /** Opens a comment on these lines, for the diff and for the page. */
  function comment(range: SelectedLineRange | null) {
    const quote = range && diff && quoteBetween(diff, range);
    if (!quote) return;
    setHighlighted(quote.lines);
    const { commit, view } = shownAs.current;
    dispatch({ type: "open", comment: newComment(branch, commit, file.path, { ...quote, view }) });
  }

  const jumpedLines = useMemo(
    () => (diff && jumpedTo && quoteBetween(diff, jumpedTo)?.lines) || [],
    [diff, jumpedTo],
  );
  useEffect(() => setHighlighted([]), [jumpedTo]);
  const isFolded = (id: string) => foldedIds.split(" ").includes(id);
  const atTop = quotes.filter(({ id }) => !places.get(id)!.below);
  const foldedAway = quotes.filter(({ id }) => places.get(id)!.below && isFolded(id));
  const annotations = useMemo(
    () => [
      ...[...places].flatMap(([id, { below }]) =>
        below && !isFolded(id) ? [{ ...placeBelow([below]), metadata: id }] : [],
      ),
      ...[...(moved?.notes.values() ?? []), ...(rewritten?.notes.values() ?? [])].map(
        ({ id, below, belowOnItsSide }) => ({ ...(isSideBySide ? belowOnItsSide : below), metadata: id }),
      ),
    ],
    [places, foldedIds, moved, rewritten, isSideBySide],
  );

  const options = useMemo<FileDiffOptions<string, undefined>>(
    () => ({
      diffStyle: isSideBySide ? "split" : "unified",
      theme: codeThemes,
      themeType: theme,
      disableFileHeader: true,
      unsafeCSS:
        plusStyle +
        (rewritten ? rewrittenStyle : "") +
        highlightStyle(highlighted) +
        jumpStyle(jumpedLines) +
        (moved ? movedStyle : ""),
      enableLineSelection: true,
      enableGutterUtility: true,
      onGutterUtilityClick: () => {},
      lineHoverHighlight: "number",
      onLineSelectionStart: setSelection,
      onLineSelectionChange: setSelection,
      onLineSelectionEnd: (range) => {
        setSelection(null);
        comment(range);
      },
      onPostRender: (container, rendered, phase) => {
        if (phase === "unmount") return;
        markMoved(container, moved);
        markRewritten(container, rewritten);
        keepLevel(container);
        const rows = numbersIn(container.parentElement!).length;
        if (rows > 0) fewestRows.current = Math.min(fewestRows.current, rows);
        setIsUnfolded(rows > fewestRows.current);
        const folded = [...places].filter(([, { below }]) => {
          if (!below) return false;
          const { lineNumber, side } = placeBelow([below]);
          return rendered.isLineInCollapsedContext(lineNumber, side);
        });
        setFoldedIds(folded.map(([id]) => id).join(" "));
      },
    }),
    [diff, dispatch, branch, file, places, theme, isSideBySide, highlighted, jumpedLines, moved, rewritten],
  );

  const { added, removed } = countLines(file);
  const hasPicture = file.oldPicture || file.newPicture;

  return (
    <section ref={card} className="file-card" data-path={file.path} aria-label={file.path}>
      <div className="file-header">
        <h2>
          {file.oldPath && <span className="muted">{file.oldPath} → </span>}
          <FilePath path={file.path} />
        </h2>
        {canSwitch && <PageOrSource asPage={asPage} choose={switchTo} />}
        {isUnfolded && !asPage && (
          <button className="quiet" onClick={() => setTimesFolded(timesFolded + 1)}>Fold again</button>
        )}
        {file.status !== "D" && (
          <button className="quiet" onClick={() => openInCode(file.path, asPage ? 0 : middleLineOnScreen(card.current!))}>
            Open in Code
          </button>
        )}
        {moved && <span className="moved-counts">{describeCounts({ added, removed }, moved)}</span>}
        {hidesWhitespace(file) && !hidesEverything(file) && <span className="moved-counts">whitespace hidden</span>}
        {file.leftOut && <span className="line-counts muted">not shown</span>}
        {diff && (
          <span className="line-counts">
            <span className="added">+{added}</span> <span className="removed">-{removed}</span>
          </span>
        )}
      </div>
      <HiddenCharacters file={file} />
      {asPage && (
        <LoadedPage
          text={file.newText!}
          branch={branch}
          commit={commit}
          path={file.path}
          theme={theme}
          marked={marked}
          placed={placed}
          comment={({ first, last }) => comment({ start: first, end: last, side: "additions" })}
        />
      )}
      {!asPage && atTop.length > 0 && (
        <div className="folded-comments">{atTop.map(({ id }) => show(id))}</div>
      )}
      {!asPage && foldedAway.length > 0 && (
        <div className="folded-comments">
          <p className="muted">On lines that are folded now</p>
          {foldedAway.map(({ id }) => show(id))}
        </div>
      )}
      {(file.note || !(diff || hasPicture)) && <p className="file-note">{file.note ?? "This file is empty."}</p>}
      {hasPicture && <ChangedPicture file={file} branch={branch} commit={commit} oldCommit={oldCommit} />}
      {diff && !asPage && (
        <FileDiff
          key={timesFolded}
          fileDiff={diff}
          options={options}
          selectedLines={selection}
          lineAnnotations={annotations}
          renderAnnotation={({ metadata }) => {
            const later = rewritten?.notes.get(metadata);
            if (later) return <RewrittenLines note={later} />;
            const note = moved?.notes.get(metadata);
            return note ? <MovedLines note={note} goTo={goToMoved} /> : show(metadata);
          }}
        />
      )}
    </section>
  );
}

/** Gives the same object while the content is the same, so that the card isn't drawn again. */
function useSame<T>(latest: T): T {
  const text = useMemo(() => asText(latest), [latest]);
  return useMemo(() => latest, [text]);
}

/** The content as text. JSON leaves out what is in a `Map` or a `Set`, so they become lists. */
function asText(value: unknown): string {
  return JSON.stringify(value, (_, part) => (part instanceof Map || part instanceof Set ? [...part] : part));
}

/** The name to remember by if this file is shown as a page. */
export function pageKeyOf(branch: string, path: string): string {
  return `changes ${branch} ${path}`;
}

/** The line you are looking at, so that Code opens at the same place. */
function middleLineOnScreen(card: HTMLElement): number {
  return lineOnScreen(card, (underHeader(card) + Math.min(innerHeight, card.getBoundingClientRect().bottom)) / 2);
}

/** The line at this height, in the diff or in the page. */
function lineOnScreen(card: HTMLElement, height: number): number {
  const page = card.querySelector(".markdown-page");
  if (page) return lineAt(page, height) ?? 0;
  const rows = newRows(card);
  const row = rows.find((row) => row.getBoundingClientRect().bottom > height) ?? rows.at(-1);
  return Number(row?.getAttribute("data-column-number") ?? 0);
}

/** Where this line is, in the diff or in the page. */
function findLine(card: HTMLElement, line: number): Element | undefined {
  const page = card.querySelector(".markdown-page");
  if (page) return findPart(page, line);
  return newRows(card).find((row) => Number(row.getAttribute("data-column-number")) >= line);
}

/** The rows of the diff, without the removed ones. */
function newRows(card: HTMLElement): Element[] {
  return numbersIn(card).filter((row) => !isOldLine(row));
}

/** Where the content starts, below the header that stays on the screen. */
function underHeader(card: HTMLElement): number {
  return card.querySelector(".file-header")!.getBoundingClientRect().bottom;
}

/** A path with its folder in grey. */
export function FilePath({ path }: { path: string }) {
  const nameStart = path.lastIndexOf("/") + 1;
  return (
    <>
      <span className="muted">{path.slice(0, nameStart)}</span>
      <span>{path.slice(nameStart)}</span>
    </>
  );
}
