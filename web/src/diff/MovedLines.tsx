/** Shows moved code in the diff. */

import type { ChangedFile } from "../shared/api.ts";
import { parseFile } from "./parsedFiles.ts";
import { describeMoves } from "./movedNotes.ts";
import type { MovedInFile, MovedNote, OtherSide } from "./movedNotes.ts";
import { whyFolded } from "./noise.ts";

const known = new WeakMap<ChangedFile[], Map<string, MovedInFile>>();

/** The moves for these files, worked out once. Folded files don't count. */
export function movedIn(files: ChangedFile[]): Map<string, MovedInFile> {
  if (!known.has(files)) {
    const compared = files.flatMap((file) => {
      const diff = whyFolded(file) ? null : parseFile(file);
      return diff ? [{ path: file.path, diff }] : [];
    });
    known.set(files, describeMoves(compared));
  }
  return known.get(files)!;
}

/** Makes moved lines quiet. It also takes off old marks, because the rows can be used again. */
export function markMoved(container: HTMLElement, moved: MovedInFile | undefined) {
  const wanted = moved ? "[data-line], [data-column-number]" : "[data-moved]";
  const rows = container.shadowRoot?.querySelectorAll(wanted);
  for (const row of rows ?? []) {
    const line = Number(row.getAttribute("data-line") ?? row.getAttribute("data-column-number"));
    const type = row.getAttribute("data-line-type");
    const isMoved =
      (type === "change-deletion" && moved?.quietOld.has(line)) ||
      (type === "change-addition" && moved?.quietNew.has(line));
    row.toggleAttribute("data-moved", Boolean(isMoved));
  }
}

type Props = { note: MovedNote; goTo: (otherSide: OtherSide) => void };

/** A link to the other side of a move, or the lines as they were before it. */
export function MovedLines({ note: { id, label, gap }, goTo }: Props) {
  if (label) {
    return (
      <p className="moved-label">
        <button id={id} className="link" title={label.title} onClick={() => goTo(label.otherSide)}>
          {label.words}
        </button>
      </p>
    );
  }
  const words = gap!.newCount === 0 ? "Left out here" : "Before the move";
  return (
    <div className="moved-before">
      <p>{words}</p>
      <pre aria-label={words}>
        {gap!.oldLines.map((text, index) => (
          <div key={index}>-{text}</div>
        ))}
      </pre>
    </div>
  );
}
