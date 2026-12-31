/** What the chosen part of the branch means for the rest of the page. */

import type { Branch, ReviewMoment } from "../shared/api.ts";
import { findEnds, keyDelay, moveBoth, rangeBetween } from "./timeline.ts";
import type { Range } from "./timeline.ts";
import type { LoadedDiff } from "../diff/useDiff.ts";

export type ShownRange = ReturnType<typeof aboutRange>;

/**
 * Says if there are new commits, if you see only a part, and if you said it looks good.
 * A "Looks good" doesn't count any more when you wrote something after it.
 */
export function aboutRange(
  branch: Branch,
  { diff, line, range, wanted }: LoadedDiff,
  reviews: ReviewMoment[],
  lastWroteAt: number,
  show: (range: Range, delay?: number) => void,
) {
  const last = reviews.at(-1);
  const earlier = reviews.findLast(({ commit }) => commit !== line?.tip);
  const hasNewCommits = Boolean(line && branch.commit && line.tip !== branch.commit);
  const isLastWord = last !== undefined && last.at > lastWroteAt;
  const saidLooksGood = isLastWord && last.looksGood && last.commit === line?.tip && !hasNewCommits;
  const endsEarly = Boolean(line && diff && diff.commit !== line.tip);
  const startsLate = Boolean(range?.from && range.from !== earlier?.commit);

  /** Shows the whole branch. */
  function showEverything() {
    if (line) show({ to: line.tip });
  }

  /** Switches between everything and what changed since your last review. */
  function switchView() {
    if (!line || !range || !earlier) return;
    const isSince = range.from === earlier.commit && range.to === line.tip;
    if (isSince) showEverything();
    else show({ from: earlier.commit, to: line.tip });
  }

  /** Goes one commit back or forward, if you look at one commit. */
  function goToCommit(step: 1 | -1) {
    if (!line || !range) return;
    const ends = findEnds(line, wanted ?? range);
    const next = moveBoth(ends, step, line.commits.length);
    if (ends.first === ends.last && next.last !== ends.last) show(rangeBetween(line, next), keyDelay);
  }

  return {
    earlier,
    review: earlier === last ? "last review" : "earlier review",
    hasNewCommits,
    looksGoodAt: saidLooksGood ? last.at : undefined,
    receivedLooksGood: saidLooksGood && !last.waiting ? last.commit : undefined,
    isPart: endsEarly || startsLate,
    showEverything,
    switchView,
    goToCommit,
  };
}
