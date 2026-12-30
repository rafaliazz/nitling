/**
 * Finds the lines of a comment again after the code has changed.
 * If it isn't sure it says so. A comment on the wrong line is worse than one that lost its line.
 */

import { distance } from "../diff/lines.ts";
import type { Quote, QuotedLine } from "../diff/lines.ts";

export type Place = { lines: QuotedLine[]; below: QuotedLine | null; changed: boolean; isGuess?: boolean };

type Candidate = { lines: QuotedLine[]; neighbours: number; isSure: boolean; away: number };

type Placed = Quote & { id: string; commit?: string };

const linesToCompare = 6;

/** The place of every comment in a diff. */
export function findPlaces(
  quotes: Placed[],
  lines: QuotedLine[],
): Map<string, Place> {
  return new Map(quotes.map((quote) => [quote.id, findPlace(quote, lines)]));
}

/** The place of every comment in Code. */
export function findPlacesInFile(quotes: Placed[], file: QuotedLine[], commit: string): Map<string, Place> {
  return new Map(quotes.map((quote) => [quote.id, findPlaceInFile(quote, file, commit)]));
}

/**
 * At its own commit a comment stays on its line.
 * At another commit, at least half of the lines around it must be there too.
 */
function findPlaceInFile(quote: Placed, file: QuotedLine[], commit: string): Place {
  if (quote.lines.length === 0) return { lines: [], below: null, changed: false };

  const { lines: quoted, before, after } = newSide(quote);
  const own = quoted.map((line) => file[line.new! - 1]);
  const isStillThere = own.every((line, index) => line && isSameText(line, quoted[index]));
  if (quote.commit === commit && own.length > 0 && isStillThere) return exactPlace(own);

  const around = [...before, ...after].filter(hasWords).length;
  const sure = findSame(newSide(quote), file, isSameText)
    .filter(({ neighbours }) => (around > 0 ? neighbours * 2 >= around : quoted.some(hasWords)))
    .sort(bestFirst);
  if (sure.length > 0) return bestPlace(quote, sure);
  return { lines: quote.lines, below: findSurvivor(quote, file)?.below ?? null, changed: true };
}

/** Looks for the same lines, first with their neighbours and then without. */
function findPlace(quote: Quote, lines: QuotedLine[]): Place {
  if (quote.lines.length === 0) return { lines: [], below: null, changed: false };

  const candidates = [
    ...(quote.view !== "code" ? findSame(quote, lines, isSameLine) : []),
    ...findSame(newSide(quote), lines.filter(isNew), isSameText),
  ].sort(bestFirst);
  const sure = candidates.filter(({ isSure }) => isSure);
  if (sure.length > 0) return bestPlace(quote, sure);

  const survivor = findSurvivor(quote, lines);
  const [same] = candidates.sort((a, b) => a.away - b.away);
  if (same && quote.lines.some(hasWords) && (!survivor || same.away <= survivor.away)) return exactPlace(same.lines);
  return { lines: quote.lines, below: survivor?.below ?? null, changed: true };
}

/** The best place. It is only a guess when another place is just as good. */
function bestPlace(quote: Quote, sure: Candidate[]): Place {
  const [best] = sure;
  const { lines, below } = exactPlace(best.lines);
  const isElsewhere = (other: Candidate) => !other.lines.some((line) => best.lines.includes(line));
  const isGuess =
    best.away > 0 && sure.some((other) => isElsewhere(other) && other.neighbours === best.neighbours);
  return isGuess ? { lines: quote.lines, below, changed: true, isGuess } : { lines, below, changed: false };
}

/** Most neighbours first, and then the closest one. */
function bestFirst(a: Candidate, b: Candidate): number {
  return b.neighbours - a.neighbours || a.away - b.away;
}

/** A place where the lines are still the same. */
function exactPlace(lines: QuotedLine[]): Place {
  return { lines, below: lines[lines.length - 1], changed: false };
}

/** Every place with the same lines, and how many neighbours are there too. */
function findSame(
  { lines: quoted, before, after }: Quote,
  lines: QuotedLine[],
  isSame: (line: QuotedLine, now: QuotedLine) => boolean,
): Candidate[] {
  if (quoted.length === 0) return [];
  const hasNeighbours = [...before, ...after].some(hasWords);
  return lines.flatMap((_, start) => {
    const end = start + quoted.length;
    const place = lines.slice(start, end);
    if (!quoted.every((line, index) => place[index] && isSame(line, place[index]))) return [];
    const neighbours =
      countIn(before, lines.slice(Math.max(0, start - linesToCompare), start)) +
      countIn(after, lines.slice(end, end + linesToCompare));
    const isSure = neighbours > 0 || !hasNeighbours;
    return [{ lines: place, neighbours, isSure, away: distance(quoted[0], place[0]) }];
  });
}

/** When the lines are gone, a line next to them can still show where they were. */
function findSurvivor({ before, after }: Quote, lines: QuotedLine[]) {
  const closestFirst = [0, 1, 2].flatMap((away) => [
    { line: after[away], isAfter: true },
    { line: before[before.length - 1 - away], isAfter: false },
  ]);
  for (const { line, isAfter } of closestFirst) {
    if (!line || !hasWords(line)) continue;
    const [nearest] = lines
      .filter((now) => now.text === line.text)
      .sort((a, b) => distance(line, a) - distance(line, b));
    if (!nearest) continue;
    const below = isAfter ? (lines[lines.indexOf(nearest) - 1] ?? nearest) : nearest;
    return { below, away: distance(line, nearest) };
  }
  return undefined;
}

/** Only the new lines, because Code doesn't show removed ones. */
function newSide({ view, lines, before, after }: Quote): Quote {
  return { view, lines: lines.filter(isNew), before: before.filter(isNew), after: after.filter(isNew) };
}

/** How many of these lines are in the other list. Lines without words don't count. */
function countIn(quoted: QuotedLine[], lines: QuotedLine[]): number {
  return quoted.filter((line) => hasWords(line) && lines.some((now) => isSameText(line, now))).length;
}

/** A line like `}` is everywhere, so it says nothing about the place. */
function hasWords({ text }: QuotedLine): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Says if the line is in the new version. */
function isNew(line: QuotedLine): boolean {
  return line.new !== null;
}

/** Says if two lines have the same text. */
function isSameText(line: QuotedLine, now: QuotedLine): boolean {
  return line.text === now.text;
}

/** Also compares if the line is new, removed or unchanged. */
function isSameLine(line: QuotedLine, now: QuotedLine): boolean {
  return (
    isSameText(line, now) &&
    (now.old === null) === (line.old === null) &&
    (now.new === null) === (line.new === null)
  );
}
