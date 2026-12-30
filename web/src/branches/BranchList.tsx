/** The list of branches in the left pane, for each repo. */

import { useEffect, useRef } from "react";
import type { Branch } from "../shared/api.ts";
import { countUnsent } from "../conversation/feedback.ts";
import type { Feedback } from "../conversation/feedback.ts";
import { PaneEdge } from "../shared/PaneEdge.tsx";
import { giveLooks } from "./agentLooks.ts";
import { AgentPicture } from "./AgentPicture.tsx";
import { Listeners } from "./Listeners.tsx";
import { describe, findSessions, groupByRepo, keyOf } from "./repos.ts";

type Props = { stacks: Branch[][]; chosenId: string; feedback: Feedback; problem: string };

/** Keeps the chosen branch in view when the list gets smaller. */
export function BranchList({ stacks, chosenId, feedback, problem }: Props) {
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!list.current) return;
    let height = Infinity;
    const watcher = new ResizeObserver(([{ target }]) => {
      if (target.clientHeight < height) {
        target.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
      }
      height = target.clientHeight;
    });
    watcher.observe(list.current);
    return () => watcher.disconnect();
  }, [chosenId]);

  if (stacks.length === 0 && !problem) return null;
  const repos = groupByRepo(stacks);
  giveLooks(findSessions(stacks.flat()).map(({ key }) => key));
  return (
    <>
      <nav
        ref={list}
        className={repos.length > 1 ? "branch-list many-repos" : "branch-list"}
        aria-label="Branches to review"
      >
        {problem && <p className="problem" role="alert">{problem}</p>}
        {repos.map((repo) => (
          <section key={repo.folder} className="repo">
            <h2 title={repo.folder}>
              {repo.name}
              {repo.where && <span> in {repo.where}</span>}
            </h2>
            {repo.stacks.map((stack) => showStack(stack, repo.stacks.flat().length === 1))}
            {repo.folder && <Listeners repo={repo} />}
          </section>
        ))}
      </nav>
      <PaneEdge name="branches-height" label="Height of the list of branches" least={84} leaves={216} />
    </>
  );

  /** Branches that are built on each other, with the lowest one first. */
  function showStack(stack: Branch[], isOnlyBranch: boolean) {
    const isStack = stack.length > 1;
    return (
      <div
        key={stack[0].id}
        className={isStack ? "stack" : undefined}
        role="group"
        aria-label={isStack ? `Stack of ${stack.length} branches, lowest first` : undefined}
      >
        {stack.map((branch) => showBranch(branch, isOnlyBranch))}
      </div>
    );
  }

  /** One branch, with what waits for you and what you didn't send yet. */
  function showBranch(branch: Branch, isOnlyBranch: boolean) {
    const unsent = countUnsent(feedback, branch.id);
    return (
      <a
        key={branch.id}
        href={`#${branch.id}`}
        aria-current={branch.id === chosenId ? "page" : undefined}
      >
        <span className="branch-title" title={branch.title}>{branch.title}</span>
        <span className="branch-marks">
          {branch.waitingForYou > 0 && (
            <span className="for-you" title="Answers and notes that wait for you">
              {branch.waitingForYou} for you
            </span>
          )}
          {unsent > 0 && (
            <span className="unsent" title="Unsent comments">
              {unsent} <span className="visually-hidden">unsent</span>
            </span>
          )}
          {branch.listening && (
            <span className="listening" title={`${describe(branch.listener).name} is listening`}>
              {!isOnlyBranch && <AgentPicture of={keyOf(branch)} size={20} />}
              <span className="visually-hidden">An agent is listening</span>
            </span>
          )}
        </span>
        <span className="branch-line">
          <span className="branch-place" title={branch.name}>
            {branch.name}
          </span>
          {branch.belowMovedOn && (
            <span className="moved-on" title="The branch below has commits this one doesn't have">
              below moved on
            </span>
          )}
        </span>
        {branch.problem && <span className="problem" title={branch.problem}>{branch.problem}</span>}
      </a>
    );
  }
}
