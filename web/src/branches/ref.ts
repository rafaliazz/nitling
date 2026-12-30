/** Short names for branches and commits. */

/** Eight letters of a commit, or a branch without `refs/heads/`. */
export function shortRef(ref: string): string {
  return /^[0-9a-f]{40,}$/.test(ref) ? ref.slice(0, 8) : ref.replace(/^refs\/(heads|remotes)\//, "");
}
