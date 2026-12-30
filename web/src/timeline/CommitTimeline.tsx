/** The timeline in Code, to choose one commit. */

import type { KeyboardEvent } from "react";
import type { Commits, ReviewMoment } from "../shared/api.ts";
import { between, describeCommit, findGaps, findOldReview, keyDelay, numberAfterKey } from "./timeline.ts";
import type { Gaps, Range } from "./timeline.ts";
import { Handle } from "./TimelineParts.tsx";
import { TimelineTrack, useTrack } from "./TimelineTrack.tsx";

type Props = {
  line: Commits;
  range: Range;
  commit: string;
  isLoading: boolean;
  hasNewCommits: boolean;
  reviews: ReviewMoment[];
  earlier: ReviewMoment | undefined;
  review: string;
  show: (commit: string, delay?: number) => void;
};

/** The line with one handle, and which commit it is on. */
export function CommitTimeline(props: Props) {
  const { line, range, commit, isLoading, hasNewCommits, reviews, earlier, review, show } = props;
  const { commits, tip } = line;
  const count = commits.length;
  const { to: chosen } = findGaps(line, { to: commit });

  /** Shows a commit, unless it is already there. */
  const choose = (number: number, delay?: number) => {
    if (number !== chosen) show(commits[number - 1].hash, delay);
  };
  const track = useTrack({
    line,
    chosen: between(chosen, chosen, count),
    oldReview: findOldReview(line, [range.from, earlier?.commit]),
    isSingle: true,
    choose: ({ to }: Gaps) => {
      choose(to);
      track.track.current?.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
      track.showCommit(to);
    },
  });
  const number = track.gaps.to;
  const words = describeCommit(line, number, hasNewCommits);

  /** Moves the handle with the keys. It loads a moment later, so you can go on. */
  function pressKey(event: KeyboardEvent) {
    const wanted = numberAfterKey(event.key, number, 1, count);
    if (wanted === undefined) return;
    event.preventDefault();
    const { to } = between(wanted, wanted, count);
    choose(to, keyDelay);
    track.showCommit(to);
  }

  return (
    <section className="timeline" aria-label="Commit to show">
      <TimelineTrack
        on={track}
        reviews={reviews}
        earlier={earlier}
        review={review}
        whatYouSee="Show the code at that commit"
        seeReview={(_, gap) => (gap > 0 ? () => choose(gap) : undefined)}
      >
        <Handle
          grip="one"
          left={track.place(number - 0.5)}
          label="Commit to show"
          number={number}
          least={1}
          most={count}
          words={`${number} of ${count}: ${commits[number - 1].subject}`}
          pressKey={pressKey}
          show={() => track.showCommit(number)}
          hide={track.hideHint}
        />
      </TimelineTrack>
      <p className="timeline-words muted" aria-live="polite" title={words}>
        {isLoading && "Loading: "}
        {words}
      </p>
      {number < count && (
        <button className="quiet" onClick={() => show(tip)}>Show newest</button>
      )}
    </section>
  );
}
