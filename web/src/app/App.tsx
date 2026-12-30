/** The whole page: the branches on the left, and the chosen branch next to it. */

import { useEffect, useState } from "react";
import { BranchList } from "../branches/BranchList.tsx";
import { whatHappensToComments } from "../mascot/BranchState.tsx";
import { removedBranch, useBranches } from "../branches/branches.ts";
import { EmptyState } from "../mascot/EmptyState.tsx";
import { countUnsent } from "../conversation/feedback.ts";
import { useKeys } from "../navigation/keys.ts";
import { KeysWindow } from "../navigation/KeysWindow.tsx";
import { Arrivals, useNews } from "../branches/News.tsx";
import { usePlace } from "../navigation/place.ts";
import { ErrorBoundary } from "../shared/ErrorBoundary.tsx";
import { Review } from "./Review.tsx";
import { Settings } from "./Settings.tsx";
import { findStacks } from "../branches/stacks.ts";
import { useFeedback } from "../conversation/storedFeedback.ts";
import { PaneEdge } from "../shared/PaneEdge.tsx";
import { showTabIcon } from "../mascot/tabIcon.ts";
import { useTheme } from "./theme.ts";

/** Branches with unsent comments stay on the list after they were removed, so no comment is lost. */
export function App() {
  const { branches, problem, unreachable } = useBranches();
  const place = usePlace();
  const chosenId = place.id;
  const feedback = useFeedback();
  const [theme, chooseTheme] = useTheme();
  const [stateSlot, setStateSlot] = useState<HTMLElement | null>(null);
  const [filesSlot, setFilesSlot] = useState<HTMLElement | null>(null);
  const [showsKeys, setShowsKeys] = useState(false);
  const { arrived, dismiss, newCount, markSeen } = useNews(branches, chosenId);
  const chosenTitle = branches?.find(({ id }) => id === chosenId)?.title;

  useEffect(() => {
    const title = chosenTitle ? `${chosenTitle} · Nitling` : "Nitling";
    document.title = newCount > 0 ? `(${newCount}) ${title}` : title;
  }, [newCount, chosenTitle]);

  const somethingWaits = newCount > 0 || Boolean(branches?.some(({ waitingForYou }) => waitingForYou > 0));
  useEffect(() => showTabIcon(somethingWaits), [somethingWaits]);

  useEffect(() => {
    if (!chosenId && branches?.length) location.replace(`#${findStacks(branches)[0][0].id}`);
  }, [chosenId, branches]);

  useKeys({ "?": () => setShowsKeys(true) });

  if (!branches || (unreachable && !chosenId)) {
    return unreachable ? (
      <EmptyState mood="worried" title="Nitling stopped">
        <p>{whatHappensToComments()} Your agent starts Nitling again, or run:</p>
        <code>nitling serve</code>
      </EmptyState>
    ) : (
      <p className="page-message">{problem || "Loading the branches…"}</p>
    );
  }

  const removedIds = new Set(feedback.comments.map(({ branch }) => branch));
  branches.forEach(({ id }) => removedIds.delete(id));
  const withUnsent = [...removedIds].filter((id) => countUnsent(feedback, id) > 0);
  const listed = [...branches, ...withUnsent.map(removedBranch)];
  const stacks = findStacks(listed);
  const chosen = listed.find(({ id }) => id === chosenId) ?? removedBranch(chosenId);

  return (
    <div className="page">
      <aside className="side">
        <div ref={setStateSlot} className="side-state">
          {!chosenId && (
            <>
              <p className="muted">Nitling</p>
              <strong>No branches yet</strong>
            </>
          )}
        </div>
        <BranchList stacks={stacks} chosenId={chosenId} feedback={feedback} problem={problem} />
        <div ref={setFilesSlot} className="side-files" />
        <footer className="side-foot">
          <Settings theme={theme} chooseTheme={chooseTheme} />
          <button className="quiet" onClick={() => setShowsKeys(true)}>
            Keys <kbd>?</kbd>
          </button>
        </footer>
      </aside>
      <PaneEdge name="side-width" label="Width of the left pane" least={230} leaves={480} />
      {showsKeys && <KeysWindow close={() => setShowsKeys(false)} />}
      {chosenId ? (
        <ErrorBoundary
          key={chosenId}
          instead={(problem, tryAgain) => (
            <EmptyState mood="worried" title="This branch can't be shown">
              <p>Your comments are kept. Choose another branch on the left, or try again.</p>
              <p className="muted">{problem}</p>
              <button onClick={tryAgain}>Try again</button>
            </EmptyState>
          )}
        >
          <Review
            branch={chosen}
            stacks={stacks}
            stateSlot={stateSlot}
            filesSlot={filesSlot}
            listUnreachable={unreachable}
            place={place}
            feedback={feedback}
            theme={theme}
            markSeen={markSeen}
          />
        </ErrorBoundary>
      ) : (
        <EmptyState
          mood="awake"
          title="Nothing to review"
          joke="Either everything is perfect, or nobody has started yet."
        >
          <p>Ask your agent: “I want to review this”. The branch shows up here by itself.</p>
          <p className="muted">Or add one yourself: <code>nitling add &lt;worktree&gt;</code></p>
        </EmptyState>
      )}
      <Arrivals branches={arrived} dismiss={dismiss} />
    </div>
  );
}
