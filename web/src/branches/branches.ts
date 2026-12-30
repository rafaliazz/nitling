/** The list of branches, as the server gives it. */

import { useState } from "react";
import { listBranches, Unreachable } from "../shared/api.ts";
import type { Branch } from "../shared/api.ts";
import { useRepeated } from "../shared/useRepeated.ts";

/** Keeps the list up to date. When the server can't be reached, the last list stays. */
export function useBranches() {
  const [branches, setBranches] = useState<Branch[]>();
  const [problem, setProblem] = useState("");
  const [unreachable, setUnreachable] = useState(false);

  useRepeated(async () => {
    try {
      setBranches(await listBranches());
      setProblem("");
      setUnreachable(false);
    } catch (error) {
      setUnreachable(error instanceof Unreachable);
      setProblem(`Can't update the list. ${(error as Error).message}`);
    }
  });

  return { branches, problem: unreachable ? "" : problem, unreachable };
}

/** Stands in for a branch that is gone, so its unsent comments can still be shown. */
export function removedBranch(id: string): Branch {
  const problem = "This branch isn't on the list any more.";
  return {
    id,
    title: id,
    repo: "",
    repoFolder: "",
    name: "",
    base: "",
    commit: null,
    problem,
    listening: false,
    listener: null,
    pickedUpAt: null,
    waitingForYou: 0,
    addedAt: 0,
    stackedOn: null,
    belowMovedOn: false,
  };
}
