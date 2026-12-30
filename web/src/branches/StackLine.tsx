/** The line that says where you are in a stack. */

import type { Branch } from "../shared/api.ts";

/** Links to the branch below and the one above. */
export function StackLine({ branch, stack }: { branch: Branch; stack: Branch[] }) {
  if (stack.length < 2) return null;
  const index = stack.findIndex(({ id }) => id === branch.id);
  const previous = stack[index - 1];
  const next = stack[index + 1];
  return (
    <nav className="stack-line muted" aria-label="This stack">
      <span>{index + 1} of {stack.length} in this stack</span>
      {previous && <a href={`#${previous.id}`} title={previous.title}>← Previous</a>}
      {next && <a href={`#${next.id}`} title={next.title}>Next →</a>}
      {branch.belowMovedOn && <strong>The branch below moved on</strong>}
    </nav>
  );
}
