/** From a click to an answer, for every kind of file. */

import { askCode } from "../shared/api.ts";
import type { SearchResult } from "../shared/api.ts";
import { findPlaces } from "./askWorker.ts";
import type { Place } from "./find.ts";
import { findGrammar } from "./grammars.ts";
import type { Spot } from "./messages.ts";

export type Result = { go: Place } | { title: string; places: Place[]; cutOff: boolean } | { note: string };

/** Uses the rules of the language, or searches the word as text when there are none. */
export async function findAnywhere(spot: Spot, word: string): Promise<Result> {
  if (!findGrammar(spot.path)) return findText(spot, word);
  const answer = await findPlaces(spot);
  switch (answer.found) {
    case "one":
      return { go: answer.place };
    case "some":
      return { title: "Not sure. The best guess is first", ...answer };
    case "uses":
      if (answer.places.length === 0 && !answer.cutOff) return { note: "Made here. Nothing else uses it." };
      return { title: `Made here. ${count(answer.places.length, "use", answer.cutOff)}`, ...answer };
    case "outside":
      return { note: answer.from ? `Made in ${answer.from}, not in this repo.` : "Not made in this repo." };
    case "nothing":
      return findText(spot, word);
  }
}

/** Searches the word as text in all files. */
async function findText({ branch, commit, path, line }: Spot, text: string): Promise<Result> {
  const { matches, cutOff } = await askCode<SearchResult>(branch, { commit, ask: "search", text, word: true });
  const others = matches.filter((match) => match.path !== path || match.line !== line);
  if (others.length === 0) return { note: `“${text}” is nowhere else in this commit.` };
  const places = others.map((match): Place => ({ ...match, text: match.text.trim(), column: 0, kind: "text" }));
  return { title: `“${text}” as text, on ${count(places.length, "line", cutOff !== null)}`, places, cutOff: cutOff !== null };
}

/** "3 uses", or "at least 3 uses" when not everything was searched. */
function count(number: number, name: string, isPart: boolean): string {
  return `${isPart ? "at least " : ""}${number} ${name}${number === 1 ? "" : "s"}`;
}
