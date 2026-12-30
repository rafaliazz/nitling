/** The line with the dots, the review marks and the handles. */

import { useState } from "react";
import type { ReactNode } from "react";
import type { Commits, ReviewMoment } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";
import { beforeRebase } from "./timeline.ts";
import type { Gaps } from "./timeline.ts";
import { CommitHint, ReviewMark } from "./TimelineParts.tsx";
import { useTimelineDrag } from "./useTimelineDrag.ts";

type Hint = { at: number; text: ReactNode };

type TrackProps = {
  line: Commits;
  chosen: Gaps;
  oldReview: string | undefined;
  isSingle?: boolean;
  choose: (gaps: Gaps) => void;
};

export type Track = ReturnType<typeof useTrack>;

const widestHint = 380;

/** What both timelines share: dragging, the text that pops up, and where things are. */
export function useTrack({ line, chosen, oldReview, isSingle = false, choose }: TrackProps) {
  const [hint, setHint] = useState<Hint>();
  const { commits } = line;
  const count = commits.length;
  const first = oldReview ? beforeRebase : 0;
  const showCommit = (number: number) => {
    const text = <CommitHint commit={commits[number - 1]} />;
    setHint({ at: number - 0.5, text });
  };
  const hideHint = () => setHint(undefined);
  const { track, dragged, onTrack } = useTimelineDrag({
    gaps: chosen,
    first,
    count,
    isSingle,
    choose,
    showCommit,
    hideHint,
  });
  const place = (gap: number) => `${((gap - first) / (count - first)) * 100}%`;

  return {
    commits,
    oldReview,
    isSingle,
    first,
    gaps: dragged ?? chosen,
    place,
    track,
    onTrack,
    hint,
    setHint,
    showCommit,
    hideHint,
  };
}

type Props = {
  on: Track;
  reviews: ReviewMoment[];
  earlier: ReviewMoment | undefined;
  review: string;
  seeReview: (commit: string, gap: number) => (() => void) | undefined;
  whatYouSee: string;
  children: ReactNode;
};

/** Has an extra place at the start for a review from before a rebase. */
export function TimelineTrack({ on, reviews, earlier, review, seeReview, whatYouSee, children }: Props) {
  const { commits, oldReview, isSingle, first, gaps, place, track, onTrack, hint, setHint } = on;
  const slots = commits.length - first;
  const marks = commits.flatMap(({ hash }, index) => {
    const moment = reviews.findLast(({ commit }) => commit === hash);
    return moment ? [{ moment, gap: index + 1 }] : [];
  });
  if (oldReview && oldReview === earlier?.commit) marks.unshift({ moment: earlier, gap: beforeRebase });

  /** Says what you did at this mark and when. */
  function describeReview({ looksGood, at }: ReviewMoment, gap: number): string {
    if (gap === beforeRebase) return `This is your ${review}, before a rebase, ${ago(at)}`;
    return `${looksGood ? "You said it looks good here" : "You reviewed here"}, ${ago(at)}`;
  }

  /** Puts the text on the left or on the right, so that it stays on the screen. */
  function besidePoint(gap: number): React.CSSProperties {
    const { left, width } = track.current!.getBoundingClientRect();
    const x = ((gap - first) / slots) * width;
    const fits = left + x + widestHint < innerWidth;
    return fits ? { left: x - 16 } : { right: width - x - 16 };
  }

  return (
    <div
      ref={track}
      className="timeline-track"
      style={{ "--slots": slots, width: `min(${slots * 36}px, 50%)` } as React.CSSProperties}
      {...onTrack}
    >
      {!isSingle && (
        <span
          className="timeline-band"
          style={{ left: place(gaps.from), width: `${((gaps.to - gaps.from) / slots) * 100}%` }}
        />
      )}
      {commits.map(({ hash }, index) => (
        <span
          key={hash}
          className={index >= gaps.from && index < gaps.to ? "timeline-dot shown" : "timeline-dot"}
          style={{ left: place(index + 0.5) }}
        />
      ))}
      {marks.map(({ moment, gap }) => (
        <ReviewMark
          key={moment.commit}
          left={place(gap)}
          moment={moment}
          label={describeReview(moment, gap)}
          whatYouSee={whatYouSee}
          point={(text) => setHint(text ? { at: gap, text } : undefined)}
          press={seeReview(moment.commit, gap)}
        />
      ))}
      {children}
      {hint && (
        <div className="timeline-hint" style={{ maxWidth: widestHint, ...besidePoint(hint.at) }}>
          {hint.text}
        </div>
      )}
    </div>
  );
}
