/** The files of a diff, and which ones are folded. */

import { useMemo, useState } from "react";
import type { BranchDiff, ChangedFile } from "../shared/api.ts";
import { noiseLast, whyFolded } from "./noise.ts";

type OnFile = { path: string };

export type Files = ReturnType<typeof useFiles>;

/** A folded file with a comment opens by itself, so that no comment is hidden. */
export function useFiles(diff: BranchDiff | undefined, quotes: OnFile[]) {
  const [opened, setOpened] = useState<string[]>([]);
  const files = useMemo(() => noiseLast(diff?.files ?? []), [diff]);
  const reasons = useMemo(() => new Map(files.map((file) => [file, whyFolded(file)])), [files]);
  const isOn = (file: ChangedFile) => ({ path }: OnFile) => findFile(diff, path) === file;

  return {
    files,
    isOn,
    whyFolded: (file: ChangedFile) => {
      const isOpen = opened.includes(file.path) || quotes.some(isOn(file));
      return isOpen ? undefined : reasons.get(file);
    },
    unfold: (file: ChangedFile) => setOpened([...opened, file.path]),
  };
}

/** Finds a file by its path, or by the path it had before. */
export function findFile(diff: BranchDiff | undefined, path: string): ChangedFile | undefined {
  return (
    diff?.files.find((file) => file.path === path) ??
    diff?.files.find((file) => file.oldPath === path)
  );
}
