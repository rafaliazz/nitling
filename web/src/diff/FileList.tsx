/** The list of changed files in the left pane. */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangedFile } from "../shared/api.ts";
import { countLines, parseFile } from "./parsedFiles.ts";
import { movedIn } from "./MovedLines.tsx";
import { countMoved } from "./movedNotes.ts";
import { hasManyChanges } from "./noise.ts";
import { hidesEverything } from "./whitespace.ts";
import { fileOnScreen } from "../navigation/jump.ts";

type Props = {
  files: ChangedFile[];
  isFolded: (file: ChangedFile) => boolean;
  waitsForYou: (file: ChangedFile) => boolean;
  openInCode: string | undefined;
  openFile: (file: ChangedFile) => void;
};

/** Marks the file you see, and keeps its height while the next branch loads. */
export function FileList({ files, isFolded, waitsForYou, openInCode, openFile }: Props) {
  const list = useRef<HTMLElement>(null);
  const [onScreen, setOnScreen] = useState<string>();
  const current = openInCode ?? onScreen;

  useLayoutEffect(() => {
    const slot = list.current!.parentElement!;
    slot.style.height = "";
    return () => {
      slot.style.height = `${slot.offsetHeight}px`;
    };
  }, []);

  useEffect(() => {
    const update = () => setOnScreen(fileOnScreen());
    update();
    document.addEventListener("scroll", update, { passive: true });
    return () => document.removeEventListener("scroll", update);
  }, [files]);

  useEffect(() => {
    const item = list.current?.querySelector("[aria-current]")?.getBoundingClientRect();
    if (!item || !list.current) return;
    const { top, bottom } = list.current.getBoundingClientRect();
    if (item.top < top + 40) list.current.scrollTop += item.top - top - 80;
    if (item.bottom > bottom) list.current.scrollTop += item.bottom - bottom + 40;
  }, [current]);

  return (
    <nav ref={list} className="changed-files" aria-label="Changed files">
      <h2>Files</h2>
      {files.map((file) => {
        const { path } = file;
        const nameStart = path.lastIndexOf("/") + 1;
        const { here, away } = countMoved(movedIn(files).get(path));
        return (
          <button
            key={path}
            className={isFolded(file) ? "folded" : undefined}
            aria-current={path === current ? "true" : undefined}
            title={path}
            onClick={() => openFile(file)}
          >
            <span className="changed-name">{path.slice(nameStart)}</span>
            {waitsForYou(file) && <span className="for-you">for you</span>}
            <span className="changed-counts">
              {isFolded(file) && hasManyChanges(file) ? <span className="muted">many</span> : <LineCounts file={file} />}
            </span>
            <span className="changed-folder muted">{path.slice(0, Math.max(0, nameStart - 1))}</span>
            {here + away > 0 && <span className="changed-moved muted">{here + away} moved</span>}
          </button>
        );
      })}
    </nav>
  );
}

/** The added and removed lines of a file. */
function LineCounts({ file }: { file: ChangedFile }) {
  if (file.leftOut) return <span className="muted">not shown</span>;
  if (hidesEverything(file)) return <span className="muted">whitespace</span>;
  if (!parseFile(file) && (file.oldPicture || file.newPicture)) return <span className="muted">picture</span>;
  const { added, removed } = countLines(file);
  return (
    <>
      <span className="added">+{added}</span> <span className="removed">-{removed}</span>
    </>
  );
}
