/** Draws the files of a big diff one after another, so that the page can be used right away. */

import { flushSync } from "react-dom";

type Waiting = { path: string; card: Element; draw: () => void; showsOldVersion: boolean };

const waiting = new Map<string, Waiting>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Draws one file, and gives the browser a moment before the next one. */
function drawNext() {
  timer = undefined;
  const next = findClosest(findEmpty());
  if (!next) return;
  drawNow(next.path);
  timer = setTimeout(drawNext);
}

/**
 * Files close to the screen go first.
 * Otherwise a file above the one you read could still grow, and move the lines under your mouse.
 */
function findClosest(all: Waiting[]): Waiting | undefined {
  if (document.documentElement.classList.contains("shows-code")) return all[0];
  const distances = all.map(({ card }) => {
    const { top, bottom } = card.getBoundingClientRect();
    return Math.max(0, top - innerHeight, -bottom);
  });
  return all[distances.indexOf(Math.min(...distances))];
}

/** Draws one file right now, because a jump needs it. */
export function drawNow(path: string): boolean {
  const found = waiting.get(path);
  waiting.delete(path);
  if (found) flushSync(found.draw);
  return found !== undefined;
}

/** Draws all files that still wait, for a jump that can end in any of them. */
export function drawEverything() {
  const all = findEmpty();
  all.forEach(({ path }) => waiting.delete(path));
  if (all.length > 0) flushSync(() => all.forEach(({ draw }) => draw()));
}

/** The files that show nothing yet. One that still shows its old version is only drawn when somebody needs it. */
function findEmpty(): Waiting[] {
  return [...waiting.values()].filter(({ showsOldVersion }) => !showsOldVersion);
}

/** Puts a file in the row. Gives a function that takes it out again. */
export function drawLater(path: string, card: Element, draw: () => void, showsOldVersion: boolean): () => void {
  const added = { path, card, draw, showsOldVersion };
  waiting.set(path, added);
  timer ??= setTimeout(drawNext);
  return () => {
    if (waiting.get(path) === added) waiting.delete(path);
  };
}
