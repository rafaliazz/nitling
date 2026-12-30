/** What the keys and links that jump do, in Changes and in Code. */

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Branch, BranchDiff, ChangedFile, Thread } from "../shared/api.ts";
import { waitsForYou } from "../conversation/conversation.ts";
import { newComment } from "../conversation/feedback.ts";
import { pageKeyOf } from "../diff/FileCard.tsx";
import { parseFile } from "../diff/parsedFiles.ts";
import { chooseAsPage } from "../markdown/PageOrSource.tsx";
import { changeToCommentOn, goToFile, goToLine, nextChange, nextFile, nextOf } from "./jump.ts";
import type { Change } from "./jump.ts";
import { drawEverything, drawNow } from "../diff/drawing.ts";
import { quoteBetween } from "../diff/lines.ts";
import type { View } from "../diff/lines.ts";
import type { OtherSide } from "../diff/movedNotes.ts";
import { goTo } from "./place.ts";
import { dispatch } from "../conversation/storedFeedback.ts";
import { goToThreadElement, threadElementId } from "../conversation/ThreadCard.tsx";
import type { CodeTabState } from "../code/useCodeTab.ts";
import { findFile } from "../diff/useFiles.ts";
import type { Files } from "../diff/useFiles.ts";

type Props = {
  id: string;
  branches: Branch[];
  diff: BranchDiff | undefined;
  view: View;
  threads: Thread[];
  folding: Files;
  code: CodeTabState;
  setHint: (hint: string) => void;
};

export type Jumps = ReturnType<typeof useJumps>;

/** Remembers the last jump, so the next one goes on from there. */
export function useJumps({ id, branches, diff, view, threads, folding, code, setHint }: Props) {
  const [jumpedTo, setJumpedTo] = useState<Change>();
  const jumpedIn = useRef<ChangedFile>(undefined);
  const lastWaiting = useRef<string>(undefined);
  const { files, whyFolded, unfold } = folding;
  const { showsCode, codePlace, openInCode, inChanges } = code;

  /** Opens a file from the list. A deleted one has no code, so it opens in Changes. */
  function openFile(file: ChangedFile) {
    if (showsCode && file.status !== "D") return openInCode(file.path);
    if (whyFolded(file)) flushSync(() => unfold(file));
    inChanges(() => {
      drawNow(file.path);
      goToFile(file.path);
    });
  }

  /** Marks the change you jumped to, and keeps which version of the file that was. */
  function rememberJump(change: Change) {
    setJumpedTo(change);
    jumpedIn.current = findFile(diff, change.path);
  }

  /** Goes to the next or previous change. */
  function goToChange(step: 1 | -1) {
    if (showsCode) return;
    const change = nextChange(step, jumpedTo);
    if (change) rememberJump(change);
  }

  /**
   * Goes to the other side of moved code, and puts the focus there for the keyboard.
   * A Markdown page goes back to the diff first, because moved code is only marked there.
   */
  function goToMoved({ id: labelId, path, range }: OtherSide) {
    drawNow(path);
    flushSync(() => chooseAsPage(pageKeyOf(id, path), false));
    rememberJump({ path, range });
    const label = document.getElementById(labelId);
    label?.scrollIntoView({ block: "start" });
    label?.focus({ preventScroll: true });
  }

  /** Goes to a line if it is in the diff, and says if that worked. */
  function goToLineOnPage(path: string, line: number, isRemoved: boolean): boolean {
    const side = isRemoved ? "deletions" : "additions";
    if (showsCode || !goToLine(path, line, side)) return false;
    rememberJump({ path, range: { start: line, end: line, side } });
    return true;
  }

  /** Goes to the next or previous file. In Code it skips deleted and folded files. */
  function goToNextFile(step: 1 | -1) {
    if (!showsCode) return nextFile(step);
    const inCode = files.filter((file) => file.status !== "D" && !whyFolded(file));
    const next = inCode[inCode.findIndex(({ path }) => path === codePlace?.path) + step];
    if (next) openInCode(next.path);
  }

  /** Goes to the next answer or note. When there is none here, it goes to another branch. */
  function goToWaiting() {
    const waiting = threads.filter(waitsForYou).map((thread) => threadElementId(thread.id));
    if (waiting.length > 0) {
      setHint("");
      return inChanges(() => {
        drawEverything();
        lastWaiting.current = nextOf(waiting, lastWaiting.current);
        if (lastWaiting.current) goToThreadElement(lastWaiting.current);
      });
    }
    const other = branches.find((branch) => branch.id !== id && branch.waitingForYou > 0);
    if (other) goTo(`#${other.id}`);
    else setHint("Nothing waits for you.");
  }

  /**
   * Opens a comment on the change you look at.
   * After a refresh the line numbers can mean other code, so the file must be the same as before.
   */
  function commentOnChange() {
    const isSameFile = findFile(diff, jumpedTo?.path ?? "") === jumpedIn.current;
    const change = showsCode ? undefined : changeToCommentOn(jumpedTo, isSameFile);
    const file = change && findFile(diff, change.path);
    const parsed = file && parseFile(file);
    const quote = parsed && quoteBetween(parsed, change!.range);
    if (!quote) return;
    rememberJump(change!);
    const comment = newComment(id, diff!.commit, file.path, { ...quote, view });
    dispatch({ type: "open", comment });
  }

  return {
    jumpedTo,
    forgetJump: () => setJumpedTo(undefined),
    openFile,
    goToChange,
    goToMoved,
    goToLineOnPage,
    goToNextFile,
    goToWaiting,
    commentOnChange,
  };
}
