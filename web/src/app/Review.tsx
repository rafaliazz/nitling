/** Everything about the chosen branch. */

import { useEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { Branch } from "../shared/api.ts";
import { BranchState } from "../mascot/BranchState.tsx";
import { Changes } from "../diff/Changes.tsx";
import { CodeTab } from "../code/CodeTab.tsx";
import { describeSent, useConversation, waitsForYou } from "../conversation/conversation.ts";
import { FileList } from "../diff/FileList.tsx";
import { countUnsent, readyToSend, withoutArrived } from "../conversation/feedback.ts";
import type { Feedback } from "../conversation/feedback.ts";
import { FindInCode } from "../code/FindInCode.tsx";
import { GoToDefinition } from "../definitions/GoToDefinition.tsx";
import { GoToWindow } from "../navigation/GoToWindow.tsx";
import { useKeys } from "../navigation/keys.ts";
import type { Visit } from "../navigation/place.ts";
import { onlyWhere } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import { aboutRange } from "../timeline/range.ts";
import { dispatch, isEverythingStored } from "../conversation/storedFeedback.ts";
import type { Theme } from "./theme.ts";
import { Timeline } from "../timeline/Timeline.tsx";
import type { Range } from "../timeline/timeline.ts";
import { TopBar } from "./TopBar.tsx";
import { useCodeTab } from "../code/useCodeTab.ts";
import { useDiff } from "../diff/useDiff.ts";
import { findFile, useFiles } from "../diff/useFiles.ts";
import { hideWhitespace } from "../diff/parsedFiles.ts";
import { whitespaceHidden } from "../diff/WhitespaceHidden.tsx";
import { useJumps } from "../navigation/useJumps.ts";
import { useSending } from "../conversation/useSending.ts";

type Props = {
  branch: Branch;
  stacks: Branch[][];
  stateSlot: HTMLElement | null;
  filesSlot: HTMLElement | null;
  listUnreachable: boolean;
  place: Visit;
  feedback: Feedback;
  theme: Theme;
  markSeen: (branch: Branch, commit: string) => void;
};

/**
 * Brings the parts of a review together: the bar, the timeline, Changes and Code.
 * Only Changes can hide whitespace. Code always marks every changed line.
 */
export function Review(props: Props) {
  const { branch, stacks, stateSlot, filesSlot, place, theme, markSeen } = props;
  const { id } = branch;
  const loaded = useDiff(id, branch.commit);
  const { line, range } = loaded;
  const hidesWhitespace = whitespaceHidden.use();
  const diff = useMemo(
    () => (loaded.diff && hidesWhitespace ? hideWhitespace(loaded.diff) : loaded.diff),
    [loaded.diff, hidesWhitespace],
  );
  const talk = useConversation(id);
  const [hint, setHint] = useState("");
  const [goesTo, setGoesTo] = useState(false);
  const { conversation } = talk;
  const threads = conversation?.threads ?? [];
  const reviews = conversation?.reviews ?? [];
  const feedback = withoutArrived(props.feedback, threads);
  const ready = readyToSend(feedback, id);
  const unreachable = props.listUnreachable || talk.unreachable;
  const problem = loaded.problem || branch.problem;

  const canShow = diff || loaded.problem;
  const code = useCodeTab(id, place, loaded);
  const { showsCode, codePlace } = code;
  const sending = useSending({
    id,
    diff,
    threads,
    unreachable,
    refresh: talk.refresh,
    setHint,
  });
  const discussion: Discussion = {
    comments: canShow ? feedback.comments.filter((own) => own.branch === id) : [],
    threads: canShow ? threads : [],
    drafts: feedback.drafts,
    changeThread: sending.changeOwnThread,
    dispatch,
    isNewest: !line || diff?.commit === line.tip,
    listening: branch.listening,
  };
  const folding = useFiles(diff, [...discussion.comments, ...discussion.threads]);
  const { files, isOn, whyFolded } = folding;
  const branches = stacks.flat();
  const jumps = useJumps({ id, branches, diff, view: loaded.view, threads, folding, code, setHint });

  /** Shows another part of the branch. A change you jumped to may not be in it. */
  function showRange(next: Range, delay?: number) {
    jumps.forgetJump();
    loaded.show(next, delay);
  }
  const ownMessages = threads.flatMap(({ messages }) => messages.filter(({ author }) => author === "reviewer"));
  const lastWroteAt = Math.max(0, ...ownMessages.map(({ at }) => at));
  const shown = aboutRange(branch, loaded, reviews, lastWroteAt, showRange);

  useEffect(() => {
    if (line && !document.hidden) markSeen(branch, line.tip);
  }, [line, branch]);

  useEffect(() => {
    dispatch({ type: "arrived", threads });
  }, [conversation, props.feedback]);

  const showsOlderCommit = showsCode && code.commit !== diff?.commit;
  const inDiff = (action: () => void) => () => {
    if (!showsCode) action();
  };
  const { goToCommit } = showsCode ? code : shown;
  useKeys({
    n: () => jumps.goToChange(1),
    p: () => jumps.goToChange(-1),
    "]": () => jumps.goToNextFile(1),
    "[": () => jumps.goToNextFile(-1),
    a: jumps.goToWaiting,
    c: jumps.commentOnChange,
    t: code.switchTab,
    s: inDiff(shown.switchView),
    ",": () => goToCommit(-1),
    ".": () => goToCommit(1),
    g: () => setGoesTo(true),
    send: sending.sendReady,
  });

  const barProblem =
    sending.notSent ||
    (!problem && talk.problem) ||
    (isEverythingStored()
      ? ""
      : "This browser can't store your comments. They are lost if you reload.");

  return (
    <div>
      <TopBar
        branch={branch}
        base={diff?.base ?? branch.base}
        inCode={place.inCode}
        codeAddress={code.address}
        hasNewCommits={shown.hasNewCommits}
        refresh={() => loaded.show()}
        looksGoodAt={shown.looksGoodAt}
        isPart={shown.isPart}
        showsOlderCommit={showsOlderCommit}
        canSayLooksGood={
          !sending.sending &&
          Boolean(diff?.isReview && conversation) &&
          loaded.isConfirmed &&
          branch.commit !== null &&
          !shown.hasNewCommits &&
          !showsOlderCommit &&
          shown.looksGoodAt === undefined &&
          countUnsent(feedback, id) === 0
        }
        sayLooksGood={sending.sayLooksGood}
        readyCount={ready.length}
        canSend={!sending.sending && ready.length > 0}
        send={sending.sendReady}
        copyCount={branch.listening ? 0 : sending.copyCount}
        copyAsText={sending.copyAsText}
        problem={barProblem === sending.hiddenProblem ? "" : barProblem}
        hideProblem={() => sending.hideProblem(barProblem)}
      />
      <FindInCode find={code.findInCode} />
      <GoToDefinition branch={id} diff={diff} code={code} jumps={jumps} />
      {goesTo && (
        <GoToWindow
          branches={branches}
          files={files}
          openFile={jumps.openFile}
          close={() => flushSync(() => setGoesTo(false))}
        />
      )}
      {stateSlot &&
        (conversation || unreachable || talk.problem) &&
        createPortal(
          <BranchState
            branch={branch}
            threads={conversation?.threads}
            looksGoodAt={shown.looksGoodAt}
            sayLooksGoodAgain={
              shown.receivedLooksGood && !sending.sending && countUnsent(feedback, id) === 0
                ? () => sending.sayLooksGoodAgain(shown.receivedLooksGood!)
                : undefined
            }
            unreachable={unreachable}
            hint={hint}
            sent={describeSent(sending.sentIds, threads, branch.listening)}
            goToWaiting={jumps.goToWaiting}
          />,
          stateSlot,
        )}
      {filesSlot &&
        files.length > 0 &&
        createPortal(
          <FileList
            files={files}
            isFolded={(file) => whyFolded(file) !== undefined}
            waitsForYou={(file) => threads.some((thread) => waitsForYou(thread) && isOn(file)(thread))}
            openInCode={showsCode ? codePlace?.path : undefined}
            openFile={jumps.openFile}
          />,
          filesSlot,
        )}
      {diff && line && range && line.commits.length > (shown.earlier ? 0 : 1) && (
        <Timeline
          line={line}
          range={loaded.wanted ?? range}
          isLoading={loaded.wanted !== undefined}
          reviews={reviews}
          earlier={shown.earlier}
          review={shown.review}
          away={showsCode}
          show={showRange}
        />
      )}
      <Changes
        branch={branch}
        stacks={stacks}
        loaded={{ ...loaded, diff }}
        shown={shown}
        problem={problem}
        discussion={discussion}
        folding={folding}
        jumps={jumps}
        code={code}
        theme={theme}
      />
      {loaded.diff && line && range && codePlace && code.commit && (
        <CodeTab
          branch={id}
          diff={loaded.diff}
          line={line}
          range={range}
          shown={shown}
          reviews={reviews}
          code={code}
          place={codePlace}
          commit={code.commit}
          problem={problem}
          discussion={onlyWhere(
            discussion,
            ({ path }) =>
              path !== "" && (path === codePlace.path || findFile(diff, path)?.path === codePlace.path),
          )}
          theme={theme}
        />
      )}
    </div>
  );
}
