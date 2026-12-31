/**
 * Works out which commits are chosen on the timeline.
 * A commit has a number, from 1 for the oldest. Both ends are on a commit that you see.
 */

import type { Commits, ReviewMoment } from "../shared/api.ts";

export type Range = { from?: string; to: string };

export type Ends = { first: number; last: number };

/** What you hold: an end, the part between them, a new part, or the one commit in Code. */
export type Grip = "start" | "end" | "both" | "new" | "one";

/** The place before the first commit, for a review from before a rebase. */
export const beforeRebase = 0;
export const keyDelay = 200;

/** Finds the first and the last commit of a part. An unknown start is from before a rebase. */
export function findEnds({ commits }: Commits, { from, to }: Range): Ends {
  const numberOf = (commit: string) => commits.findIndex(({ hash }) => hash === commit) + 1;
  const reviewed = from ? numberOf(from) : 0;
  return { first: from && !reviewed ? beforeRebase : reviewed + 1, last: numberOf(to) };
}

/** Turns the ends back into a part, which starts after the commit before it. */
export function rangeBetween({ commits }: Commits, { first, last }: Ends, oldReview?: string): Range {
  const from = first === beforeRebase ? oldReview : commits[first - 2]?.hash;
  return { from, to: commits[last - 1].hash };
}

/** A review of a commit that isn't in the list any more, for example after a rebase. */
export function findOldReview({ commits }: Commits, candidates: (string | undefined)[]): string | undefined {
  return candidates.find((review) => review && !commits.some(({ hash }) => hash === review));
}

/** Where an arrow key, Home or End goes. */
export function numberAfterKey(key: string, now: number, first: number, last: number): number | undefined {
  return {
    ArrowLeft: now - 1,
    ArrowDown: now - 1,
    ArrowRight: now + 1,
    ArrowUp: now + 1,
    Home: first,
    End: last,
  }[key];
}

/** Moves the start, but never past the end. */
export function moveStart({ last }: Ends, wanted: number, least: number): Ends {
  return { first: clamp(wanted, least, last), last };
}

/** Moves the end, but never past the start. */
export function moveEnd({ first }: Ends, wanted: number, count: number): Ends {
  return { first, last: clamp(wanted, Math.max(first, 1), count) };
}

/** Moves both, and stops at the ends of the line. */
export function moveBoth({ first, last }: Ends, step: number, count: number): Ends {
  const possible = clamp(step, 1 - first, count - last);
  return { first: first + possible, last: last + possible };
}

/** The part from one commit to another, also backwards. Only the start can be before the first commit. */
export function between(one: number, other: number): Ends {
  return { first: Math.min(one, other), last: Math.max(one, other, 1) };
}

/**
 * What you choose when you drag from one place to another, and the commit under what you hold.
 * An end that goes past the other end takes its place.
 */
export function dragTo(grip: Grip, ends: Ends, from: number, to: number, least: number, count: number) {
  if (grip === "both") {
    const moved = moveBoth(ends, Math.round(to - from), count);
    return { ends: moved, held: clamp(Math.round(to), moved.first, moved.last) };
  }
  if (grip === "start" || grip === "end") {
    const [held, other] = grip === "start" ? [ends.first, ends.last] : [ends.last, ends.first];
    const now = clamp(held + Math.round(to - from), other === beforeRebase ? 1 : least, count);
    return { ends: between(other, now), held: now };
  }
  const now = clamp(Math.round(to), least, count);
  return { ends: between(grip === "one" ? now : clamp(Math.round(from), least, count), now), held: now };
}

/** The commit that you point at. An end names its own commit, also when the mouse is a few commits beside it. */
export function pointAt(grip: Grip | undefined, ends: Ends, at: number, least: number, count: number): number {
  if (grip === "start") return ends.first;
  return grip === "end" ? ends.last : clamp(Math.round(at), least, count);
}

/** Makes the part longer, so that this commit is in it. */
export function stretch({ first, last }: Ends, commit: number): Ends {
  return { first: Math.min(first, commit), last: Math.max(last, commit) };
}

/** Says in words which commits you see. */
export function describeRange(
  { commits, cutOff }: Commits,
  { first, last }: Ends,
  earlier: ReviewMoment | undefined,
  review: string,
): string {
  const count = commits.length;
  const lastName = quoted(commits[last - 1].subject);
  if (first === beforeRebase) {
    const start = `your ${review}, before a rebase`;
    return last === count ? `What changed since ${start}` : `What changed from ${start}, to ${lastName}`;
  }
  if (first === 1 && last === count) {
    if (cutOff) return "Everything";
    return count === 1 ? "The only commit" : `All ${count} commits`;
  }
  const some = `${last - first + 1} of ${count} commits`;
  if (last === count && commits[first - 2]?.hash === earlier?.commit) return `${some}: since your ${review}`;
  if (first === last) return `Commit ${last} of ${count}: ${lastName}`;
  return `${some}: from ${quoted(commits[first - 1].subject)} to ${lastName}`;
}

/** Says in words which commit you see in Code. */
export function describeCommit({ commits, cutOff }: Commits, number: number, hasNewCommits: boolean): string {
  const subject = quoted(commits[number - 1].subject);
  const isNewest = number === commits.length && !hasNewCommits;
  if (cutOff) return `${isNewest ? "The newest commit" : `Commit ${number} of the newest ${commits.length}`}: ${subject}`;
  return `Commit ${number} of ${commits.length}${isNewest ? ", the newest" : ""}: ${subject}`;
}

/** Puts quotes around the subject of a commit. */
function quoted(subject: string): string {
  return `“${subject}”`;
}

/** Keeps a number between two others. */
function clamp(number: number, least: number, most: number): number {
  return Math.max(least, Math.min(most, number));
}
