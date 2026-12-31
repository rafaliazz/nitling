/** The Code tab: all files of the repo at one commit. */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { newComment } from "../conversation/feedback.ts";
import { askCode } from "../shared/api.ts";
import type { BranchDiff, CodeFile, Commits, ReviewMoment } from "../shared/api.ts";
import { CodePage } from "./CodePage.tsx";
import { CodeSearch } from "./CodeSearch.tsx";
import { CodeView } from "./CodeView.tsx";
import type { Spot } from "./CodeView.tsx";
import type { CodeTabState } from "./useCodeTab.ts";
import { CommitTimeline } from "../timeline/CommitTimeline.tsx";
import type { ShownRange } from "../timeline/range.ts";
import type { Range } from "../timeline/timeline.ts";
import { EmptyState } from "../mascot/EmptyState.tsx";
import { FilePath } from "../diff/FileCard.tsx";
import { FileTree } from "./FileTree.tsx";
import { canBePage, chooseAsPage, PageOrSource, useAsPage } from "../markdown/PageOrSource.tsx";
import { PictureWithSize } from "../pictures/Picture.tsx";
import type { Visit } from "../navigation/place.ts";
import { usePlacedQuotes } from "../conversation/placedQuotes.tsx";
import type { Discussion } from "../conversation/placedQuotes.tsx";
import type { QuotedLine } from "../diff/lines.ts";
import { PaneEdge } from "../shared/PaneEdge.tsx";
import { StillWhile } from "../shared/StillWhile.tsx";
import type { Theme } from "../app/theme.ts";

type Props = {
  branch: string;
  diff: BranchDiff;
  line: Commits;
  range: Range;
  shown: ShownRange;
  reviews: ReviewMoment[];
  code: CodeTabState;
  place: Visit;
  commit: string;
  problem: string | null;
  discussion: Discussion;
  theme: Theme;
};

type Listed = { commit: string; files: string[]; problem?: string };
type Opened = { path: string; commit: string; file?: CodeFile; problem?: string };

const noChanges = new Map<string, string>();
const noLines: QuotedLine[] = [];
const wholeFile = "Comment on the whole file";

/**
 * When you go to another commit, the file stays as it was until the new version is there,
 * so what you type isn't lost.
 */
export function CodeTab(props: Props) {
  const { branch, diff, line, range, shown, reviews, code, place, commit, problem, discussion, theme } = props;
  const { showsCode, wanted, delay } = code;
  const [asked, setAsked] = useState(commit);
  const [listed, setListed] = useState<Listed>({ commit: "", files: [] });
  const [text, setText] = useState("");
  const [opened, setOpened] = useState<Opened>();
  const [switchedAt, setSwitchedAt] = useState<Visit>();
  const spot = useRef<Spot>(undefined);
  const searchBox = useRef<HTMLInputElement>(null);
  const { path } = place;
  const isSettled = asked === commit;
  const { files } = listed;
  const changedInDiff = useMemo(
    () => new Map(diff.files.map((file) => [file.path, file.status === "A" ? "new" : "changed"])),
    [diff],
  );

  useEffect(() => {
    const timer = setTimeout(() => setAsked(commit), delay);
    return () => clearTimeout(timer);
  }, [commit, delay]);

  useEffect(() => {
    if (!isSettled) return;
    let outdated = false;
    askCode<string[]>(branch, { commit: asked, ask: "files" })
      .then((files) => !outdated && setListed({ commit: asked, files }))
      .catch((error: Error) => !outdated && setListed({ commit: asked, files: [], problem: error.message }));
    return () => {
      outdated = true;
    };
  }, [branch, asked, isSettled]);

  useEffect(() => {
    if (!path || !isSettled) return;
    let outdated = false;
    askCode<CodeFile>(branch, { commit: asked, ask: "file", path })
      .then((file) => !outdated && setOpened({ path, commit: asked, file }))
      .catch((error: Error) => !outdated && setOpened({ path, commit: asked, problem: error.message }));
    return () => {
      outdated = true;
    };
  }, [branch, asked, isSettled, path]);

  useEffect(() => {
    if (!wanted) return;
    setText(wanted.text);
    searchBox.current?.focus();
  }, [wanted]);

  const current = opened?.path === path ? opened : undefined;
  const contents = current?.file?.text;
  const note = current?.problem ?? current?.file?.note ?? (contents === "" && "This file is empty.");
  const isCurrent = current?.commit === commit;
  const isLoading = listed.commit !== commit || (path !== "" && !isCurrent);
  const changedInTree = listed.commit === diff.commit ? changedInDiff : noChanges;
  const change = current?.commit === diff.commit ? diff.files.find((file) => file.path === path) : undefined;
  const isListed = commit === diff.commit || line.commits.some(({ hash }) => hash === commit);
  const whatItIs =
    commit === diff.oldCommit
      ? "The code before the changes you see in the diff"
      : "The code at a commit that isn't in this branch's list of commits";
  const pageKey = `code ${branch} ${path}`;
  const choice = useAsPage(pageKey);
  const goesToLine = switchedAt !== place && (place.line > 0 || place.quote !== "");
  const isPicture = current?.file?.picture === true;
  const canSwitch = Boolean(contents) && (isPicture || canBePage(path, contents));
  const asPage = canSwitch && choice !== false && !goesToLine;
  const placed = { ...discussion, isNewest: current?.commit === line.tip };

  /** Opens a comment above the code that isn't about a line. */
  function commentOnFile() {
    const quote = { view: "code" as const, lines: [], before: [], after: [] };
    discussion.dispatch({ type: "open", comment: newComment(branch, current!.commit, path, quote) });
  }

  return (
    <section className={showsCode ? "code-tab" : "code-tab away"} inert={!showsCode} aria-label="Code">
      <StillWhile away={!showsCode}>
        {!isListed && (
          <section className="timeline" aria-label="Commit to show">
            <p className="timeline-words muted">{whatItIs}</p>
            <button className="quiet" onClick={() => code.showCommit(diff.commit)}>Show the changed code</button>
          </section>
        )}
        {isListed && line.commits.length > 1 && (
          <CommitTimeline
            line={line}
            range={range}
            commit={commit}
            isLoading={isLoading}
            hasNewCommits={shown.hasNewCommits}
            reviews={reviews}
            earlier={shown.earlier}
            review={shown.review}
            show={code.showCommit}
          />
        )}
        <div className="code-side">
          <CodeSearch
            branch={branch}
            commit={commit}
            files={files}
            text={text}
            setText={setText}
            box={searchBox}
          />
          {listed.problem && <p className="problem" role="alert">{listed.problem}</p>}
          <FileTree hidden={text !== ""} branch={branch} files={files} changed={changedInTree} chosen={path} />
        </div>
        <PaneEdge name="tree-width" label="Width of the list of files" least={160} leaves={240} />
        <div className="code-main" data-code-path={path} data-code-commit={current?.commit}>
          <div className="code-header">
            <a className="button" href={`#${branch}`}>← Back to changes</a>
            <div className="code-name">
              <h2 title={path}>{path && <FilePath path={path} />}</h2>
              {current?.file && (
                <button className="quiet" aria-label={wholeFile} title={wholeFile} onClick={commentOnFile}>+</button>
              )}
            </div>
            {canSwitch && (
              <PageOrSource
                name={isPicture ? "Picture" : "Page"}
                asPage={asPage}
                choose={(asPage) => {
                  setSwitchedAt(place);
                  chooseAsPage(pageKey, asPage);
                }}
              />
            )}
            {change && contents && (
              <span className="muted change-legend">{change.status === "A" ? "New file" : "Changed lines"}</span>
            )}
          </div>
          {problem && <p className="page-message problem" role="alert">{problem}</p>}
          {!path && (
            <EmptyState mood="awake" title="Choose a file">
              <p className="muted">
                Or search for a name or some text. Drag over line numbers to comment on any code.
              </p>
            </EmptyState>
          )}
          {path && !current && <p className="page-message">Loading the file…</p>}
          {current && note && (
            <NoCode commit={current.commit} discussion={placed}>
              <p className="page-message">{note}</p>
            </NoCode>
          )}
          {current && isPicture && (asPage || !contents) && (
            <div className="code-view">
              <NoCode commit={current.commit} discussion={placed}>
                <div className="pictures">
                  <PictureWithSize place={{ branch, commit: current.commit, path }} name="Picture" />
                </div>
              </NoCode>
            </div>
          )}
          {current && contents && asPage && !isPicture && (
            <CodePage
              key={`${path} ${current.commit}`}
              text={contents}
              commit={current.commit}
              place={place}
              spot={spot}
              change={change}
              discussion={placed}
              theme={theme}
              whenNoPage={() => choice === undefined && chooseAsPage(pageKey, false)}
            />
          )}
          {current && contents && !asPage && (
            <CodeView
              key={path}
              text={contents}
              commit={current.commit}
              isCurrent={isCurrent}
              discussion={placed}
              place={place}
              spot={spot}
              change={change}
              theme={theme}
            />
          )}
        </div>
      </StillWhile>
    </section>
  );
}

/** A file without lines, like a picture, with the comments on it. */
function NoCode({ commit, discussion, children }: { commit: string; discussion: Discussion; children: ReactNode }) {
  const { quotes, show } = usePlacedQuotes(discussion, noLines, "code", () => {}, undefined, commit);
  return (
    <>
      {children}
      {quotes.length > 0 && <div className="folded-comments">{quotes.map(({ id }) => show(id))}</div>}
    </>
  );
}
