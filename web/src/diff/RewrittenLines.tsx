/** Shows which new lines are rewritten by a branch higher in the stack. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rememberPlace } from "../navigation/keepPlace.ts";
import { goTo, goToCode } from "../navigation/place.ts";
import { loadRewritten } from "../shared/api.ts";
import type { Branch, ChangedFile, Rewritten } from "../shared/api.ts";
import { countLines, parseFile } from "./parsedFiles.ts";
import { allLines } from "./lines.ts";
import type { QuotedLine } from "./lines.ts";
import { whyFolded } from "./noise.ts";
import { describeRewritten, describeTotal } from "./rewritten.ts";
import type { RewrittenInFile, RewrittenNote, Rewriter } from "./rewritten.ts";

/**
 * Asks the server when the diff is there, and again when a branch in the stack changes.
 * What you read stays in place when the notes come in.
 */
export function useRewritten(id: string, stack: Branch[], commit: string | undefined, files: ChangedFile[]) {
  const [answer, setAnswer] = useState<Rewritten>();
  const keepPlace = useRef(() => {});
  const names = JSON.stringify(stack.map((branch) => [branch.id, branch.title]));
  const commits = stack.map((branch) => branch.commit).join(" ");

  useEffect(() => {
    if (!commit || stack.length < 2) return setAnswer(undefined);
    let isOutdated = false;
    /** Remembers what you read first, because the notes push the lines down. */
    const show = (next?: Rewritten) => {
      if (isOutdated) return;
      keepPlace.current = rememberPlace();
      setAnswer(next);
    };
    loadRewritten(id, commit).then(show, () => show());
    return () => {
      isOutdated = true;
    };
  }, [id, commit, names, commits]);

  useLayoutEffect(() => {
    keepPlace.current();
    const frame = requestAnimationFrame(() => keepPlace.current());
    return () => cancelAnimationFrame(frame);
  }, [answer]);

  return useMemo(() => {
    const titles = new Map<string, string>(JSON.parse(names));
    const inFiles = new Map<string, RewrittenInFile>();
    const real = files.filter((file) => !whyFolded(file));
    for (const file of answer?.commit === commit ? real : []) {
      const blocks = answer?.files.get(file.path);
      const diff = blocks && parseFile(file);
      if (diff) inFiles.set(file.path, describeRewritten(allLines(diff), blocks, titles));
    }
    const rewritten = [...inFiles.values()].reduce((total, { byLine }) => total + byLine.size, 0);
    const added = real.reduce((total, file) => total + countLines(file).added, 0);
    return { inFiles, total: describeTotal(rewritten, added) };
  }, [answer, commit, files, names]);
}

/** Puts stripes on the line numbers, and takes old ones off. */
export function markRewritten(container: HTMLElement, rewritten: RewrittenInFile | undefined) {
  const cells = container.shadowRoot?.querySelectorAll<HTMLElement>(
    rewritten ? '[data-column-number][data-line-type="change-addition"]' : "[data-rewritten]",
  );
  for (const cell of cells ?? []) {
    const rewriter = rewritten?.byLine.get(Number(cell.getAttribute("data-column-number")));
    cell.toggleAttribute("data-rewritten", rewriter !== undefined);
    cell.title = rewriter ? describe(rewriter) : "";
  }
}

/** Names the branches that rewrite these lines. Each name opens the new code. */
export function RewrittenLines({ note: { isRemoved, rewriters } }: { note: RewrittenNote }) {
  const mostLinesFirst = rewriters.toSorted((a, b) => b.lines - a.lines);
  return (
    <p className="rewritten-note">
      {isRemoved ? "Gone in " : "Rewritten in "}
      {mostLinesFirst.map((rewriter, index) => (
        <span key={rewriter.by}>
          {index > 0 && ", "}
          <OpenRewriter rewriter={rewriter}>{rewriter.title}</OpenRewriter>
        </span>
      ))}
    </p>
  );
}

/** Tells you in the comment box that you may want to comment on the other branch. */
export function commentHint(rewritten: RewrittenInFile | undefined, lines: QuotedLine[]) {
  const rewriter = lines.map(({ new: line }) => line && rewritten?.byLine.get(line)).find(Boolean);
  if (!rewriter) return undefined;
  return (
    <p className="muted">
      {describe(rewriter)}. <OpenRewriter rewriter={rewriter}>Comment there instead</OpenRewriter>
    </p>
  );
}

/** A link to the new code, or to the branch when the file is gone there. */
function OpenRewriter({ rewriter: { by, title, now }, children }: { rewriter: Rewriter; children: string }) {
  const open = () => (now.path === null ? goTo(`#${by}`) : goToCode(by, now.path, now.line));
  return (
    <button className="link" title={now.path ? `${title}: ${now.path}, line ${now.line}` : title} onClick={open}>
      {children}
    </button>
  );
}

/** Says if the line is gone or rewritten, and where. */
function describe({ title, now }: Rewriter): string {
  return `${now.isRemoved ? "Gone" : "Rewritten"} in ${title}`;
}
