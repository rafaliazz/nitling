/**
 * Ctrl+click on a name: goes to where it is made, or shows a list.
 * Nothing is added to the lines. The page itself finds the word under the mouse.
 */

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { CodeTabState } from "../code/useCodeTab.ts";
import { goKey, holdsGoKey } from "../navigation/goKey.ts";
import { useKeys } from "../navigation/keys.ts";
import type { Jumps } from "../navigation/useJumps.ts";
import type { BranchDiff } from "../shared/api.ts";
import type { Place } from "./find.ts";
import { findAnywhere } from "./findAnywhere.ts";
import type { Result } from "./findAnywhere.ts";
import type { Spot } from "./messages.ts";
import { PlaceList } from "./PlaceList.tsx";
import { selectedWord, wordUnder } from "./wordAt.ts";
import type { Word } from "./wordAt.ts";

type Props = { branch: string; diff: BranchDiff | undefined; code: CodeTabState; jumps: Jumps };
type Start = { spot: Spot; pathOnPage: string; isRemoved: boolean };
type Shown = { at: DOMRect; from: Start; result: Exclude<Result, { go: Place }> };

const quickAnswer = 150;
const noOldSide = "After a rebase the old side isn't a commit, so names in it can't be looked up.";

/** The line under the name, the note and the list. */
export function GoToDefinition({ branch, diff, code, jumps }: Props) {
  const [underlined, setUnderlined] = useState<DOMRect>();
  const [shown, setShown] = useState<Shown>();
  const mouse = useRef({ clientX: 0, clientY: 0, isKeyDown: false });
  const pressed = useRef<Word>(undefined);
  const latest = useRef(0);

  /** Where the word is: the branch, the commit, the file and the line. */
  function startOf({ row, line, column, isRemoved }: Word): Start | undefined {
    const host = (row.getRootNode() as ShadowRoot).host;
    const inCode = host.closest<HTMLElement>("[data-code-path]");
    if (inCode) {
      const { codePath = "", codeCommit = "" } = inCode.dataset;
      const spot = { branch, commit: codeCommit, path: codePath, line, column };
      return { spot, pathOnPage: codePath, isRemoved: false };
    }
    const pathOnPage = host.closest<HTMLElement>("[data-path]")?.dataset.path ?? "";
    const file = diff?.files.find(({ path }) => path === pathOnPage);
    if (!diff || !file) return undefined;
    const path = isRemoved ? (file.oldPath ?? file.path) : file.path;
    const commit = isRemoved ? (diff.oldCommit ?? "") : diff.commit;
    return { spot: { branch, commit, path, line, column }, pathOnPage, isRemoved };
  }

  /** Looks the word up. An answer that comes after you did something else is dropped. */
  async function lookUp(word: Word | undefined) {
    const from = word && startOf(word);
    if (!word || !from) return;
    const number = ++latest.current;
    const at = word.range.getBoundingClientRect();
    const show = (result: Shown["result"]) => setShown({ at, from, result });
    setUnderlined(undefined);
    setShown(undefined);
    if (!from.spot.commit) return show({ note: noOldSide });
    const timer = setTimeout(() => number === latest.current && show({ note: "Looking…" }), quickAnswer);
    const result = await findAnywhere(from.spot, word.text).catch((error: Error) => ({ note: error.message }));
    clearTimeout(timer);
    if (number !== latest.current) return;
    if ("go" in result) goTo(result.go, from);
    else show(result);
  }

  /** Scrolls to the place if it is on this page, or else opens it in Code. */
  function goTo(place: Place, { spot, pathOnPage, isRemoved }: Start) {
    setShown(undefined);
    if (place.path === spot.path && jumps.goToLineOnPage(pathOnPage, place.line, isRemoved)) return;
    code.goFrom(spot, place);
  }

  /** Drops the answer that is still on its way, and closes the list. */
  function forget() {
    latest.current += 1;
    setShown(undefined);
  }

  /** Draws a line under the name you can go to, while you hold the key. */
  const underline = useEffectEvent((isKeyDown: boolean) => {
    mouse.current.isKeyDown = isKeyDown;
    const box = isKeyDown ? wordUnder(mouse.current)?.range.getBoundingClientRect() : undefined;
    setUnderlined(box);
    document.documentElement.classList.toggle("can-go", box !== undefined);
  });
  /** Looks the name up, and stops the click from doing anything else. */
  const click = useEffectEvent((event: MouseEvent) => {
    const word = isGoing(event) ? wordUnder(event) : undefined;
    if (!word || !isSameWord(word, pressed.current)) return;
    event.preventDefault();
    event.stopPropagation();
    underline(false);
    lookUp(word);
  });
  /** Drops the answer when you do something else, except in our own list. */
  const cancel = useEffectEvent((event: Event) => {
    if (!isInOwnBox(event)) forget();
  });

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const { clientX, clientY, buttons } = event;
      mouse.current = { clientX, clientY, isKeyDown: holdsGoKey(event) };
      underline(mouse.current.isKeyDown && buttons === 0);
    };
    /** Any key but Ctrl or Cmd means that you went on with something else, so the answer is dropped. */
    const key = (event: KeyboardEvent) => {
      if (event.key === goKey) underline(event.type === "keydown");
      else if (event.type === "keydown") cancel(event);
    };
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches("input, textarea")) cancel(event);
    };
    const pressWord = (event: MouseEvent) => {
      pressed.current = isGoing(event) ? wordUnder(event) : undefined;
      if (pressed.current) event.preventDefault();
    };
    const stop = () => underline(false);
    /** Closes the list but keeps the lookup, because the page also scrolls while it draws files. */
    const scroll = (event: Event) => {
      if (isInOwnBox(event)) return;
      underline(mouse.current.isKeyDown);
      setShown(undefined);
    };
    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener("pointermove", move, { signal });
    document.addEventListener("keydown", key, { signal, capture: true });
    document.addEventListener("keyup", key, { signal });
    document.addEventListener("mousedown", pressWord, { signal, capture: true });
    document.addEventListener("click", click, { signal, capture: true });
    document.addEventListener("pointerdown", cancel, { signal, capture: true });
    document.addEventListener("wheel", cancel, { signal, capture: true, passive: true });
    document.addEventListener("input", cancel, { signal, capture: true });
    document.addEventListener("focusin", focus, { signal });
    document.addEventListener("scroll", scroll, { signal, capture: true });
    window.addEventListener("popstate", cancel, { signal });
    window.addEventListener("blur", stop, { signal });
    return () => {
      listening.abort();
      document.documentElement.classList.remove("can-go");
    };
  }, []);

  useKeys({ d: () => lookUp(selectedWord()), f12: () => lookUp(selectedWord()) });

  if (!shown) {
    if (!underlined) return null;
    const { left, bottom, width } = underlined;
    return <div className="name-line" style={{ left, top: bottom - 2, width }} />;
  }
  const { at, from, result } = shown;
  if ("note" in result) {
    const left = Math.min(at.left, document.body.clientWidth - 370);
    return <p className="name-note" role="status" style={{ left, top: at.bottom + 4 }}>{result.note}</p>;
  }
  return <PlaceList {...result} at={at} choose={(place) => goTo(place, from)} close={forget} />;
}

/** Says if this click means "go to the definition". */
function isGoing(event: MouseEvent): boolean {
  return event.button === 0 && holdsGoKey(event) && !event.altKey && !event.shiftKey;
}

/** Says if the mouse went up on the same word where it went down. */
function isSameWord(one: Word, other: Word | undefined): boolean {
  return one.text === other?.text && one.line === other.line && one.column === other.column;
}

/** Says if something happened in our own list. */
function isInOwnBox(event: Event): boolean {
  return event.composedPath().some((part) => part instanceof Element && part.matches(".place-list"));
}
