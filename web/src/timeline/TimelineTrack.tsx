/** The line with the dots, the review marks and the handles. */

import { useState } from "react";
import type { ReactNode } from "react";
import type { Commits, ReviewMoment } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";
import { beforeRebase } from "./timeline.ts";
import type { Ends } from "./timeline.ts";
import { CommitHint, ReviewMark } from "./TimelineParts.tsx";
import { useTimelineDrag } from "./useTimelineDrag.ts";

type Hint = { at: number; text: ReactNode };

type TrackProps = {
  line: Commits;
  chosen: Ends;
  oldReview: string | undefined;
  review: string;
  isSingle?: boolean;
  choose: (ends: Ends) => void;
};

export type Track = ReturnType<typeof useTrack>;

const widestHint = 380;

/** What both timelines share: dragging, the text that pops up, and where things are. */
export function useTrack({ line, chosen, oldReview, review, isSingle = false, choose }: TrackProps) {
  const [shownHint, setShownHint] = useState<Hint & { line: Commits }>();
  const { commits } = line;
  const count = commits.length;
  const least = oldReview ? beforeRebase : 1;
  const slots = count - least + 1;
  /** The text belongs to these commits, so it goes away when they change. */
  const setHint = (hint: Hint) => setShownHint({ ...hint, line });
  const hideHint = () => setShownHint(undefined);
  const showCommit = (number: number) => {
    const text =
      number === beforeRebase ? `Since your ${review}, before a rebase` : <CommitHint commit={commits[number - 1]} />;
    setHint({ at: number, text });
  };
  const { track, dragged, onTrack } = useTimelineDrag({
    line,
    ends: chosen,
    least,
    isSingle,
    choose,
    showCommit,
    hideHint,
  });
  const share = (number: number) => (number - least + 0.5) / slots;
  const place = (number: number) => `${share(number) * 100}%`;

  return {
    commits,
    oldReview,
    isSingle,
    least,
    slots,
    ends: dragged ?? chosen,
    share,
    place,
    track,
    onTrack,
    hint: shownHint?.line === line ? shownHint : undefined,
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
  seeReview: (commit: string, reviewed: number) => (() => void) | undefined;
  whatYouSee: string;
  children: ReactNode;
};

/** Has an extra place at the start for a review from before a rebase. Another review is after its commit. */
export function TimelineTrack({ on, reviews, earlier, review, seeReview, whatYouSee, children }: Props) {
  const { commits, oldReview, isSingle, slots, ends, share, place, track, onTrack, hint, setHint, hideHint } = on;
  const marks = commits.flatMap(({ hash }, index) => {
    const moment = reviews.findLast(({ commit }) => commit === hash);
    return moment ? [{ moment, reviewed: index + 1, at: index + 1.5 }] : [];
  });
  if (oldReview && oldReview === earlier?.commit) {
    marks.unshift({ moment: earlier, reviewed: beforeRebase, at: beforeRebase });
  }

  /** Says what you did at this mark and when. */
  function describeReview({ looksGood, at }: ReviewMoment, reviewed: number): string {
    if (reviewed === beforeRebase) return `This is your ${review}, before a rebase, ${ago(at)}`;
    return `${looksGood ? "You said it looks good here" : "You reviewed here"}, ${ago(at)}`;
  }

  /** Puts the text on the left or on the right, so that it stays on the screen. */
  function besidePoint(at: number): React.CSSProperties {
    const { left, width } = track.current!.getBoundingClientRect();
    const x = share(at) * width;
    const fits = left + x + widestHint < document.body.clientWidth;
    return fits ? { left: x - 16 } : { right: width - x - 16 };
  }

  /** How far the place to grab reaches over the chosen part, so that a short part keeps a middle to drag. */
  const inward = ends.first === ends.last ? "12px" : `min(12px, ${((ends.last - ends.first) / slots / 3) * 100}cqi)`;

  return (
    <div
      ref={track}
      className="timeline-track"
      style={{ "--slots": slots, "--inward": inward, width: `min(${slots * 36}px, 50%)` } as React.CSSProperties}
      {...onTrack}
    >
      {!isSingle && (
        <span
          className="timeline-band"
          style={{ left: place(ends.first), width: `${((ends.last - ends.first) / slots) * 100}%` }}
        />
      )}
      {commits.map(({ hash }, index) => (
        <span
          key={hash}
          className={index + 1 >= ends.first && index < ends.last ? "timeline-dot shown" : "timeline-dot"}
          style={{ left: place(index + 1) }}
        />
      ))}
      {marks.map(({ moment, reviewed, at }) => (
        <ReviewMark
          key={moment.commit}
          left={place(at)}
          moment={moment}
          label={describeReview(moment, reviewed)}
          whatYouSee={whatYouSee}
          point={(text) => (text ? setHint({ at, text }) : hideHint())}
          press={seeReview(moment.commit, reviewed)}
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
