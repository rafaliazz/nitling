/** The search in Code, for file names and for text in all files. */

import { useEffect, useId, useMemo, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { askCode } from "../shared/api.ts";
import type { Match, SearchResult } from "../shared/api.ts";
import { FilePath } from "../diff/FileCard.tsx";
import { goToCode } from "../navigation/place.ts";

type Props = {
  branch: string;
  commit: string;
  files: string[];
  text: string;
  setText: (text: string) => void;
  box: RefObject<HTMLInputElement | null>;
};

type Found = { text: string; commit: string; result?: SearchResult; problem?: string };

const mostNames = 30;
const waitForTyping = 200;

/**
 * File names are found in the page, and text by the server.
 * It waits until you stop typing, and ignores an answer for an older text.
 */
export function CodeSearch({ branch, commit, files, text, setText, box }: Props) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<Found>();

  useEffect(() => {
    setActive(0);
    if (!text.trim()) return;
    let outdated = false;
    const timer = setTimeout(() => {
      askCode<SearchResult>(branch, { commit, ask: "search", text })
        .then((result) => !outdated && setFound({ text, commit, result }))
        .catch((error: Error) => !outdated && setFound({ text, commit, problem: error.message }));
    }, waitForTyping);
    return () => {
      outdated = true;
      clearTimeout(timer);
    };
  }, [branch, commit, text]);

  const names = useMemo(() => findNames(files, text), [files, text]);
  const current = found?.text === text && found.commit === commit ? found : undefined;
  const matches = current?.result?.matches ?? [];
  const shownNames = names.slice(0, mostNames);
  const choices: { path: string; line?: number }[] = [
    ...shownNames.map((path) => ({ path })),
    ...matches,
  ];

  useEffect(() => {
    document.getElementById(`${listId}${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  /** Opens the file or line at this place in the list. */
  function choose(index: number) {
    setActive(index);
    const choice = choices[index];
    if (choice) goToCode(branch, choice.path, choice.line);
  }

  /** The arrow keys move through the list. Escape empties the search. */
  function pressKey(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) setActive(Math.max(0, Math.min(choices.length - 1, active + step)));
    else if (event.key === "Enter") choose(active);
    else if (event.key === "Escape") setText("");
    else return;
    event.preventDefault();
  }

  const option = (index: number) => ({
    id: `${listId}${index}`,
    role: "option",
    "aria-selected": index === active,
    onClick: () => choose(index),
  });

  return (
    <>
      <input
        ref={box}
        type="search"
        role="combobox"
        aria-label="Search files and code"
        aria-expanded={text !== ""}
        aria-controls={listId}
        aria-activedescendant={choices.length > 0 ? `${listId}${active}` : undefined}
        placeholder="Search files and code"
        maxLength={200}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={pressKey}
      />
      {text.trim() && (
        <div className="search-results">
          <p className="muted" role="status">
            {current ? describe(names.length, matches.length) : "Searching…"}
          </p>
          {current?.result?.cutOff && <p className="search-warning">{current.result.cutOff}</p>}
          {current?.problem && <p className="problem" role="alert">{current.problem}</p>}
          <div id={listId} role="listbox" aria-label="Search results">
            {shownNames.map((path, index) => (
              <div key={path} className="found-file" title={path} {...option(index)}>
                <FilePath path={path} />
              </div>
            ))}
            {names.length > mostNames && (
              <p className="muted">Only the first {mostNames} file names are shown.</p>
            )}
            {matches.map((match, index) => (
              <div key={`${match.path} ${match.line}`} role="presentation">
                {match.path !== matches[index - 1]?.path && (
                  <p className="found-in" title={match.path}><FilePath path={match.path} /></p>
                )}
                <div className="found-line" title={match.text.trim()} {...option(shownNames.length + index)}>
                  <span className="muted">{match.line}</span>
                  <span><MarkedText match={match} text={text} /></span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** A found line with the text marked in it. A long start is cut off. */
function MarkedText({ match, text }: { match: Match; text: string }) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const [before, ...rest] = match.text.trimStart().split(new RegExp(`(${escaped})`, "i"));
  return (
    <>
      {before.length > 24 ? `…${before.slice(-16)}` : before}
      <mark>{rest[0]}</mark>
      {rest.slice(1).join("")}
    </>
  );
}

/** Files whose path has all the words. A match in the file name itself comes first. */
export function findNames(files: string[], text: string): string[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const inName = (path: string) => path.slice(path.lastIndexOf("/") + 1).toLowerCase().includes(words[0]);
  return files
    .filter((path) => words.every((word) => path.toLowerCase().includes(word)))
    .sort((a, b) => Number(inName(b)) - Number(inName(a)) || a.length - b.length);
}

/** How much was found, in words. */
function describe(names: number, lines: number): string {
  if (names + lines === 0) return "Nothing found. It may be hiding under another name.";
  return `${names === 1 ? "1 file name" : `${names} file names`}, ${lines === 1 ? "1 line" : `${lines} lines`}`;
}
