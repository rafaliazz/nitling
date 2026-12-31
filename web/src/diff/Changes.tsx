/** The Changes tab: all files of the diff, with comments on their lines. */

import { useRef } from "react";
import { AgentNotes } from "../conversation/AgentNotes.tsx";
import type { Branch } from "../shared/api.ts";
import { BrokenFile } from "./BrokenFile.tsx";
import { DiffNotice } from "./DiffNotice.tsx";
import { CloseAll } from "../conversation/CloseAll.tsx";
import { newComment } from "../conversation/feedback.ts";
import { FileCard } from "./FileCard.tsx";
import { FoldedFile } from "./FoldedFile.tsx";
import { InTurn } from "./InTurn.tsx";
import { movedIn } from "./MovedLines.tsx";
import { keyOf } from "./parsedFiles.ts";
import { onlyWhere } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import { isTypingIn } from "../conversation/typing.ts";
import { QuotesAtTop } from "../conversation/QuotesAtTop.tsx";
import type { ShownRange } from "../timeline/range.ts";
import { useRewritten } from "./RewrittenLines.tsx";
import { chooseSideBySide, InlineOrSideBySide, useSideBySide } from "./SideBySide.tsx";
import { StackLine } from "../branches/StackLine.tsx";
import { Uncommitted } from "../branches/Uncommitted.tsx";
import { ErrorBoundary } from "../shared/ErrorBoundary.tsx";
import { StillWhile } from "../shared/StillWhile.tsx";
import type { Theme } from "../app/theme.ts";
import type { CodeTabState } from "../code/useCodeTab.ts";
import type { LoadedDiff } from "./useDiff.ts";
import { findFile } from "./useFiles.ts";
import type { Files } from "./useFiles.ts";
import { useKeys } from "../navigation/keys.ts";
import { hidesWhitespace } from "./whitespace.ts";
import { WhitespaceHidden } from "./WhitespaceHidden.tsx";
import type { Jumps } from "../navigation/useJumps.ts";

type Props = {
  branch: Branch;
  stacks: Branch[][];
  loaded: LoadedDiff;
  shown: ShownRange;
  problem: string | null;
  discussion: Discussion;
  refreshThreads: () => Promise<void>;
  folding: Files;
  jumps: Jumps;
  code: CodeTabState;
  theme: Theme;
};

/** Files are drawn in turn. The first two, and the one you type in, are drawn at once. */
export function Changes(props: Props) {
  const { branch, stacks, loaded, shown, problem, discussion, folding, jumps, code, theme } = props;
  const { diff, view } = loaded;
  const { files, isOn, whyFolded, unfold } = folding;
  const { jumpedTo, goToMoved } = jumps;
  const typingIn = [...discussion.comments, ...discussion.threads].find(({ id }) => isTypingIn(id));
  const stack = stacks.find((stack) => stack.includes(branch)) ?? [];
  const rewritten = useRewritten(branch.id, stack, diff?.commit, files);
  const hasQuotes = discussion.comments.length + discussion.threads.length > 0;

  const top = useRef<HTMLDivElement>(null);
  const sideBySide = useSideBySide(top);
  useKeys({ v: () => code.showsCode || chooseSideBySide(!sideBySide.chosen) });

  /** Opens a comment at the top that isn't about a line. */
  function commentOnBranch() {
    const quote = { view: "diff" as const, lines: [], before: [], after: [] };
    discussion.dispatch({ type: "open", comment: newComment(branch.id, diff!.commit, "", quote) });
    scrollTo({ top: 0 });
  }

  return (
    <main className={code.showsCode ? "put-away" : undefined}>
      <StillWhile away={code.showsCode}>
        <div ref={top} className="review-top">
          <StackLine branch={branch} stack={stack} />
          {shown.isPart && shown.looksGoodAt === undefined && (
            <span className="muted">Only a part, so "Looks good" is off</span>
          )}
          {rewritten.total && <span className="muted" role="status">{rewritten.total}</span>}
          {!shown.isPart && files.length > 0 && !hasQuotes && !rewritten.total && (
            <span className="drag-hint muted">Drag over line numbers to comment on lines</span>
          )}
          <CloseAll
            branch={branch.id}
            threads={discussion.threads}
            unsent={discussion.comments.map(({ id }) => id)}
            refresh={props.refreshThreads}
          />
          <InlineOrSideBySide {...sideBySide} />
          <button className="quiet" disabled={!diff} onClick={commentOnBranch}>
            Comment on the whole branch
          </button>
        </div>
        {problem && <p className="page-message problem" role="alert">{problem}</p>}
        {!diff && !problem && <p className="page-message">Loading the diff…</p>}
        <Uncommitted branch={branch} />
        {diff && <DiffNotice diff={diff} shown={shown} />}
        <WhitespaceHidden {...folding} />
        <AgentNotes threads={discussion.threads} />
        <QuotesAtTop
          discussion={onlyWhere(discussion, ({ path }) => !findFile(diff, path))}
          hasDiff={diff !== undefined}
          isPart={shown.isPart}
          openInCode={code.openInCode}
        />
        {diff && files.map((file, index) => {
          const reason = whyFolded(file);
          if (reason) {
            return <FoldedFile key={file.path} file={file} reason={reason} show={() => unfold(file)} />;
          }
          const own = onlyWhere(discussion, isOn(file));
          return (
            <InTurn
              key={file.path}
              path={file.path}
              isFirst={index < 2 || Boolean(typingIn && isOn(file)(typingIn))}
              hidesWhitespace={hidesWhitespace(file)}
              hasComments={own.comments.length + own.threads.length > 0}
            >
              <ErrorBoundary
                key={keyOf(file)}
                instead={(problem, tryAgain) => (
                  <BrokenFile path={file.path} problem={problem} tryAgain={tryAgain} />
                )}
              >
                <FileCard
                  file={file}
                  branch={branch.id}
                  commit={diff.commit}
                  oldCommit={diff.oldCommit}
                  view={view}
                  {...own}
                  theme={theme}
                  isSideBySide={sideBySide.chosen && sideBySide.hasRoom}
                  jumpedTo={jumpedTo?.path === file.path ? jumpedTo.range : undefined}
                  moved={movedIn(files).get(file.path)}
                  goToMoved={goToMoved}
                  rewritten={rewritten.inFiles.get(file.path)}
                  openInCode={code.openInCode}
                />
              </ErrorBoundary>
            </InTurn>
          );
        })}
      </StillWhile>
    </main>
  );
}
