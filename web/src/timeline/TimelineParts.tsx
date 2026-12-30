/** Small parts that are on both timelines. */

import type { KeyboardEvent } from "react";
import type { Commit, ReviewMoment } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";

/** What a commit is: its subject, its time and how many lines it changed. */
export function CommitHint({ commit: { hash, subject, at, lines } }: { commit: Commit }) {
  return (
    <>
      <strong>{subject}</strong>
      <span className="muted">
        <code>{hash.slice(0, 8)}</code> · {ago(at)}
        {lines ? (
          <>
            {" "}· <span className="added">+{lines.added}</span>{" "}
            <span className="removed">-{lines.removed}</span>
          </>
        ) : (
          " · a merge"
        )}
      </span>
    </>
  );
}

type MarkProps = {
  left: string;
  moment: ReviewMoment;
  label: string;
  whatYouSee: string;
  point: (text: string) => void;
  press: (() => void) | undefined;
};

/** The mark of a review. What it opens is different in Changes and in Code. */
export function ReviewMark({ left, moment, label, whatYouSee, point, press }: MarkProps) {
  return (
    <button
      className={moment.looksGood ? "timeline-mark good" : "timeline-mark"}
      style={{ left }}
      aria-label={press ? `${label}. ${whatYouSee}` : label}
      aria-disabled={!press}
      onClick={press}
      onPointerEnter={() => point(label)}
      onPointerLeave={() => point("")}
      onFocus={() => point(label)}
      onBlur={() => point("")}
    >
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d={moment.looksGood ? "M3 8.5l3.2 3.2L13 4.8" : "M2.5 3h11v7.5H8L5 13.5v-3H2.5z"} />
      </svg>
    </button>
  );
}

type HandleProps = {
  grip: string;
  left: string;
  label: string;
  number: number;
  least: number;
  most: number;
  words: string;
  pressKey: (event: KeyboardEvent) => void;
  show: () => void;
  hide: () => void;
};

/** A handle on the line. The keyboard and a screen reader see it as a slider. */
export function Handle({ grip, left, label, number, least, most, words, pressKey, show, hide }: HandleProps) {
  return (
    <div
      className={`timeline-handle ${grip}`}
      style={{ left }}
      data-grip={grip}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuenow={number}
      aria-valuetext={words}
      onKeyDown={pressKey}
      onFocus={show}
      onBlur={hide}
    />
  );
}
