/** A picture that is new, removed or changed. */

import type { ChangedFile } from "../shared/api.ts";
import { PictureWithSize } from "../pictures/Picture.tsx";

type Props = { file: ChangedFile; branch: string; commit: string; oldCommit: string | null };

/** The old and the new one are next to each other when there is room. */
export function ChangedPicture({ file, branch, commit, oldCommit }: Props) {
  const { path, oldPicture, newPicture } = file;
  const oldPath = file.oldPath ?? path;
  const oldName = file.status === "D" ? "Removed" : "Before";
  const newName = file.status === "A" ? "New" : "Picture";
  return (
    <div className="pictures">
      {oldPicture && oldCommit && (
        <PictureWithSize place={{ branch, commit: oldCommit, path: oldPath }} name={oldName} />
      )}
      {oldPicture && !oldCommit && (
        <p>The old picture can't be shown after a rebase. Choose "Show everything" to compare with the base.</p>
      )}
      {newPicture && <PictureWithSize place={{ branch, commit, path }} name={oldPicture ? "Now" : newName} />}
    </div>
  );
}
