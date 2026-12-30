/** What to say above the files, or in place of them. */

import type { BranchDiff } from "../shared/api.ts";
import { EmptyState } from "../mascot/EmptyState.tsx";
import type { ShownRange } from "../timeline/range.ts";
import { shortRef } from "../branches/ref.ts";

/** Says when the start couldn't be used, when the base is newer, or when nothing changed. */
export function DiffNotice({ diff, shown }: { diff: BranchDiff; shown: ShownRange }) {
  const { since, files, base } = diff;
  const isSinceReview = !shown.isPart && since?.commit === shown.earlier?.commit;
  const problem = since?.problem && (
    <p className="since-notice" role="status">
      Can't compare with {isSinceReview ? `your ${shown.review}` : "that commit"}, so this starts at
      the base. {since.problem}
    </p>
  );

  if (files.length > 0) {
    if (problem || !since?.replayed) return problem;
    return (
      <p className="since-notice muted" role="status">
        The branch has a newer base now. Changes from the base are left out.
      </p>
    );
  }
  if (!shown.isPart && (!since || since.problem)) {
    return (
      <>
        {problem}
        <EmptyState mood="awake" title="No changed files" joke="The shortest review of your week.">
          <p>This branch is the same as {shortRef(base)}.</p>
        </EmptyState>
      </>
    );
  }
  return (
    <>
      {problem}
      <EmptyState
        mood="happy"
        title={`Nothing changed ${isSinceReview ? `since your ${shown.review}` : "in this part"}`}
        joke={isSinceReview ? "You're up to date. A good moment for coffee." : undefined}
      >
        <button onClick={shown.showEverything}>Show everything</button>
      </EmptyState>
    </>
  );
}
