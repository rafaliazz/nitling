/** The timeline above Changes, to choose from which commit to which commit you look. */

import type { KeyboardEvent } from "react";
import type { Commits, ReviewMoment } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";
import {
  beforeRebase,
  describeRange,
  findGaps,
  findOldReview,
  keyDelay,
  moveEnd,
  moveStart,
  numberAfterKey,
  rangeBetween,
} from "./timeline.ts";
import type { Gaps, Range } from "./timeline.ts";
import { Handle } from "./TimelineParts.tsx";
import { TimelineTrack, useTrack } from "./TimelineTrack.tsx";

type Props = {
  line: Commits;
  range: Range;
  isLoading: boolean;
  reviews: ReviewMoment[];
  earlier: ReviewMoment | undefined;
  review: string;
  away: boolean;
  show: (range: Range, delay?: number) => void;
};

/** The line with two handles, and what you see in words. */
export function Timeline(props: Props) {
  const { line, range, isLoading, reviews, earlier, review, away, show } = props;
  const { commits, tip } = line;
  const count = commits.length;
  const chosen = findGaps(line, range);
  const oldReview = findOldReview(line, [range.from, earlier?.commit]);

  const choose = (next: Gaps, delay?: number) => {
    if (next.from !== chosen.from || next.to !== chosen.to) show(rangeBetween(line, next, oldReview), delay);
  };
  const track = useTrack({ line, chosen, oldReview, choose });
  const { gaps, first, place, showCommit } = track;

  const isEverything = gaps.from === 0 && gaps.to === count;
  const isSince = gaps.to === count && range.from !== undefined && range.from === earlier?.commit;
  const words = describeRange(line, gaps, earlier, review);

  /** Moves a handle with the keys. It loads a moment later, so you can go on. */
  function pressKey(event: KeyboardEvent, grip: "start" | "end") {
    const wanted = numberAfterKey(event.key, gaps[grip === "start" ? "from" : "to"], first, count);
    if (wanted === undefined) return;
    event.preventDefault();
    const next = grip === "start" ? moveStart(gaps, wanted, first) : moveEnd(gaps, wanted, count);
    choose(next, keyDelay);
    showHandle(next, grip);
  }

  /** Shows which commit the handle is on. */
  function showHandle({ from, to }: Gaps, grip: "start" | "end") {
    if (grip === "end") showCommit(to);
    else if (from === beforeRebase) track.setHint({ at: from + 0.5, text: `Since your ${review}, before a rebase` });
    else showCommit(from + 1);
  }

  /** One of the two handles. A screen reader hears the commit it is on. */
  const handle = (grip: "start" | "end", label: string, number: number, least: number, most: number) => (
    <Handle
      grip={grip}
      left={place(gaps[grip === "start" ? "from" : "to"])}
      label={label}
      number={number}
      least={least}
      most={most}
      words={
        number === 0
          ? `Since your ${review}, before a rebase`
          : `${number} of ${count}: ${commits[number - 1].subject}`
      }
      pressKey={(event) => pressKey(event, grip)}
      show={() => showHandle(gaps, grip)}
      hide={track.hideHint}
    />
  );

  return (
    <section className={isEverything ? "timeline everything" : "timeline"} aria-label="Commits to show" inert={away}>
      <TimelineTrack
        on={track}
        reviews={reviews}
        earlier={earlier}
        review={review}
        whatYouSee="Show what changed since"
        seeReview={(commit, gap) => (gap < count ? () => show({ from: commit, to: tip }) : undefined)}
      >
        {handle("start", "First commit to show", gaps.from + 1, first + 1, gaps.to)}
        {handle("end", "Last commit to show", gaps.to, Math.max(gaps.from, 0) + 1, count)}
      </TimelineTrack>
      <p className="timeline-words muted" aria-live="polite" title={words}>
        {isLoading && "Loading: "}
        {words}
        {isSince && earlier && `, ${ago(earlier.at)}`}
        {line.cutOff && `. Only the newest ${count} are here, the first one includes all older ones`}
      </p>
      {!isEverything && (
        <button className="quiet" onClick={() => show({ to: tip })}>Show everything</button>
      )}
      {earlier && !isSince && (
        <button
          className="quiet"
          title={`You reviewed it ${ago(earlier.at)}`}
          onClick={() => show({ from: earlier.commit, to: tip })}
        >
          Since {review}
        </button>
      )}
    </section>
  );
}
