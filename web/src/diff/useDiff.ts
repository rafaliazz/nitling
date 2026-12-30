/** Loads the diff of a branch and keeps the last twelve, so that going back is fast. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadCommits, loadDiff, loadReviews } from "../shared/api.ts";
import type { BranchDiff, Commits } from "../shared/api.ts";
import { endOfComposing } from "../conversation/typing.ts";
import { rememberFile } from "../navigation/jump.ts";
import type { View } from "./lines.ts";
import type { Range } from "../timeline/timeline.ts";

type Shown = { line: Commits; range: Range; diff: BranchDiff };

const mostKept = 12;
const kept = new Map<string, Shown>();

export type LoadedDiff = ReturnType<typeof useDiff>;

/** Shows a diff you saw before at once, and still asks the server if it is right. */
export function useDiff(id: string, tip: string | null) {
  const [shown, setShown] = useState(() => stillRight(id, tip));
  const [wanted, setWanted] = useState<Range>();
  const [problem, setProblem] = useState("");
  const [isConfirmed, setIsConfirmed] = useState(false);
  const latestRequest = useRef(0);
  const comeBack = useRef(() => {});

  /**
   * Loads a part of the branch, or the newest version without a range.
   * Only the last request counts. A new diff waits until a half-typed character is finished.
   */
  async function show(range?: Range, delay = 0) {
    const request = ++latestRequest.current;
    const isOutdated = () => request !== latestRequest.current;
    setWanted(range);
    setIsConfirmed(false);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    if (isOutdated()) return;
    try {
      const loaded = range && shown ? await loadRange(id, shown.line, range) : await loadNewest(id, tip);
      const next = keepSameFiles(shown, loaded);
      await endOfComposing();
      if (isOutdated()) return;
      if (!range) keep(id, next);
      if (!isSame(shown, next)) {
        comeBack.current = rememberFile();
        setShown(next);
      }
      setProblem("");
      setIsConfirmed(true);
    } catch (error) {
      if (!isOutdated()) setProblem((error as Error).message);
    }
    if (!isOutdated()) setWanted(undefined);
  }

  useEffect(() => {
    show();
  }, [id]);

  useLayoutEffect(() => {
    comeBack.current();
    const frame = requestAnimationFrame(() => comeBack.current());
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  const view: View = shown?.range.from ? "since" : "diff";
  return { ...shown, view, wanted, problem, isConfirmed, show };
}

/** The diff from before, if the branch has the same commit. */
function stillRight(id: string, tip: string | null): Shown | undefined {
  const last = kept.get(id);
  return last?.line.tip === tip ? last : undefined;
}

/** Keeps this diff, and forgets the one that was shown longest ago. */
function keep(id: string, shown: Shown) {
  const before = kept.get(id);
  kept.delete(id);
  kept.set(id, before && isSame(before, shown) ? before : shown);
  if (kept.size > mostKept) kept.delete(kept.keys().next().value!);
}

/**
 * Keeps the same object for a file that didn't change, so React doesn't draw it again.
 * With 300 files that would take many seconds.
 */
function keepSameFiles(before: Shown | undefined, after: Shown): Shown {
  const known = new Map(before?.diff.files.map((file) => [file.path, file]));
  const files = after.diff.files.map((file) => {
    const last = known.get(file.path);
    return last && isSame(last, file) ? last : file;
  });
  return { ...after, diff: { ...after.diff, files } };
}

/** Compares the content of two values. */
function isSame<T>(before: T | undefined, after: T): boolean {
  return JSON.stringify(before) === JSON.stringify(after);
}

/**
 * What changed since your last review, or everything.
 * It asks for the most likely diff while the commits still load, and again if that was wrong.
 */
async function loadNewest(id: string, tip: string | null): Promise<Shown> {
  const reviews = await loadReviews(id).catch(() => []);
  const last = reviews.at(-1)?.commit;
  const likelyFrom = last === tip ? undefined : last;
  const early = loadDiff(id, { from: likelyFrom }).catch(() => undefined);
  const line = await loadCommits(id);
  const from = line.commits.length > 0 && last !== line.tip ? last : undefined;
  const diff = await early;
  const isRight = diff?.commit === line.tip && from === likelyFrom;
  return loadRange(id, line, { from, to: line.tip }, isRight ? diff : undefined);
}

/** The diff for a range. When the start can't be used, the server sends the whole branch. */
async function loadRange(id: string, line: Commits, range: Range, early?: BranchDiff): Promise<Shown> {
  const diff = early ?? (await loadDiff(id, range));
  return { line, diff, range: diff.since?.problem ? { to: range.to } : range };
}
