/** A file that starts folded, like a lock file. */

import type { ChangedFile } from "../shared/api.ts";
import { FilePath } from "./FileCard.tsx";
import { HiddenCharacters } from "./HiddenCharacters.tsx";

type Props = { file: ChangedFile; reason: string; show: () => void };

/** Still warns about hidden characters. */
export function FoldedFile({ file, reason, show }: Props) {
  const { path, note } = file;
  return (
    <section className="file-card folded" data-path={path} data-folded="" aria-label={path}>
      <div className="file-header">
        <h2><FilePath path={path} /></h2>
        <span className="muted">{reason}</span>
        <button className="quiet" aria-label={`Show ${path}`} onClick={show}>Show</button>
      </div>
      <HiddenCharacters file={file} />
      {note && <p className="file-note">{note}</p>}
    </section>
  );
}
