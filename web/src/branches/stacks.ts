/** Puts branches that are built on each other in one group. */

import type { Branch } from "../shared/api.ts";

/** Every branch is in one stack only, also when branches are based on each other in a circle. */
export function findStacks(branches: Branch[]): Branch[][] {
  const placed = new Set<string>();

  /** The branch, and then everything on top of it. */
  function withAllAbove(branch: Branch): Branch[] {
    if (placed.has(branch.id)) return [];
    placed.add(branch.id);
    const above = branches.filter(({ stackedOn }) => stackedOn === branch.id);
    return [branch, ...above.flatMap(withAllAbove)];
  }

  const isListed = (id: string | null) => branches.some((branch) => branch.id === id);
  const lowest = branches.filter(({ stackedOn }) => !isListed(stackedOn));
  return [...lowest, ...branches]
    .map(withAllAbove)
    .filter((stack) => stack.length > 0)
    .sort((a, b) => newest(b) - newest(a));
}

/** When the last branch of a stack was added. The newest stack comes first. */
function newest(stack: Branch[]): number {
  return Math.max(...stack.map(({ addedAt }) => addedAt));
}
