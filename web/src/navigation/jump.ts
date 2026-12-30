/**
 * Finds changes, files and lines on the page, and scrolls to them.
 * It looks at what is drawn, and not at the data.
 */

import type { SelectedLineRange, SelectionSide } from "@pierre/diffs";
import { drawNow } from "../diff/drawing.ts";
import { isOldLine, numbersIn } from "../diff/rows.ts";

export type Change = { path: string; range: SelectedLineRange };

type ChangeOnPage = Change & { first: Element; last: Element; lastOld: Element | undefined };

const landing = 172;
const underTopBar = 68;
const underFileHeader = 98;
const topOfFileOnScreen = 123;

/**
 * Goes to the next or previous change.
 * Files that aren't drawn yet are drawn one at a time, because drawing all of them takes seconds.
 */
export function nextChange(step: 1 | -1, last: Change | undefined): Change | undefined {
  const changes = findChanges();
  const line = underFileHeader + timelineHeight();
  const current = changes.findIndex((change) => isSameChange(change, last) && isOnScreen(change));
  const target =
    current >= 0
      ? changes[current + step]
      : step === 1
        ? changes.find(({ first }) => top(first) >= line)
        : changes.findLast(({ first }) => top(first) < line);
  const undrawn = findUndrawn(step, changes[current], target);
  if (undrawn && drawNow(undrawn)) return nextChange(step, last);
  if (target) scrollBy({ top: top(target.first) - landing - timelineHeight(), behavior: "instant" });
  return target;
}

/** The change you jumped to, if you still see it, or else the first one on the screen. */
export function changeToCommentOn(last: Change | undefined, isSameFile: boolean): Change | undefined {
  const lastOnPage = isSameFile && last && findChange(last);
  if (lastOnPage && isOnScreen(lastOnPage)) return last;
  const reallyChanged = findChanges().filter(isOnScreen);
  const onScreen = reallyChanged.length > 0 ? reallyChanged : findChanges(true).filter(isOnScreen);
  return onScreen.find((change) => isSameChange(change, last)) ?? onScreen[0];
}

/** Goes to the next or previous file that isn't folded. */
export function nextFile(step: 1 | -1) {
  const cards = findCards().filter((card) => !("folded" in card.dataset));
  const line = underTopBar + timelineHeight();
  const target =
    step === 1
      ? cards.find((card) => top(card) > line + 4)
      : cards.findLast((card) => top(card) < line - 4);
  if (target) goToCard(target);
}

/** Goes to the top of a file. */
export function goToFile(path: string) {
  const card = findCard(path);
  if (card) goToCard(card);
}

/** Goes to a line if it is on the page. The Back button returns from there. */
export function goToLine(path: string, line: number, side: SelectionSide): boolean {
  const rows = findCard(path)?.querySelector("diffs-container")?.shadowRoot;
  const isRemoved = side === "deletions";
  const row = [...(rows?.querySelectorAll(`[data-column-number="${line}"]`) ?? [])].find(
    (one) => isOldLine(one) === isRemoved,
  );
  if (!row) return false;
  history.pushState(history.state, "");
  scrollBy({ top: top(row) - innerHeight / 2, behavior: "instant" });
  return true;
}

/**
 * Remembers which file you see, and gives a function that goes back to it.
 * Use it around a change of the diff, so you stay where you were.
 */
export function rememberFile(): () => void {
  const path = fileOnScreen();
  const card = path && findCard(path);
  const showsCode = document.documentElement.classList.contains("shows-code");
  if (!card || showsCode || scrollY === 0) return () => {};
  const before = Math.max(top(card), underTopBar + timelineHeight());
  return () => {
    const same = findCard(path);
    if (same) scrollBy({ top: top(same) - before, behavior: "instant" });
    else scrollTo({ top: 0, behavior: "instant" });
  };
}

/** How much room the timeline takes. Every jump has to stop below it. */
export function timelineHeight(): number {
  return document.querySelector<HTMLElement>(".timeline")?.offsetHeight ?? 0;
}

/** The file at the top of the screen. */
export function fileOnScreen(): string | undefined {
  const cards = findCards();
  const line = topOfFileOnScreen + timelineHeight();
  return (cards.findLast((card) => top(card) <= line) ?? cards[0])?.dataset.path;
}

/** The next one of these elements from top to bottom, and then the first one again. */
export function nextOf(ids: string[], last: string | undefined): string | undefined {
  const sorted = ids
    .flatMap((id) => document.getElementById(id) ?? [])
    .sort((a, b) => top(a) - top(b))
    .map(({ id }) => id);
  return sorted[(sorted.indexOf(last ?? "") + 1) % sorted.length];
}

/** Scrolls until the file is right below the bars. */
function goToCard(card: Element) {
  scrollBy({ top: top(card) - underTopBar - timelineHeight(), behavior: "instant" });
}

/** All files on the page. */
function findCards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("main [data-path]")];
}

/** One file on the page. */
export function findCard(path: string): HTMLElement | undefined {
  return findCards().find((card) => card.dataset.path === path);
}

/**
 * Changed lines that follow each other are one change. Moved lines count only when asked.
 * In a Markdown page, the marked parts are the changes.
 */
function findChanges(withMoved = false): ChangeOnPage[] {
  return findCards().flatMap((card) => {
    const isPage = card.querySelector(".markdown-page");
    const changes: Element[][] = [];
    let wasChange = false;
    for (const row of isPage ? card.querySelectorAll(".page-part") : numbersIn(card)) {
      const isQuiet = !withMoved && row.hasAttribute("data-moved");
      const type = row.getAttribute("data-line-type") ?? "";
      const isChange = !isQuiet && (type.startsWith("change") || row.hasAttribute("data-changed"));
      if (isChange && wasChange) changes.at(-1)!.push(row);
      else if (isChange) changes.push([row]);
      wasChange = isChange;
    }
    return changes.map((rows) => describeChange(card.dataset.path!, rows));
  });
}

/** Finds a change again, because its rows can be drawn again in the meantime. */
function findChange({ path, range }: Change): ChangeOnPage | undefined {
  const rows = findCard(path)?.querySelector("diffs-container")?.shadowRoot;
  const findRow = (line: number, side: SelectionSide | undefined) => {
    const type = side === "deletions" ? "change-deletion" : "change-addition";
    return rows?.querySelector(`[data-column-number="${line}"][data-line-type="${type}"]`);
  };
  const first = findRow(range.start, range.side);
  const last = findRow(range.end, range.endSide ?? range.side);
  if (!first || !last) return undefined;
  const all = numbersIn(findCard(path));
  return { path, range, first, last, lastOld: lastOldOf(all.slice(all.indexOf(first), all.indexOf(last) + 1)) };
}

/** A file on the way to the next change that isn't drawn yet, or still has to be drawn again. It can have a change too. */
function findUndrawn(step: 1 | -1, from: Change | undefined, to: Change | undefined): string | undefined {
  const line = underFileHeader + timelineHeight();
  const cards = step === 1 ? findCards() : findCards().reverse();
  const isAhead = (card: Element) => (step === 1 ? card.getBoundingClientRect().bottom >= line : top(card) < line);
  const start = cards.findIndex((card) => (from ? card.dataset.path === from.path : isAhead(card)));
  const end = to ? cards.findIndex((card) => card.dataset.path === to.path) : cards.length;
  if (start === -1) return undefined;
  return cards.slice(start, end + 1).find((card) => card.ariaBusy)?.dataset.path;
}

/** A change by its rows. */
function describeChange(path: string, rows: Element[]): ChangeOnPage {
  const [first, last] = [rows[0], rows.at(-1)!];
  const range = {
    start: lineNumber(first),
    side: side(first),
    end: Number(last.getAttribute("data-last") ?? lineNumber(last)),
    endSide: side(last),
  };
  return { path, range, first, last, lastOld: lastOldOf(rows) };
}

/** The last removed line. Side by side, it can be lower on the page than the last new line. */
function lastOldOf(rows: Element[]): Element | undefined {
  return rows.findLast((row) => side(row) === "deletions");
}

/** The line number of a row, or the first line of a part in a Markdown page. */
function lineNumber(row: Element): number {
  return Number(row.getAttribute("data-first") ?? row.getAttribute("data-column-number"));
}

/** The old or the new side. */
function side(row: Element): SelectionSide {
  return row.getAttribute("data-line-type") === "change-deletion" ? "deletions" : "additions";
}

/** Two changes are the same when they start at the same line. */
function isSameChange({ path, range }: Change, other: Change | undefined): boolean {
  return path === other?.path && range.start === other.range.start && range.side === other.range.side;
}

/** Says if you can see it below the bars. */
function isOnScreen({ first, last, lastOld = last }: ChangeOnPage): boolean {
  const bottom = Math.max(last.getBoundingClientRect().bottom, lastOld.getBoundingClientRect().bottom);
  return bottom > underFileHeader + timelineHeight() && top(first) < innerHeight - 40;
}

/** How far an element is from the top of the screen. */
function top(element: Element): number {
  return element.getBoundingClientRect().top;
}
