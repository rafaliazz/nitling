/** Which tab is open, and which file and commit Code shows. */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { rememberPlace } from "../navigation/keepPlace.ts";
import { codeAddress, goBetweenCommits, goTo, goToCode } from "../navigation/place.ts";
import type { Visit } from "../navigation/place.ts";
import type { Spot } from "../definitions/messages.ts";
import type { BranchDiff, Commits } from "../shared/api.ts";
import { keyDelay } from "../timeline/timeline.ts";

type Loaded = { diff?: BranchDiff; line?: Commits };
type Picked = { diff: BranchDiff | undefined; commit: string; delay: number };

export type CodeTabState = ReturnType<typeof useCodeTab>;

/**
 * Code lies over Changes instead of replacing it,
 * so going back keeps the place, the unfolded lines and half-written comments.
 */
export function useCodeTab(id: string, place: Visit, { diff, line }: Loaded) {
  const [codePlace, setCodePlace] = useState<Visit>();
  const [wanted, setWanted] = useState<{ text: string }>();
  const [leftDiff, setLeftDiff] = useState<{ comeBack: () => void }>();
  const [picked, setPicked] = useState<Picked>();
  const jumpAfterCode = useRef<() => void>(undefined);
  const typedIn = useRef<HTMLTextAreaElement>(undefined);
  const showsCode = place.inCode && diff !== undefined;
  const address = codeAddress(id, codePlace?.path, codePlace?.line);

  const isNewPlace =
    place.path !== codePlace?.path ||
    place.line !== codePlace.line ||
    place.jump !== codePlace.jump ||
    place.commit !== codePlace.commit;
  if (showsCode !== Boolean(leftDiff)) {
    setLeftDiff(showsCode ? { comeBack: rememberPlace() } : undefined);
    setPicked(place.commit ? { diff, commit: place.commit, delay: 0 } : undefined);
  }
  if (place.inCode && isNewPlace) {
    setCodePlace(place);
    if (place.commit) setPicked({ diff, commit: place.commit, delay: 0 });
  }
  const ownChoice = picked?.diff === diff ? picked : undefined;
  const commit = ownChoice?.commit ?? diff?.commit;

  useLayoutEffect(() => {
    if (!leftDiff) return;
    return () => {
      leftDiff.comeBack();
      requestAnimationFrame(() => {
        leftDiff.comeBack();
        jumpAfterCode.current?.();
        jumpAfterCode.current = undefined;
      });
    };
  }, [leftDiff]);

  useLayoutEffect(() => {
    const otherBox = typedIn.current;
    const focused = document.activeElement;
    typedIn.current = focused instanceof HTMLTextAreaElement ? focused : undefined;
    otherBox?.focus({ preventScroll: true });
  }, [showsCode]);

  useEffect(() => {
    document.documentElement.classList.toggle("shows-code", showsCode);
    return () => document.documentElement.classList.remove("shows-code");
  }, [showsCode]);

  const openInCode = useCallback((path: string, line = 0, quote = "") => goToCode(id, path, line, quote), [id]);

  /** Goes from a name to where it is made, at the same commit. Back returns to the name. */
  function goFrom(from: Spot, to: { path: string; line: number }) {
    goBetweenCommits({ ...from, id, inCode: showsCode }, { ...to, id, inCode: true, commit: from.commit });
  }

  /** Chooses a commit for Code only. The diff stays as it is. */
  function showCommit(commit: string, delay = 0) {
    setPicked({ diff, commit, delay });
  }

  /** Goes to the commit before or after this one. */
  function goToCommit(step: 1 | -1) {
    const commits = line?.commits ?? [];
    const next = commits[commits.findIndex(({ hash }) => hash === commit) + step];
    if (next) showCommit(next.hash, keyDelay);
  }

  /** Opens Code and searches for this text. */
  function findInCode(text: string) {
    goTo(address);
    setWanted({ text });
  }

  /** Does a jump in Changes. When Code is open it goes back first, and jumps after that. */
  function inChanges(jump: () => void) {
    if (!showsCode) return jump();
    jumpAfterCode.current = jump;
    goTo(`#${id}`);
  }

  return {
    showsCode,
    codePlace,
    address,
    commit,
    delay: ownChoice?.delay ?? 0,
    wanted,
    openInCode,
    goFrom,
    findInCode,
    showCommit,
    goToCommit,
    inChanges,
    switchTab: () => goTo(place.inCode ? `#${id}` : address),
  };
}
