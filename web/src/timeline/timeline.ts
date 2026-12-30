/**
 * Works out which commits are chosen on the timeline.
 * A gap is a place between two commits. Gap 0 is before the first one.
 */

import type { Commits, ReviewMoment } from "../shared/api.ts";

export type Range = { from?: string; to: string };

export type Gaps = { from: number; to: number };

export const beforeRebase = -1;
export const keyDelay = 200;

/** Turns two commits into places on the line. An unknown start is from before a rebase. */
export function findGaps({ commits }: Commits, { from, to }: Range): Gaps {
  const after = (commit: string) => commits.findIndex(({ hash }) => hash === commit) + 1;
  return { from: from ? after(from) || beforeRebase : 0, to: after(to) };
}

/** Turns places on the line back into commits. */
export function rangeBetween({ commits }: Commits, { from, to }: Gaps, oldReview?: string): Range {
  const start = from === beforeRebase ? oldReview : commits[from - 1]?.hash;
  return { from: start, to: commits[to - 1].hash };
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
export function moveStart({ to }: Gaps, wanted: number, first: number): Gaps {
  return { from: clamp(wanted, first, to - 1), to };
}

/** Moves the end, but never past the start. */
export function moveEnd({ from }: Gaps, wanted: number, count: number): Gaps {
  return { from, to: clamp(wanted, Math.max(from, 0) + 1, count) };
}

/** Moves both, and stops at the ends of the line. */
export function moveBoth({ from, to }: Gaps, step: number, count: number): Gaps {
  const possible = clamp(step, -from, count - to);
  return { from: from + possible, to: to + possible };
}

/** The part from one commit to another, also when you drag backwards. */
export function between(one: number, other: number, count: number): Gaps {
  const first = clamp(Math.min(one, other), 1, count);
  const last = clamp(Math.max(one, other), 1, count);
  return { from: first - 1, to: last };
}

/** Makes the part longer, so that this commit is in it. */
export function stretch({ from, to }: Gaps, commit: number): Gaps {
  return { from: Math.min(from, commit - 1), to: Math.max(to, commit) };
}

/** Says if exactly one commit is chosen. */
export function isSingle({ from, to }: Gaps): boolean {
  return from >= 0 && to - from === 1;
}

/** Says in words which commits you see. */
export function describeRange(
  { commits, cutOff }: Commits,
  { from, to }: Gaps,
  earlier: ReviewMoment | undefined,
  review: string,
): string {
  const count = commits.length;
  const last = quoted(commits[to - 1].subject);
  if (from === beforeRebase) {
    const start = `your ${review}, before a rebase`;
    return to === count ? `What changed since ${start}` : `What changed from ${start}, to ${last}`;
  }
  if (from === 0 && to === count) {
    if (cutOff) return "Everything";
    return count === 1 ? "The only commit" : `All ${count} commits`;
  }
  const some = `${to - from} of ${count} commits`;
  if (to === count && commits[from - 1]?.hash === earlier?.commit) return `${some}: since your ${review}`;
  if (to - from === 1) return `Commit ${to} of ${count}: ${last}`;
  return `${some}: from ${quoted(commits[from].subject)} to ${last}`;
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
