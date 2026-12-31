/** The timeline above Changes, to choose from which commit to which commit you look. */

import type { KeyboardEvent } from "react";
import type { Commits, ReviewMoment } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";
import {
  beforeRebase,
  describeRange,
  findEnds,
  findOldReview,
  keyDelay,
  moveEnd,
  moveStart,
  numberAfterKey,
  rangeBetween,
} from "./timeline.ts";
import type { Ends, Range } from "./timeline.ts";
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

/** The line with an end on the first and on the last commit that you see, and what you see in words. */
export function Timeline(props: Props) {
  const { line, range, isLoading, reviews, earlier, review, away, show } = props;
  const { commits, tip } = line;
  const count = commits.length;
  const chosen = findEnds(line, range);
  const oldReview = findOldReview(line, [range.from, earlier?.commit]);

  const choose = (next: Ends, delay?: number) => {
    if (next.first !== chosen.first || next.last !== chosen.last) show(rangeBetween(line, next, oldReview), delay);
  };
  const track = useTrack({ line, chosen, oldReview, review, choose });
  const { ends, least, place, showCommit } = track;

  const isEverything = ends.first === 1 && ends.last === count;
  const isSince = ends.last === count && range.from !== undefined && range.from === earlier?.commit;
  const words = describeRange(line, ends, earlier, review);

  /** Moves an end with the keys. It loads a moment later, so you can go on. */
  function pressKey(event: KeyboardEvent, grip: "start" | "end") {
    const wanted = numberAfterKey(event.key, ends[grip === "start" ? "first" : "last"], least, count);
    if (wanted === undefined) return;
    event.preventDefault();
    const next = grip === "start" ? moveStart(ends, wanted, least) : moveEnd(ends, wanted, count);
    choose(next, keyDelay);
    showCommit(grip === "start" ? next.first : next.last);
  }

  /** One of the two ends. A screen reader hears the commit it is on. */
  const handle = (grip: "start" | "end", label: string, number: number, lowest: number, highest: number) => (
    <Handle
      grip={grip}
      left={place(number)}
      label={label}
      number={number}
      least={lowest}
      most={highest}
      words={
        number === beforeRebase
          ? `Since your ${review}, before a rebase`
          : `${number} of ${count}: ${commits[number - 1].subject}`
      }
      pressKey={(event) => pressKey(event, grip)}
      show={() => showCommit(number)}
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
        seeReview={(commit, reviewed) => (reviewed < count ? () => show({ from: commit, to: tip }) : undefined)}
      >
        {handle("start", "First commit to show", ends.first, least, ends.last)}
        {handle("end", "Last commit to show", ends.last, Math.max(ends.first, 1), count)}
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
          Since {review.replace(" ", "\u00a0")}
        </button>
      )}
    </section>
  );
}
